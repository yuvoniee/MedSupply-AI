/**
 * Checks the SMS setup and sends ONE test alert to the number you give.
 *   npm run sms:test -- +919876543210        (English)
 *   npm run sms:test -- +919876543210 hi     (Hindi)
 * Without a number it only checks the setup and sends nothing.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const [to, lang = "en"] = process.argv.slice(2);
const env = (k) => !!process.env[k];
const line = (ok, msg) => console.log(`${ok ? "✓" : "✗"} ${msg}`);
let ready = true;
const need = (ok, msg) => {
  line(ok, msg);
  if (!ok) ready = false;
};

need(
  env("TWILIO_ACCOUNT_SID") && /^AC[0-9a-f]{32}$/i.test(process.env.TWILIO_ACCOUNT_SID),
  "TWILIO_ACCOUNT_SID set (starts with AC, 34 characters)",
);
need(env("TWILIO_AUTH_TOKEN") && process.env.TWILIO_AUTH_TOKEN.length >= 32, "TWILIO_AUTH_TOKEN set");
need(
  env("TWILIO_FROM") && /^(whatsapp:)?\+\d{8,15}$/.test(process.env.TWILIO_FROM),
  "TWILIO_FROM set (your Twilio number, or whatsapp:+14155238886 for the WhatsApp sandbox)",
);
const wa = (n) => (process.env.TWILIO_FROM?.startsWith("whatsapp:") ? `whatsapp:${n}` : n);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (url && key) {
  const { error } = await createClient(url, key, { auth: { persistSession: false } }).rpc("alert_recipients", { p_facility: null });
  need(
    !error,
    error ? "Database SMS functions missing: re-run supabase/schema.sql in the Supabase SQL Editor" : "Database SMS functions installed",
  );
} else need(false, "Supabase keys in .env.local");

if (!to) {
  console.log(
    ready
      ? "\nSetup looks right. Add a number to send a test: npm run sms:test -- +91XXXXXXXXXX"
      : "\nFix the ✗ items above, then run again.",
  );
  process.exit(ready ? 0 : 1);
}
if (!ready) process.exit(1);
if (!/^\+[1-9]\d{7,14}$/.test(to)) {
  console.error("Number must be in international format, e.g. +919876543210");
  process.exit(1);
}

const { alertText } = await import("../lib/sms.ts");
const body = alertText(
  {
    type: "stockout",
    medicine: "Insulin Glargine 100IU/ml",
    facility: "Hilltop Rural Clinic",
    days: 3,
    chance7: 0.94,
    action: { kind: "transfer", id: "T001", qty: 73, from: "Riverside District Hospital" },
  },
  lang === "hi" ? "hi" : "en",
);
const sid = process.env.TWILIO_ACCOUNT_SID,
  token = process.env.TWILIO_AUTH_TOKEN;
const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
  method: "POST",
  headers: {
    Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
    "Content-Type": "application/x-www-form-urlencoded",
  },
  body: new URLSearchParams({ To: wa(to), From: process.env.TWILIO_FROM, Body: "[TEST] " + body }),
});
const j = await res.json().catch(() => ({}));
if (res.ok) console.log(`\n✓ Sent (${j.status}). Check the phone ending ${to.slice(-3)}.`);
else
  console.log(
    `\n✗ Twilio refused: ${j.message ?? res.status}${j.code === 21608 ? "\n  Trial accounts can only text numbers you verified in the Twilio console." : ""}${[63015, 63016, 63007].includes(j.code) ? "\n  WhatsApp sandbox: send the join code from this phone's WhatsApp to the sandbox number first." : ""}`,
  );
