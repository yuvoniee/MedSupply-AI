/**
 * Deletes self-service sandbox accounts (and their data) older than N days, to stay inside the free database size.
 *   npm run purge:sandboxes -- 14          (default 14 days)
 * Real accounts (the main network) are never touched. Needs SUPABASE_SERVICE_ROLE_KEY in .env.local.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const days = Number(process.argv[2] ?? 14);
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
const { data, error } = await db.from("workspaces").select("id, owner").eq("kind", "sandbox").lt("created_at", cutoff);
if (error) {
  console.error(error.message);
  process.exit(1);
}
let n = 0;
for (const w of data) {
  const r = await db.auth.admin.deleteUser(w.owner);
  if (r.error) console.error(r.error.message);
  else n++;
} // cascades to the profile, workspace and all its data
console.log(`Removed ${n} sandbox${n === 1 ? "" : "es"} older than ${days} days.`);
