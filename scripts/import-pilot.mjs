/**
 * Load a real facility's records into the live database (pilot).
 *   1. Copy pilot/templates/*.csv to pilot/data/ and fill them from the stock
 *      register / Excel (Save As → CSV). Column names must match the templates.
 *   2. npm run import:pilot            → checks the files and prints a report (writes nothing)
 *   3. npm run import:pilot -- --apply → asks you to type IMPORT, then writes
 * usage.csv takes daily rows (date = YYYY-MM-DD) or monthly totals (date = YYYY-MM),
 * which are spread evenly over that month's days.
 * Run `npm run backup` first: --apply replaces the demo stock and usage.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const DIR = "pilot/data",
  apply = process.argv.includes("--apply");
const errors = [];
const err = (file, row, msg) => errors.push(`${file}${row ? ` row ${row}` : ""}: ${msg}`);

function csv(name, need) {
  const path = `${DIR}/${name}`;
  if (!existsSync(path)) {
    err(name, 0, `missing (copy pilot/templates/${name})`);
    return [];
  }
  const lines = readFileSync(path, "utf8")
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const split = (l) => {
    const out = [];
    let cur = "",
      q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  for (const n of need) if (!head.includes(n)) err(name, 0, `column "${n}" is missing`);
  return lines.slice(1).map((l, i) => ({ _row: i + 2, ...Object.fromEntries(split(l).map((v, k) => [head[k], v])) }));
}
const yes = (v) => /^(y|yes|true|1)$/i.test(v ?? "");
const num = (v) => (v === "" || v == null ? NaN : Number(v));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));

const fac = csv("facilities.csv", ["id", "name", "type", "lat", "lng", "cold_storage"]);
const med = csv("medicines.csv", ["id", "name", "category", "unit_cost", "lead_time_days", "essential", "cold_chain", "units_per_crate"]);
const stock = csv("stock.csv", ["facility_id", "medicine_id", "batch_no", "quantity", "expiry_date"]);
const usage = csv("usage.csv", ["facility_id", "medicine_id", "date", "units"]);

const facilities = fac.map((r) => {
  if (!r.id || !r.name) err("facilities.csv", r._row, "id and name are required");
  if (!["Hospital", "Clinic", "Health Centre"].includes(r.type))
    err("facilities.csv", r._row, `type must be Hospital, Clinic or Health Centre (got "${r.type}")`);
  if (!(Math.abs(num(r.lat)) <= 90 && Math.abs(num(r.lng)) <= 180)) err("facilities.csv", r._row, "lat/lng must be decimal degrees");
  return { id: r.id, name: r.name, type: r.type, lat: num(r.lat), lng: num(r.lng), cold_storage: yes(r.cold_storage) };
});
const medicines = med.map((r) => {
  if (!r.id || !r.name) err("medicines.csv", r._row, "id and name are required");
  if (!(num(r.unit_cost) >= 0)) err("medicines.csv", r._row, "unit_cost must be a number");
  if (!(num(r.lead_time_days) > 0)) err("medicines.csv", r._row, "lead_time_days must be more than 0");
  if (!(num(r.units_per_crate) > 0)) err("medicines.csv", r._row, "units_per_crate must be more than 0");
  return {
    id: r.id,
    name: r.name,
    category: r.category || "Other",
    unit_cost: num(r.unit_cost),
    lead_time_days: num(r.lead_time_days),
    essential: yes(r.essential),
    cold_chain: yes(r.cold_chain),
    units_per_crate: num(r.units_per_crate),
  };
});
const F = new Set(facilities.map((f) => f.id)),
  M = new Set(medicines.map((m) => m.id));
const known = (file, r) => {
  if (!F.has(r.facility_id)) err(file, r._row, `unknown facility_id "${r.facility_id}"`);
  if (!M.has(r.medicine_id)) err(file, r._row, `unknown medicine_id "${r.medicine_id}"`);
};
const seenBatch = new Set();
const batches = stock.map((r) => {
  known("stock.csv", r);
  if (!(Number.isInteger(num(r.quantity)) && num(r.quantity) >= 0)) err("stock.csv", r._row, "quantity must be a whole number");
  if (!isDate(r.expiry_date)) err("stock.csv", r._row, "expiry_date must be YYYY-MM-DD");
  const id = `${r.facility_id}-${r.batch_no}`;
  if (seenBatch.has(id)) err("stock.csv", r._row, `batch ${r.batch_no} listed twice for ${r.facility_id}`);
  seenBatch.add(id);
  return {
    batch_id: id,
    facility_id: r.facility_id,
    medicine_id: r.medicine_id,
    quantity: num(r.quantity),
    expiry_date: r.expiry_date,
    available_from: null,
    source: "pilot import",
  };
});
const daily = new Map();
for (const r of usage) {
  known("usage.csv", r);
  const u = num(r.units);
  if (!(u >= 0)) {
    err("usage.csv", r._row, "units must be a number");
    continue;
  }
  const add = (day, n) => {
    const k = `${r.facility_id}|${r.medicine_id}|${day}`;
    daily.set(k, (daily.get(k) ?? 0) + n);
  };
  if (isDate(r.date)) add(r.date, u);
  else if (/^\d{4}-\d{2}$/.test(r.date)) {
    const [y, m] = r.date.split("-").map(Number),
      n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const base = Math.floor(u / n),
      extra = Math.round(u) - base * n; // whole units, nothing lost
    for (let d = 1; d <= n; d++) add(`${r.date}-${String(d).padStart(2, "0")}`, base + (d <= extra ? 1 : 0));
  } else err("usage.csv", r._row, "date must be YYYY-MM-DD (daily) or YYYY-MM (monthly total)");
}
const usageRows = [...daily].map(([k, v]) => {
  const [facility_id, medicine_id, day] = k.split("|");
  return { facility_id, medicine_id, day, units: Math.round(v) };
});
const daysSorted = [...new Set(usageRows.map((r) => r.day))].sort();

console.log(
  `Facilities ${facilities.length} · medicines ${medicines.length} · batches ${batches.length} · usage days ${daysSorted.length}${daysSorted.length ? ` (${daysSorted[0]} → ${daysSorted.at(-1)})` : ""}`,
);
if (daysSorted.length && daysSorted.length < 60)
  console.log("Note: under 60 days of usage. Forecasts work but are less reliable; 6 months or more is best.");
if (errors.length) {
  console.log(`\n${errors.length} problem(s) to fix:\n  ` + errors.slice(0, 40).join("\n  "));
  process.exit(1);
}
console.log("All files look right.");
if (!apply) {
  console.log("Nothing written. Run with --apply to load it (run npm run backup first).");
  process.exit(0);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Needs Supabase keys in .env.local");
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (await rl.question("This replaces ALL stock and usage in the live database. Type IMPORT to continue: ")) === "IMPORT";
rl.close();
if (!ok) {
  console.log("Cancelled.");
  process.exit(0);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const run = async (label, p) => {
  const { error } = await p;
  if (error) {
    console.error(`${label}: ${error.message}`);
    process.exit(1);
  }
};
await run("facilities", db.from("facilities").upsert(facilities));
await run("medicines", db.from("medicines").upsert(medicines));
await run("clear stock", db.from("batches").delete().neq("batch_id", ""));
await run("clear usage", db.from("daily_usage").delete().neq("facility_id", ""));
for (let i = 0; i < batches.length; i += 500) await run("stock", db.from("batches").insert(batches.slice(i, i + 500)));
for (let i = 0; i < usageRows.length; i += 1000) await run("usage", db.from("daily_usage").insert(usageRows.slice(i, i + 1000)));
const last = daysSorted.at(-1),
  today = new Date(Date.parse(last) + 86400000).toISOString().slice(0, 10);
const { data: meta } = await db.from("network_meta").select("version").eq("id", 1).single();
await run(
  "network clock",
  db
    .from("network_meta")
    .update({ today, history_days: daysSorted.length, version: Number(meta?.version ?? 0) + 1 })
    .eq("id", 1),
);
console.log(`Imported. The app now shows the pilot data as of ${today}. Open dashboards will update within ~20 seconds.`);
