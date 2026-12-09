"use client";
import type { Analysis } from "@/lib/engine.ts";
import type { Dataset } from "@/lib/types.ts";
import RealDataCard from "@/components/RealDataCard.tsx";
import { BACKTEST_DAYS } from "@/lib/forecast.ts";

export default function AccuracyPanel({ ds, a }: { ds: Dataset; a: Analysis }) {
  const s = a.summary;
  const better = s.baselineWape ? Math.round((1 - s.forecastWape / s.baselineWape) * 100) : 0;
  const rows = ds.medicines.map((m) => {
    let num = 0,
      base = 0,
      den = 0;
    const methods: Record<string, number> = {};
    for (const f of ds.facilities) {
      const fc = a.forecasts[`${f.id}:${m.id}`];
      const vol = ds.history[f.id][m.id].slice(-BACKTEST_DAYS).reduce((x, y) => x + y, 0);
      if (!vol) continue;
      num += fc.wape * vol;
      base += fc.baselineWape * vol;
      den += vol;
      methods[fc.method] = (methods[fc.method] ?? 0) + 1;
    }
    return { m, wape: den ? num / den : 0, base: den ? base / den : 0, methods };
  });
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  return (
    <div className="space-y-4">
      <RealDataCard />
      <div className="grid gap-3 md:grid-cols-3">
        <Card big={pct(s.forecastWape)} label="forecast error (WAPE) on 4 unseen weeks" tone="text-blue-700" />
        <Card big={pct(s.baselineWape)} label="error of a naive 'same as last week' forecast" tone="text-slate-500" />
        <Card big={`${better}%`} label="more accurate than the naive baseline" tone="text-emerald-700" />
      </div>
      <details className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-600">
        <summary className="cursor-pointer select-none list-none font-medium text-blue-700 hover:text-blue-800">
          ⓘ How this is measured
        </summary>
        <div className="mt-2">
          {" "}
          For each of the {ds.facilities.length * ds.medicines.length} facility × medicine series, four methods compete: seasonal naive,
          weekday-adjusted moving average, damped-trend smoothing and Holt-Winters. The winner is <i>chosen</i> on the 4 weeks before the
          test window, then <i>scored</i> on the last {BACKTEST_DAYS} days it never saw, so the reported error is not flattered by the
          selection. The chosen model&apos;s measured error also sets the forecast band and the noise in the stock-out probability
          simulation.
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(s.methodCounts)
              .sort((x, y) => y[1] - x[1])
              .map(([k, v]) => (
                <span key={k} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs">
                  {k}: <b>{v}</b>
                </span>
              ))}
          </div>
        </div>
      </details>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="px-4 py-3 font-medium">Medicine</th>
              <th className="px-3 text-right font-medium">MedSupply error</th>
              <th className="px-3 text-right font-medium">Naive error</th>
              <th className="px-3 font-medium">Improvement</th>
              <th className="px-3 font-medium">Models chosen</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const imp = r.base ? 1 - r.wape / r.base : 0;
              return (
                <tr key={r.m.id} className="border-t border-slate-100">
                  <td className="px-4 py-2">{r.m.name}</td>
                  <td className="px-3 text-right font-medium tabular">{pct(r.wape)}</td>
                  <td className="px-3 text-right tabular text-slate-500">{pct(r.base)}</td>
                  <td className="px-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-28 overflow-hidden rounded bg-slate-100">
                        <div
                          className={`h-full ${imp >= 0 ? "bg-emerald-500" : "bg-red-400"}`}
                          style={{ width: `${Math.min(100, Math.abs(imp) * 200)}%` }}
                        />
                      </div>
                      <span className={`tabular text-xs ${imp >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                        {imp >= 0 ? "−" : "+"}
                        {Math.abs(Math.round(imp * 100))}%
                      </span>
                    </div>
                  </td>
                  <td className="px-3 text-xs text-slate-500">
                    {Object.entries(r.methods)
                      .map(([k, v]) => `${k} ×${v}`)
                      .join(", ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Card({ big, label, tone }: { big: string; label: string; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className={`text-3xl font-bold tabular ${tone}`}>{big}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </div>
  );
}
