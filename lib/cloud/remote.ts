import type { SupabaseClient } from "@supabase/supabase-js";
import type { Dataset } from "../types.ts";
import { buildHistory, toBatch, toFacility, toMedicine, type UsageRow } from "./mapping.ts";

export async function all<T>(
  q: () => { range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> },
) {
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

/** Read the server's current dataset; reuses unchanged parts of `prev`. Returns null if nothing changed. */
export async function fetchRemote(db: SupabaseClient, prev: Dataset | null, prevVersion: number, full: boolean) {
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
}
