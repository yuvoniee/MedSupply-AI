"use client";
/**
 * Keeps the dashboard's Dataset in step with Supabase, and keeps working without a connection.
 *  • Load: reference data, batches, usage history → Dataset. The last synced copy is cached
 *    on the device, so the app opens offline with the latest data it saw.
 *  • Local change: diff against the last synced state and send one atomic, audited
 *    commit_change() call (debounced, so a whole delivery run is one commit).
 *  • No connection: the change stays queued on the device (survives reloads) and is sent
 *    when the connection returns.
 *  • Conflict: if someone else committed first, our change is merged on top of theirs when it
 *    touches different batches; if both changed the same batch, nothing is overwritten and the
 *    user is told to redo it on the latest data.
 *  • Remote change: Realtime nudges us; a 20 s version check is the safety net.
 *  • Presence: who else is online right now.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Dataset } from "../types.ts";
import { useLatest } from "../useLatest.ts";
import { supabase, type Profile } from "./client.ts";
import { buildHistory, diff, rebase, toBatch, toFacility, toMedicine, type UsageRow } from "./mapping.ts";

export interface AuditEntry {
  id: number;
  at: string;
  actor: string | null;
  kind: string;
  message: string;
  facility_ids: string[];
}
export interface OnlineUser {
  key: string;
  name: string;
  role: string;
  facility: string | null;
}
export type SyncState = "loading" | "synced" | "saving" | "offline" | "error";

interface Pending {
  ds: Dataset;
  kind: string;
  message: string;
  at: string;
}

async function all<T>(q: () => { range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }) {
  // pages are fetched 3 at a time; order is kept
  const out: T[] = [];
  for (let from = 0; ; from += 3000) {
    const pages = await Promise.all([0, 1, 2].map((k) => q().range(from + k * 1000, from + k * 1000 + 999)));
    for (const { data, error } of pages) {
      if (error) throw new Error(error.message);
      out.push(...(data ?? []));
      if (!data || data.length < 1000) return out;
    }
  }
}

const isNetworkError = (e: { code?: string; message?: string } | null | undefined) =>
  (!!e && (!e.code || e.code === "") && /fetch|network|load failed|timeout|offline/i.test(e.message ?? "")) ||
  (typeof navigator !== "undefined" && !navigator.onLine);

const store = {
  get<T>(k: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(k) ?? "null");
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage full: skip */
    }
  },
  del(k: string) {
    localStorage.removeItem(k);
  },
};

