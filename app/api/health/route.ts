import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For uptime monitors (e.g. UptimeRobot, Better Stack): 200 when the app and
 * database are reachable, 503 otherwise. Reports which features are configured,
 * never the keys themselves.
 */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const t0 = Date.now();
  let database: "ok" | "down" | "not-configured" = "not-configured";
  if (url && anon) {
    const { error } = await createClient(url, anon, { auth: { persistSession: false } })
      .from("facilities")
      .select("id", { head: true, count: "exact" });
    database = error && !/permission|policy|JWT/i.test(error.message) ? "down" : "ok";
  }
  const body = {
    status: database === "down" ? "degraded" : "ok",
    database,
    latencyMs: Date.now() - t0,
    features: {
      ai: !!process.env.GEMINI_API_KEY,
      sms: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM),
    },
    time: new Date().toISOString(),
  };
  return Response.json(body, { status: database === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
