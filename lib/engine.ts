import type {
  Batch, Dataset, Forecast, PurchaseRecommendation, Risk, StockStatus, TransferProposal,
} from "./types.ts";
import { addDays, daysBetween, haversineKm, round } from "./util.ts";

export const HORIZON = 365;
const Z80 = 1.28; // 80% band
const Z95 = 1.65; // service level for safety stock

/* ───────────────────────── 1. Forecasting ─────────────────────────
 * Damped Holt (level + trend) on weekday-adjusted demand, then the
 * weekday pattern is re-applied. Simple, explainable, good enough for
 * daily pharmacy demand, and fast enough to rerun live in the UI.
 */
export function forecastSeries(series: number[], horizon = HORIZON, demandMultiplier = 1) {
  const n = series.length;
  // Weekday indices from the last 8 weeks
  const window = Math.min(56, n - (n % 7));
  const tail = series.slice(n - window);
  const mean = tail.reduce((a, b) => a + b, 0) / window || 1e-9;
  const idx = Array.from({ length: 7 }, (_, k) => {
    let s = 0, c = 0;
    for (let i = k; i < window; i += 7) { s += tail[i]; c++; }
    return c ? s / c / mean || 1 : 1;
  });
  // position-in-week of series[i] relative to the window (series index i → (i - (n - window)) mod 7)
  const season = (i: number) => idx[(((i - (n - window)) % 7) + 7) % 7] || 1;

  const alpha = 0.25, beta = 0.08, phi = 0.92;
  let level = series[0] / season(0), trend = 0;
  const errors: number[] = [];
  for (let i = 1; i < n; i++) {
    const x = series[i] / season(i);
    const pred = level + phi * trend;
    errors.push(x - pred);
    const newLevel = alpha * x + (1 - alpha) * pred;
    trend = beta * (newLevel - level) + (1 - beta) * phi * trend;
    level = newLevel;
  }
  const recentErr = errors.slice(-28);
  const sd = Math.sqrt(recentErr.reduce((a, e) => a + e * e, 0) / Math.max(1, recentErr.length));

  const daily: number[] = [], lower: number[] = [], upper: number[] = [];
  let damp = 0, phiPow = 1;
  for (let h = 1; h <= horizon; h++) {
    phiPow *= phi; damp += phiPow;
    const base = Math.max(0, level + damp * trend) * season(n - 1 + h) * demandMultiplier;
    const spread = Z80 * sd * Math.sqrt(Math.min(h, 30)) ** 0.5 * season(n - 1 + h);
    daily.push(base);
    lower.push(Math.max(0, base - spread));
    upper.push(base + spread);
  }
  const avgDaily = series.slice(-14).reduce((a, b) => a + b, 0) / 14;
  const prev = series.slice(-28, -14).reduce((a, b) => a + b, 0) / 14 || 1e-9;
  return { daily, lower, upper, sd, avgDaily, trendPerWeek: ((avgDaily / prev) ** 0.5 - 1) * 100 };
}

/* ───────────────────────── 2. Stock simulation (FEFO) ─────────────────────────
 * Walks the forecast forward day by day, consuming the earliest-expiring
 * batch first. Anything still on the shelf on its expiry date is waste.
 */
export interface SimResult {
  stockoutDay: number | null; // first day demand cannot be met (0 = today)
  expiredUnits: number;
  expiredByBatch: Record<string, number>;
  usable: number; // units that will actually be consumed before expiry
}

