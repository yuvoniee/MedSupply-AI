import solver, { type SolveResult } from "javascript-lp-solver";
import type {
  Batch,
  Dataset,
  DeliveryRun,
  Facility,
  Forecast,
  Medicine,
  OutbreakAlert,
  PurchaseRecommendation,
  Risk,
  StockStatus,
  TransferProposal,
} from "./types.ts";
import { backtest, METHOD_LABEL, predict, type Backtest, type Method } from "./forecast.ts";
import { planDeliveryRuns } from "./routes.ts";
import { detectOutbreaks } from "./outbreak.ts";
import { addDays, daysBetween, haversineKm, round } from "./util.ts";

export const HORIZON = 365;
const Z80 = 1.28;
/**
 * Safety factor. Calibrated on real pharmacy sales (npm run backtest:real): demand
 * errors have heavier tails than a normal curve, so the textbook 1.65 under-protects.
 * 2.5 gave fewer stock-out days than the rule of thumb while holding less stock.
 * Essential medicines get extra protection.
 */
export const SAFETY_Z = 2.5,
  SAFETY_Z_ESSENTIAL = 3;
export const MAX_KM = 80; // ambient transfers
export const MAX_COLD_KM = 60; // 2–8 °C cool-box limit (~3 h door to door)
const KM_PER_TRANSIT_DAY = 120;

const key = (f: string, m: string) => `${f}:${m}`;

/* ───────────────────────── 1. Forecasting (model chosen by back-test) ───────────────────────── */
const btCache = new WeakMap<number[], Backtest>();
export function getBacktest(series: number[]): Backtest {
  let b = btCache.get(series);
  if (!b) {
    b = backtest(series);
    btCache.set(series, b);
  }
  return b;
}

/** Kept for the day-by-day simulator: a quick one-step forecast. */
export function forecastSeries(series: number[], horizon = HORIZON, demandMultiplier = 1, method?: Method) {
  const bt = getBacktest(series);
  const m = method ?? bt.method;
  const daily = predict(m, series, horizon).map((x) => Math.max(0, x) * demandMultiplier);
  const spread = Z80 * bt.rmse * demandMultiplier;
  const avgDaily = series.slice(-14).reduce((a, b) => a + b, 0) / 14;
  const prev = series.slice(-28, -14).reduce((a, b) => a + b, 0) / 14 || 1e-9;
  return {
    daily,
    lower: daily.map((x) => Math.max(0, x - spread)),
    upper: daily.map((x) => x + spread),
    sd: bt.rmse,
    avgDaily,
    trendPerWeek: ((avgDaily / prev) ** 0.5 - 1) * 100,
    bt,
  };
}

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

/* ───────────────────────── 4. Status ───────────────────────── */
export interface EngineOptions {
  demandMultiplier?: number;
  /** keys "F1:M05", "F1:*" or "*:M05" → demand multiplier */
  overrides?: Record<string, number>;
  monteCarlo?: boolean;
  planner?: "optimal" | "greedy";
  /** also run the other planner to compare (dashboard only) */
  comparePlanners?: boolean;
}

export interface PlanMetrics {
  transfers: number;
  unitsMoved: number;
  needCovered: number;
  needTotal: number;
  priorityCoverage: number;
  wasteAvoidedUnits: number;
  wasteAvoidedValue: number;
  km: number;
}

export interface Analysis {
  today: string;
  forecasts: Record<string, Forecast>;
  status: StockStatus[];
  transfers: TransferProposal[];
  runs: DeliveryRun[];
  procurement: PurchaseRecommendation[];
  outbreaks: OutbreakAlert[];
  planner: "optimal" | "greedy";
  plannerComparison?: { optimal: PlanMetrics; greedy: PlanMetrics };
  summary: {
    criticalCount: number;
    highCount: number;
    unitsAtRiskOfExpiry: number;
    valueAtRiskOfExpiry: number;
    stockoutsPreventedByTransfers: number;
    wasteAvoidedUnits: number;
    wasteAvoidedValue: number;
    procurementCost: number;
    forecastWape: number;
    baselineWape: number; // volume-weighted back-test error
    methodCounts: Record<string, number>;
  };
}

