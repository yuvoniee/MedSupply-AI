/**
 * Alert text for SMS, in English and Hindi. Medicine and facility names stay
 * as written in the catalogue (that is how they appear on stock cards).
 * Kept short: Hindi uses Unicode SMS, which allows 70 characters per part.
 */
export type Lang = "en" | "hi";

export type AlertPayload =
  | {
      type: "stockout";
      medicine: string;
      facility: string;
      days: number;
      chance7: number;
      action: { kind: "transfer"; id: string; qty: number; from: string } | { kind: "order"; qty: number } | { kind: "escalate" };
    }
  | { type: "outbreak"; medicine: string; facilities: string[]; growthPct: number };

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function alertText(p: AlertPayload, lang: Lang): string {
  if (p.type === "stockout") {
    if (lang === "hi") {
      const act =
        p.action.kind === "transfer"
          ? `${p.action.from} से ${p.action.qty} यूनिट (${p.action.id})।`
          : p.action.kind === "order"
            ? `आज ${p.action.qty} यूनिट मँगाएँ।`
            : "पास में स्टॉक नहीं, ज़िला भंडार को बताएँ।";
      return `MedSupply: ${p.facility} में ${p.medicine} ~${p.days} दिन में खत्म (${pct(p.chance7)} संभावना)। ${act} ऐप में स्वीकृत करें।`;
    }
    const act =
      p.action.kind === "transfer"
        ? `Transfer ${p.action.id}: ${p.action.qty} units from ${p.action.from} proposed.`
        : p.action.kind === "order"
          ? `Order ${p.action.qty} units today.`
          : "No surplus nearby, escalate to the district store.";
    return `MedSupply ALERT: ${p.medicine} at ${p.facility} will run out in ~${p.days} days (${pct(p.chance7)} chance within 7 days). ${act} Open the app to approve.`;
  }
  const where = p.facilities.join(", ");
  return lang === "hi"
    ? `MedSupply पूर्व चेतावनी: ${where} में ${p.medicine} की खपत ${p.growthPct}% बढ़ी है। संभावित प्रकोप, स्टॉक और मरीज़ों की जाँच करें।`
    : `MedSupply EARLY WARNING: ${p.medicine} use is up ${p.growthPct}% at ${where}. Possible outbreak: check stock and patient load.`;
}

/** Number of SMS parts the provider will bill for this text. */
export function smsParts(text: string): number {
  const unicode = /[^\x00-\x7F£¥èéùìòÇØøÅå]/.test(text);
  const single = unicode ? 70 : 160,
    multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
}

/** E.164 check for numbers like +919876543210. */
export const validPhone = (s: string) => /^\+[1-9]\d{7,14}$/.test(s.replace(/[\s-]/g, ""));

/**
 * The server only sends alerts built from real catalogue names and sane numbers,
 * so a signed-in user cannot use the SMS route to text arbitrary words to staff.
 */
export function validPayload(p: AlertPayload, medicines: Set<string>, facilities: Set<string>): boolean {
  const n = (x: unknown, max: number) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= max;
  if (!p || !medicines.has(p.medicine)) return false;
  if (p.type === "outbreak")
    return (
      Array.isArray(p.facilities) &&
      p.facilities.length > 0 &&
      p.facilities.length <= 20 &&
      p.facilities.every((f) => facilities.has(f)) &&
      n(p.growthPct, 10_000)
    );
  if (p.type !== "stockout" || !facilities.has(p.facility) || !n(p.days, 365) || !n(p.chance7, 1)) return false;
  const a = p.action;
  if (a?.kind === "transfer") return /^[A-Z]{1,3}\d{1,5}$/.test(a.id) && n(a.qty, 1_000_000) && facilities.has(a.from);
  if (a?.kind === "order") return n(a.qty, 1_000_000);
  return a?.kind === "escalate";
}

/** One alert as shown on the phone preview, with its delivery status in live mode. */
export interface Sms {
  id: string;
  at: string;
  to: string;
  facilityId: string | null;
  payload: AlertPayload;
  delivery?: string;
}
