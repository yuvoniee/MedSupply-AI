/** Runs supabase/schema.sql in an in-process Postgres (PGlite) and checks roles, RLS, locking and the audit log. Run: npm run test:db */
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync } from "node:fs";
const schema = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
const db = new PGlite({ extensions: { pgcrypto } });
let pass = 0,
  fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else fail++;
  console.log(`${c ? "PASS" : "FAIL"}  ${m}`);
};
const tryq = async (sql, p) => {
  try {
    return { r: await db.query(sql, p) };
  } catch (e) {
    return { e };
  }
};

// minimal stand-in for what Supabase provides
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
  create publication supabase_realtime;
`);
await db.exec(schema);
await db.exec(`grant usage on schema public to anon, authenticated;
  grant all on all tables in schema public to anon, authenticated;
  grant all on all sequences in schema public to anon, authenticated;`);
ok(true, "schema.sql runs cleanly");
// running it twice must also work (idempotent)
ok(
  !(await tryq("select 1")).e &&
    !(await (async () => {
      try {
        await db.exec(schema);
        return null;
      } catch (e) {
        return e;
      }
    })()),
  "schema.sql can be re-run",
);

// seed as superuser
await db.exec(`
  insert into facilities values ('F1','City General','Hospital',0,0,true), ('F6','Hilltop','Clinic',0,0,true);
  insert into medicines values ('M01','Amoxicillin','Antibiotic',2.5,7,true,false,500);
  insert into batches (batch_id,facility_id,medicine_id,quantity,expiry_date) values ('B1','F1','M01',100,'2027-06-01'), ('B6','F6','M01',50,'2027-06-01');
  insert into network_meta (id,today,history_days,version) values (1,'2026-12-06',180,1);
