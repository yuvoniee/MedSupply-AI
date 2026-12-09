// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { all, fetchRemote } from "../lib/cloud/remote.ts";
import { isNetworkError, store } from "../lib/cloud/storage.ts";
import { facilityRow, medicineRow, batchRow, usageRows } from "../lib/cloud/mapping.ts";
import { ds } from "./helpers.ts";

/** A stand-in for the Supabase client: every table call is a chain that ends in the rows we give it. */
function fakeDb(opts: { version?: number; compact?: boolean; noMeta?: boolean } = {}) {
  const usage = usageRows(ds);
  const tables: Record<string, unknown[]> = {
    facilities: ds.facilities.map(facilityRow),
    medicines: ds.medicines.map(medicineRow),
    batches: ds.batches.map(batchRow),
    daily_usage: usage,
  };
  const calls: string[] = [];
  const chain = (all: unknown[]) => {
    let rows = all;
    const c: Record<string, unknown> = {};
    for (const m of ["select", "order", "gte"]) c[m] = () => c;
    c.eq = (col: string, v: unknown) => {
      rows = rows.filter((r) => (r as Record<string, unknown>)[col] === v);
      return c;
    };
    c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
    c.range = (a: number, b: number) => Promise.resolve({ data: rows.slice(a, b + 1), error: null });
    return c;
  };
  const db = {
    from(t: string) {
      calls.push(t);
      if (t === "network_meta") {
        const meta = opts.noMeta ? null : { today: ds.today, history_days: ds.historyDays, version: opts.version ?? 7 };
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: meta, error: null }) }) }) };
      }
      return chain(tables[t]);
    },
    rpc(name: string) {
      calls.push(name);
      if (!opts.compact)
        return { range: () => Promise.resolve({ data: null, error: { message: "function usage_series does not exist" } }) } as never;
      const byKey = new Map<string, { facility_id: string; medicine_id: string; days: string[]; units: number[] }>();
      for (const r of usage) {
        const k = `${r.facility_id}:${r.medicine_id}`;
        const e = byKey.get(k) ?? { facility_id: r.facility_id, medicine_id: r.medicine_id, days: [], units: [] };
        e.days.push(r.day);
        e.units.push(r.units);
        byKey.set(k, e);
      }
      return chain([...byKey.values()]) as never;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

describe("reading the shared database", () => {
  test("pages are fetched in order until a short page", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const out = await all<number>(() => ({
      range: (a: number, b: number) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }),
    }));
    expect(out).toEqual(rows);
  });

  test("a failing page raises its message", async () => {
    await expect(all(() => ({ range: () => Promise.resolve({ data: null, error: { message: "boom" } }) }))).rejects.toThrow("boom");
  });

  test("a full read rebuilds the same dataset, falling back to per-facility usage queries", async () => {
    const { db, calls } = fakeDb();
    const r = (await fetchRemote(db, null, 0, true))!;
    expect(r.version).toBe(7);
    expect(r.next.facilities.map((f) => f.id)).toEqual(ds.facilities.map((f) => f.id));
    expect(r.next.batches.length).toBe(ds.batches.length);
    const f = ds.facilities[0].id,
      m = ds.medicines[0].id;
    expect(r.next.history[f][m]).toEqual(ds.history[f][m]);
    expect(calls).toContain("daily_usage");
  });

  test("the compact usage function is preferred when the database has it", async () => {
    const { db, calls } = fakeDb({ compact: true });
    const r = (await fetchRemote(db, null, 0, true))!;
    const f = ds.facilities[0].id,
      m = ds.medicines[0].id;
    expect(r.next.history[f][m]).toEqual(ds.history[f][m]);
    expect(calls).toContain("usage_series");
    expect(calls).not.toContain("daily_usage");
  });

  test("nothing is downloaded when the version has not moved", async () => {
    const { db, calls } = fakeDb({ version: 7 });
    expect(await fetchRemote(db, ds, 7, false)).toBeNull();
    expect(calls).toEqual(["network_meta"]);
  });

  test("an empty database says how to seed it", async () => {
    await expect(fetchRemote(fakeDb({ noMeta: true }).db, null, 0, true)).rejects.toThrow(/seed:cloud/);
  });
});

describe("the offline copy", () => {
  test("round-trips, and survives a broken value", () => {
    store.set("k", { a: 1 });
    expect(store.get("k")).toEqual({ a: 1 });
    localStorage.setItem("bad", "{oops");
    expect(store.get("bad")).toBeNull();
    store.del("k");
    expect(store.get("k")).toBeNull();
  });

  test("tells a lost connection from a database error", () => {
    expect(isNetworkError({ message: "Failed to fetch" })).toBe(true);
    expect(isNetworkError({ code: "42501", message: "permission denied" })).toBe(false);
  });
});
