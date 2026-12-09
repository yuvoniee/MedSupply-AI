"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useHydrated } from "@/lib/useHydrated.ts";
import type { Session } from "@supabase/supabase-js";
import { cloudConfigured, demoMode, enterDemo, exitDemo, supabase, type Profile } from "@/lib/cloud/client.ts";
import { PlayCircle } from "lucide-react";

export interface CloudUser {
  profile: Profile;
  signOut: () => void;
}

/**
 * Cloud mode: sign in / sign up, then wait for a manager's approval.
 * Offline demo mode (no Supabase configured): renders the app straight away.
 */
export default function AuthGate({ children }: { children: (user: CloudUser | null) => ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const mounted = useHydrated(); // the demo choice lives in this browser: match the server's first render

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!supabase || !userId) return;
    let stop = false,
      ready = false;
    const load = async () => {
      const KEY = `medsupply-profile-${userId}`;
      const { data, error } = await supabase!.from("profiles").select("*").eq("id", userId).maybeSingle();
      let p = data as Profile | null;
      if (p) localStorage.setItem(KEY, JSON.stringify(p));
      else if (error) {
        try {
          p = JSON.parse(localStorage.getItem(KEY) ?? "null");
        } catch {
          p = null;
        }
      } // offline: last known profile
      ready = !!p?.approved && (p.role === "manager" || !!p.facility_id);
      // keep the same object when nothing changed, so the data load is not restarted
      if (!stop) setProfile((prev) => (JSON.stringify(prev) === JSON.stringify(p) ? prev : p));
    };
    void load();
    const t = setInterval(() => {
      if (!ready) void load();
    }, 5000); // notice approval without a reload
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [userId]);

  // With no database configured the dashboard is rendered on the server too; otherwise the sign-in state lives in this browser.
  if (!cloudConfigured) return <>{children(null)}</>;
  if (!mounted) return <Splash text="Connecting…" />;
  if (!supabase)
    return (
      <>
        {demoMode && <DemoBar />}
        {children(null)}
      </>
    );
  if (session === undefined) return <Splash text="Connecting…" />;
  if (!session) return <SignIn />;
  const me = session && profile?.id === session.user.id ? profile : null; // ignore a profile left over from a previous sign-in
  if (!me) return <Splash text="Loading your profile…" />;
  const signOut = () => void supabase!.auth.signOut();
  if (!me.approved)
    return (
      <Card title="Waiting for approval">
        <p className="text-sm text-slate-600">
          Signed in as <b>{me.email}</b>. A district manager needs to approve your account and assign you to a facility. This page updates
          by itself once they do.
        </p>
        <button onClick={signOut} className="mt-4 w-full rounded-lg border border-slate-300 py-2 text-sm hover:bg-slate-50">
          Sign out
        </button>
      </Card>
    );
  if (me.role === "pharmacist" && !me.facility_id)
    return (
      <Card title="No facility assigned">
        <p className="text-sm text-slate-600">
          Your account is approved but not linked to a facility yet. Ask your district manager to assign one.
        </p>
        <button onClick={signOut} className="mt-4 w-full rounded-lg border border-slate-300 py-2 text-sm hover:bg-slate-50">
          Sign out
        </button>
      </Card>
    );
  return (
    <>
      {me.sandbox && <SandboxBar />}
      {children({ profile: me, signOut })}
    </>
  );
}

function SandboxBar() {
  return (
    <div className="bg-blue-600 px-4 py-1.5 text-center text-sm text-white">
      Your private sandbox: you manage your own copy of the network, and nothing you do here affects anyone else.
    </div>
  );
}

function DemoBar() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-blue-600 px-4 py-1.5 text-center text-sm text-white">
      <span>Demo mode: a simulated network, saved only in this browser.</span>
      <button onClick={exitDemo} className="-my-1 px-2 py-2 font-medium underline underline-offset-2 hover:no-underline">
        Sign in instead
      </button>
    </div>
  );
}

/** Shown while the browser starts up. It is part of the server-rendered page, so there is something real to see straight away. */
/** The same node in the loading screen and the sign-in card, so the browser keeps it instead of repainting it. */
function Tagline() {
  return (
    <p className="mb-3 text-base leading-relaxed text-slate-600">
      Forecasts demand at every clinic, flags the medicines about to run out, and proposes transfers and orders a district manager can
      approve in one click.
    </p>
  );
}

function Splash({ text }: { text: string }) {
  return (
    <Card title="Stop medicine stock-outs before they happen">
      <Tagline />
      <p className="text-xs text-slate-500" role="status">
        {text}
      </p>
    </Card>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center bg-slate-50 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 font-bold text-white">℞</span>
          <span className="font-semibold">MedSupply AI</span>
        </div>
        <h1 className="mb-2 text-lg font-semibold">{title}</h1>
        {children}
      </div>
    </div>
  );
}

function SignIn() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState("");
  const [busy, setBusy] = useState(false),
    [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r =
      mode === "in"
        ? await supabase!.auth.signInWithPassword({ email, password })
        : await supabase!.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (r.error) setMsg({ ok: false, text: r.error.message });
    else if (mode === "up" && !r.data.session) setMsg({ ok: true, text: "Check your email to confirm your address, then sign in." });
  }

  return (
    <Card title={mode === "in" ? "Sign in" : "Create an account"}>
      <Tagline />
      <form onSubmit={submit} className="space-y-3">
        {mode === "up" && (
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
          />
        )}
        <input
          required
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Work email"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
        />
        <input
          required
          type="password"
          minLength={8}
          autoComplete={mode === "in" ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password (8+ characters)"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
        />
        {msg && (
          <p className={`rounded-lg p-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p>
        )}
        <button
          disabled={busy}
          className="w-full rounded-lg bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-slate-500">
        {mode === "in" ? "New here? " : "Already have an account? "}
        <button
          onClick={() => {
            setMode(mode === "in" ? "up" : "in");
            setMsg(null);
          }}
          className="text-blue-700 hover:underline"
        >
          {mode === "in" ? "Create an account" : "Sign in"}
        </button>
      </p>
      <div className="mt-5 border-t border-slate-200 pt-4">
        <button
          onClick={enterDemo}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <PlayCircle size={16} /> Try the demo, no account needed
        </button>
        <p className="mt-2 text-center text-xs text-slate-500">
          Opens the full dashboard on a simulated 6-clinic network. Nothing is saved online.
        </p>
      </div>
      {mode === "up" && (
        <p className="mt-2 text-center text-xs text-slate-400">
          Every account gets its own private copy of the network and is its manager. Nothing you change is visible to anyone else.
        </p>
      )}
    </Card>
  );
}
