import { describe, expect, test } from "vitest";
import { analyse } from "../lib/engine.ts";
import { applyPurchase, applyStockCount, applyTransfer, simulateDays } from "../lib/actions.ts";
import type { Dataset } from "../lib/types.ts";
import { ds } from "./helpers.ts";

const finite = (x: unknown): boolean => {
  if (typeof x === "number") return Number.isFinite(x);
  if (Array.isArray(x)) return x.every(finite);
  if (x && typeof x === "object") return Object.values(x).every(finite);
  return true;
};
const stock = (d: Dataset) => d.batches.reduce((s, b) => s + b.quantity, 0);

describe("the engine never produces nonsense, whatever the user does", () => {
  test("approve everything, advance days, repeat: stock stays valid and numbers stay finite", () => {
    let cur = ds;
    for (let step = 0; step < 6; step++) {
      const a = analyse(cur, { monteCarlo: step % 2 === 0, comparePlanners: true });
      expect(finite(a.summary), `summary at step ${step}`).toBe(true);
      expect(finite(a.status.map((s) => [s.daysOfStock, s.avgDaily, s.onHand])), `status at step ${step}`).toBe(true);
      const before = stock(cur);
      for (const t of a.transfers) {
        const sourceStock = cur.batches
          .filter((b) => b.facilityId === t.fromFacilityId && b.medicineId === t.medicineId)
          .reduce((s, b) => s + b.quantity, 0);
        expect(t.quantity, `transfer ${t.id} asks for more than the source holds`).toBeLessThanOrEqual(sourceStock);
        cur = applyTransfer(cur, t);
      }
      expect(stock(cur), "transfers must not create or destroy stock").toBe(before);
      for (const p of a.procurement.slice(0, 3)) cur = applyPurchase(cur, p.facilityId, p.medicineId, p.quantity);
      cur = simulateDays(cur, 7).ds;
      expect(cur.batches.every((b) => b.quantity >= 0 && Number.isFinite(b.quantity))).toBe(true);
    }
  });

  test("odd demand multipliers do not break the analysis", () => {
    for (const m of [0, 0.1, 1, 5, 20]) {
      const a = analyse(ds, { demandMultiplier: m, monteCarlo: true });
      expect(finite(a.summary), `multiplier ${m}`).toBe(true);
      expect(
        a.transfers.every((t) => t.quantity > 0),
        `multiplier ${m}`,
      ).toBe(true);
    }
  });

  test("a facility with no stock at all, and a medicine nobody holds, are handled", () => {
    const empty = { ...ds, batches: ds.batches.filter((b) => b.facilityId !== ds.facilities[0].id) };
    const a = analyse(empty, { monteCarlo: true, comparePlanners: true });
    expect(finite(a.summary)).toBe(true);
    const nobody = { ...ds, batches: ds.batches.filter((b) => b.medicineId !== ds.medicines[0].id) };
    expect(finite(analyse(nobody, { monteCarlo: true }).summary)).toBe(true);
    expect(analyse({ ...ds, batches: [] }, { monteCarlo: true }).transfers).toEqual([]);
  });

  test("a stock count with a past expiry date is not counted as usable stock", () => {
    const f = ds.facilities[0].id,
      m = ds.medicines[0].id;
    const counted = applyStockCount(ds, f, [{ medicineId: m, quantity: 500, expiryDate: "2000-01-01" }]);
    const s = analyse(counted, {}).status.find((x) => x.facilityId === f && x.medicineId === m)!;
    expect(s.daysOfStock).toBeLessThan(5);
  });

  test("approving the same transfer twice cannot move more than exists", () => {
    const t = analyse(ds, {}).transfers[0];
    const twice = applyTransfer(applyTransfer(ds, t), t);
    expect(twice.batches.every((b) => b.quantity >= 0)).toBe(true);
    const src = (d: Dataset) =>
      d.batches
        .filter(
          (b) => b.facilityId === t.fromFacilityId && b.medicineId === t.medicineId && (!b.availableFrom || b.availableFrom <= d.today),
        )
        .reduce((s, b) => s + b.quantity, 0);
    expect(src(twice)).toBeGreaterThanOrEqual(0);
  });
});
