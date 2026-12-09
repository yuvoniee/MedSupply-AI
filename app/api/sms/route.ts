import { createClient } from "@supabase/supabase-js";
import { guard } from "@/lib/cloud/server.ts";
import { alertText, smsParts, validPayload, type AlertPayload, type Lang } from "@/lib/sms.ts";

export const runtime = "nodejs";

/**
 * Send one alert by SMS to everyone who should get it, in their language.
 * • Only signed-in, approved users can trigger it (guard).
 * • claim_alert() lets exactly one caller send a given alert, so several open
 *   dashboards never send duplicates.
 * • Recipients' phone numbers are read with the server-only key and never sent to a browser.
 * • Provider: Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM). If TWILIO_FROM
 *   starts with "whatsapp:" the same alerts go by WhatsApp (e.g. the Twilio sandbox).
 */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const sid = process.env.TWILIO_ACCOUNT_SID,
    token = process.env.TWILIO_AUTH_TOKEN,
    from = process.env.TWILIO_FROM;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) return Response.json({ status: "not-configured", reason: "Supabase is not configured" }, { status: 503 });
  if (!sid || !token || !from)
    return Response.json(
      { status: "not-configured", reason: "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM to send real SMS" },
      { status: 503 },
    );

  const { key, facilityId, payload } = (await req.json()) as { key: string; facilityId: string | null; payload: AlertPayload };
  if (typeof key !== "string" || key.length > 120 || !payload)
    return Response.json({ error: "key and payload are required" }, { status: 400 });

  const userToken = req.headers.get("authorization")!.replace(/^Bearer /i, "");
  const asUser = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${userToken}` } },
    auth: { persistSession: false },
  });
  const [meds, facs] = await Promise.all([asUser.from("medicines").select("id, name"), asUser.from("facilities").select("id, name")]);
  const medNames = new Set((meds.data ?? []).map((m: { name: string }) => m.name)),
    facNames = new Set((facs.data ?? []).map((f: { name: string }) => f.name));
  if (facilityId !== null && !(facs.data ?? []).some((f: { id: string }) => f.id === facilityId))
    return Response.json({ error: "Unknown facility" }, { status: 400 });
  if (!validPayload(payload, medNames, facNames)) return Response.json({ error: "Alert does not match the catalogue" }, { status: 400 });
  const { data: claimed, error: claimErr } = await asUser.rpc("claim_alert", { p_key: key });
  if (claimErr) return Response.json({ error: claimErr.message }, { status: 500 });
  if (!claimed) return Response.json({ status: "already-sent" });

  const server = createClient(url, service, { auth: { persistSession: false } });
  const { data: people, error } = await server.rpc("alert_recipients", { p_facility: facilityId });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const results: { to: string; lang: Lang; ok: boolean; parts: number; error?: string }[] = [];
  for (const p of (people ?? []) as { name: string; phone: string; lang: Lang }[]) {
    const body = alertText(payload, p.lang);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: from.startsWith("whatsapp:") ? `whatsapp:${p.phone}` : p.phone, From: from, Body: body }),
    }).catch((e: Error) => ({ ok: false, json: async () => ({ message: e.message }) }) as Response);
    const j = (await res.json().catch(() => ({}))) as { message?: string };
    results.push({
      to: p.phone.replace(/\d(?=\d{3})/g, "•"),
      lang: p.lang,
      ok: res.ok,
      parts: smsParts(body),
      ...(res.ok ? {} : { error: j.message }),
    });
  }
  const sent = results.filter((r) => r.ok).length;
  await asUser.rpc("finish_alert", {
    p_key: key,
    p_status: results.length === 0 ? "no-recipients" : sent === results.length ? "sent" : sent ? "partial" : "failed",
    p_recipients: sent,
    p_details: { results },
  });
  return Response.json({ status: results.length ? "sent" : "no-recipients", sent, results });
}
