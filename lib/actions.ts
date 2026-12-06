import type { Batch, Dataset, TransferProposal } from "./types.ts";
import { forecastSeries } from "./engine.ts";
import { addDays, daysBetween } from "./util.ts";

/** Deterministic noise per (day, facility, medicine) so replays look the same. */
function noise(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296 - 0.5) * 0.5; // ±25%
}

/**
 * Move the simulation forward n days: each facility consumes stock
 * (earliest expiry first), expired batches are written off, and the actual
 * consumption is appended to history so the forecasts learn from it.
 */
export function simulateDays(ds: Dataset, n: number, demandMultiplier = 1): { ds: Dataset; expiredUnits: number; unmetUnits: number } {
  let today = ds.today;
  let batches: Batch[] = ds.batches.map((b) => ({ ...b }));
  const history = structuredClone(ds.history);
  let expiredUnits = 0, unmetUnits = 0;

  for (let d = 0; d < n; d++) {
    // write off anything expiring today
    for (const b of batches) if (b.quantity > 0 && daysBetween(today, b.expiryDate) <= 0) { expiredUnits += b.quantity; b.quantity = 0; }
    for (const f of ds.facilities) for (const m of ds.medicines) {
      const series = history[f.id][m.id];
      const expected = forecastSeries(series, 1, demandMultiplier).daily[0];
      const trueDemand = Math.max(0, Math.round(expected * (1 + noise(`${today}${f.id}${m.id}`))));
      let demand = trueDemand, consumed = 0;
      for (const b of batches.filter((x) => x.facilityId === f.id && x.medicineId === m.id && x.quantity > 0)
        .sort((a, c) => a.expiryDate.localeCompare(c.expiryDate))) {
        const take = Math.min(b.quantity, demand); b.quantity -= take; demand -= take; consumed += take;
        if (demand === 0) break;
      }
      unmetUnits += demand;
      // Record true demand (dispensed + unmet) so stock-outs don't look like falling demand.
      series.push(consumed + demand);
    }
    batches = batches.filter((b) => b.quantity > 0);
    today = addDays(today, 1);
  }
  return { ds: { ...ds, today, historyDays: ds.historyDays + n, batches, history }, expiredUnits, unmetUnits };
}

/** Execute an approved transfer: move the chosen batch quantities to the receiver. */
export function applyTransfer(ds: Dataset, t: TransferProposal): Dataset {
  const batches = ds.batches.map((b) => ({ ...b }));
  let remaining = t.quantity;
  for (const id of t.batchIds) {
    const src = batches.find((b) => b.batchId === id);
    if (!src || remaining <= 0) continue;
    const take = Math.min(src.quantity, remaining);
    src.quantity -= take; remaining -= take;
    batches.push({ ...src, batchId: `${src.batchId}>${t.toFacilityId}`, facilityId: t.toFacilityId, quantity: take });
  }
  return { ...ds, batches: batches.filter((b) => b.quantity > 0) };
}

/** Record a purchase order as arriving after the lead time (simplified: added now with fresh expiry). */
export function applyPurchase(ds: Dataset, facilityId: string, medicineId: string, quantity: number): Dataset {
  return {
    ...ds,
    batches: [...ds.batches, {
      batchId: `PO-${facilityId}-${medicineId}-${ds.today}`, facilityId, medicineId, quantity,
      expiryDate: addDays(ds.today, 365),
    }],
  };
}