function classify(daysOfStock: number, leadTime: number): Risk {
  if (daysOfStock <= 7) return "critical";
  if (daysOfStock <= leadTime) return "high";
  if (daysOfStock <= leadTime + 14) return "medium";
  return "low";
}

const isAvailable = (b: Batch, today: string) => !b.availableFrom || b.availableFrom <= today;

function buildStatus(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, mc: boolean): StockStatus[] {
  const out: StockStatus[] = [];
  for (const f of ds.facilities)
    for (const m of ds.medicines) {
      const fc = forecasts[key(f.id, m.id)];
      const mine = batches.filter((b) => b.facilityId === f.id && b.medicineId === m.id && b.quantity > 0);
      const sim = simulateStock(mine, fc.daily, ds.today);
      const onHand = mine.filter((b) => isAvailable(b, ds.today)).reduce((a, b) => a + b.quantity, 0);
      const inTransit = mine.filter((b) => !isAvailable(b, ds.today)).reduce((a, b) => a + b.quantity, 0);
      const notStocked = onHand === 0 && inTransit === 0 && ds.history[f.id][m.id].slice(-56).every((x) => x === 0);
      const dos = notStocked ? HORIZON : (sim.stockoutDay ?? HORIZON);
      const s: StockStatus = {
        facilityId: f.id,
        medicineId: m.id,
        onHand,
        inTransit,
        notStocked,
        usableOnHand: onHand + inTransit - sim.expiredUnits,
        avgDaily: round(fc.avgDaily),
        daysOfStock: dos,
        stockoutDate: notStocked || sim.stockoutDay === null ? null : addDays(ds.today, sim.stockoutDay),
        risk: notStocked ? "low" : classify(dos, m.leadTimeDays),
        expiringUnits: sim.expiredUnits,
        expiringValue: sim.expiredUnits * m.unitCost,
        nextExpiry: mine.length ? mine.map((b) => b.expiryDate).sort()[0] : null,
      };
      if (mc && !notStocked) {
        const r = monteCarlo(mine, fc.daily, fc.rmse, ds.today, m.leadTimeDays, `${ds.today}${f.id}${m.id}`);
        s.pStockout7 = r.p7;
        s.pStockoutLead = r.pLead;
        s.daysP10 = r.p10;
        s.daysP90 = r.p90;
      }
      out.push(s);
    }
  return out;
}

/* ───────────────────────── 5. Redistribution planning ─────────────────────────
 * Needs: facilities that will run out before lead time + 7 days want enough
 * to reach lead time + 14 days of cover.
 * Supply: a donor may give stock that will expire unused, plus anything
 * beyond its own lead time + 30 days of cover. Only stock already on the shelf.
 * Constraints: distance limits, cold chain (both ends need a fridge, shorter
 * trips), and near-expiry stock only to a receiver that can use it in time.
 * Two planners: "optimal" solves a linear program over the whole network;
 * "greedy" serves the most urgent receiver first from its best donor.
 */
interface Need {
  r: Facility;
  need: number;
  weight: number;
  dos: number;
}
interface Supply {
  d: Facility;
  surplus: number;
  expiring: number;
  nextExpiry: string | null;
}
interface Alloc {
  m: Medicine;
  d: Facility;
  r: Facility;
  qty: number;
}

function priorityWeight(m: Medicine, dos: number) {
  return (1 + 10 / (1 + dos)) * (m.essential ? 1.5 : 1);
}
function canShip(m: Medicine, d: Facility, r: Facility) {
  const km = haversineKm(d.lat, d.lng, r.lat, r.lng);
  if (m.coldChain) return d.coldStorage && r.coldStorage && km <= MAX_COLD_KM ? km : null;
  return km <= MAX_KM ? km : null;
}

