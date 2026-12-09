/**
 * Server-side guard for the AI routes. In cloud mode only signed-in, approved
 * users may call Gemini, so the API key cannot be drained by strangers.
 * Per-user limits (30/minute, 300/day) are counted in Supabase, so they hold across
 * every server instance; the in-memory limits are a first, cheap line of defence.
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const hits = new Map<string, number[]>();
const LIMIT = 30; // requests per minute per user

const ipHits = new Map<string, number[]>();
const IP_LIMIT = 60; // requests per minute per network address, in every mode

function tooMany(map: Map<string, number[]>, id: string, limit: number) {
  const now = Date.now();
  const recent = (map.get(id) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= limit) return true;
  map.set(id, [...recent, now]);
  if (map.size > 5000) map.clear(); // bound memory
  return false;
}

/**
 * maxBytes: reject bodies larger than this before reading them (default 64 KB;
 * the scan route allows photos up to 6 MB).
 */
export async function guard(req: Request, { maxBytes = 64_000 }: { maxBytes?: number } = {}): Promise<Response | null> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) return Response.json({ error: "Request too large." }, { status: 413 });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  if (tooMany(ipHits, ip, IP_LIMIT)) return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  if (!url || !key) return null; // offline demo mode: no accounts (address limit above still applies)
  const token = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  if (!token) return Response.json({ error: "Sign in to use the AI features." }, { status: 401 });
  const db = createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const {
    data: { user },
  } = await db.auth.getUser(token);
  if (!user) return Response.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
  const { data: ok } = await db.rpc("is_member");
  if (!ok) return Response.json({ error: "Your account is waiting for a manager's approval." }, { status: 403 });
  const { data: allowed, error } = await db.rpc("take_rate");
  if (!error && allowed === false)
    return Response.json({ error: "You've reached the AI limit for now (30 a minute, 300 a day). Try again later." }, { status: 429 });
  if (tooMany(hits, user.id, LIMIT)) return Response.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });
  return null;
}