export function simulateStock(batches: Batch[], demand: number[], today: string): SimResult {
  const live = batches
    .map((b) => ({ id: b.batchId, qty: b.quantity, expiresIn: daysBetween(today, b.expiryDate) }))
    .filter((b) => b.qty > 0)
    .sort((a, b) => a.expiresIn - b.expiresIn);
  let stockoutDay: number | null = null, expiredUnits = 0, used = 0, carry = 0;
  const expiredByBatch: Record<string, number> = {};

  for (let day = 0; day < demand.length; day++) {
    for (const b of live) {
      if (b.qty > 0 && b.expiresIn <= day) {
        expiredUnits += b.qty; expiredByBatch[b.id] = (expiredByBatch[b.id] ?? 0) + b.qty; b.qty = 0;
      }
    }
    // fractional demand accumulates so 0.4 units/day still consumes stock
    carry += demand[day];
    let need = Math.floor(carry); carry -= need;
    for (const b of live) {
      if (need === 0) break;
      const take = Math.min(b.qty, need); b.qty -= take; need -= take; used += take;
    }
    if (need > 0 && stockoutDay === null) stockoutDay = day;
    if (stockoutDay !== null && live.every((b) => b.qty === 0)) break;
  }
  return { stockoutDay, expiredUnits, expiredByBatch, usable: used };
}

/* ───────────────────────── 3. Network status ───────────────────────── */
export interface EngineOptions {
  /** What-if: multiply all forecast demand (e.g. 1.4 for an outbreak). */
  demandMultiplier?: number;
  /** Per facility:medicine multiplier, e.g. { "F1:M05": 1.5 } */
  overrides?: Record<string, number>;
}

export interface Analysis {
  today: string;
  forecasts: Record<string, Forecast>; // key "F1:M01"
  status: StockStatus[];
  transfers: TransferProposal[];
  procurement: PurchaseRecommendation[];
  summary: {
    criticalCount: number; highCount: number;
    unitsAtRiskOfExpiry: number; valueAtRiskOfExpiry: number;
    stockoutsPreventedByTransfers: number; wasteAvoidedUnits: number; wasteAvoidedValue: number;
    procurementCost: number;
  };
}

const key = (f: string, m: string) => `${f}:${m}`;

function classify(daysOfStock: number, leadTime: number): Risk {
  if (daysOfStock <= 7) return "critical";
  if (daysOfStock <= leadTime) return "high";
  if (daysOfStock <= leadTime + 14) return "medium";
  return "low";
}

function buildStatus(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>): StockStatus[] {
  const out: StockStatus[] = [];
  for (const f of ds.facilities) for (const m of ds.medicines) {
    const fc = forecasts[key(f.id, m.id)];
    const mine = batches.filter((b) => b.facilityId === f.id && b.medicineId === m.id && b.quantity > 0);
    const sim = simulateStock(mine, fc.daily, ds.today);
    const onHand = mine.reduce((a, b) => a + b.quantity, 0);
    const dos = sim.stockoutDay ?? HORIZON;
    out.push({
      facilityId: f.id, medicineId: m.id, onHand, usableOnHand: onHand - sim.expiredUnits,
      avgDaily: round(fc.avgDaily), daysOfStock: dos,
      stockoutDate: sim.stockoutDay === null ? null : addDays(ds.today, sim.stockoutDay),
      risk: classify(dos, m.leadTimeDays),
      expiringUnits: sim.expiredUnits, expiringValue: sim.expiredUnits * m.unitCost,
      nextExpiry: mine.length ? mine.map((b) => b.expiryDate).sort()[0] : null,
    });
  }
  return out;
}

/* ───────────────────────── 4. Redistribution ─────────────────────────
 * Greedy matching. Receivers (most urgent first) ask for enough to reach
 * lead-time + 14 days of cover. Donors may give only what they will not
 * need for their own lead-time + 30 days, preferring near-expiry batches
 * the receiver can still use up before they expire.
 */
const MAX_TRANSFER_KM = 80;
const KM_PER_TRANSIT_DAY = 120;