function needsAndSupply(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, status: StockStatus[], m: Medicine) {
  const needs: Need[] = [];
  const supply: Supply[] = [];
  for (const s of status.filter((x) => x.medicineId === m.id && !x.notStocked)) {
    const f = ds.facilities.find((x) => x.id === s.facilityId)!;
    const fc = forecasts[key(f.id, m.id)].daily;
    const mine = batches.filter((b) => b.facilityId === f.id && b.medicineId === m.id && b.quantity > 0);
    if (s.daysOfStock <= m.leadTimeDays + 7 && (!m.coldChain || f.coldStorage)) {
      const sim = simulateStock(mine, fc, ds.today);
      const need = Math.ceil(fc.slice(0, m.leadTimeDays + 14).reduce((a, b) => a + b, 0)) - sim.usable;
      if (need > 0) needs.push({ r: f, need, weight: priorityWeight(m, s.daysOfStock), dos: s.daysOfStock });
    } else {
      const shelf = mine.filter((b) => isAvailable(b, ds.today));
      const onShelf = shelf.reduce((a, b) => a + b.quantity, 0);
      const keep = Math.ceil(fc.slice(0, m.leadTimeDays + 30).reduce((a, b) => a + b, 0));
      const sim = simulateStock(shelf, fc, ds.today);
      const surplus = Math.max(sim.expiredUnits, onShelf - keep);
      if (surplus > 0)
        supply.push({ d: f, surplus, expiring: sim.expiredUnits, nextExpiry: shelf.map((b) => b.expiryDate).sort()[0] ?? null });
    }
  }
  return { needs, supply };
}

function allocateGreedy(m: Medicine, needs: Need[], supply: Supply[]): Alloc[] {
  const left = new Map(supply.map((s) => [s.d.id, s.surplus]));
  const out: Alloc[] = [];
  for (const n of [...needs].sort((a, b) => b.weight - a.weight)) {
    let need = n.need;
    const donors = supply
      .map((s) => ({ s, km: canShip(m, s.d, n.r) }))
      .filter((x) => x.km !== null && (left.get(x.s.d.id) ?? 0) > 0)
      .sort((a, b) => a.km! - b.km!);
    for (const { s } of donors) {
      if (need <= 0) break;
      const q = Math.min(need, left.get(s.d.id)!);
      out.push({ m, d: s.d, r: n.r, qty: q });
      left.set(s.d.id, left.get(s.d.id)! - q);
      need -= q;
    }
  }
  return out;
}

function allocateOptimal(ds: Dataset, forecasts: Record<string, Forecast>, m: Medicine, needs: Need[], supply: Supply[]): Alloc[] {
  if (!needs.length || !supply.length) return [];
  const constraints: Record<string, { max: number }> = {};
  const variables: Record<string, Record<string, number>> = {};
  for (const s of supply) {
    constraints[`sup_${s.d.id}`] = { max: s.surplus };
    constraints[`exp_${s.d.id}`] = { max: s.expiring };
  }
  for (const n of needs) constraints[`need_${n.r.id}`] = { max: n.need };
  for (const s of supply)
    for (const n of needs) {
      const km = canShip(m, s.d, n.r);
      if (km === null) continue;
      const value = n.weight * 100 - km * 0.5;
      variables[`x|${s.d.id}|${n.r.id}`] = { value, [`sup_${s.d.id}`]: 1, [`need_${n.r.id}`]: 1 };
      // the expiring pool: same move, extra credit for rescuing stock — but only what the receiver can use before it expires
      if (s.expiring > 0 && s.nextExpiry) {
        const usableDays = Math.max(0, daysBetween(ds.today, s.nextExpiry) - Math.max(1, Math.ceil(km / KM_PER_TRANSIT_DAY)));
        const canUse = Math.floor(forecasts[key(n.r.id, m.id)].daily.slice(0, usableDays).reduce((a, b) => a + b, 0));
        if (canUse > 0) {
          constraints[`use_${s.d.id}_${n.r.id}`] = { max: canUse };
          variables[`y|${s.d.id}|${n.r.id}`] = {
            value: value + 60,
            [`sup_${s.d.id}`]: 1,
            [`exp_${s.d.id}`]: 1,
            [`need_${n.r.id}`]: 1,
            [`use_${s.d.id}_${n.r.id}`]: 1,
          };
        }
      }
    }
  const res = solver.Solve({ optimize: "value", opType: "max", constraints, variables }) as SolveResult;
  if (!res.feasible) return [];
  const byPair = new Map<string, number>();
  for (const [k, v] of Object.entries(res)) {
    if (!k.includes("|") || typeof v !== "number" || v <= 0) continue;
    const [, d, r] = k.split("|");
    byPair.set(`${d}|${r}`, (byPair.get(`${d}|${r}`) ?? 0) + v);
  }
  const fac = (id: string) => ds.facilities.find((f) => f.id === id)!;
  return [...byPair].map(([p, q]) => {
    const [d, r] = p.split("|");
    return { m, d: fac(d), r: fac(r), qty: Math.floor(q) };
  });
}

