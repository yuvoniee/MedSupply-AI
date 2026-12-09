// API route checks with no keys configured: health reports honestly, and every write route refuses anonymous callers.
import { GET as health } from "../app/api/health/route.ts";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` (${detail})`}`);
  if (!ok) failed++;
}

delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
delete process.env.GEMINI_API_KEY;

const res = await health();
const body = (await res.json()) as { status: string; database: string; features: { ai: boolean; sms: boolean } };
check("health answers 200 with no configuration", res.status === 200, String(res.status));
check("health reports the database as not configured", body.database === "not-configured", body.database);
check("health reports AI and SMS as off", !body.features.ai && !body.features.sms);
check("health never leaks a secret", !/key|secret|token/i.test(JSON.stringify(body).replace(/"features"|"ai"|"sms"/g, "")));

// The write routes run against a started server (API_URL, e.g. http://localhost:3000); skipped when none is given.
const base = process.env.API_URL;
if (!base) console.log("SKIP  anonymous-POST checks (set API_URL to a running server)");
else {
  for (const r of ["agent", "explain", "scan", "sms", "log"]) {
    const out = await fetch(`${base}/api/${r}`, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
    check(`/api/${r} refuses an anonymous POST`, out.status >= 400 && out.status < 500, String(out.status));
  }
}

if (failed) process.exit(1);
console.log("\nall API checks passed");