`);
const MGR = "11111111-1111-1111-1111-111111111111",
  PH = "22222222-2222-2222-2222-222222222222";
await db.query("insert into auth.users values ($1,'boss@x.org','{\"full_name\":\"Asha Manager\"}')", [MGR]);
await db.query("insert into auth.users values ($1,'ph@x.org','{\"full_name\":\"Ravi Pharm\"}')", [PH]);
const prof = (await db.query("select email, role, approved from profiles order by email")).rows;
ok(prof[0].email === "boss@x.org" && prof[0].role === "manager" && prof[0].approved, "first sign-up becomes an approved manager");
ok(prof[1].role === "pharmacist" && !prof[1].approved, "next sign-up is an unapproved pharmacist");

const as = async (uid) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
  await db.exec("set role authenticated");
};
const commit = (v, kind, ups = [], dels = [], extra = {}) =>
  tryq("select commit_change($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7,$8,$9) v", [
    v,
    kind,
    `test ${kind}`,
    JSON.stringify(ups),
    dels,
    JSON.stringify(extra.usage ?? []),
    extra.delFrom ?? null,
    extra.today ?? null,
    extra.hist ?? null,
  ]);
const ver = async () => {
  await db.exec("reset role");
  const v = (await db.query("select version from network_meta")).rows[0].version;
  return Number(v);
};
const up = (id, f, q) => ({ batchId: id, facilityId: f, medicineId: "M01", quantity: q, expiryDate: "2027-06-01" });

await as(PH);
ok((await db.query("select * from batches")).rows.length === 0, "unapproved user sees no stock");
ok(!!(await commit(1, "scan", [up("B6", "F6", 40)])).e, "unapproved user cannot commit");

await db.exec("reset role");
await db.query("update profiles set approved = true, facility_id = 'F6' where id = $1", [PH]);
await as(PH);
ok((await db.query("select * from batches")).rows.length === 2, "approved pharmacist can read the network");
ok(
  !!(await tryq("insert into batches (batch_id,facility_id,medicine_id,quantity,expiry_date) values ('X','F6','M01',1,'2027-01-01')")).e,
  "direct table writes are blocked",
);
ok(
  !!(await tryq("update batches set quantity = 0")).e ||
    (await ver(), (await db.query("select sum(quantity) s from batches")).rows[0].s == 150),
  "direct updates change nothing",
);
await as(PH);
let r = await commit(1, "scan", [up("B6", "F6", 40)]);
ok(!r.e && Number(r.r.rows[0].v) === 2, "pharmacist updates own facility's stock (version 1 → 2)");
r = await commit(1, "scan", [up("B6", "F6", 30)]);
ok(r.e?.code === "40001", "stale write rejected with a conflict (optimistic locking)");
r = await commit(2, "scan", [up("B1", "F1", 0)]);
ok(r.e?.code === "42501", "pharmacist cannot change another facility's stock");
r = await commit(2, "transfer", [up("B1", "F1", 80), { ...up("T1-B1", "F6", 20), availableFrom: "2026-12-07", source: "transfer T1" }]);
ok(!r.e, "pharmacist can approve a transfer into their own facility");
r = await commit(3, "sim", [], [], { today: "2026-12-07", hist: 181 });
ok(r.e?.code === "42501", "pharmacist cannot advance the network clock");
ok(
  !(await tryq("update profiles set role = 'manager' where id = auth.uid()")).e &&
    (await (async () => {
      await db.exec("reset role");
      return (await db.query("select role from profiles where id=$1", [PH])).rows[0].role;
    })()) === "pharmacist",
  "pharmacist cannot promote themselves",
);

await as(MGR);
r = await commit(3, "sim", [], [], { today: "2026-12-07", hist: 181, usage: [{ f: "F1", m: "M01", day: "2026-12-06", units: 9 }] });
ok(!r.e, "manager advances the clock with new usage");
await db.exec("reset role");
const meta = (await db.query("select today::text, history_days, version from network_meta")).rows[0];
ok(meta.today === "2026-12-07" && meta.history_days === 181 && Number(meta.version) === 4, "clock, history length and version updated");
ok((await db.query("select count(*)::int n from daily_usage")).rows[0].n === 1, "usage row stored");

await as(MGR);
await tryq("delete from audit_log");
await tryq("update audit_log set message = 'x'");
await db.exec("reset role");
const audit = (await db.query("select actor, kind, facility_ids from audit_log order by id")).rows;
ok(audit.length === 3, `audit log is append-only and has every commit (${audit.length} rows)`);
ok(
  audit[0].actor === "Ravi Pharm" && audit[1].kind === "transfer" && audit[1].facility_ids.sort().join() === "F1,F6",
  "audit rows record who, what and which facilities",
);
const b = Object.fromEntries(
  (await db.query("select batch_id, quantity, available_from::text a from batches")).rows.map((x) => [x.batch_id, x]),
);
ok(b.B6.quantity === 40 && b.B1.quantity === 80 && b["T1-B1"].a === "2026-12-07", "final stock is exactly what was committed");
// ── SMS alerts ──
await as(PH);
const c1 = await tryq("select claim_alert('crit:F6:M01:2026-12-06') ok"),
  c2 = await tryq("select claim_alert('crit:F6:M01:2026-12-06') ok");
ok(c1.r?.rows[0].ok === true && c2.r?.rows[0].ok === false, "an alert can be claimed only once (no duplicate SMS)");
ok(!!(await tryq("select * from alert_recipients('F6')")).e, "staff cannot read other people's phone numbers");
ok((await tryq("select set_my_alerts('12345', 'hi')")).e?.code === "22023", "invalid phone number rejected");
ok(!(await tryq("select set_my_alerts('+919876543210', 'hi')")).e, "user sets own phone number and Hindi alerts");
await tryq("update profiles set phone = '+910000000000' where id <> auth.uid()");
await db.exec("reset role");
ok(
  (await db.query("select count(*)::int n from profiles where phone = '+910000000000'")).rows[0].n === 0,
  "users cannot set other people's phone numbers",
);
await as(MGR);
await tryq("select set_my_alerts('+919000000001', 'en')");
await db.exec("reset role");
await db.exec("set role service_role");
const rec = (await db.query("select name, lang from alert_recipients('F6') order by name")).rows;
ok(
  rec.length === 2 && rec.find((x) => x.name === "Ravi Pharm")?.lang === "hi",
  "server finds the facility's pharmacist (Hindi) and the manager",
);
const rec1 = (await db.query("select name from alert_recipients('F1')")).rows;
ok(rec1.length === 1 && rec1[0].name === "Asha Manager", "pharmacists of other facilities are not alerted");
await db.exec("reset role");
// ── compact usage history ──
await as(PH);
const ser = (await db.query("select facility_id, days::text[] d, units from usage_series() order by facility_id")).rows;
ok(
  ser.length === 1 && ser[0].facility_id === "F1" && ser[0].d[0] === "2026-12-06" && ser[0].units[0] === 9,
  "usage_series returns one compact row per facility × medicine",
);
ok((await db.query("select count(*)::int n from usage_series('2027-01-01')")).rows[0].n === 0, "usage_series honours the since-date");
await db.exec("reset role");
await db.query("update profiles set approved = false where id = $1", [PH]);
await as(PH);
ok(
  (await db.query("select count(*)::int n from usage_series()")).rows[0].n === 0,
  "unapproved users get no usage history (row-level security applies)",
);
ok(!!(await tryq("insert into client_errors (message) values ('x')")).e, "browsers cannot write the error log directly");
await db.exec("reset role");
// ── shared rate limit ──
await as(MGR);
let allowed = 0;
for (let i = 0; i < 32; i++) if ((await db.query("select take_rate() ok")).rows[0].ok) allowed++;
ok(allowed === 30, "rate limit allows 30 calls a minute per user, then refuses");
ok((await db.query("select take_rate(1000, 1000) ok")).rows[0].ok === false, "callers cannot raise their own limit");
await db.exec("reset role");
await as(PH);
ok((await db.query("select take_rate() ok")).rows[0].ok === true, "each user has their own quota");
await tryq("update rate_hits set n = 0");
await tryq("delete from rate_hits");
await db.exec("reset role");
ok((await db.query("select count(*)::int n from rate_hits")).rows[0].n >= 3, "users cannot reset their counters directly");

// ── private sandboxes: every sign-up gets its own copy of the network ──
const MAIN = "00000000-0000-0000-0000-000000000001",
  TPL = "00000000-0000-0000-0000-000000000002";
const SB = "33333333-3333-3333-3333-333333333333",
  SB2 = "44444444-4444-4444-4444-444444444444";
const up2 = (id, f, q) => ({
  batchId: id,
  facilityId: f,
  medicineId: "M01",
  quantity: q,
  expiryDate: "2027-06-01",
  availableFrom: null,
  source: "test",
});
await db.exec("reset role");
const mainBatches = (await db.query("select count(*)::int n from batches where workspace_id = $1", [MAIN])).rows[0].n,
  mainB1 = (await db.query("select quantity from batches where batch_id = 'B1' and workspace_id = $1", [MAIN])).rows[0].quantity;
ok((await db.query("select count(*)::int n from workspaces where kind = 'template'")).rows[0].n === 1, "a template workspace exists");
await db.query("insert into auth.users values ($1,'late@x.org','{\"full_name\":\"Late\"}')", ["99999999-9999-9999-9999-999999999999"]);
ok(
  (await db.query("select role, approved, sandbox from profiles where email = 'late@x.org'")).rows[0].approved === false,
  "with no template data, a new sign-up waits for approval (old behaviour)",
);
await db.query("select copy_workspace($1, $2)", [MAIN, TPL]);
await db.query("insert into auth.users values ($1,'sb1@x.org','{\"full_name\":\"Sandy One\"}')", [SB]);
await db.query("insert into auth.users values ($1,'sb2@x.org','{\"full_name\":\"Sandy Two\"}')", [SB2]);
const sp = (await db.query("select role, approved, sandbox, workspace_id from profiles where id = $1", [SB])).rows[0];
ok(
  sp.role === "manager" && sp.approved && sp.sandbox && sp.workspace_id === SB,
  "a new sign-up is instantly the manager of their own sandbox",
);
await as(SB);
ok(
  (await db.query("select count(*)::int n from batches")).rows[0].n === mainBatches &&
    (await db.query("select quantity from batches where batch_id = 'B1'")).rows[0].quantity === mainB1,
  "the sandbox starts as a copy of the template network",
);
const v0 = (await db.query("select version from network_meta")).rows[0].version;
ok(v0 === 0 || v0 === "0", "the sandbox starts at version 0");
const csb = await tryq("select commit_change(0,'transfer','sandbox change',$1::jsonb) v", [JSON.stringify([up2("B1", "F1", 7)])]);
ok(!csb.e, "a sandbox manager can change their own network");
ok((await db.query("select quantity from batches where batch_id = 'B1'")).rows[0].quantity === 7, "the change shows in the sandbox");
ok((await db.query("select count(*)::int n from audit_log")).rows[0].n === 1, "the sandbox has its own audit log");
await db.exec("reset role");
ok(
  (await db.query("select quantity from batches where batch_id = 'B1' and workspace_id = $1", [MAIN])).rows[0].quantity === mainB1,
  "the main network is untouched by sandbox changes",
);
await as(SB2);
ok((await db.query("select quantity from batches where batch_id = 'B1'")).rows[0].quantity === mainB1, "another sandbox does not see it");
ok((await db.query("select count(*)::int n from audit_log")).rows[0].n === 0, "another sandbox does not see its audit log");
ok(
  (await db.query("select count(*)::int n from profiles")).rows[0].n === 1,
  "a sandbox manager sees only their own profile, not the real team",
);
await db.exec("reset role");
await as(MGR);
ok(
  (await db.query("select quantity from batches where batch_id = 'B1'")).rows[0].quantity === mainB1,
  "the real manager sees the main network, not sandbox data",
);
ok(
  (await db.query("select count(*)::int n from profiles where sandbox")).rows[0].n === 0,
  "the real manager does not see sandbox owners in the team list",
);
await db.exec("reset role");
await as(SB);
ok(!!(await tryq("update profiles set sandbox = false where id = $1", [SB])).e, "a sandbox owner cannot switch off the sandbox flag");
ok(
  !!(await tryq("update profiles set workspace_id = $1 where id = $2", [MAIN, SB])).e,
  "a sandbox owner cannot move into the main network",
);
ok(
  (await db.query("select count(*)::int n from client_errors")).rows[0].n === 0 &&
    (await db.query("select count(*)::int n from sms_log")).rows[0].n === 0,
  "sandbox owners cannot read admin logs",
);
ok(!!(await tryq("select claim_alert('sandbox-alert')")).e, "sandbox owners cannot trigger SMS alerts");
ok(
  !!(await tryq("update batches set quantity = 0 where workspace_id = $1", [MAIN])).e ||
    (await db.query("select count(*)::int n from batches where workspace_id = $1 and quantity = 0", [MAIN])).rows[0].n === 0,
  "sandbox owners cannot write to the main network",
);
await db.exec("reset role");
await db.query("update profiles set phone = '+919876543210' where id = $1", [SB]);
ok(
  !(await db.query("select * from alert_recipients('F1')")).rows.some((r) => r.name === "Sandy One"),
  "sandbox phone numbers are never alerted",
);
// the cap: past 80 sandboxes new sign-ups go back to the approval queue
await db.exec("insert into workspaces (id, kind) select gen_random_uuid(), 'sandbox' from generate_series(1, 80)");
await db.query("insert into auth.users values ($1,'over@x.org','{}')", ["55555555-5555-5555-5555-555555555555"]);
ok(
  (await db.query("select approved, sandbox from profiles where email = 'over@x.org'")).rows[0].approved === false,
  "past the sandbox cap, new sign-ups wait for approval",
);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
