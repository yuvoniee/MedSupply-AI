import type {
  Batch,
  Dataset,
  DeliveryRun,
  Forecast,
  OutbreakAlert,
  PurchaseRecommendation,
  StockStatus,
  TransferProposal,
} from "./types.ts";
import { backtest, METHOD_LABEL, predict, type Backtest, type Method } from "./forecast.ts";
import { planDeliveryRuns } from "./routes.ts";
import { detectOutbreaks } from "./outbreak.ts";
import { addDays, round } from "./util.ts";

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

/* ───────────────────────── 2. Stock simulation: see simulation.ts ───────────────────────── */
export { HORIZON, SAFETY_Z, SAFETY_Z_ESSENTIAL, MAX_KM, MAX_COLD_KM } from "./rules.ts";
import { classify, HORIZON, isAvailable, key, Z80 } from "./rules.ts";
import { plan, planProcurement } from "./planner.ts";
export { simulateStock, monteCarlo, type SimResult, type MonteCarlo } from "./simulation.ts";
import { simulateStock, monteCarlo } from "./simulation.ts";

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
