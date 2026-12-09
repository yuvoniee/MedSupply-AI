"use client";
/** Detail panel for one medicine at one facility: numbers, forecast, probabilities, AI explanation, actions. */
import { useEffect, useState } from "react";
import { useLatest } from "@/lib/useLatest.ts";
import { aiPost } from "@/lib/aiCache.ts";
import type { Analysis } from "@/lib/engine.ts";
import type { Dataset, StockStatus, TransferProposal } from "@/lib/types.ts";
import type { ExplainContext } from "@/app/api/explain/route.ts";
import dynamic from "next/dynamic";
import { days, money, pct, Pill, Prob, RISK_STYLE, Stat } from "@/components/ui.tsx";

const ForecastChart = dynamic(() => import("@/components/ForecastChart.tsx"), {
  ssr: false,
  loading: () => <div className="h-56 animate-pulse rounded-lg bg-slate-100" />,
});

export default function Drawer({
  onClose,
  ds,
  whatIf,
  autoExplain,
  status: s,
  allStatus,
  forecast,
  transfers,
  purchase,
  outbreak,
  onApprove,
}: {
  onClose: () => void;
  ds: Dataset;
  whatIf: string;
  autoExplain: boolean;
  status: StockStatus;
  allStatus: StockStatus[];
  forecast: Analysis["forecasts"][string];
  transfers: TransferProposal[];
  purchase: Analysis["procurement"][number] | null;
  outbreak: string | null;
  onApprove: (t: TransferProposal) => void;
}) {
  const f = ds.facilities.find((x) => x.id === s.facilityId)!;
  const m = ds.medicines.find((x) => x.id === s.medicineId)!;
  const name = (id: string) => ds.facilities.find((x) => x.id === id)!.name;
  // the explanation belongs to one medicine, facility, day and scenario: it disappears when any of them changes
  const key = `${s.facilityId}:${s.medicineId}:${ds.today}:${whatIf}`;
  const [explained, setExplained] = useState<{ key: string; value: { text: string; source: string } } | null>(null);
  const explain = explained?.key === key ? explained.value : null;
  const [loading, setLoading] = useState(false);

  async function askAI() {
    setLoading(true);
    const ctx: ExplainContext = {
      today: ds.today,
      facility: f.name,
      medicine: m.name,
      essential: m.essential,
      leadTimeDays: m.leadTimeDays,
      onHand: s.onHand,
      inTransit: s.inTransit,
      avgDailyUse: s.avgDaily,
      trendPerWeekPct: forecast.trendPerWeek,
      daysOfStock: s.daysOfStock,
      stockoutDate: s.stockoutDate,
      risk: s.risk,
      chanceOfStockoutWithin7Days: s.pStockout7 !== undefined ? pct(s.pStockout7) : null,
      chanceOfStockoutBeforeNewOrderArrives: s.pStockoutLead !== undefined ? pct(s.pStockoutLead) : null,
      pessimisticDaysOfStock: s.daysP10 ?? null,
      forecastMethod: forecast.method,
      forecastBacktestError: `${Math.round(forecast.wape * 100)}%`,
      coldChain: m.coldChain,
      facilityHasFridge: f.coldStorage,
      outbreakSignal: outbreak,
      unitsExpiringUnused: s.expiringUnits,
      nextExpiry: s.nextExpiry,
      otherFacilities: allStatus
        .filter((o) => o.medicineId === m.id && o.facilityId !== f.id && !o.notStocked)
        .map((o) => ({ name: name(o.facilityId), onHand: o.onHand, daysOfStock: o.daysOfStock, unitsExpiringUnused: o.expiringUnits })),
      proposedTransfers: transfers.map((t) => ({
        from: name(t.fromFacilityId),
        to: name(t.toFacilityId),
        quantity: t.quantity,
        distanceKm: t.distanceKm,
        daysOfStockBefore: t.daysOfStockBefore,
        daysOfStockAfter: t.daysOfStockAfter,
        wasteAvoidedUnits: t.wasteAvoidedUnits,
      })),
      purchaseRecommendation: purchase ? { quantity: purchase.quantity, orderBy: purchase.orderBy, cost: purchase.cost } : null,
      whatIfDemandMultiplier: 1,
    };
    try {
      const { data } = await aiPost<{ source?: string }>("/api/explain", { ...ctx, whatIf }, (d) => d.source === "gemini");
      setExplained({ key, value: data as never });
    } finally {
      setLoading(false);
    }
  }
  const latest = useLatest({ askAI, explain, loading });
  useEffect(() => {
    const { askAI: ask, explain: current, loading: busy } = latest.current;
    if (autoExplain && !current && !busy) void ask();
  }, [autoExplain, s.facilityId, s.medicineId, latest]);

  return (
    <div className="fixed inset-0 z-20 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              {f.name}
              {f.coldStorage ? " · ❄ fridge" : " · no fridge"}
            </div>
            <h2 className="text-xl font-semibold">
              {m.name}
              {m.coldChain && (
                <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 align-middle text-xs font-medium text-sky-700">❄ 2–8 °C</span>
              )}
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <Pill risk={s.risk} />
            <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-slate-400 hover:text-slate-700">
              ×
            </button>
          </div>
        </div>

        {outbreak && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">⚠ {outbreak}</div>}

        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          <Stat label="On hand" value={s.onHand} sub={s.inTransit ? `+${s.inTransit} in transit` : undefined} />
          <Stat label="Use / day" value={s.avgDaily} sub={`${forecast.trendPerWeek > 0 ? "+" : ""}${forecast.trendPerWeek}% /wk`} />
          <Stat
            label="Days left"
            value={s.daysOfStock >= 365 ? "365+" : s.daysOfStock}
            sub={s.daysP10 !== undefined ? `range ${s.daysP10}–${days(s.daysP90!)}` : undefined}
          />
          <Stat label="Lead time" value={`${m.leadTimeDays}d`} sub={s.expiringUnits ? `${s.expiringUnits} expire unused` : undefined} />
        </div>
        {s.pStockout7 !== undefined && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Prob label="Chance of running out within 7 days" p={s.pStockout7} />
            <Prob label={`Chance of running out before a new order arrives (${m.leadTimeDays}d)`} p={s.pStockoutLead!} />
          </div>
        )}

        <div className="mt-4">
          <ForecastChart history={ds.history[f.id][m.id]} forecast={forecast} status={s} today={ds.today} leadTimeDays={m.leadTimeDays} />
          <p className="text-[11px] text-slate-400">
            Model: <b>{forecast.method}</b>, chosen by back-test · error on 4 unseen weeks {Math.round(forecast.wape * 100)}% (naive{" "}
            {Math.round(forecast.baselineWape * 100)}%) · Days-left range = 10th–90th percentile of 300 simulated futures
          </p>
        </div>

        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-blue-900">✦ AI decision intelligence</h3>
            {!explain && (
              <button
                onClick={askAI}
                disabled={loading}
                className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {loading ? "Analysing…" : "Explain this risk"}
              </button>
            )}
          </div>
          {loading && !explain && <p className="mt-2 animate-pulse text-sm text-blue-800">Reading the engine&apos;s numbers…</p>}
          {explain && (
            <>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{explain.text}</p>
              <p className="mt-2 text-[11px] text-slate-400">
                {explain.source === "gemini"
                  ? "Written by Gemini from the engine's computed figures"
                  : "Template explanation (Gemini not configured)"}
              </p>
            </>
          )}
        </div>

        {transfers.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold">Transfer proposals</h3>
            {transfers.map((t) => (
              <div key={t.id} className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 p-3 text-sm">
                <div>
                  <b>{t.quantity} units</b> {name(t.fromFacilityId)} → {name(t.toFacilityId)}
                  {t.coldChain ? " ❄" : ""}
                  <div className="text-xs text-slate-500">
                    {t.distanceKm} km · cover {t.daysOfStockBefore}d → {days(t.daysOfStockAfter)}d
                    {t.wasteAvoidedUnits ? ` · ${t.wasteAvoidedUnits} units saved from expiry` : ""}
                    {t.donorSafeProb !== undefined ? ` · donor safe ${pct(t.donorSafeProb)}` : ""}
                  </div>
                </div>
                <button
                  onClick={() => onApprove(t)}
                  className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  Approve
                </button>
              </div>
            ))}
          </div>
        )}
        {purchase && (
          <p className="mt-3 text-sm text-slate-600">
            Purchase recommendation: <b>{purchase.quantity} units</b> by <b>{purchase.orderBy}</b> ({money(purchase.cost)}).
          </p>
        )}

        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold">{m.name} across the network</h3>
          <div className="grid grid-cols-3 gap-2">
            {allStatus
              .filter((o) => o.medicineId === m.id)
              .map((o) => (
                <div
                  key={o.facilityId}
                  className={`rounded-lg p-2 text-xs ${o.facilityId === f.id ? "ring-2 ring-blue-500" : ""} ${o.notStocked ? "bg-slate-50 text-slate-400" : RISK_STYLE[o.risk]}`}
                >
                  <div className="truncate font-medium">{name(o.facilityId)}</div>
                  <div className="tabular">{o.notStocked ? "not stocked (no fridge)" : `${o.onHand} units · ${days(o.daysOfStock)}d`}</div>
                </div>
              ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