export function useCloudSync({
  profile,
  ds,
  setDs,
  log,
}: {
  profile: Profile | null;
  ds: Dataset;
  setDs: (d: Dataset) => void;
  log: { kind: string; text: string }[];
}) {
  const enabled = !!supabase && !!profile;
  const CACHE = `medsupply-cloud-cache-${profile?.id}`,
    PENDING = `medsupply-cloud-pending-${profile?.id}`;
  const [state, setState] = useState<SyncState>(enabled ? "loading" : "offline");
  const [notice, setNotice] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const base = useRef<Dataset | null>(null);
  const version = useRef(0);
  const inflight = useRef(false);
  const [tick, setTick] = useState(0);
  const [remoteRev, setRemoteRev] = useState(0); // bumps whenever data is replaced from the server
  const dsRef = useLatest(ds);
  const logRef = useLatest(log);
  const committedLog = useRef<object | undefined>(log[0]); // entries before this one are not yet in the audit log
  const pendingMsg = useRef<{ kind: string; message: string } | null>(null); // message of a queued change

  const auditMax = useRef(0);
  /** Fetch audit entries newer than the newest we have. Realtime only nudges this; it is not trusted to deliver every row. */
  const refreshAudit = useCallback(async () => {
    const { data } = await supabase!
      .from("audit_log")
      .select("id, at, actor, kind, message, facility_ids")
      .gt("id", auditMax.current)
      .order("id", { ascending: false })
      .limit(200);
    if (!data?.length) return;
    auditMax.current = Math.max(auditMax.current, ...data.map((e) => e.id as number));
    setAudit((a) => {
      const seen = new Set(a.map((x) => x.id));
      return [...(data as AuditEntry[]).filter((e) => !seen.has(e.id)), ...a].sort((x, y) => y.id - x.id).slice(0, 200);
    });
  }, []);

  /** Read the server's current dataset; reuses unchanged parts of `prev`. Returns null if nothing changed. */
  const fetchRemote = useCallback(async (prev: Dataset | null, prevVersion: number, full: boolean) => {
    const db = supabase!;
    const { data: meta, error } = await db.from("network_meta").select("today, history_days, version").eq("id", 1).maybeSingle();
    if (error) throw error;
    if (!meta) throw new Error("The database has no network yet. Run: npm run seed:cloud");
    if (!full && prev && meta.version === prevVersion) return null;
    const reuse = !full && prev && meta.today >= prev.today && meta.history_days >= prev.historyDays;
    const [facilities, medicines] = reuse
      ? [prev.facilities, prev.medicines]
      : await Promise.all([
          db
            .from("facilities")
            .select("*")
            .order("id")
            .then((r) => {
              if (r.error) throw r.error;
              return (r.data ?? []).map(toFacility);
            }),
          db
            .from("medicines")
            .select("*")
            .order("id")
            .then((r) => {
              if (r.error) throw r.error;
              return (r.data ?? []).map(toMedicine);
            }),
        ]);
    const batches = (await all(() => db.from("batches").select("*").order("batch_id"))).map(toBatch);
    let history: Dataset["history"];
    if (reuse && meta.today === prev.today) history = prev.history;
    else {
      const since = reuse ? prev.today : undefined;
      let rows: UsageRow[];
      // compact form: one row per facility × medicine (see usage_series in schema.sql)
      type Series = { facility_id: string; medicine_id: string; days: string[]; units: number[] };
      const compact = await all<Series>(() => db.rpc("usage_series", { p_since: since ?? null })).then(
        (data) => ({ data, error: null }),
        (error: Error) => ({ data: null, error }),
      );
      if (!compact.error) {
        rows = [];
        for (const r of (compact.data ?? []) as { facility_id: string; medicine_id: string; days: string[]; units: number[] }[])
          r.days.forEach((day, i) => rows.push({ facility_id: r.facility_id, medicine_id: r.medicine_id, day, units: r.units[i] }));
        rows.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
      } else {
        // one query per facility, in parallel: large offsets are slow on the database
        const parts = await Promise.all(
          facilities.map((f) =>
            all<UsageRow>(() => {
              const q = db
                .from("daily_usage")
                .select("facility_id, medicine_id, day, units")
                .eq("facility_id", f.id)
                .order("day")
                .order("medicine_id");
              return since ? q.gte("day", since) : q;
            }),
          ),
        );
        const key = (r: UsageRow) => `${r.day}|${r.facility_id}|${r.medicine_id}`;
        rows = parts.flat().sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
      }
      if (reuse) {
        history = structuredClone(prev.history);
        const add = buildHistory(facilities, medicines, meta.today, meta.history_days - prev.historyDays, rows);
        for (const f of Object.keys(history)) for (const m of Object.keys(history[f])) history[f][m].push(...(add[f]?.[m] ?? []));
      } else history = buildHistory(facilities, medicines, meta.today, meta.history_days, rows);
    }
    return {
      next: { today: meta.today, historyDays: meta.history_days, facilities, medicines, batches, history } as Dataset,
      version: meta.version as number,
    };
  }, []);

  /** Make server data the new synced base (and cache it on the device). */
  const adopt = useCallback(
    (next: Dataset, v: number, show: Dataset = next) => {
      base.current = next;
      version.current = v;
      store.set(CACHE, { ds: next, version: v });
      setDs(show);
      setRemoteRev((n) => n + 1);
      setState("synced");
      void refreshAudit();
    },
    [CACHE, setDs, refreshAudit],
  );

  const clearPending = useCallback(() => {
    store.del(PENDING);
    setPending(null);
    pendingMsg.current = null;
  }, [PENDING]);

  /** Put my unsaved change on top of newer server data, or report a conflict. */
  const mergeOnto = useCallback(
    (theirs: Dataset, v: number) => {
      const mine = dsRef.current;
      const merged = base.current ? rebase(base.current, mine, theirs) : null;
      if (merged && merged !== theirs) {
        adopt(theirs, v, merged); // effect below commits the merged change
        setNotice("Other people changed stock while your change was waiting. Your change was merged with theirs and saved.");
        return true;
      }
      if (!merged) {
        adopt(theirs, v);
        clearPending();
        setNotice(
          "Someone else changed the same stock while your change was waiting, so it was not saved. You are now seeing the latest data: please redo it.",
        );
        return false;
      }
      adopt(theirs, v);
      return true;
    },
    [adopt, clearPending, dsRef],
  );

  const pull = useCallback(
    async (full = false) => {
      // an unsaved local change goes first; its commit will detect any conflict
      if (!full && base.current && dsRef.current !== base.current) return;
      const r = await fetchRemote(base.current, version.current, full);
      if (!r) {
        setState((x) => (x === "offline" || x === "error" ? "synced" : x));
        return;
      }
      adopt(r.next, r.version);
    },
    [fetchRemote, adopt, dsRef],
  );

  // initial load (or the cached copy when offline) + realtime subscription + presence
  useEffect(() => {
    if (!enabled) return;
    const db = supabase!;
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      const queued = store.get<Pending>(PENDING);
      const cached = store.get<{ ds: Dataset; version: number }>(CACHE);
      try {
        const r = (await fetchRemote(null, 0, true))!;
        if (cancelled) return;
        if (queued && cached) {
          base.current = cached.ds;
          version.current = cached.version;
          dsRef.current = queued.ds;
          pendingMsg.current = { kind: queued.kind, message: queued.message };
          setPending(queued);
          if (r.version === cached.version) {
            setDs(queued.ds);
            setState("synced");
            void refreshAudit();
          } // nobody else changed anything: just send it
          else mergeOnto(r.next, r.version);
        } else adopt(r.next, r.version);
      } catch (e) {
        if (cancelled) return;
        if (cached) {
          // offline start: show the last data this device saw, plus any queued change
          base.current = cached.ds;
          version.current = cached.version;
          setDs(queued?.ds ?? cached.ds);
          if (queued) {
            pendingMsg.current = { kind: queued.kind, message: queued.message };
            setPending(queued);
          }
          setState("offline");
          setNotice("No connection. Showing the last data saved on this device; changes will be sent when you are back online.");
        } else {
          setState("error");
          setNotice((e as Error).message);
        }
        return;
      }
      if (cancelled) return;
      // a channel left over from a previous mount (React dev runs effects twice) cannot take new listeners
      for (const old of db.getChannels().filter((c) => c.topic === "realtime:network")) await db.removeChannel(old);
      if (cancelled) return;
      ch = db
        .channel("network", { config: { presence: { key: profile!.id } } })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "network_meta" }, (p) => {
          if ((p.new as { version: number }).version > version.current && !inflight.current) void pull().catch(() => setState("offline"));
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "audit_log" }, () => void refreshAudit())
        .on("presence", { event: "sync" }, () => {
          const s = ch!.presenceState<{ name: string; role: string; facility: string | null }>();
          setOnline(Object.entries(s).map(([key, v]) => ({ key, ...v[0] })));
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED")
            void ch!.track({ name: profile!.full_name ?? profile!.email, role: profile!.role, facility: profile!.facility_id });
        });
    })();
    const retry = () => setTick((n) => n + 1);
    const onFocus = () => {
      retry();
      void pull().catch(() => setState("offline"));
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    // safety net: realtime messages can be dropped, so check the version every 20 s; also retries queued changes
    const poll = setInterval(() => {
      if (inflight.current || document.visibilityState !== "visible") return;
      if (base.current && dsRef.current !== base.current) retry();
      else void pull().catch(() => setState("offline"));
    }, 20_000);
    return () => {
      cancelled = true;
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      if (ch) void db.removeChannel(ch);
    };
  }, [enabled, profile, CACHE, PENDING, fetchRemote, adopt, mergeOnto, pull, refreshAudit, setDs, dsRef]);

  // push local changes
  useEffect(() => {
    if (!enabled || !base.current || ds === base.current || inflight.current) return;
    const t = setTimeout(async () => {
      const from = base.current!;
      const sent = ds;
      const d = diff(from, sent);
      if (d.empty) {
        base.current = sent;
        return;
      }
      const allLog = logRef.current;
      const cut = committedLog.current ? allLog.indexOf(committedLog.current as (typeof allLog)[number]) : -1;
      const news = (cut < 0 ? allLog.slice(0, 1) : allLog.slice(0, cut)).reverse();
      const KINDS = ["reset", "undo", "transfer", "order", "sim", "scan", "import"]; // most specific first
      const shared = news.filter((x) => KINDS.includes(x.kind)); // what-if scenarios are private to each screen, not shared history
      const msgs = [pendingMsg.current?.message, ...shared.map((x) => x.text)].filter(Boolean) as string[];
      const kind = shared.length ? KINDS.find((k) => shared.some((x) => x.kind === k))! : (pendingMsg.current?.kind ?? "other");
      const message = msgs.join("; ") || "Stock updated";
      committedLog.current = allLog[0]; // these log entries now belong to this change (sent, queued or dropped)
      inflight.current = true;
      setState("saving");
      let error: { code?: string; message: string } | null = null,
        data: unknown = null;
      try {
        ({ data, error } = await supabase!.rpc("commit_change", {
          p_expected_version: version.current,
          p_kind: kind,
          p_message: message,
          p_upserts: d.upserts,
          p_deletes: d.deletes,
          p_usage: d.usage,
          p_usage_delete_from: d.usageDeleteFrom,
          p_today: d.today,
          p_history_days: d.historyDays,
        }));
      } catch (e) {
        error = { message: (e as Error).message };
      }
      inflight.current = false;
      if (!error) {
        base.current = sent;
        version.current = data as number;
        store.set(CACHE, { ds: sent, version: version.current });
        clearPending();
        setState("synced");
        void refreshAudit();
        setTick((n) => n + 1); // more changes may have arrived while saving
      } else if (isNetworkError(error)) {
        // keep it: queued on this device until the connection returns
        const p: Pending = { ds: sent, kind, message, at: new Date().toISOString() };
        pendingMsg.current = { kind, message };
        store.set(PENDING, p);
        setPending(p);
        setState("offline");
      } else if (error.code === "40001") {
        pendingMsg.current = { kind, message };
        try {
          const r = (await fetchRemote(null, 0, true))!;
          mergeOnto(r.next, r.version);
        } catch {
          setState("offline");
        }
        setTick((n) => n + 1);
      } else {
        clearPending();
        setNotice(`Not saved: ${error.message}`);
        try {
          await pull(true);
        } catch {
          setState("error");
        }
      }
    }, 400);
    return () => clearTimeout(t);
  }, [enabled, ds, tick, CACHE, PENDING, fetchRemote, mergeOnto, pull, clearPending, refreshAudit, logRef]);

  return { enabled, remoteRev, state, pending, notice, clearNotice: () => setNotice(null), audit, online, reload: () => pull(true) };
}

export type CloudSync = ReturnType<typeof useCloudSync>;
