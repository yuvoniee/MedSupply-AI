import type { Batch, Dataset, TransferProposal } from "./types.ts";
import { forecastSeries } from "./engine.ts";
import { addDays, daysBetween } from "./util.ts";

/** Deterministic noise per (day, facility, medicine) so both scenarios see the same demand. */
function noise(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296 - 0.5) * 0.5; // ±25%
}

export interface DayResult {
  ds: Dataset;
  expiredUnits: number;
  expiredValue: number;
  unmetUnits: number;
  /** facility×medicine days on which some patients could not be served */
  stockoutDays: number;
  /** essential-medicine stock-out days */
  essentialStockoutDays: number;
  /** stock-outs that started during the period (facility:medicine) */
  newStockouts: string[];
}

/**
 * Move the simulation forward n days: deliveries arrive, each facility uses
 * stock (earliest expiry first), expired stock is written off, and true demand
 * (served + unmet) is appended to history so the forecasts learn from it.
 */
export function simulateDays(ds: Dataset, n: number, demandMultiplier: number | ((f: string, m: string) => number) = 1): DayResult {
  const multFor = typeof demandMultiplier === "function" ? demandMultiplier : () => demandMultiplier;
  let today = ds.today;
  let batches: Batch[] = ds.batches.map((b) => ({ ...b }));
  const history = structuredClone(ds.history);
  const cost = Object.fromEntries(ds.medicines.map((m) => [m.id, m.unitCost]));
  let expiredUnits = 0,
    expiredValue = 0,
    unmetUnits = 0,
    stockoutDays = 0,
    essentialStockoutDays = 0;
  const newStockouts = new Set<string>();

  for (let d = 0; d < n; d++) {
    for (const b of batches)
      if (b.quantity > 0 && daysBetween(today, b.expiryDate) <= 0) {
        expiredUnits += b.quantity;
        expiredValue += b.quantity * cost[b.medicineId];
        b.quantity = 0;
      }
    for (const f of ds.facilities)
      for (const m of ds.medicines) {
        const series = history[f.id][m.id];
        const expected = forecastSeries(series, 1, multFor(f.id, m.id)).daily[0];
        const trueDemand = Math.max(0, Math.round(expected * (1 + noise(`${today}${f.id}${m.id}`))));
        let demand = trueDemand;
        for (const b of batches
          .filter((x) => x.facilityId === f.id && x.medicineId === m.id && x.quantity > 0 && (!x.availableFrom || x.availableFrom <= today))
          .sort((a, c) => a.expiryDate.localeCompare(c.expiryDate))) {
          const take = Math.min(b.quantity, demand);
          b.quantity -= take;
          demand -= take;
          if (demand === 0) break;
        }
        if (demand > 0) {
          unmetUnits += demand;
          stockoutDays++;
          if (m.essential) essentialStockoutDays++;
          newStockouts.add(`${f.id}:${m.id}`);
        }
        series.push(trueDemand);
      }
    batches = batches.filter((b) => b.quantity > 0);
    today = addDays(today, 1);
  }
  return {
    ds: { ...ds, today, historyDays: ds.historyDays + n, batches, history },
    expiredUnits,
    expiredValue,
    unmetUnits,
    stockoutDays,
    essentialStockoutDays,
    newStockouts: [...newStockouts],
  };
}

/** Execute an approved transfer: stock leaves the donor now and arrives after transit. */
export function applyTransfer(ds: Dataset, t: TransferProposal): Dataset {
  const batches = ds.batches.map((b) => ({ ...b }));
  let remaining = t.quantity;
  for (const id of t.batchIds) {
    const src = batches.find((b) => b.batchId === id);
    if (!src || remaining <= 0) continue;
    const take = Math.min(src.quantity, remaining);
    src.quantity -= take;
    remaining -= take;
    batches.push({
      ...src,
      batchId: `${src.batchId}>${t.toFacilityId}`,
      facilityId: t.toFacilityId,
      quantity: take,
      availableFrom: addDays(ds.today, t.transitDays),
      source: `transfer ${t.id}`,
    });
  }
  return { ...ds, batches: batches.filter((b) => b.quantity > 0) };
}

/** Place a purchase order: it shows as stock in transit until the supplier's lead time has passed. */
export function applyPurchase(ds: Dataset, facilityId: string, medicineId: string, quantity: number): Dataset {
  const m = ds.medicines.find((x) => x.id === medicineId)!;
  return {
    ...ds,
    batches: [
      ...ds.batches,
      {
        batchId: `PO-${facilityId}-${medicineId}-${ds.today}`,
        facilityId,
        medicineId,
        quantity,
        expiryDate: addDays(ds.today, m.leadTimeDays + 365),
        availableFrom: addDays(ds.today, m.leadTimeDays),
        source: "purchase order",
      },
    ],
  };
}

/** Replace a facility's stock of the given medicines with counted quantities (e.g. from a scanned stock card). */
export function applyStockCount(
  ds: Dataset,
  facilityId: string,
  rows: { medicineId: string; quantity: number; expiryDate: string; batchNo?: string }[],
): Dataset {
  const counted = new Set(rows.map((r) => r.medicineId));
  const kept = ds.batches.filter(
    (b) => !(b.facilityId === facilityId && counted.has(b.medicineId) && (!b.availableFrom || b.availableFrom <= ds.today)),
  );
  return {
    ...ds,
    batches: [
      ...kept,
      ...rows
        .filter((r) => r.quantity > 0)
        .map((r, i) => ({
          batchId: r.batchNo ? `SCAN-${r.batchNo}` : `SCAN-${facilityId}-${r.medicineId}-${i}`,
          facilityId,
          medicineId: r.medicineId,
          quantity: r.quantity,
          expiryDate: r.expiryDate,
          source: "stock card scan",
        })),
    ],
  };
}