/** Turn allocations into concrete batch-level proposals, applying each to a working copy. */
function materialise(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, allocs: Alloc[], mc: boolean) {
  const work = batches.map((b) => ({ ...b }));
  const proposals: TransferProposal[] = [];
  let seq = 1;
  for (const a of allocs.filter((x) => x.qty >= 5)) {
    const { m, d, r } = a;
    const km = haversineKm(d.lat, d.lng, r.lat, r.lng);
    const transitDays = Math.max(1, Math.ceil(km / KM_PER_TRANSIT_DAY));
    const rFc = forecasts[key(r.id, m.id)].daily,
      dFc = forecasts[key(d.id, m.id)].daily;
    const rB = () => work.filter((b) => b.facilityId === r.id && b.medicineId === m.id);
    const dB = () => work.filter((b) => b.facilityId === d.id && b.medicineId === m.id);
    const rBefore = simulateStock(rB(), rFc, ds.today),
      dBefore = simulateStock(dB(), dFc, ds.today);

    let qty = a.qty;
    const picked: { b: Batch; take: number }[] = [];
    for (const b of dB()
      .filter((x) => x.quantity > 0 && isAvailable(x, ds.today))
      .sort((x, y) => x.expiryDate.localeCompare(y.expiryDate))) {
      if (qty <= 0) break;
      const usableDays = daysBetween(ds.today, b.expiryDate) - transitDays;
      const canUse = Math.floor(rFc.slice(transitDays, transitDays + Math.max(0, usableDays)).reduce((x, y) => x + y, 0));
      const take = Math.min(b.quantity, qty, Math.max(0, canUse));
      if (take > 0) {
        picked.push({ b, take });
        qty -= take;
      }
    }
    const sent = picked.reduce((x, p) => x + p.take, 0);
    if (sent < 5) continue;
    const id = `T${String(seq++).padStart(3, "0")}`;
    for (const p of picked) {
      p.b.quantity -= p.take;
      work.push({
        ...p.b,
        batchId: `${p.b.batchId}>${r.id}`,
        facilityId: r.id,
        quantity: p.take,
        availableFrom: addDays(ds.today, transitDays),
        source: `transfer ${id}`,
      });
    }
    const rAfter = simulateStock(rB(), rFc, ds.today),
      dAfter = simulateStock(dB(), dFc, ds.today);
    const wasteAvoided = Math.max(0, dBefore.expiredUnits - dAfter.expiredUnits);
    const coverAfter = rAfter.stockoutDay ?? HORIZON,
      coverBefore = rBefore.stockoutDay ?? HORIZON;
    if (coverAfter - coverBefore < 2 && wasteAvoided === 0) {
      // too small to be worth a trip (under 2 extra days of cover, nothing rescued): undo and skip
      for (const p of picked) p.b.quantity += p.take;
      work.splice(work.length - picked.length, picked.length);
      seq--;
      continue;
    }
    proposals.push({
      id,
      medicineId: m.id,
      fromFacilityId: d.id,
      toFacilityId: r.id,
      quantity: sent,
      batchIds: picked.map((p) => p.b.batchId),
      distanceKm: round(km),
      transitDays,
      score: 0,
      daysOfStockBefore: rBefore.stockoutDay ?? HORIZON,
      daysOfStockAfter: rAfter.stockoutDay ?? HORIZON,
      wasteAvoidedUnits: wasteAvoided,
      valueSaved: (wasteAvoided + sent) * m.unitCost,
      coldChain: m.coldChain,
      crates: Math.max(1, Math.ceil(sent / m.unitsPerCrate)),
      donorSafeProb: mc
        ? 1 -
          monteCarlo(dB(), dFc, forecasts[key(d.id, m.id)].rmse, ds.today, m.leadTimeDays, `donor${id}${ds.today}`, 200, m.leadTimeDays + 7)
            .pLead
        : undefined,
    });
  }
  return { proposals, batchesAfter: work };
}

