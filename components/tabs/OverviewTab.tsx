"use client";
/** Network map, outbreak signals, today's priorities and the facility × medicine risk grid. */
import NetworkMap from "@/components/NetworkMap.tsx";
import type { Risk } from "@/lib/types.ts";
import { days, pct, Pill, RISK_STYLE } from "@/components/ui.tsx";
import type { DashCtx } from "./context.ts";

export default function OverviewTab({ ctx }: { ctx: DashCtx }) {
  const { ds, a, view, st, F, M, transfers, procurement, priorities, highlightRun, select } = ctx;
  return (
    <>
      <section className="grid gap-4 lg:grid-cols-[440px_1fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-1 flex items-center justify-between px-1 text-sm font-medium">
            Network <span className="text-xs font-normal text-slate-400">dashed lines = planned delivery runs · ❄ = fridge</span>
          </div>
          <div className="h-[300px]">
            <NetworkMap ds={ds} a={view} highlightRun={highlightRun} />
          </div>
        </div>
        <div className="space-y-3">
          {a.outbreaks.map((o) => (
            <div
              key={o.medicineId}
              className={`rounded-xl border p-3 text-sm ${o.cluster ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}
            >
              <div className="mb-0.5 text-xs font-semibold uppercase tracking-wide">
                {o.cluster ? "⚠ Possible outbreak" : "Unusual demand"} · +{o.growthPct}%
              </div>
              {o.message}
            </div>
          ))}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-medium">Today&apos;s priorities</div>
            {priorities.length ? (
              priorities.slice(0, 6).map((s) => {
                const t = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
                const p = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
                return (
                  <button
                    key={s.facilityId + s.medicineId}
                    onClick={() => select(s.facilityId, s.medicineId)}
                    className="flex w-full items-center gap-3 border-b border-slate-50 px-4 py-2 text-left text-sm hover:bg-slate-50"
                  >
                    <Pill risk={s.risk} />
                    <span className="flex-1">
                      <b>{M[s.medicineId].name}</b> at {F[s.facilityId].name}
                      <span className="block text-xs text-slate-500">
                        {s.daysOfStock} days left · {pct(s.pStockout7)} chance of running out this week
                      </span>
                    </span>
                    <span className="text-xs text-slate-500">
                      {t ? `→ transfer ${t.id}` : p ? `→ order ${p.quantity}` : s.inTransit ? `${s.inTransit} in transit` : ""}
                    </span>
                  </button>
                );
              })
            ) : (
              <p className="px-4 py-6 text-sm text-slate-500">No critical or high risks. 🎉</p>
            )}
          </div>
        </div>
      </section>

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <caption className="sr-only">Days of stock left for each medicine at each facility. Select a cell for details.</caption>
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="sticky left-0 bg-white px-4 py-3 font-medium">Medicine · days of stock left</th>
              {ds.facilities.map((f) => (
                <th key={f.id} className="px-2 py-3 text-center font-medium">
                  {f.name}
                  <div className="font-normal text-slate-400">
                    {f.type}
                    {f.coldStorage ? " · ❄" : " · no fridge"}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ds.medicines.map((m) => (
              <tr key={m.id} className="border-t border-slate-100">
                <td className="sticky left-0 bg-white px-4 py-2">
                  <div className="font-medium">
                    {m.name}
                    {m.coldChain && (
                      <span title="Cold chain 2–8 °C" className="ml-1 text-sky-600">
                        ❄
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    {m.category} · lead {m.leadTimeDays}d{m.essential ? " · priority" : ""}
                  </div>
                </td>
                {ds.facilities.map((f) => {
                  const s = st[`${f.id}:${m.id}`];
                  if (s.notStocked)
                    return (
                      <td key={f.id} className="px-1.5 py-1.5">
                        <div
                          className="rounded-md bg-slate-50 py-2 text-center text-xs text-slate-300"
                          title="Not stocked here"
                          aria-label="Not stocked here"
                        >
                          —
                        </div>
                      </td>
                    );
                  return (
                    <td key={f.id} className="px-1.5 py-1.5">
                      <button
                        onClick={() => select(f.id, m.id)}
                        aria-label={`${days(s.daysOfStock)} d${(s.risk === "critical" || s.risk === "high") && s.pStockoutLead !== undefined ? `${pct(s.pStockoutLead)} risk` : ""}, ${m.name} at ${f.name}: ${s.daysOfStock} days of stock, ${s.risk} risk${s.expiringUnits ? `, ${s.expiringUnits} units will expire` : ""}${s.inTransit ? `, ${s.inTransit} in transit` : ""}. Open details.`}
                        className={`relative w-full rounded-md px-2 py-1.5 text-center tabular leading-tight transition hover:ring-2 hover:ring-blue-400 ${RISK_STYLE[s.risk]}`}
                      >
                        <span className="font-semibold">{days(s.daysOfStock)}</span>
                        <span className="text-xs opacity-75"> d</span>
                        {(s.risk === "critical" || s.risk === "high") && s.pStockoutLead !== undefined && (
                          <span className="block text-[10px]">{pct(s.pStockoutLead)} risk</span>
                        )}
                        {s.expiringUnits > 0 && (
                          <span
                            title={`${s.expiringUnits} units will expire unused`}
                            className="absolute right-1 top-1 h-2 w-2 rounded-full bg-purple-600 ring-2 ring-white"
                          />
                        )}
                        {s.inTransit > 0 && (
                          <span
                            title={`${s.inTransit} units in transit`}
                            aria-hidden="true"
                            className="absolute left-1 top-0.5 text-[10px]"
                          >
                            🚚
                          </span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-4 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          {(["critical", "high", "medium", "low"] as Risk[]).map((r) => (
            <span key={r} className="flex items-center gap-1.5">
              <span className={`h-3 w-3 rounded ${RISK_STYLE[r]}`} />
              {r}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-purple-600" />
            will expire unused
          </span>
          <span>🚚 stock in transit</span>
          <span>% = chance of running out before a new order could arrive</span>
          <span className="ml-auto">Click a cell for forecast, probabilities and AI explanation</span>
        </div>
      </section>
    </>
  );
}
