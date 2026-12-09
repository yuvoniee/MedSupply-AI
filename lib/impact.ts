import type { Dataset } from "./types.ts";
import { analyse, demandMultiplierFor, type EngineOptions } from "./engine.ts";
import { applyPurchase, applyTransfer, simulateDays } from "./actions.ts";

/**
 * Counterfactual: replay the next N days twice with identical demand.
 *  - "Business as usual": a facility reorders only once it has run out
 *    (the reactive practice the brief describes); no transfers between sites.
 *  - "MedSupply AI": every day, approve the planned transfers and place the
 *    recommended purchase orders that are due.
 */
export interface ScenarioResult {
  stockoutDays: number;
  essentialStockoutDays: number;
  unmetUnits: number;
  expiredUnits: number;
  expiredValue: number;
  purchaseCost: number;
  emergencyOrders: number;
  transfers: number;
  daily: { day: string; stockouts: number }[]; // facility×medicine pairs short that day
}

export async function runImpact(start: Dataset, days: number, opts: EngineOptions, onProgress?: (p: number) => void) {
  const multFor = (f: string, m: string) => demandMultiplierFor(opts, f, m);
  const cost = Object.fromEntries(start.medicines.map((m) => [m.id, m.unitCost]));
  const blank = (): ScenarioResult => ({
    stockoutDays: 0,
    essentialStockoutDays: 0,
    unmetUnits: 0,
    expiredUnits: 0,
    expiredValue: 0,
    purchaseCost: 0,
    emergencyOrders: 0,
    transfers: 0,
    daily: [],
  });
  const bau = blank(),
    ai = blank();
  let dsB = start,
    dsA = start;

  for (let d = 0; d < days; d++) {
    // MedSupply AI policy
    const a = analyse(dsA, { ...opts, monteCarlo: false });
    for (const t of a.transfers) {
      dsA = applyTransfer(dsA, t);
      ai.transfers++;
    }
    for (const p of a.procurement.filter((x) => x.orderBy <= dsA.today)) {
      dsA = applyPurchase(dsA, p.facilityId, p.medicineId, p.quantity);
      ai.purchaseCost += p.quantity * cost[p.medicineId];
    }
    const rA = simulateDays(dsA, 1, multFor);
    dsA = rA.ds;
    acc(ai, rA, dsA.today);

    // Business as usual: reorder only after running out (lead time + 30 days of recent use)
    const rB = simulateDays(dsB, 1, multFor);
    dsB = rB.ds;
    for (const k of rB.newStockouts) {
      const [f, m] = k.split(":");
      const pending = dsB.batches.some((b) => b.facilityId === f && b.medicineId === m && b.availableFrom && b.availableFrom > dsB.today);
      if (pending) continue;
      const med = dsB.medicines.find((x) => x.id === m)!;
      const recent = dsB.history[f][m].slice(-14).reduce((x, y) => x + y, 0) / 14;
      const qty = Math.ceil((recent * (med.leadTimeDays + 30)) / 10) * 10;
      dsB = applyPurchase(dsB, f, m, qty);
      bau.purchaseCost += qty * med.unitCost;
      bau.emergencyOrders++;
    }
    acc(bau, rB, dsB.today);

    onProgress?.((d + 1) / days);
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
  }
  return { businessAsUsual: bau, medsupply: ai, days };
}

function acc(s: ScenarioResult, r: ReturnType<typeof simulateDays>, day: string) {
  s.stockoutDays += r.stockoutDays;
  s.essentialStockoutDays += r.essentialStockoutDays;
  s.unmetUnits += r.unmetUnits;
  s.expiredUnits += r.expiredUnits;
  s.expiredValue += r.expiredValue;
  s.daily.push({ day, stockouts: r.stockoutDays });
}
