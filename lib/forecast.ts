/**
 * Forecasting with automatic model selection.
 *
 * Four candidate methods are back-tested on the last 4 weeks of history
 * (trained only on data before that window). The method with the lowest
 * weighted absolute percentage error (WAPE) is chosen per facility×medicine,
 * and the 80% band comes from that method's measured back-test error.
 */
export type Method = "seasonal-naive" | "moving-average" | "holt-damped" | "holt-winters";
export const METHODS: Method[] = ["seasonal-naive", "moving-average", "holt-damped", "holt-winters"];
export const METHOD_LABEL: Record<Method, string> = {
  "seasonal-naive": "Seasonal naive",
  "moving-average": "Weekday moving average",
  "holt-damped": "Damped trend smoothing",
  "holt-winters": "Holt-Winters (weekly)",
};

export const BACKTEST_DAYS = 28;

function weekdayIndex(series: number[]) {
  const n = series.length;
  const window = Math.min(56, n - (n % 7));
  const tail = series.slice(n - window);
  const mean = tail.reduce((a, b) => a + b, 0) / window || 1e-9;
  const idx = Array.from({ length: 7 }, (_, k) => {
    let s = 0,
      c = 0;
    for (let i = k; i < window; i += 7) {
      s += tail[i];
      c++;
    }
    return c ? s / c / mean || 1 : 1;
  });
  return (i: number) => idx[(((i - (n - window)) % 7) + 7) % 7] || 1;
}

/** Point forecast for the next `horizon` days. */
export function predict(method: Method, series: number[], horizon: number): number[] {
  const n = series.length;
  const out: number[] = [];
  if (method === "seasonal-naive") {
    for (let h = 0; h < horizon; h++) out.push(series[n - 7 + (h % 7)]);
    return out;
  }
  const season = weekdayIndex(series);
  if (method === "moving-average") {
    let s = 0;
    for (let i = n - 28; i < n; i++) s += series[i] / season(i);
    const level = s / 28;
    for (let h = 1; h <= horizon; h++) out.push(level * season(n - 1 + h));
    return out;
  }
  if (method === "holt-damped") {
    const alpha = 0.25,
      beta = 0.08,
      phi = 0.92;
    let level = series[0] / season(0),
      trend = 0;
    for (let i = 1; i < n; i++) {
      const x = series[i] / season(i),
        pred = level + phi * trend;
      const nl = alpha * x + (1 - alpha) * pred;
      trend = beta * (nl - level) + (1 - beta) * phi * trend;
      level = nl;
    }
    let damp = 0,
      p = 1;
    for (let h = 1; h <= horizon; h++) {
      p *= phi;
      damp += p;
      out.push(Math.max(0, level + damp * trend) * season(n - 1 + h));
    }
    return out;
  }
  // Holt-Winters additive, weekly season, damped trend
  const alpha = 0.2,
    beta = 0.05,
    gamma = 0.2,
    phi = 0.95,
    m = 7;
  const first = series.slice(0, 14);
  let level = first.reduce((a, b) => a + b, 0) / 14,
    trend = 0;
  const seas = Array.from({ length: m }, (_, k) => (series[k] + series[k + 7]) / 2 - level);
  for (let i = 0; i < n; i++) {
    const s = seas[i % m],
      x = series[i];
    const nl = alpha * (x - s) + (1 - alpha) * (level + phi * trend);
    trend = beta * (nl - level) + (1 - beta) * phi * trend;
    seas[i % m] = gamma * (x - nl) + (1 - gamma) * s;
    level = nl;
  }
  let damp = 0,
    p = 1;
  for (let h = 1; h <= horizon; h++) {
    p *= phi;
    damp += p;
    out.push(Math.max(0, level + damp * trend + seas[(n - 1 + h) % m]));
  }
  return out;
}

export interface Backtest {
  method: Method; // chosen
  wape: number; // chosen method's error on the hold-out window
  baselineWape: number; // seasonal-naive error (the "no AI" baseline)
  scores: Record<Method, number>;
  rmse: number; // daily error of the chosen method, used for bands / Monte Carlo
}

function evaluate(series: number[], method: Method) {
  const train = series.slice(0, -BACKTEST_DAYS),
    test = series.slice(-BACKTEST_DAYS);
  const p = predict(method, train, BACKTEST_DAYS);
  const actual = test.reduce((a, b) => a + b, 0) || 1e-9;
  return {
    wape: test.reduce((a, x, i) => a + Math.abs(x - p[i]), 0) / actual,
    rmse: Math.sqrt(test.reduce((a, x, i) => a + (x - p[i]) ** 2, 0) / BACKTEST_DAYS),
  };
}

/**
 * Honest two-stage back-test: the method is *selected* on the 4 weeks before
 * the hold-out window, then *scored* on the final 4 weeks it never saw.
 */
export function backtest(series: number[]): Backtest {
  const selection = series.slice(0, -BACKTEST_DAYS);
  const selScores = Object.fromEntries(METHODS.map((m) => [m, evaluate(selection, m).wape])) as Record<Method, number>;
  const method = METHODS.reduce((best, m) => (selScores[m] < selScores[best] ? m : best), METHODS[0]);
  const scores = Object.fromEntries(METHODS.map((m) => [m, evaluate(series, m).wape])) as Record<Method, number>;
  const chosen = evaluate(series, method);
  return { method, wape: chosen.wape, baselineWape: scores["seasonal-naive"], scores, rmse: chosen.rmse };
}
