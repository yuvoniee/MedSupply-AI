"use client";
/** Redistribution plan: delivery runs, each transfer, approve or reject, print the transfer order. */
import NetworkMap from "@/components/NetworkMap.tsx";
import { printTransferOrder } from "@/lib/print.ts";
import { days, Empty, money, pct } from "@/components/ui.tsx";
import { Download } from "lucide-react";
import { download, transfersCsv } from "@/lib/exports.ts";
import type { DashCtx } from "./context.ts";

export default function TransfersTab({ ctx }: { ctx: DashCtx }) {
  const { ds, a, view, F, M, transfers, runs, highlightRun, setHighlightRun, select, approve, reject, approveRun } = ctx;
  return (
    <section className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
        <div className="space-y-3">
          {transfers.length > 0 && (
            <div className="flex justify-end">
              <button
                onClick={() => download(`transfers-${ds.today}.csv`, transfersCsv(ds, transfers))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download size={15} /> Download transfer list
              </button>
            </div>
          )}
          {a.plannerComparison && (
            <details className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
              <summary className="cursor-pointer select-none list-none font-medium text-blue-700 hover:text-blue-800">
                ⓘ How transfers are chosen
              </summary>
              <div className="mt-2">
                <b className="text-slate-800">Network optimiser</b> (linear programme): maximises priority-weighted shortage covered plus
                stock rescued from expiry, minus distance, subject to donor safety stock, cold chain (fridge at both ends, ≤60 km) and
                use-before-expiry. It covers <b>{Math.round(a.plannerComparison.optimal.priorityCoverage * 100)}%</b> of priority-weighted
                need
                {a.plannerComparison.optimal.priorityCoverage > a.plannerComparison.greedy.priorityCoverage + 0.005 ||
                a.plannerComparison.optimal.wasteAvoidedValue > a.plannerComparison.greedy.wasteAvoidedValue ? (
                  <>
                    {" "}
                    vs <b>{Math.round(a.plannerComparison.greedy.priorityCoverage * 100)}%</b> for first-come matching, and rescues{" "}
                    {money(a.plannerComparison.optimal.wasteAvoidedValue)} vs {money(a.plannerComparison.greedy.wasteAvoidedValue)} from
                    expiry.
                  </>
                ) : (
                  <>; in this scenario simple first-come matching happens to reach the same plan.</>
                )}
              </div>
            </details>
          )}
          {runs.length ? (
            runs.map((r) => (
              <div
                key={r.id}
                onMouseEnter={() => setHighlightRun(r.id)}
                onMouseLeave={() => setHighlightRun(null)}
                className={`rounded-xl border bg-white p-4 ${r.vehicle === "cold-van" ? "border-sky-300" : "border-slate-200"} ${highlightRun === r.id ? "ring-2 ring-blue-400" : ""}`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xl">{r.vehicle === "cold-van" ? "❄" : "🚐"}</span>
                  <div className="flex-1">
                    <div className="font-medium">
                      Run {r.id}: {F[r.fromFacilityId].name} → {r.stops.map((s) => F[s.facilityId].name).join(" → ")}
                    </div>
                    <div className="text-xs text-slate-500">
                      {r.vehicle === "cold-van" ? "Refrigerated van, 2–8 °C" : "Van"} · {r.km} km round trip · {r.crates}/{r.capacity}{" "}
                      crates
                      <span className="ml-2 inline-block h-1.5 w-20 overflow-hidden rounded bg-slate-100 align-middle">
                        <span className="block h-full bg-blue-500" style={{ width: `${(r.crates / r.capacity) * 100}%` }} />
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => printTransferOrder(ds, r, transfers)}
                    className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50"
                  >
                    🖨 Transfer order
                  </button>
                  <button
                    onClick={() => approveRun(r)}
                    className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                  >
                    Approve run
                  </button>
                </div>
                <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {r.stops
                    .flatMap((s) => s.transferIds)
                    .map((id) => {
                      const t = transfers.find((x) => x.id === id)!;
                      return (
                        <div key={id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                          <span className="w-10 text-xs text-slate-400">{t.id}</span>
                          <button
                            className="min-w-40 flex-1 text-left font-medium hover:text-blue-700"
                            onClick={() => select(t.toFacilityId, t.medicineId)}
                          >
                            {t.quantity} × {M[t.medicineId].name}
                          </button>
                          <span className="text-xs text-slate-500">
                            to {F[t.toFacilityId].name} · {t.distanceKm} km
                          </span>
                          <span className="tabular text-xs">
                            cover <span className="text-red-600">{t.daysOfStockBefore}d</span> →{" "}
                            <b className="text-emerald-700">{days(t.daysOfStockAfter)}d</b>
                          </span>
                          {t.wasteAvoidedUnits > 0 && (
                            <span className="rounded bg-purple-50 px-1.5 text-xs text-purple-700">
                              {t.wasteAvoidedUnits} saved from expiry
                            </span>
                          )}
                          {t.donorSafeProb !== undefined && (
                            <span
                              className="text-xs text-slate-400"
                              title="Chance the donor still does not run out during its own lead time"
                            >
                              donor safe {pct(t.donorSafeProb)}
                            </span>
                          )}
                          <button onClick={() => reject(t)} className="text-xs text-slate-400 hover:text-red-600">
                            Reject
                          </button>
                          <button onClick={() => approve(t)} className="text-xs font-medium text-emerald-700 hover:underline">
                            Approve
                          </button>
                        </div>
                      );
                    })}
                </div>
              </div>
            ))
          ) : (
            <Empty text="No redistribution needed right now." />
          )}
        </div>
        <div className="h-fit rounded-xl border border-slate-200 bg-white p-3 lg:sticky lg:top-24">
          <div className="mb-1 px-1 text-sm font-medium">Delivery runs</div>
          <div className="h-[300px]">
            <NetworkMap ds={ds} a={view} highlightRun={highlightRun} />
          </div>
        </div>
      </div>
    </section>
  );
}
