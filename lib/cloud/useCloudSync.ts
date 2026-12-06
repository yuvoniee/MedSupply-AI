"use client";
/**
 * Keeps the dashboard's Dataset in step with Supabase.
 *  • Load: reference data, batches, usage history → Dataset.
 *  • Local change: diff against the last synced state and send one atomic,
 *    audited commit_change() call (debounced, so a whole delivery run is one commit).
 *  • Remote change: Realtime tells us network_meta.version moved; pull the delta.
 *  • Conflict: if someone else committed first, our write is rejected
 *    (optimistic locking) and we reload their data instead of overwriting it.
 *  • Presence: who else is online right now.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Dataset } from "../types.ts";
import { supabase, type Profile } from "./client.ts";
import { buildHistory, diff, toBatch, toFacility, toMedicine, type UsageRow } from "./mapping.ts";

export interface AuditEntry { id: number; at: string; actor: string | null; kind: string; message: string; facility_ids: string[] }
export interface OnlineUser { key: string; name: string; role: string; facility: string | null }
export type SyncState = "loading" | "synced" | "saving" | "offline" | "error";

async function all<T>(q: () => { range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

export function useCloudSync({ profile, ds, setDs, log }: {
  profile: Profile | null;
  ds: Dataset;
  setDs: (d: Dataset) => void;
  log: { kind: string; text: string }[];
}) {
  const enabled = !!supabase && !!profile;
  const [state, setState] = useState<SyncState>(enabled ? "loading" : "offline");
  const [notice, setNotice] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const base = useRef<Dataset | null>(null);
  const version = useRef(0);
  const inflight = useRef(false);
  const [tick, setTick] = useState(0);
  const [remoteRev, setRemoteRev] = useState(0); // bumps whenever data is replaced from the server
  const dsRef = useRef(ds);
  dsRef.current = ds;
  const logRef = useRef(log);
  logRef.current = log;
  const committedLog = useRef<object | undefined>(log[0]); // entries before this one are not yet in the audit log

  const auditMax = useRef(0);
  /** Fetch audit entries newer than the newest we have. Realtime only nudges this; it is not trusted to deliver every row. */
  const refreshAudit = useCallback(async () => {
    const { data } = await supabase!.from("audit_log").select("id, at, actor, kind, message, facility_ids").gt("id", auditMax.current).order("id", { ascending: false }).limit(200);
    if (!data?.length) return;
    auditMax.current = Math.max(auditMax.current, ...data.map((e) => e.id as number));
    setAudit((a) => { const seen = new Set(a.map((x) => x.id)); return [...(data as AuditEntry[]).filter((e) => !seen.has(e.id)), ...a].sort((x, y) => y.id - x.id).slice(0, 200); });
  }, []);

  const pull = useCallback(async (full = false) => {
    const db = supabase!;
    // an unsaved local change goes first; its commit will detect any conflict and reload then
    if (!full && base.current && dsRef.current !== base.current) return;
    const { data: meta, error } = await db.from("network_meta").select("today, history_days, version").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    if (!meta) throw new Error("The database has no network yet. Run: npm run seed:cloud");
    if (!full && base.current && meta.version === version.current) { setState((x) => (x === "offline" || x === "error" ? "synced" : x)); return; }
    const prev = base.current;
    const reuse = !full && prev && meta.today >= prev.today && meta.history_days >= prev.historyDays;
    const [facilities, medicines] = reuse ? [prev.facilities, prev.medicines] : await Promise.all([
      db.from("facilities").select("*").order("id").then((r) => (r.data ?? []).map(toFacility)),
      db.from("medicines").select("*").order("id").then((r) => (r.data ?? []).map(toMedicine)),
    ]);
    const batches = (await all(() => db.from("batches").select("*").order("batch_id"))).map(toBatch);
    let history: Dataset["history"];
    if (reuse && meta.today === prev.today) history = prev.history;
    else {
      const since = reuse ? prev.today : undefined;
      const rows = await all<UsageRow>(() => {
        const q = db.from("daily_usage").select("facility_id, medicine_id, day, units").order("day").order("facility_id").order("medicine_id");
        return since ? q.gte("day", since) : q;
      });
      if (reuse) {
        history = structuredClone(prev.history);
        const add = buildHistory(facilities, medicines, meta.today, meta.history_days - prev.historyDays, rows);
        for (const f of Object.keys(history)) for (const m of Object.keys(history[f])) history[f][m].push(...(add[f]?.[m] ?? []));
      } else history = buildHistory(facilities, medicines, meta.today, meta.history_days, rows);
    }
    const next: Dataset = { today: meta.today, historyDays: meta.history_days, facilities, medicines, batches, history };
    base.current = next; version.current = meta.version;
    setDs(next);
    setRemoteRev((n) => n + 1);
    setState("synced");
    void refreshAudit();
  }, [setDs, refreshAudit]);

  // initial load + realtime subscription + presence
  useEffect(() => {
    if (!enabled) return;
    const db = supabase!;
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      try {
        await pull(true);
      } catch (e) { if (!cancelled) { setState("error"); setNotice((e as Error).message); } return; }
      if (cancelled) return;
      // a channel left over from a previous mount (React dev runs effects twice) cannot take new listeners
      for (const old of db.getChannels().filter((c) => c.topic === "realtime:network")) await db.removeChannel(old);
      if (cancelled) return;
      ch = db.channel("network", { config: { presence: { key: profile!.id } } })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "network_meta" }, (p) => {
          if ((p.new as { version: number }).version > version.current && !inflight.current) void pull().catch(() => setState("error"));
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "audit_log" }, () => void refreshAudit())
        .on("presence", { event: "sync" }, () => {
          const s = ch!.presenceState<{ name: string; role: string; facility: string | null }>();
          setOnline(Object.entries(s).map(([key, v]) => ({ key, ...v[0] })));
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void ch!.track({ name: profile!.full_name ?? profile!.email, role: profile!.role, facility: profile!.facility_id });
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setState("offline");
        });
    })();
    const onFocus = () => void pull().catch(() => setState("offline")); // catch up after sleep / lost connection
    window.addEventListener("focus", onFocus);
    // safety net: realtime messages can be dropped, so check the version number every 20 s (one tiny query)
    const poll = setInterval(() => { if (!inflight.current && document.visibilityState === "visible") void pull().catch(() => setState("offline")); }, 20_000);
    return () => { cancelled = true; clearInterval(poll); window.removeEventListener("focus", onFocus); if (ch) void db.removeChannel(ch); };
  }, [enabled, profile, pull, refreshAudit]);

  // push local changes
  useEffect(() => {
    if (!enabled || !base.current || ds === base.current || inflight.current) return;
    const t = setTimeout(async () => {
      const from = base.current!;
      const sent = ds;
      const d = diff(from, sent);
      if (d.empty) { base.current = sent; return; }
      const all = logRef.current;
      const cut = committedLog.current ? all.indexOf(committedLog.current as (typeof all)[number]) : -1;
      const news = (cut < 0 ? all.slice(0, 1) : all.slice(0, cut)).reverse();
      const KINDS = ["reset", "undo", "transfer", "order", "sim", "scan", "import"]; // most specific first
      const shared = news.filter((x) => KINDS.includes(x.kind)); // what-if scenarios are private to each screen, not shared history
      const fresh = shared.length ? { kind: KINDS.find((k) => shared.some((x) => x.kind === k))!, text: shared.map((x) => x.text).join("; ") } : undefined;
      inflight.current = true; setState("saving");
      const { data, error } = await supabase!.rpc("commit_change", {
        p_expected_version: version.current,
        p_kind: fresh?.kind ?? "other",
        p_message: fresh?.text ?? "Stock updated",
        p_upserts: d.upserts, p_deletes: d.deletes, p_usage: d.usage,
        p_usage_delete_from: d.usageDeleteFrom, p_today: d.today, p_history_days: d.historyDays,
      });
      inflight.current = false;
      if (!error) {
        committedLog.current = all[0];
        version.current = data as number; base.current = sent; setState("synced");
        void refreshAudit();
      } else {
        committedLog.current = all[0]; // the failed action is dropped, not retried later
        const stale = error.code === "40001";
        setNotice(stale ? "Someone else changed stock a moment ago. Your change was not saved; you are now seeing the latest data. Please try again." : `Not saved: ${error.message}`);
        try { await pull(true); } catch { setState("error"); }
      }
      setTick((n) => n + 1); // re-check in case more changes arrived while saving
    }, 400);
    return () => clearTimeout(t);
  }, [enabled, ds, tick, refreshAudit]);

  return { enabled, remoteRev, state, notice, clearNotice: () => setNotice(null), audit, online, reload: () => pull(true) };
}
