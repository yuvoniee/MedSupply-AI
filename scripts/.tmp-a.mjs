import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
console.log((await db.from("audit_log").select("id, actor, kind, message, version").order("id", { ascending: false }).limit(3)).data);
console.log("B0089 now:", (await db.from("batches").select("quantity").eq("batch_id", "B0089").single()).data);
