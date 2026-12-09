/**
 * Load the simulated network into Supabase (replaces existing network data).
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.
 * Run after supabase/schema.sql:  npm run seed:cloud
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import type { Dataset } from "../lib/types.ts";
import { batchRow, facilityRow, medicineRow, usageRows } from "../lib/cloud/mapping.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local first.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const ds = JSON.parse(readFileSync(new URL("../data/dataset.json", import.meta.url), "utf8")) as Dataset;

async function must<T>(label: string, p: PromiseLike<{ error: { message: string } | null; data?: T }>) {
  const { error } = await p;
  if (error) {
    console.error(`${label}: ${error.message}`);
    process.exit(1);
  }
}

const MAIN = "00000000-0000-0000-0000-000000000001",
  TEMPLATE = "00000000-0000-0000-0000-000000000002";
await must("facilities", db.from("facilities").upsert(ds.facilities.map(facilityRow)));
await must("medicines", db.from("medicines").upsert(ds.medicines.map(medicineRow)));
const usage = usageRows(ds);
// the main network and the pristine template that new sandboxes are copied from
for (const ws of [MAIN, TEMPLATE]) {
  await must("clear usage", db.from("daily_usage").delete().eq("workspace_id", ws));
  await must("clear batches", db.from("batches").delete().eq("workspace_id", ws));
  await must("batches", db.from("batches").insert(ds.batches.map((b) => ({ ...batchRow(b), workspace_id: ws }))));
  for (let i = 0; i < usage.length; i += 1000)
    await must("usage", db.from("daily_usage").insert(usage.slice(i, i + 1000).map((u) => ({ ...u, workspace_id: ws }))));
  const { data: meta } = await db.from("network_meta").select("version").eq("workspace_id", ws).maybeSingle();
  await must(
    "meta",
    db.from("network_meta").upsert(
      {
        workspace_id: ws,
        id: 1,
        today: ds.today,
        history_days: ds.historyDays,
        version: (meta?.version ?? 0) + 1,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id" },
    ),
  );
  await must(
    "audit",
    db.from("audit_log").insert({
      workspace_id: ws,
      actor: "seed script",
      kind: "reset",
      message: `Network loaded: ${ds.facilities.length} facilities, ${ds.medicines.length} medicines, ${ds.batches.length} batches, ${usage.length} usage rows`,
      facility_ids: [],
    }),
  );
}
console.log(
  `Seeded ${ds.facilities.length} facilities, ${ds.medicines.length} medicines, ${ds.batches.length} batches, ${usage.length} usage rows (main network and sandbox template). Today = ${ds.today}.`,
);
