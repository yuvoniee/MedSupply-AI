"use client";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ScenarioResult } from "@/lib/impact.ts";

export interface ImpactResult {
  businessAsUsual: ScenarioResult;
  medsupply: ScenarioResult;
  days: number;
  from: string;
  whatIf: string;
}

const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export default function ImpactPanel({
  result,
  progress,
  onRun,
}: {
  result: ImpactResult | null;
  progress: number | null;
  onRun: () => void;
}) {
  if (!result) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h3 className="text-lg font-semibold">What does MedSupply AI actually change?</h3>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-500">
          Replays the next 30 days twice with exactly the same patient demand. <b>Business as usual</b>: each facility reorders only after
          it runs out, with no sharing between sites.
          <b> MedSupply AI</b>: every day it approves the planned transfers and places the recommended orders.
        </p>
        <button
          onClick={onRun}
          disabled={progress !== null}
          className="mt-5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {progress !== null ? `Simulating… ${Math.round(progress * 100)}%` : "Run 30-day comparison"}
        </button>
        {progress !== null && (
          <div className="mx-auto mt-3 h-1.5 max-w-sm overflow-hidden rounded bg-slate-100">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>
    );
  }
  const b = result.businessAsUsual,
    a = result.medsupply;
  const change = (x: number, y: number) =>
    x === 0 ? (y === 0 ? "—" : "+∞") : `${y <= x ? "−" : "+"}${Math.round((Math.abs(x - y) / x) * 100)}%`;
  const rows: [string, number, number, (n: number) => string, string][] = [
    [
      "Facility-days in stock-out",
      b.stockoutDays,
      a.stockoutDays,
      String,
      "A facility had patients it could not serve for one medicine that day",
    ],
    [
      "…of which essential medicines",
      b.essentialStockoutDays,
      a.essentialStockoutDays,
      String,
      "Insulin, antibiotics, oxytocin, vaccines…",
    ],
    ["Doses not available to patients", b.unmetUnits, a.unmetUnits, (n) => n.toLocaleString(), "Units of demand that could not be met"],
    ["Units expired (wasted)", b.expiredUnits, a.expiredUnits, (n) => n.toLocaleString(), ""],
    ["Value expired", b.expiredValue, a.expiredValue, money, ""],
    ["Emergency (after stock-out) orders", b.emergencyOrders, a.emergencyOrders, String, "Orders placed only once shelves were empty"],
    ["Purchasing spend", b.purchaseCost, a.purchaseCost, money, "Orders placed during the 30 days"],
  ];
  const chart = b.daily.map((d, i) => ({
    day: d.day.slice(5),
    "Business as usual": d.stockouts,
    "MedSupply AI": a.daily[i]?.stockouts ?? 0,
  }));
  const cut = b.stockoutDays ? Math.round((1 - a.stockoutDays / b.stockoutDays) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Big value={`${cut}%`} label="fewer stock-out days" tone="text-emerald-700" />
        <Big value={(b.unmetUnits - a.unmetUnits).toLocaleString()} label="more doses reached patients" tone="text-blue-700" />
        <Big value={money(b.expiredValue - a.expiredValue)} label="less medicine wasted" tone="text-amber-700" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="px-4 py-3 font-medium">
                  Next {result.days} days from {result.from}
                  {result.whatIf ? ` · ${result.whatIf}` : ""}
                </th>
                <th className="px-3 text-right font-medium">Business as usual</th>
                <th className="px-3 text-right font-medium">MedSupply AI</th>
                <th className="px-3 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, x, y, fmt, hint]) => (
                <tr key={label} className="border-t border-slate-100" title={hint}>
                  <td className="px-4 py-2.5">{label}</td>
                  <td className="px-3 text-right tabular text-slate-600">{fmt(x)}</td>
                  <td className="px-3 text-right font-semibold tabular">{fmt(y)}</td>
                  <td className={`px-3 text-right tabular ${y < x ? "text-emerald-700" : y > x ? "text-red-600" : "text-slate-400"}`}>
                    {change(x, y)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
            <span>MedSupply AI made {a.transfers} transfers between facilities. Same demand in both runs.</span>
            <button onClick={onRun} className="text-blue-700 hover:underline">
              Re-run
            </button>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-1 text-sm font-medium">Medicines out of stock each day (facility × medicine)</div>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={chart} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#64748b" }} interval={6} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line dataKey="Business as usual" stroke="#dc2626" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line dataKey="MedSupply AI" stroke="#2563eb" strokeWidth={2.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function Big({ value, label, tone }: { value: string; label: string; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className={`text-3xl font-bold tabular ${tone}`}>{value}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </div>
  );
}
