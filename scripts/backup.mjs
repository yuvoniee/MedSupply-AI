/**
 * Daily backup: copies every table to backups/YYYY-MM-DD.json (gitignored).
 * Run: npm run backup   (schedule it with Windows Task Scheduler or cron).
 * Supabase's paid plans also keep automatic daily backups; this works on the free plan.
 * Restore: npm run backup -- --restore backups/2026-12-07.json  (asks for confirmation)
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const TABLES = [
  ["facilities", "id"],
  ["medicines", "id"],
  ["network_meta", "id"],
  ["batches", "batch_id"],
  ["daily_usage", "facility_id"],
  ["profiles", "id"],
  ["audit_log", "id"],
  ["sms_log", "key"],
  ["client_errors", "id"],
];

async function all(table, order) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from(table)
      .select("*")
      .order(order)
      .range(from, from + 999);
    if (error) {
      if (/does not exist|schema cache/i.test(error.message)) return null;
      throw new Error(`${table}: ${error.message}`);
    }
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

const i = process.argv.indexOf("--restore");
if (i < 0) {
  const dump = { takenAt: new Date().toISOString(), tables: {} };
  for (const [t, o] of TABLES) {
    const rows = await all(t, o);
    if (rows) dump.tables[t] = rows;
  }
  mkdirSync("backups", { recursive: true });
  const file = `backups/${dump.takenAt.slice(0, 10)}.json`;
  writeFileSync(file, JSON.stringify(dump));
  console.log(
    `Saved ${file}: ` +
      Object.entries(dump.tables)
        .map(([t, r]) => `${t} ${r.length}`)
        .join(", "),
  );
} else {
  const dump = JSON.parse(readFileSync(process.argv[i + 1], "utf8"));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = (await rl.question(`Replace stock and usage with the backup from ${dump.takenAt}? Type RESTORE: `)) === "RESTORE";
  rl.close();
  if (!yes) {
    console.log("Cancelled.");
    process.exit(0);
  }
  // stock-related tables only; accounts and the audit log are never overwritten
  for (const t of ["facilities", "medicines", "network_meta", "batches", "daily_usage"]) {
    const rows = dump.tables[t] ?? [];
    for (let k = 0; k < rows.length; k += 500) {
      const { error } = await db.from(t).upsert(rows.slice(k, k + 500));
      if (error) throw new Error(`${t}: ${error.message}`);
    }
    console.log(`restored ${t}: ${rows.length}`);
  }
}
