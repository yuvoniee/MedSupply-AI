"use client";
import { useState } from "react";
import { alertText, smsParts, validPhone, type Lang, type Sms } from "@/lib/sms.ts";
import { supabase, type Profile } from "@/lib/cloud/client.ts";

/**
 * The alerts as staff receive them by SMS, in English or Hindi. In live mode
 * each alert is also sent as a real SMS (see /api/sms) and its delivery status
 * shows under it; each person sets their own phone number and language here.
 */
export default function SmsPhone({ messages, onClose, me }: { messages: Sms[]; onClose: () => void; me?: Profile }) {
  const [lang, setLang] = useState<Lang>(me?.sms_lang ?? "en");
  const [myPhone, setMyPhone] = useState<string | null>(me?.phone ?? null); // what this person has saved
  const [settings, setSettings] = useState(false);
  return (
    <div className="fixed bottom-4 right-4 z-30 w-[320px] rounded-[2rem] border-[6px] border-slate-900 bg-slate-900 shadow-2xl">
      <div className="flex items-center justify-between rounded-t-[1.6rem] bg-slate-100 px-4 py-2">
        <div>
          <div className="text-xs font-semibold">MedSupply Alerts</div>
          <div className="text-[10px] text-slate-500">{me ? "Real SMS to staff with a phone number" : "SMS preview (demo mode)"}</div>
        </div>
        <div className="flex items-center gap-1">
          <div className="flex overflow-hidden rounded-full border border-slate-300 text-[10px] font-medium">
            {(["en", "hi"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                className={`px-2 py-0.5 ${lang === l ? "bg-slate-900 text-white" : "text-slate-600"}`}
              >
                {l === "en" ? "EN" : "हिं"}
              </button>
            ))}
          </div>
          {me && (
            <button
              onClick={() => setSettings((s) => !s)}
              title="My SMS settings"
              className="px-1 text-sm text-slate-500 hover:text-slate-900"
            >
              ⚙
            </button>
          )}
          <button onClick={onClose} aria-label="Close" className="text-lg leading-none text-slate-400 hover:text-slate-700">
            ×
          </button>
        </div>
      </div>
      <div className="h-[400px] space-y-2 overflow-y-auto rounded-b-[1.6rem] bg-white p-3">
        {settings && me && (
          <MyAlerts
            savedPhone={myPhone}
            lang={lang}
            onSaved={(l, p) => {
              setLang(l);
              setMyPhone(p);
              setSettings(false);
            }}
          />
        )}
        {!messages.length && !settings && <p className="pt-10 text-center text-xs text-slate-400">No alerts yet</p>}
        {messages.map((m) => {
          const text = alertText(m.payload, lang);
          const parts = smsParts(text);
          return (
            <div key={m.id}>
              <div className="mb-0.5 text-[10px] text-slate-400">
                {m.to} · {m.at} · {parts} SMS part{parts > 1 ? "s" : ""}
              </div>
              <div className="rounded-2xl rounded-tl-sm bg-slate-100 px-3 py-2 text-[12px] leading-snug text-slate-800">{text}</div>
              {m.delivery && (
                <div className={`mt-0.5 text-[10px] ${m.delivery.startsWith("✓") ? "text-emerald-600" : "text-slate-400"}`}>
                  {m.delivery}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MyAlerts({
  savedPhone,
  lang,
  onSaved,
}: {
  savedPhone: string | null;
  lang: Lang;
  onSaved: (l: Lang, phone: string | null) => void;
}) {
  const [phone, setPhone] = useState(savedPhone ?? "");
  const [l, setL] = useState<Lang>(lang);
  const [msg, setMsg] = useState<string | null>(null);
  async function save() {
    const p = phone.replace(/[\s-]/g, "");
    if (p && !validPhone(p)) {
      setMsg("Use the international format, e.g. +919876543210");
      return;
    }
    const { error } = await supabase!.rpc("set_my_alerts", { p_phone: p || null, p_lang: l });
    if (error)
      setMsg(
        /function|schema cache/i.test(error.message)
          ? "SMS settings need the latest database update: re-run supabase/schema.sql."
          : error.message,
      );
    else onSaved(l, p || null);
  }
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs">
      <div className="font-semibold">My SMS alerts</div>
      <input
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="+91 98765 43210"
        inputMode="tel"
        className="w-full rounded-lg border border-slate-300 px-2 py-1.5"
      />
      <select value={l} onChange={(e) => setL(e.target.value as Lang)} className="w-full rounded-lg border border-slate-300 px-2 py-1.5">
        <option value="en">English</option>
        <option value="hi">हिन्दी (Hindi)</option>
      </select>
      {msg && <p className="text-red-600">{msg}</p>}
      <button onClick={save} className="w-full rounded-lg bg-blue-600 py-1.5 font-medium text-white">
        Save
      </button>
      <p className="text-[10px] text-slate-500">
        Pharmacists get stock alerts for their facility; managers get every alert, including outbreak warnings. Leave blank to stop SMS.
      </p>
    </div>
  );
}
