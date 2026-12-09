import type { Batch } from "./types.ts";
import { daysBetween } from "./util.ts";

/* ───────────────────────── 2. Stock simulation (FEFO, with arrivals) ───────────────────────── */
export interface SimResult {
  stockoutDay: number | null;
  expiredUnits: number;
  usable: number; // units consumed before expiry over the horizon
}

interface LiveBatch {
  qty: number;
  expiresIn: number;
  arrivesIn: number;
}
const toLive = (batches: Batch[], today: string): LiveBatch[] =>
  batches
    .filter((b) => b.quantity > 0)
    .map((b) => ({
      qty: b.quantity,
      expiresIn: daysBetween(today, b.expiryDate),
      arrivesIn: b.availableFrom ? Math.max(0, daysBetween(today, b.availableFrom)) : 0,
    }))
    .sort((a, b) => a.expiresIn - b.expiresIn);

function runSim(live: LiveBatch[], demandAt: (day: number) => number, horizon: number, stopAtStockout: boolean): SimResult {
  let stockoutDay: number | null = null,
    expiredUnits = 0,
    used = 0,
    carry = 0;
  for (let day = 0; day < horizon; day++) {
    for (const b of live)
      if (b.qty > 0 && b.expiresIn <= day) {
        expiredUnits += b.qty;
        b.qty = 0;
      }
    carry += demandAt(day);
    let need = Math.floor(carry);
    carry -= need;
    for (const b of live) {
      if (need === 0) break;
      if (b.arrivesIn > day || b.qty === 0) continue;
      const take = Math.min(b.qty, need);
      b.qty -= take;
      need -= take;
      used += take;
    }
    if (need > 0 && stockoutDay === null) {
      stockoutDay = day;
      if (stopAtStockout) break;
    }
    if (stockoutDay !== null && live.every((b) => b.qty === 0)) break;
  }
  return { stockoutDay, expiredUnits, usable: used };
}

export function simulateStock(batches: Batch[], demand: number[], today: string): SimResult {
  return runSim(toLive(batches, today), (d) => demand[d] ?? 0, demand.length, false);
}

/* ───────────────────────── 3. Monte Carlo stock-out probability ─────────────────────────
 * 300 simulated futures. Each future gets a persistent demand shift (the
 * forecast's level can be wrong) plus day-to-day noise sized from the
 * model's measured back-test error.
 */
function seeded(seedStr: string) {
  let s = 0;
  for (let i = 0; i < seedStr.length; i++) s = (Math.imul(s, 31) + seedStr.charCodeAt(i)) | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r: () => number) {
  const u = Math.max(r(), 1e-9),
    v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface MonteCarlo {
  p7: number;
  pLead: number;
  p10: number;
  p50: number;
  p90: number;
}
export function monteCarlo(
  batches: Batch[],
  daily: number[],
  rmse: number,
  today: string,
  leadTime: number,
  seed: string,
  paths = 300,
  horizon = 90,
): MonteCarlo {
  const r = seeded(seed);
  const days: number[] = [];
  const base = toLive(batches, today);
  for (let p = 0; p < paths; p++) {
    const shift = 1 + 0.12 * gauss(r);
    const live = base.map((b) => ({ ...b }));
    const res = runSim(live, (d) => Math.max(0, (daily[d] ?? 0) * shift + rmse * gauss(r)), horizon, true);
    days.push(res.stockoutDay ?? horizon);
  }
  days.sort((a, b) => a - b);
  const frac = (n: number) => days.filter((d) => d < n).length / paths;
  return {
    p7: frac(7),
    pLead: frac(leadTime),
    p10: days[Math.floor(paths * 0.1)],
    p50: days[Math.floor(paths * 0.5)],
    p90: days[Math.floor(paths * 0.9)],
  };
}
