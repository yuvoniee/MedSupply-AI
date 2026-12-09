import { describe, expect, test } from "vitest";
import { diff, rebase, usageRows, buildHistory } from "../lib/cloud/mapping.ts";
import { newAlerts } from "../lib/alerts.ts";
import { analyse } from "../lib/engine.ts";
import { addDays } from "../lib/util.ts";
import { ds } from "./helpers.ts";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("saving changes", () => {
  test("no change means nothing to save", () => {
    expect(diff(ds, clone(ds)).empty).toBe(true);
  });

  test("a changed batch is one upsert and a removed batch one delete", () => {
    const next = clone(ds);
    next.batches[0].quantity += 5;
    const gone = next.batches.pop()!;
    const d = diff(ds, next);
    expect(d.upserts.map((u) => u.batchId)).toEqual([next.batches[0].batchId]);
    expect(d.deletes).toEqual([gone.batchId]);
    expect(d.today).toBeNull();
  });

  test("moving the clock forward saves the new days of usage; moving back deletes them", () => {
    const fwd = { ...clone(ds), today: addDays(ds.today, 3) };
    const next = clone(ds);
    next.today = fwd.today;
    for (const f of next.facilities) for (const m of next.medicines) next.history[f.id][m.id] = [...next.history[f.id][m.id], 1, 2, 3];
    const d = diff(ds, next);
    expect(d.today).toBe(next.today);
    expect(d.usage.length).toBeGreaterThan(0);
    const back = diff(next, ds);
    expect(back.usageDeleteFrom).toBe(ds.today);
  });

  test("usage rows round-trip into a history", () => {
    const rows = usageRows(ds);
    expect(rows.length).toBeGreaterThan(1000);
    const h = buildHistory(ds.facilities, ds.medicines, ds.today, ds.historyDays, rows);
    const f = ds.facilities[0].id,
      m = ds.medicines[0].id;
    expect(h[f][m]).toEqual(ds.history[f][m]);
  });
});

describe("merging with someone else's newer data", () => {
  test("my change is re-applied when nobody touched the same batch", () => {
    const mine = clone(ds);
    mine.batches[0].quantity += 10;
    const theirs = clone(ds);
    theirs.batches[1].quantity += 3;
    const merged = rebase(ds, mine, theirs)!;
    expect(merged).not.toBeNull();
    expect(merged.batches.find((b) => b.batchId === mine.batches[0].batchId)!.quantity).toBe(mine.batches[0].quantity);
    expect(merged.batches.find((b) => b.batchId === theirs.batches[1].batchId)!.quantity).toBe(theirs.batches[1].quantity);
  });

  test("a conflict on the same batch is refused", () => {
    const mine = clone(ds),
      theirs = clone(ds);
    mine.batches[0].quantity += 10;
    theirs.batches[0].quantity -= 1;
    expect(rebase(ds, mine, theirs)).toBeNull();
  });

  test("moving the clock cannot be merged", () => {
    const mine = { ...clone(ds), today: addDays(ds.today, 1) };
    expect(rebase(ds, mine, clone(ds))).toBeNull();
  });

  test("with no change of mine, theirs wins", () => {
    const theirs = clone(ds);
    expect(rebase(ds, clone(ds), theirs)).toBe(theirs);
  });
});

describe("alerts", () => {
  const world = () => {
    const a = analyse(ds, { monteCarlo: true, comparePlanners: true });
    return {
      a,
      today: ds.today,
      transfers: a.transfers,
      procurement: a.procurement,
      F: Object.fromEntries(ds.facilities.map((f) => [f.id, f])),
      M: Object.fromEntries(ds.medicines.map((m) => [m.id, m])),
    };
  };

  test("one alert per critical item and none repeated once seen", () => {
    const w = world();
    const first = newAlerts({ ...w, seen: new Set() });
    expect(first.length).toBeGreaterThan(0);
    expect(new Set(first.map((x) => x.id)).size).toBe(first.length);
    expect(newAlerts({ ...w, seen: new Set(first.map((x) => x.id)) })).toEqual([]);
  });
});
