/**
 * Server-side guard for the AI routes. In cloud mode only signed-in, approved
 * users may call Gemini, so the API key cannot be drained by strangers.
 * Also a simple per-user rate limit (per server instance).
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const hits = new Map<string, number[]>();
const LIMIT = 30; // requests per minute per user

export async function guard(req: Request): Promise<Response | null> {
  if (!url || !key) return null; // offline demo mode: no accounts
  const token = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  if (!token) return Response.json({ error: "Sign in to use the AI features." }, { status: 401 });
  const db = createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return Response.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
  const { data: ok } = await db.rpc("is_member");
  if (!ok) return Response.json({ error: "Your account is waiting for a manager's approval." }, { status: 403 });
  const now = Date.now();
  const recent = (hits.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= LIMIT) return Response.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });
  hits.set(user.id, [...recent, now]);
  return null;
}