function plan(ds: Dataset, forecasts: Record<string, Forecast>, status: StockStatus[], planner: "optimal" | "greedy", mc: boolean) {
  const allocs: Alloc[] = [];
  let needTotal = 0,
    priorityTotal = 0;
  const needByKey = new Map<string, Need>();
  for (const m of ds.medicines) {
    const { needs, supply } = needsAndSupply(ds, ds.batches, forecasts, status, m);
    for (const n of needs) {
      needTotal += n.need;
      priorityTotal += n.need * n.weight;
      needByKey.set(key(n.r.id, m.id), n);
    }
    allocs.push(...(planner === "optimal" ? allocateOptimal(ds, forecasts, m, needs, supply) : allocateGreedy(m, needs, supply)));
  }
  const { proposals, batchesAfter } = materialise(ds, ds.batches, forecasts, allocs, mc);
  const cost = Object.fromEntries(ds.medicines.map((m) => [m.id, m.unitCost]));
  const metrics: PlanMetrics = {
    transfers: proposals.length,
    unitsMoved: proposals.reduce((a, p) => a + p.quantity, 0),
    needCovered: proposals.reduce((a, p) => a + p.quantity, 0),
    needTotal,
    priorityCoverage: priorityTotal
      ? proposals.reduce((a, p) => a + p.quantity * (needByKey.get(key(p.toFacilityId, p.medicineId))?.weight ?? 1), 0) / priorityTotal
      : 1,
    wasteAvoidedUnits: proposals.reduce((a, p) => a + p.wasteAvoidedUnits, 0),
    wasteAvoidedValue: proposals.reduce((a, p) => a + p.wasteAvoidedUnits * cost[p.medicineId], 0),
    km: proposals.reduce((a, p) => a + p.distanceKm, 0),
  };
  return { proposals, batchesAfter, metrics };
}

/* ───────────────────────── 6. Procurement ───────────────────────── */
function planProcurement(ds: Dataset, batches: Batch[], forecasts: Record<string, Forecast>, status: StockStatus[]) {
  const recs: PurchaseRecommendation[] = [];
  for (const f of ds.facilities)
    for (const m of ds.medicines) {
      const k = key(f.id, m.id),
        fc = forecasts[k].daily;
      if (status.find((s) => s.facilityId === f.id && s.medicineId === m.id)?.notStocked) continue;
      const mine = batches.filter((b) => b.facilityId === f.id && b.medicineId === m.id && b.quantity > 0);
      const sim = simulateStock(mine, fc, ds.today);
      const usable = Math.max(0, mine.reduce((a, b) => a + b.quantity, 0) - sim.expiredUnits); // includes stock in transit
      const L = m.leadTimeDays;
      const leadDemand = fc.slice(0, L).reduce((a, b) => a + b, 0);
      const safety = (m.essential ? SAFETY_Z_ESSENTIAL : SAFETY_Z) * forecasts[k].rmse * Math.sqrt(L);
      const reorderPoint = Math.ceil(leadDemand + safety);
      if (usable > reorderPoint) continue;
      const dos = sim.stockoutDay ?? HORIZON;
      if (classify(dos, L) === "low") continue;
      const qty = Math.ceil(Math.max(0, fc.slice(0, L + 30).reduce((a, b) => a + b, 0) + safety - usable) / 10) * 10;
      if (qty <= 0) continue;
      recs.push({
        facilityId: f.id,
        medicineId: m.id,
        quantity: qty,
        reorderPoint,
        projectedStockAtLeadTime: Math.round(usable - leadDemand),
        orderBy: addDays(ds.today, Math.max(0, dos - L)),
        urgency: classify(dos, L),
        cost: qty * m.unitCost,
      });
    }
  const order: Record<Risk, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  return recs.sort((a, b) => order[a.urgency] - order[b.urgency] || a.orderBy.localeCompare(b.orderBy));
}