function proposeTransfers(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, status: StockStatus[]) {
  const proposals: TransferProposal[] = [];
  const work = batches.map((b) => ({ ...b }));
  const fac = Object.fromEntries(ds.facilities.map((f) => [f.id, f]));
  let seq = 1;

  for (const m of ds.medicines) {
    const receivers = status
      .filter((s) => s.medicineId === m.id && s.daysOfStock <= m.leadTimeDays + 7)
      .sort((a, b) => a.daysOfStock - b.daysOfStock);

    for (const r of receivers) {
      const rFc = forecasts[key(r.facilityId, m.id)].daily;
      const targetDays = m.leadTimeDays + 14;
      const rBatches = () => work.filter((b) => b.facilityId === r.facilityId && b.medicineId === m.id);
      const before = simulateStock(rBatches(), rFc, ds.today);
      let need = Math.ceil(rFc.slice(0, targetDays).reduce((a, b) => a + b, 0)) - before.usable;
      if (need <= 0) continue;

      const donors = ds.facilities
        .filter((d) => d.id !== r.facilityId)
        .map((d) => {
          const dFc = forecasts[key(d.id, m.id)].daily;
          const dB = work.filter((b) => b.facilityId === d.id && b.medicineId === m.id && b.quantity > 0);
          const sim = simulateStock(dB, dFc, ds.today);
          const keep = Math.ceil(dFc.slice(0, m.leadTimeDays + 30).reduce((a, b) => a + b, 0));
          const onHand = dB.reduce((a, b) => a + b.quantity, 0);
          // Units that will expire unused are always surplus; beyond that, keep a buffer.
          const surplus = Math.max(sim.expiredUnits, onHand - keep);
          const km = haversineKm(fac[d.id].lat, fac[d.id].lng, fac[r.facilityId].lat, fac[r.facilityId].lng);
          const wasteShare = surplus > 0 ? sim.expiredUnits / surplus : 0;
          const score = 100 - km * 0.6 + wasteShare * 40 + Math.min(surplus / Math.max(need, 1), 1) * 20;
          return { d, dB, dFc, surplus, km, score, simBefore: sim };
        })
        .filter((x) => x.surplus > 0 && x.km <= MAX_TRANSFER_KM)
        .sort((a, b) => b.score - a.score);

      for (const donor of donors) {
        if (need <= 0) break;
        const transitDays = Math.max(1, Math.ceil(donor.km / KM_PER_TRANSIT_DAY));
        // FEFO: send the earliest-expiring stock the receiver can still use in time.
        let qty = Math.min(need, donor.surplus);
        const picked: { b: Batch; take: number }[] = [];
        for (const b of [...donor.dB].sort((a, c) => a.expiryDate.localeCompare(c.expiryDate))) {
          if (qty <= 0) break;
          const usableDays = daysBetween(ds.today, b.expiryDate) - transitDays;
          const canUse = Math.floor(rFc.slice(transitDays, transitDays + Math.max(0, usableDays)).reduce((a, c) => a + c, 0));
          const take = Math.min(b.quantity, qty, Math.max(0, canUse));
          if (take > 0) { picked.push({ b, take }); qty -= take; }
        }
        const sent = picked.reduce((a, p) => a + p.take, 0);
        if (sent < Math.min(5, need)) continue;

        const rBefore = simulateStock(rBatches(), rFc, ds.today);
        for (const p of picked) {
          p.b.quantity -= p.take;
          work.push({ ...p.b, batchId: `${p.b.batchId}-T${seq}`, facilityId: r.facilityId, quantity: p.take });
        }
        const rAfter = simulateStock(rBatches(), rFc, ds.today);
        const dAfter = simulateStock(work.filter((b) => b.facilityId === donor.d.id && b.medicineId === m.id), donor.dFc, ds.today);
        const wasteAvoided = Math.max(0, donor.simBefore.expiredUnits - dAfter.expiredUnits);

        proposals.push({
          id: `T${String(seq++).padStart(3, "0")}`, medicineId: m.id,
          fromFacilityId: donor.d.id, toFacilityId: r.facilityId, quantity: sent,
          batchIds: picked.map((p) => p.b.batchId), distanceKm: round(donor.km), transitDays,
          score: round(donor.score),
          daysOfStockBefore: rBefore.stockoutDay ?? HORIZON, daysOfStockAfter: rAfter.stockoutDay ?? HORIZON,
          wasteAvoidedUnits: wasteAvoided, valueSaved: (wasteAvoided + sent) * m.unitCost,
        });
        need -= sent;
      }
    }
  }
  return { proposals, batchesAfter: work };
}

/* ───────────────────────── 5. Procurement ─────────────────────────
 * Classic (s, S) policy: reorder point = lead-time demand + safety stock;
 * order up to lead-time + 30 days of forecast demand.
 */
