"use client";
import real from "@/data/real/backtest-results.json";

/** A one-screen summary shown on first visit: the problem, what the app does, and the evidence. */
export default function Welcome({ critical, transfers, onStart }: { critical: number; transfers: number; onStart: () => void }) {
  const o = real.overall;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-600">MedSupply AI</div>
        <h2 className="text-2xl font-semibold leading-tight">Stop medicine stock-outs before they happen.</h2>
        <p className="mt-2 text-sm text-slate-600">Clinics run out of essential medicines while nearby facilities hold surplus that expires. MedSupply forecasts demand per facility, warns staff by SMS, and proposes the transfer or order that fixes it.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Box n={String(critical)} t="medicines at risk of running out this week" tone="text-red-600" />
          <Box n={String(transfers)} t="transfers ready to approve, from surplus nearby" tone="text-blue-700" />
          <Box n={`${Math.round(o.improvementVsNaive * 100)}%`} t={`lower forecast error than naive, tested on ${real.period.days.toLocaleString()} days of real pharmacy sales`} tone="text-emerald-700" />
        </div>
        <ol className="mt-5 space-y-1 text-sm text-slate-700">
          <li><b>1.</b> Red rows on the dashboard need action. Click one to see why.</li>
          <li><b>2.</b> Approve a transfer in the Transfers tab; stock updates for everyone live.</li>
          <li><b>3.</b> Ask AI anything, e.g. “what runs out first at Hilltop?”</li>
        </ol>
        <button onClick={onStart} className="mt-6 w-full rounded-xl bg-blue-600 py-2.5 font-medium text-white hover:bg-blue-700">Open the dashboard</button>
      </div>
    </div>
  );
}
const Box = ({ n, t, tone }: { n: string; t: string; tone: string }) => (
  <div className="rounded-xl border border-slate-200 p-3"><div className={`text-3xl font-semibold tabular ${tone}`}>{n}</div><div className="mt-1 text-xs text-slate-500">{t}</div></div>
);
