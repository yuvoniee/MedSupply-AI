/**
 * Back-test the MedSupply forecasting engine on REAL pharmacy data.
 *
 * Data: data/real/salesdaily.csv: daily sales of 8 ATC drug groups at one
 * pharmacy, Jan 2014 – Oct 2019 (Kaggle "Pharma sales data", via GitHub
 * manishkk34/Pharma_Sales_Prediction). Values are sold quantities.
 *
 * Method (no peeking at the future):
 *  • Rolling origin: every 7 days over the last 52 weeks.
 *  • At each origin the engine sees only the previous 180 days, exactly as
 *    in the app; it picks its model with the same two-stage back-test.
 *  • It forecasts the next 28 days, scored against what was actually sold.
 *  • Stock policy replay: weekly ordering with a 7-day lead time, using
 *    (a) MedSupply: forecast + safety stock from the model's measured error,
 *    (b) a common rule of thumb: order up to 3 weeks of the last 4 weeks' average.
 *
 * Run: npm run backtest:real   (writes data/real/backtest-results.json)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { backtest, predict, METHOD_LABEL, type Method } from "../lib/forecast.ts";

const GROUPS: Record<string, string> = {
  M01AB: "Anti-inflammatory (acetic acid derivatives, e.g. diclofenac)",
  M01AE: "Anti-inflammatory (propionic acid derivatives, e.g. ibuprofen)",
  N02BA: "Analgesic (salicylic acid, e.g. aspirin)",
  N02BE: "Analgesic (anilides, e.g. paracetamol)",
  N05B: "Anxiolytics",
  N05C: "Hypnotics and sedatives",
  R03: "Asthma / obstructive airway drugs",
  R06: "Antihistamines",
};
const HISTORY = 180,
  HORIZON = 28,
  STEP = 7,
  ORIGINS = 52,
  LEAD = 7,
  REVIEW = 7,
  Z = 2.5; // calibrated: see the safety-factor curve below (1.645 textbook value under-protects on real data)

const lines = readFileSync(new URL("../data/real/salesdaily.csv", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/);
const head = lines[0].split(",");
const rows = lines.slice(1).map((l) => l.split(","));
const dates = rows.map((r) => {
  const [m, d, y] = r[0].split("/");
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
});
const series = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, rows.map((r) => Math.max(0, Number(r[head.indexOf(g)]) || 0))]));
const N = dates.length;

/** Weekly order-up-to policy, 7-day lead time, over the final 52 weeks. */
function replayStock(s: number[], orderUpTo: (o: number) => number) {
  const start = N - STEP * ORIGINS - LEAD;
  let stock = orderUpTo(start),
    stockoutDays = 0,
    unmet = 0,
    demand = 0,
    stockSum = 0,
    days = 0;
  const pipeline: { arrive: number; qty: number }[] = [];
  for (let t = start; t < N; t++) {
    for (const p of pipeline.filter((x) => x.arrive === t)) stock += p.qty;
    if ((t - start) % REVIEW === 0) {
      const onOrder = pipeline.filter((x) => x.arrive > t).reduce((a, x) => a + x.qty, 0);
      const q = Math.max(0, orderUpTo(t) - stock - onOrder);
      if (q > 0) pipeline.push({ arrive: t + LEAD, qty: q });
    }
    const d = s[t];
    demand += d;
    if (d > stock) {
      unmet += d - stock;
      stockoutDays++;
      stock = 0;
    } else stock -= d;
    stockSum += stock;
    days++;
  }
  return { stockoutDays, unmet, demand, avgStock: stockSum / days, days };
}
/** MedSupply plan for a given safety factor z (cached forecasts per origin). */
const fcCache = new Map<string, { f: number; rmse: number }>();
function msOrderUpTo(g: string, s: number[], z: number) {
  return (t: number) => {
    const k = g + t;
    let c = fcCache.get(k);
    if (!c) {
      const hist = s.slice(t - HISTORY, t);
      const bt = backtest(hist);
      c = { f: predict(bt.method as Method, hist, LEAD + REVIEW).reduce((a, x) => a + Math.max(0, x), 0), rmse: bt.rmse };
      fcCache.set(k, c);
    }
    return c.f + z * c.rmse * Math.sqrt(LEAD + REVIEW);
  };
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

interface Acc {
  absErr: number;
  absErrNaive: number;
  actual: number;
  inBand: number;
  points: number;
  methods: Record<string, number>;
}
const perGroup: Record<string, unknown> = {};
const T: Acc = { absErr: 0, absErrNaive: 0, actual: 0, inBand: 0, points: 0, methods: {} };
const policyTotals = {
  ms: { stockoutDays: 0, unmet: 0, demand: 0, avgStock: 0 },
  rule: { stockoutDays: 0, unmet: 0, demand: 0, avgStock: 0 },
};

for (const [g, s] of Object.entries(series)) {
  const A: Acc = { absErr: 0, absErrNaive: 0, actual: 0, inBand: 0, points: 0, methods: {} };
  const first = N - HORIZON - STEP * (ORIGINS - 1);
  for (let o = first; o + HORIZON <= N; o += STEP) {
    const hist = s.slice(o - HISTORY, o);
    const bt = backtest(hist);
    const f = predict(bt.method as Method, hist, HORIZON).map((x) => Math.max(0, x));
    const naive = predict("seasonal-naive", hist, HORIZON).map((x) => Math.max(0, x));
    const actual = s.slice(o, o + HORIZON);
    const band = 1.2816 * bt.rmse; // 80% interval, as in the app
    actual.forEach((y, i) => {
      A.absErr += Math.abs(f[i] - y);
      A.absErrNaive += Math.abs(naive[i] - y);
      A.actual += y;
      A.points++;
      if (y >= f[i] - band && y <= f[i] + band) A.inBand++;
    });
    A.methods[bt.method] = (A.methods[bt.method] ?? 0) + 1;
  }

  const replay = (orderUpTo: (o: number) => number) => replayStock(s, orderUpTo);
  const ms = replay(msOrderUpTo(g, s, Z));
  const rule = replay((t) => (sum(s.slice(t - 28, t)) / 28) * 21);
  for (const [k, v] of [
    ["ms", ms],
    ["rule", rule],
  ] as const) {
    policyTotals[k].stockoutDays += v.stockoutDays;
    policyTotals[k].unmet += v.unmet;
    policyTotals[k].demand += v.demand;
    policyTotals[k].avgStock += v.avgStock;
  }

  perGroup[g] = {
    name: GROUPS[g],
    wape: +(A.absErr / A.actual).toFixed(3),
    naiveWape: +(A.absErrNaive / A.actual).toFixed(3),
    bandCoverage: +(A.inBand / A.points).toFixed(3),
    modelsChosen: Object.fromEntries(Object.entries(A.methods).map(([m, n]) => [METHOD_LABEL[m as Method], n])),
    policy: {
      medsupply: { stockoutDays: ms.stockoutDays, fillRate: +(1 - ms.unmet / ms.demand).toFixed(3), avgStock: +ms.avgStock.toFixed(1) },
      ruleOfThumb: {
        stockoutDays: rule.stockoutDays,
        fillRate: +(1 - rule.unmet / rule.demand).toFixed(3),
        avgStock: +rule.avgStock.toFixed(1),
      },
      days: ms.days,
    },
  };
  T.absErr += A.absErr;
  T.absErrNaive += A.absErrNaive;
  T.actual += A.actual;
  T.inBand += A.inBand;
  T.points += A.points;
}

/* Fair comparison: sweep how cautious each policy is, then compare stock-outs at equal average stock. */
const curve = (mk: (g: string, s: number[], p: number) => (t: number) => number, params: number[]) =>
  params.map((p) => {
    let so = 0,
      unmet = 0,
      dem = 0,
      avg = 0;
    for (const [g, s] of Object.entries(series)) {
      const r = replayStock(s, mk(g, s, p));
      so += r.stockoutDays;
      unmet += r.unmet;
      dem += r.demand;
      avg += r.avgStock;
    }
    return { param: p, stockoutDays: so, fillRate: +(1 - unmet / dem).toFixed(4), avgStock: +avg.toFixed(1) };
  });
const msCurve = curve((g, s, z) => msOrderUpTo(g, s, z), [0.5, 1, 1.645, 2, 2.5, 3, 3.5, 4, 5]);
const ruleCurve = curve((_g, s, w) => (t) => (s.slice(t - 28, t).reduce((a, b) => a + b, 0) / 28) * 7 * w, [2, 2.5, 3, 3.5, 4, 5, 6]);
/** Linear interpolation of stock-out days on the MedSupply curve at a given stock level. */
function msAtStock(stock: number) {
  const c = [...msCurve].sort((a, b) => a.avgStock - b.avgStock);
  if (stock <= c[0].avgStock || stock >= c[c.length - 1].avgStock) return null;
  const i = c.findIndex((x) => x.avgStock >= stock);
  const a = c[i - 1],
    b = c[i],
    w = (stock - a.avgStock) / (b.avgStock - a.avgStock);
  return {
    stockoutDays: +(a.stockoutDays + w * (b.stockoutDays - a.stockoutDays)).toFixed(1),
    fillRate: +(a.fillRate + w * (b.fillRate - a.fillRate)).toFixed(4),
  };
}
/** Stock MedSupply needs to match a given number of stock-out days. */
function msStockFor(stockoutDays: number) {
  const c = [...msCurve].sort((a, b) => b.stockoutDays - a.stockoutDays);
  const i = c.findIndex((x) => x.stockoutDays <= stockoutDays);
  if (i <= 0) return null;
  const a = c[i - 1],
    b = c[i],
    w = (a.stockoutDays - stockoutDays) / (a.stockoutDays - b.stockoutDays);
  return +(a.avgStock + w * (b.avgStock - a.avgStock)).toFixed(1);
}
const sameService = ruleCurve.map((r) => {
  const ms = msStockFor(r.stockoutDays);
  return {
    ruleWeeksOfCover: r.param,
    stockoutDays: r.stockoutDays,
    ruleStock: r.avgStock,
    medsupplyStock: ms,
    stockSaving: ms ? +(1 - ms / r.avgStock).toFixed(3) : null,
  };
});
const sameStock = ruleCurve.map((r) => ({
  ruleWeeksOfCover: r.param,
  avgStock: r.avgStock,
  ruleStockoutDays: r.stockoutDays,
  ruleFill: r.fillRate,
  medsupply: msAtStock(r.avgStock),
}));

const result = {
  dataset: "Pharma sales data (Kaggle), one pharmacy, daily sales of 8 ATC groups",
  period: { from: dates[0], to: dates[N - 1], days: N },
  evaluated: {
    from: dates[N - HORIZON - STEP * (ORIGINS - 1)],
    to: dates[N - 1],
    origins: ORIGINS,
    horizonDays: HORIZON,
    historyDays: HISTORY,
  },
  overall: {
    wape: +(T.absErr / T.actual).toFixed(3),
    naiveWape: +(T.absErrNaive / T.actual).toFixed(3),
    improvementVsNaive: +(1 - T.absErr / T.absErrNaive).toFixed(3),
    bandCoverage80: +(T.inBand / T.points).toFixed(3),
    policy: {
      medsupply: {
        stockoutDays: policyTotals.ms.stockoutDays,
        fillRate: +(1 - policyTotals.ms.unmet / policyTotals.ms.demand).toFixed(4),
        avgStock: +policyTotals.ms.avgStock.toFixed(1),
      },
      ruleOfThumb: {
        stockoutDays: policyTotals.rule.stockoutDays,
        fillRate: +(1 - policyTotals.rule.unmet / policyTotals.rule.demand).toFixed(4),
        avgStock: +policyTotals.rule.avgStock.toFixed(1),
      },
    },
  },
  tradeoff: { medsupplyBySafetyFactor: msCurve, ruleByWeeksOfCover: ruleCurve, atEqualStock: sameStock, atEqualStockouts: sameService },
  groups: perGroup,
};
writeFileSync(new URL("../data/real/backtest-results.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log(
  `Real data: ${result.period.from} → ${result.period.to}; evaluated ${result.evaluated.from} → ${result.evaluated.to}, ${ORIGINS} weekly origins × ${HORIZON}-day forecasts`,
);
console.log(
  `Forecast error (WAPE): MedSupply ${pct(result.overall.wape)} vs seasonal-naive ${pct(result.overall.naiveWape)} → ${pct(result.overall.improvementVsNaive)} lower error`,
);
console.log(`80% band actually contained ${pct(result.overall.bandCoverage80)} of real days`);
const P = result.overall.policy;
console.log(
  `Stock replay (8 groups × 1 year): MedSupply ${P.medsupply.stockoutDays} stock-out days, fill ${pct(P.medsupply.fillRate)}, avg stock ${P.medsupply.avgStock} | rule of thumb ${P.ruleOfThumb.stockoutDays} days, fill ${pct(P.ruleOfThumb.fillRate)}, avg stock ${P.ruleOfThumb.avgStock}`,
);
console.log("\nAt equal average stock (fair comparison):");
for (const x of sameStock)
  console.log(
    `  stock ${x.avgStock.toFixed(0).padStart(5)}: rule of thumb ${String(x.ruleStockoutDays).padStart(3)} stock-out days (fill ${pct(x.ruleFill)})  |  MedSupply ${x.medsupply ? `${x.medsupply.stockoutDays} days (fill ${pct(x.medsupply.fillRate)})` : "outside range"}`,
  );
console.log("\nAt equal stock-outs (stock needed):");
for (const x of sameService)
  if (x.medsupplyStock)
    console.log(
      `  ${String(x.stockoutDays).padStart(3)} stock-out days: rule of thumb needs ${x.ruleStock.toFixed(0)}, MedSupply ${x.medsupplyStock.toFixed(0)} (${pct(x.stockSaving!)} less stock)`,
    );
console.log("\nPer drug group (default settings):");
for (const [g, v] of Object.entries(perGroup) as [
  string,
  {
    wape: number;
    naiveWape: number;
    bandCoverage: number;
    policy: { medsupply: { stockoutDays: number }; ruleOfThumb: { stockoutDays: number } };
  },
][])
  console.log(
    `  ${g.padEnd(6)} WAPE ${pct(v.wape).padStart(6)} (naive ${pct(v.naiveWape).padStart(6)})  band ${pct(v.bandCoverage).padStart(6)}  stock-out days ${v.policy.medsupply.stockoutDays} vs ${v.policy.ruleOfThumb.stockoutDays}`,
  );
