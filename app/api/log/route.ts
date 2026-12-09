import { createClient } from "@supabase/supabase-js";
import { guard } from "@/lib/cloud/server.ts";

export const runtime = "nodejs";

/** Receives browser errors (see components/ErrorReporter.tsx) and stores them in client_errors. */
export async function POST(req: Request) {
  const denied = await guard(req, { maxBytes: 8_000 });
  const body = (await req.json().catch(() => null)) as { message?: string; detail?: Record<string, unknown> } | null;
  const message = String(body?.message ?? "").slice(0, 500);
  if (!message) return Response.json({ ok: false }, { status: 400 });
  console.error("[client-error]", message, JSON.stringify(body?.detail ?? {}).slice(0, 2000)); // always visible in server logs
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (denied || !url || !service) return Response.json({ ok: true, stored: false });
  const token = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  const db = createClient(url, service, { auth: { persistSession: false } });
  const user = token ? (await db.auth.getUser(token)).data.user : null;
  const { error } = await db.from("client_errors").insert({ user_id: user?.id ?? null, message, detail: body?.detail ?? null });
  return Response.json({ ok: true, stored: !error });
}
