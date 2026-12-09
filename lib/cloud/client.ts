/**
 * Browser Supabase client. If the two public env vars are missing, `supabase`
 * is null and the app runs in offline demo mode (state kept in this browser).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** "Try the demo" on the sign-in screen: this browser runs the offline demo even though the cloud is configured. */
const DEMO_KEY = "medsupply-demo";
const readDemo = () => {
  try {
    return typeof window !== "undefined" && localStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return false;
  }
};
export const cloudConfigured = !!(url && key);
export const demoMode = cloudConfigured && readDemo();
export function enterDemo() {
  try {
    localStorage.setItem(DEMO_KEY, "1");
  } catch {}
  location.reload();
}
export function exitDemo() {
  try {
    localStorage.removeItem(DEMO_KEY);
  } catch {}
  location.reload();
}

export const supabase: SupabaseClient | null =
  url && key && !demoMode ? createClient(url, key, { global: { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) } }) : null; // resolve fetch per call (lets the app detect and survive going offline)
export const cloudEnabled = !!supabase;

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: "manager" | "pharmacist";
  facility_id: string | null;
  approved: boolean;
  phone?: string | null;
  sms_lang?: "en" | "hi";
  /** true for a self-service account: a private copy of the network that only its owner sees */
  sandbox?: boolean;
  workspace_id?: string;
}

/** Authorization header for our own API routes (they require a signed-in user in cloud mode). */
export async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}