/* ───────────────────────── Run everything ───────────────────────── */
export function demandMultiplierFor(opts: EngineOptions, f: string, m: string) {
  const o = opts.overrides ?? {};
  return (opts.demandMultiplier ?? 1) * (o[`${f}:${m}`] ?? 1) * (o[`${f}:*`] ?? 1) * (o[`*:${m}`] ?? 1);
}

export function analyse(ds: Dataset, opts: EngineOptions = {}): Analysis {
  const mc = opts.monteCarlo ?? false;
  const planner = opts.planner ?? "optimal";
  const forecasts: Record<string, Forecast> = {};
  let wNum = 0,
    wBase = 0,
    wDen = 0;
  const methodCounts: Record<string, number> = {};
  for (const f of ds.facilities)
    for (const m of ds.medicines) {
      const k = key(f.id, m.id);
      const series = ds.history[f.id][m.id];
      const mult = demandMultiplierFor(opts, f.id, m.id);
      const r = forecastSeries(series, HORIZON, mult);
      forecasts[k] = {
        facilityId: f.id,
        medicineId: m.id,
        avgDaily: r.avgDaily * mult,
        daily: r.daily,
        lower: r.lower,
        upper: r.upper,
        trendPerWeek: round(r.trendPerWeek),
        method: METHOD_LABEL[r.bt.method],
        wape: r.bt.wape,
        baselineWape: r.bt.baselineWape,
        rmse: r.bt.rmse * mult,
      };
      const vol = series.slice(-28).reduce((a, b) => a + b, 0);
      if (vol > 0) {
        wNum += r.bt.wape * vol;
        wBase += r.bt.baselineWape * vol;
        wDen += vol;
        methodCounts[METHOD_LABEL[r.bt.method]] = (methodCounts[METHOD_LABEL[r.bt.method]] ?? 0) + 1;
      }
    }
  const status = buildStatus(ds, ds.batches, forecasts, mc);
  const main = plan(ds, forecasts, status, planner, mc);
  const other = opts.comparePlanners ? plan(ds, forecasts, status, planner === "optimal" ? "greedy" : "optimal", false) : null;
  const procurement = planProcurement(ds, main.batchesAfter, forecasts, status);
  const proposals = main.proposals;
  const prevented = new Set(
    proposals.filter((p) => p.daysOfStockBefore <= 7 && p.daysOfStockAfter > 7).map((p) => key(p.toFacilityId, p.medicineId)),
  );

  return {
    today: ds.today,
    forecasts,
    status,
    transfers: proposals,
    procurement,
    planner,
    runs: planDeliveryRuns(ds, proposals),
    outbreaks: detectOutbreaks(ds),
    plannerComparison: other
      ? planner === "optimal"
        ? { optimal: main.metrics, greedy: other.metrics }
        : { optimal: other.metrics, greedy: main.metrics }
      : undefined,
    summary: {
      criticalCount: status.filter((s) => s.risk === "critical").length,
      highCount: status.filter((s) => s.risk === "high").length,
      unitsAtRiskOfExpiry: status.reduce((a, s) => a + s.expiringUnits, 0),
      valueAtRiskOfExpiry: status.reduce((a, s) => a + s.expiringValue, 0),
      stockoutsPreventedByTransfers: prevented.size,
      wasteAvoidedUnits: main.metrics.wasteAvoidedUnits,
      wasteAvoidedValue: main.metrics.wasteAvoidedValue,
      procurementCost: procurement.reduce((a, p) => a + p.cost, 0),
      forecastWape: wDen ? wNum / wDen : 0,
      baselineWape: wDen ? wBase / wDen : 0,
      methodCounts,
    },
  };
}
