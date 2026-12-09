"use client";
import { useTr } from "@/lib/i18n.tsx";
/** Small shared UI pieces and formatters used across the dashboard. */
import type { Risk } from "@/lib/types.ts";

export const RISK_STYLE: Record<Risk, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-orange-400 text-white",
  medium: "bg-amber-100 text-amber-900",
  low: "bg-emerald-50 text-emerald-800",
};
export const RISK_PILL: Record<Risk, string> = {
  critical: "bg-red-100 text-red-700 ring-red-200",
  high: "bg-orange-100 text-orange-700 ring-orange-200",
  medium: "bg-amber-100 text-amber-800 ring-amber-200",
  low: "bg-emerald-100 text-emerald-700 ring-emerald-200",
};
export const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
export const pct = (p?: number) => (p === undefined ? "—" : `${Math.round(p * 100)}%`);
export const days = (d: number) => (d >= 90 ? "90+" : String(d));

export function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone: "red" | "orange" | "amber" | "blue" | "green";
}) {
  const c = { red: "text-red-700", orange: "text-orange-700", amber: "text-amber-700", blue: "text-blue-700", green: "text-emerald-700" }[
    tone
  ];
  const dot = { red: "bg-red-500", orange: "bg-orange-500", amber: "bg-amber-500", blue: "bg-blue-500", green: "bg-emerald-500" }[tone];
  return (
    <div className="rounded-xl bg-white px-4 py-3.5">
      <div className="flex items-center gap-2 text-[0.8rem] font-medium text-slate-500">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        {label}
      </div>
      <div className={`mt-1.5 text-[1.7rem] font-semibold leading-none tracking-tight tabular ${c}`}>{value}</div>
      {sub && <div className="mt-1.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
const RISK_HI: Record<Risk, string> = { critical: "गंभीर", high: "उच्च", medium: "मध्यम", low: "कम" };
export function Pill({ risk }: { risk: Risk }) {
  const tr = useTr();
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ${RISK_PILL[risk]}`}>{tr(risk, RISK_HI[risk])}</span>
  );
}
export function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{text}</div>;
}
export function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <Empty text={empty} />;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            {head.map((h, i) => (
              <th key={i} className="px-4 py-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              {r.map((c, j) => (
                <td key={j} className="px-4 py-2.5">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-lg font-semibold tabular">{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}
export function Prob({ label, p }: { label: string; p: number }) {
  const tone = p >= 0.5 ? "bg-red-500" : p >= 0.2 ? "bg-orange-400" : p >= 0.05 ? "bg-amber-400" : "bg-emerald-500";
  return (
    <div className="rounded-lg border border-slate-200 p-2.5">
      <div className="flex items-baseline justify-between">
        <span className="text-[11px] text-slate-500">{label}</span>
        <span className="text-lg font-semibold tabular">{pct(p)}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-100">
        <div className={`h-full ${tone}`} style={{ width: `${Math.max(2, p * 100)}%` }} />
      </div>
    </div>
  );
}