function planProcurement(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, sds: Record<string, number>) {
  const recs: PurchaseRecommendation[] = [];
  for (const f of ds.facilities) for (const m of ds.medicines) {
    const k = key(f.id, m.id), fc = forecasts[k].daily;
    const mine = batches.filter((b) => b.facilityId === f.id && b.medicineId === m.id && b.quantity > 0);
    const sim = simulateStock(mine, fc, ds.today);
    const usable = sim.usable > 0 ? Math.min(sim.usable, mine.reduce((a, b) => a + b.quantity, 0) - sim.expiredUnits) : 0;
    const L = m.leadTimeDays;
    const leadDemand = fc.slice(0, L).reduce((a, b) => a + b, 0);
    const safety = Z95 * sds[k] * Math.sqrt(L);
    const reorderPoint = Math.ceil(leadDemand + safety);
    if (usable > reorderPoint) continue;

    const orderUpTo = fc.slice(0, L + 30).reduce((a, b) => a + b, 0) + safety;
    const qty = Math.ceil(Math.max(0, orderUpTo - usable) / 10) * 10;
    if (qty <= 0) continue;
    const dos = sim.stockoutDay ?? HORIZON;
    if (classify(dos, L) === "low") continue; // not actionable yet
    recs.push({
      facilityId: f.id, medicineId: m.id, quantity: qty, reorderPoint,
      projectedStockAtLeadTime: Math.round(usable - leadDemand),
      orderBy: addDays(ds.today, Math.max(0, dos - L)),
      urgency: classify(dos, L), cost: qty * m.unitCost,
    });
  }
  const order: Record<Risk, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  return recs.sort((a, b) => order[a.urgency] - order[b.urgency] || a.orderBy.localeCompare(b.orderBy));
}

/* ───────────────────────── Run everything ───────────────────────── */
export function analyse(ds: Dataset, opts: EngineOptions = {}): Analysis {
  const forecasts: Record<string, Forecast> = {};
  const sds: Record<string, number> = {};
  for (const f of ds.facilities) for (const m of ds.medicines) {
    const k = key(f.id, m.id);
    const mult = (opts.demandMultiplier ?? 1) * (opts.overrides?.[k] ?? 1);
    const r = forecastSeries(ds.history[f.id][m.id], HORIZON, mult);
    forecasts[k] = {
      facilityId: f.id, medicineId: m.id, avgDaily: r.avgDaily * mult,
      daily: r.daily, lower: r.lower, upper: r.upper, trendPerWeek: round(r.trendPerWeek),
    };
    sds[k] = r.sd * mult;
  }
  const status = buildStatus(ds, ds.batches, forecasts);
  const { proposals, batchesAfter } = proposeTransfers(ds, ds.batches, forecasts, status);
  // Procurement covers whatever redistribution could not fix.
  const procurement = planProcurement(ds, batchesAfter, forecasts, sds);

  const cost = Object.fromEntries(ds.medicines.map((m) => [m.id, m.unitCost]));
  const prevented = new Set(
    proposals.filter((p) => p.daysOfStockBefore <= 7 && p.daysOfStockAfter > 7).map((p) => key(p.toFacilityId, p.medicineId)),
  );
  return {
    today: ds.today, forecasts, status, transfers: proposals, procurement,
    summary: {
      criticalCount: status.filter((s) => s.risk === "critical").length,
      highCount: status.filter((s) => s.risk === "high").length,
      unitsAtRiskOfExpiry: status.reduce((a, s) => a + s.expiringUnits, 0),
      valueAtRiskOfExpiry: status.reduce((a, s) => a + s.expiringValue, 0),
      stockoutsPreventedByTransfers: prevented.size,
      wasteAvoidedUnits: proposals.reduce((a, p) => a + p.wasteAvoidedUnits, 0),
      wasteAvoidedValue: proposals.reduce((a, p) => a + p.wasteAvoidedUnits * cost[p.medicineId], 0),
      procurementCost: procurement.reduce((a, p) => a + p.cost, 0),
    },
  };
}
