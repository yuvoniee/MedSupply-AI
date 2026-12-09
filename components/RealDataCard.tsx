import real from "@/data/real/backtest-results.json";

/** Results of `npm run backtest:real` on public pharmacy sales data (not the demo data). */
export default function RealDataCard() {
  const o = real.overall,
    ms = o.policy.medsupply,
    rt = o.policy.ruleOfThumb,
    p = (x: number) => `${(x * 100).toFixed(1)}%`;
  return (
    <details className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-slate-700">
      <summary className="cursor-pointer select-none list-none">
        <b className="text-slate-900">✓ Tested on real pharmacy data:</b> {Math.round(o.improvementVsNaive * 100)}% lower forecast error
        than naive. <span className="text-emerald-700">Details</span>
      </summary>
      <div className="mt-2">
        {real.dataset}, {real.period.from} to {real.period.to} ({real.period.days.toLocaleString()} days). Across {real.evaluated.origins}{" "}
        forecast dates, each predicting {real.evaluated.horizonDays} unseen days:
        <ul className="mt-2 list-disc space-y-0.5 pl-5">
          <li>
            Forecast error {p(o.wape)} vs {p(o.naiveWape)} for seasonal-naive: <b>{Math.round(o.improvementVsNaive * 100)}% lower</b>.
          </li>
          <li>The 80% forecast range contained the real value on {p(o.bandCoverage80)} of days (well calibrated).</li>
          <li>
            Default reorder levels:{" "}
            <b>
              {ms.stockoutDays} stock-out days vs {rt.stockoutDays}
            </b>{" "}
            for the common rule “order up to 3 weeks of recent average”, while holding{" "}
            <b>{Math.round((1 - ms.avgStock / rt.avgStock) * 100)}% less stock</b>.
          </li>
        </ul>
        <p className="mt-2 text-xs text-slate-500">
          Reproduce: <code>npm run backtest:real</code>
        </p>
      </div>
    </details>
  );
}
