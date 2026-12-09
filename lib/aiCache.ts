/**
 * Demo-safe AI calls. Every successful Gemini response is saved in the
 * browser, keyed by the exact request. If Gemini later fails (rate limit,
 * no Wi-Fi), the same request is answered from the saved copy, so a
 * rehearsed demo keeps working. Rehearse once on the demo machine to fill it.
 */
import { authHeader } from "./cloud/client.ts";

const KEY = "medsupply-ai-cache-v1";
const MAX_ENTRIES = 80;

function hash(s: string) {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type Store = Record<string, { at: number; data: unknown }>;
const read = (): Store => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};
function write(k: string, data: unknown) {
  const s = read();
  s[k] = { at: Date.now(), data };
  const keys = Object.keys(s).sort((a, b) => s[a].at - s[b].at);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete s[old];
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full: skip caching */
  }
}

/**
 * POST JSON to an AI route. `isGood` decides whether a response is a real
 * AI answer worth saving (e.g. not the offline template).
 */
export async function aiPost<T>(
  url: string,
  body: unknown,
  isGood: (d: T) => boolean = () => true,
): Promise<{ ok: boolean; data: T; fromCache: boolean }> {
  const payload = JSON.stringify(body);
  const k = `${url}:${hash(payload)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: payload,
    });
    const data = (await res.json()) as T;
    if (res.ok && isGood(data)) {
      write(k, data);
      return { ok: true, data, fromCache: false };
    }
    const saved = read()[k];
    if (saved) return { ok: true, data: saved.data as T, fromCache: true };
    return { ok: res.ok, data, fromCache: false };
  } catch (e) {
    const saved = read()[k];
    if (saved) return { ok: true, data: saved.data as T, fromCache: true };
    throw e;
  }
}

export function aiCacheSize() {
  return typeof localStorage === "undefined" ? 0 : Object.keys(read()).length;
}
