"use client";
import { useEffect, useMemo, useState } from "react";
import dataset from "@/data/dataset.json";
import { analyse } from "@/lib/engine.ts";
import { applyPurchase, applyTransfer, simulateDays } from "@/lib/actions.ts";
import type { Dataset, Risk, StockStatus, TransferProposal } from "@/lib/types.ts";
import { addDays, daysBetween } from "@/lib/util.ts";
import ForecastChart from "@/components/ForecastChart.tsx";
import type { ExplainContext } from "@/app/api/explain/route.ts";

const INITIAL = dataset as Dataset;

const RISK_STYLE: Record<Risk, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-orange-400 text-white",
  medium: "bg-amber-100 text-amber-900",
  low: "bg-emerald-50 text-emerald-800",
};
const RISK_PILL: Record<Risk, string> = {
  critical: "bg-red-100 text-red-700 ring-red-200",
  high: "bg-orange-100 text-orange-700 ring-orange-200",
  medium: "bg-amber-100 text-amber-800 ring-amber-200",
  low: "bg-emerald-100 text-emerald-700 ring-emerald-200",
};
const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

type Tab = "overview" | "transfers" | "procurement" | "expiry" | "log";
interface PendingOrder { facilityId: string; medicineId: string; quantity: number; arrives: string }
interface LogEntry { at: string; text: string; kind: "transfer" | "order" | "reject" | "sim" }

export default function Home() {
  const [ds, setDs] = useState<Dataset>(INITIAL);
  const [mult, setMult] = useState(1);
  const [tab, setTab] = useState<Tab>("overview");
  const [selected, setSelected] = useState<{ f: string; m: string } | null>(null);
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [orders, setOrders] = useState<PendingOrder[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [prevented, setPrevented] = useState({ stockouts: 0, wasteUnits: 0, wasteValue: 0 });

  const a = useMemo(() => analyse(ds, { demandMultiplier: mult }), [ds, mult]);
  const F = useMemo(() => Object.fromEntries(ds.facilities.map((f) => [f.id, f])), [ds]);
  const M = useMemo(() => Object.fromEntries(ds.medicines.map((m) => [m.id, m])), [ds]);
  const st = useMemo(() => Object.fromEntries(a.status.map((s) => [`${s.facilityId}:${s.medicineId}`, s])), [a]);
  const tKey = (t: TransferProposal) => `${t.medicineId}:${t.fromFacilityId}>${t.toFacilityId}`;
  const transfers = a.transfers.filter((t) => !rejected.has(tKey(t)));
  const ordered = new Set(orders.map((o) => `${o.facilityId}:${o.medicineId}`));
  const procurement = a.procurement.filter((p) => !ordered.has(`${p.facilityId}:${p.medicineId}`));

  const addLog = (kind: LogEntry["kind"], text: string) => setLog((l) => [{ at: ds.today, text, kind }, ...l]);

  function approve(t: TransferProposal) {
    setDs((d) => applyTransfer(d, t));
    const m = M[t.medicineId];
    setPrevented((p) => ({
      stockouts: p.stockouts + (t.daysOfStockBefore <= 7 && t.daysOfStockAfter > 7 ? 1 : 0),
      wasteUnits: p.wasteUnits + t.wasteAvoidedUnits,
      wasteValue: p.wasteValue + t.wasteAvoidedUnits * m.unitCost,
    }));
    addLog("transfer", `Approved ${t.id}: ${t.quantity} × ${m.name} from ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}`);
  }
  function reject(t: TransferProposal) {
    setRejected((r) => new Set(r).add(tKey(t)));
    addLog("reject", `Rejected ${t.id}: ${M[t.medicineId].name} ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}`);
  }
  function placeOrder(facilityId: string, medicineId: string, quantity: number) {
    const arrives = addDays(ds.today, M[medicineId].leadTimeDays);
    setOrders((o) => [...o, { facilityId, medicineId, quantity, arrives }]);
    addLog("order", `Purchase order: ${quantity} × ${M[medicineId].name} for ${F[facilityId].name}, arriving ${arrives}`);
  }
  function advance(days: number) {
    const r = simulateDays(ds, days, mult);
    let next = r.ds;
    const arrived = orders.filter((o) => o.arrives <= next.today);
    for (const o of arrived) next = applyPurchase(next, o.facilityId, o.medicineId, o.quantity);
    setOrders((os) => os.filter((o) => o.arrives > next.today));
    setDs(next);
    addLog("sim", `Simulated ${days} day${days > 1 ? "s" : ""} → ${next.today}. ${r.unmetUnits} units of demand unmet, ${r.expiredUnits} units expired${arrived.length ? `, ${arrived.length} order(s) delivered` : ""}.`);
  }
  function reset() {
    setDs(INITIAL); setMult(1); setRejected(new Set()); setOrders([]); setLog([]); setSelected(null);
    setPrevented({ stockouts: 0, wasteUnits: 0, wasteValue: 0 });
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "overview", label: "Risk overview" },
    { id: "transfers", label: "Transfer proposals", count: transfers.length },
    { id: "procurement", label: "Procurement", count: procurement.length },
    { id: "expiry", label: "Expiry watch", count: a.status.filter((s) => s.expiringUnits > 0).length },
    { id: "log", label: "Decision log", count: log.length },
  ];

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 text-lg font-bold text-white">℞</div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">MedSupply AI</h1>
              <p className="text-xs text-slate-500">Medicine supply intelligence · {ds.facilities.length} facilities · {ds.medicines.length} medicines</p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <div className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm">
              <span className="text-slate-500">Today </span><span className="font-medium tabular">{ds.today}</span>
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" title="What-if: scale all future demand, e.g. an outbreak">
              <span className="text-slate-500">Demand what-if</span>
              <input type="range" min={0.7} max={2} step={0.1} value={mult} onChange={(e) => setMult(+e.target.value)} className="w-28 accent-blue-600" />
              <span className={`w-10 font-medium tabular ${mult > 1 ? "text-red-600" : ""}`}>×{mult.toFixed(1)}</span>
            </label>
            <button onClick={() => advance(1)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">+1 day</button>
            <button onClick={() => advance(7)} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700">Simulate 7 days</button>
            <button onClick={reset} className="text-sm text-slate-500 hover:text-slate-900">Reset</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Kpi label="Critical stock-outs (≤7 days)" value={a.summary.criticalCount} tone={a.summary.criticalCount ? "red" : "green"} />
          <Kpi label="High risk (inside lead time)" value={a.summary.highCount} tone={a.summary.highCount ? "orange" : "green"} />
          <Kpi label="Stock value expiring unused" value={money(a.summary.valueAtRiskOfExpiry)} sub={`${a.summary.unitsAtRiskOfExpiry.toLocaleString()} units`} tone="amber" />
          <Kpi label="Open transfer proposals" value={transfers.length} sub={`${a.summary.wasteAvoidedUnits} units saveable`} tone="blue" />
          <Kpi label="Stock-outs prevented" value={prevented.stockouts} sub="by approved transfers" tone="green" />
          <Kpi label="Waste avoided" value={money(prevented.wasteValue)} sub={`${prevented.wasteUnits} units`} tone="green" />
        </section>

        <nav className="flex gap-1 border-b border-slate-200">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === t.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
              {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{t.count}</span> : null}
            </button>
          ))}
        </nav>

        {tab === "overview" && (
          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="sticky left-0 bg-white px-4 py-3 font-medium">Medicine · days of stock left</th>
                  {ds.facilities.map((f) => (
                    <th key={f.id} className="px-2 py-3 text-center font-medium">{f.name}<div className="font-normal text-slate-400">{f.type}</div></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ds.medicines.map((m) => (
                  <tr key={m.id} className="border-t border-slate-100">
                    <td className="sticky left-0 bg-white px-4 py-2">
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-slate-400">{m.category} · lead time {m.leadTimeDays}d{m.essential ? " · essential" : ""}</div>
                    </td>
                    {ds.facilities.map((f) => {
                      const s = st[`${f.id}:${m.id}`];
                      return (
                        <td key={f.id} className="px-1.5 py-1.5">
                          <button onClick={() => setSelected({ f: f.id, m: m.id })}
                            className={`relative w-full rounded-md px-2 py-2 text-center tabular transition hover:ring-2 hover:ring-blue-400 ${RISK_STYLE[s.risk]}`}>
                            <span className="font-semibold">{s.daysOfStock >= 90 ? "90+" : s.daysOfStock}</span><span className="text-xs opacity-75"> d</span>
                            {s.expiringUnits > 0 && <span title={`${s.expiringUnits} units will expire unused`} className="absolute right-1 top-1 h-2 w-2 rounded-full bg-purple-600 ring-2 ring-white" />}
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
                <span key={r} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded ${RISK_STYLE[r]}`} />{r}</span>
              ))}
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-purple-600" />stock will expire unused</span>
              <span className="ml-auto">Click any cell for the forecast and AI explanation</span>
            </div>
          </section>
        )}

        {tab === "transfers" && (
          <Table empty="No redistribution needed right now."
            head={["", "Medicine", "From → To", "Qty", "Distance", "Receiver cover", "Waste avoided", ""]}
            rows={transfers.map((t) => [
              <span key="id" className="text-xs text-slate-400">{t.id}</span>,
              <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: t.toFacilityId, m: t.medicineId })}>{M[t.medicineId].name}</button>,
              <span key="ft">{F[t.fromFacilityId].name} <span className="text-slate-400">→</span> {F[t.toFacilityId].name}</span>,
              <b key="q" className="tabular">{t.quantity}</b>,
              <span key="d" className="tabular">{t.distanceKm} km · {t.transitDays}d</span>,
              <span key="c" className="tabular"><span className="text-red-600">{t.daysOfStockBefore}d</span> → <span className="font-medium text-emerald-700">{t.daysOfStockAfter >= 90 ? "90+" : t.daysOfStockAfter}d</span></span>,
              <span key="w" className="tabular">{t.wasteAvoidedUnits ? `${t.wasteAvoidedUnits} units` : "—"}</span>,
              <div key="a" className="flex justify-end gap-2">
                <button onClick={() => reject(t)} className="rounded-md px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100">Reject</button>
                <button onClick={() => approve(t)} className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700">Approve</button>
              </div>,
            ])} />
        )}

        {tab === "procurement" && (
          <>
            <Table empty="No purchases needed: stock and transfers cover the forecast."
              head={["Urgency", "Facility", "Medicine", "Order qty", "Order by", "Reorder point", "Cost", ""]}
              rows={procurement.map((p) => [
                <Pill key="u" risk={p.urgency} />,
                F[p.facilityId].name,
                <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: p.facilityId, m: p.medicineId })}>{M[p.medicineId].name}</button>,
                <b key="q" className="tabular">{p.quantity}</b>,
                <span key="o" className={`tabular ${p.orderBy <= ds.today ? "font-medium text-red-600" : ""}`}>{p.orderBy <= ds.today ? "today" : p.orderBy}</span>,
                <span key="r" className="tabular">{p.reorderPoint}</span>,
                <span key="c" className="tabular">{money(p.cost)}</span>,
                <div key="a" className="text-right"><button onClick={() => placeOrder(p.facilityId, p.medicineId, p.quantity)} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700">Place order</button></div>,
              ])} />
            {orders.length > 0 && (
              <p className="text-sm text-slate-500">In transit: {orders.map((o) => `${o.quantity} × ${M[o.medicineId].name} → ${F[o.facilityId].name} (${o.arrives})`).join(" · ")}</p>
            )}
          </>
        )}

        {tab === "expiry" && (
          <Table empty="Nothing is projected to expire unused."
            head={["Facility", "Medicine", "Expiring unused", "Value", "Next expiry", "Recommended action"]}
            rows={a.status.filter((s) => s.expiringUnits > 0).sort((x, y) => y.expiringValue - x.expiringValue).map((s) => {
              const out = transfers.filter((t) => t.fromFacilityId === s.facilityId && t.medicineId === s.medicineId);
              const days = s.nextExpiry ? daysBetween(ds.today, s.nextExpiry) : 0;
              const action = out.length
                ? `Transfer ${out.reduce((n, t) => n + t.quantity, 0)} units to ${out.map((t) => F[t.toFacilityId].name).join(", ")} (see Transfers)`
                : days <= 30 ? "No facility can use it in time: dispense first and ask the supplier about a return or credit"
                  : "Dispense this batch first and pause reorders until it is used";
              return [
                F[s.facilityId].name,
                <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: s.facilityId, m: s.medicineId })}>{M[s.medicineId].name}</button>,
                <b key="u" className="tabular">{s.expiringUnits}</b>,
                <span key="v" className="tabular">{money(s.expiringValue)}</span>,
                <span key="e" className="tabular">{s.nextExpiry} <span className="text-slate-400">({days}d)</span></span>,
                <span key="a" className="text-slate-600">{action}</span>,
              ];
            })} />
        )}

        {tab === "log" && (
          <Table empty="No decisions yet. Approve a transfer or place an order."
            head={["Sim date", "Decision"]}
            rows={log.map((l) => [<span key="d" className="tabular text-slate-500">{l.at}</span>, l.text])} />
        )}
      </main>

      {selected && (
        <Drawer
          onClose={() => setSelected(null)}
          ds={ds} mult={mult}
          status={st[`${selected.f}:${selected.m}`]}
          allStatus={a.status}
          forecast={a.forecasts[`${selected.f}:${selected.m}`]}
          transfers={transfers.filter((t) => t.medicineId === selected.m && (t.toFacilityId === selected.f || t.fromFacilityId === selected.f))}
          purchase={procurement.find((p) => p.facilityId === selected.f && p.medicineId === selected.m) ?? null}
          onApprove={approve}
        />
      )}
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone: "red" | "orange" | "amber" | "blue" | "green" }) {
  const c = { red: "text-red-600", orange: "text-orange-600", amber: "text-amber-700", blue: "text-blue-700", green: "text-emerald-700" }[tone];
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular ${c}`}>{value}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

function Pill({ risk }: { risk: Risk }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ${RISK_PILL[risk]}`}>{risk}</span>;
}

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{empty}</div>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500">{head.map((h, i) => <th key={i} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-100">{r.map((c, j) => <td key={j} className="px-4 py-2.5">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Drawer({ onClose, ds, mult, status: s, allStatus, forecast, transfers, purchase, onApprove }: {
  onClose: () => void; ds: Dataset; mult: number; status: StockStatus; allStatus: StockStatus[];
  forecast: ReturnType<typeof analyse>["forecasts"][string];
  transfers: TransferProposal[]; purchase: ReturnType<typeof analyse>["procurement"][number] | null;
  onApprove: (t: TransferProposal) => void;
}) {
  const f = ds.facilities.find((x) => x.id === s.facilityId)!;
  const m = ds.medicines.find((x) => x.id === s.medicineId)!;
  const name = (id: string) => ds.facilities.find((x) => x.id === id)!.name;
  const [explain, setExplain] = useState<{ text: string; source: string } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { setExplain(null); }, [s.facilityId, s.medicineId, ds.today, mult]);

  async function askAI() {
    setLoading(true);
    const ctx: ExplainContext = {
      today: ds.today, facility: f.name, medicine: m.name, essential: m.essential, leadTimeDays: m.leadTimeDays,
      onHand: s.onHand, avgDailyUse: s.avgDaily, trendPerWeekPct: forecast.trendPerWeek,
      daysOfStock: s.daysOfStock, stockoutDate: s.stockoutDate, risk: s.risk,
      unitsExpiringUnused: s.expiringUnits, nextExpiry: s.nextExpiry,
      otherFacilities: allStatus.filter((o) => o.medicineId === m.id && o.facilityId !== f.id)
        .map((o) => ({ name: name(o.facilityId), onHand: o.onHand, daysOfStock: o.daysOfStock, unitsExpiringUnused: o.expiringUnits })),
      proposedTransfers: transfers.map((t) => ({ from: name(t.fromFacilityId), to: name(t.toFacilityId), quantity: t.quantity, distanceKm: t.distanceKm, daysOfStockBefore: t.daysOfStockBefore, daysOfStockAfter: t.daysOfStockAfter, wasteAvoidedUnits: t.wasteAvoidedUnits })),
      purchaseRecommendation: purchase ? { quantity: purchase.quantity, orderBy: purchase.orderBy, cost: purchase.cost } : null,
      whatIfDemandMultiplier: mult,
    };
    try {
      const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ctx) });
      setExplain(await r.json());
    } finally { setLoading(false); }
  }

  return (
    <div className="fixed inset-0 z-20 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">{f.name}</div>
            <h2 className="text-xl font-semibold">{m.name}</h2>
          </div>
          <div className="flex items-center gap-3"><Pill risk={s.risk} /><button onClick={onClose} className="text-2xl leading-none text-slate-400 hover:text-slate-700">×</button></div>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          <Stat label="On hand" value={s.onHand} />
          <Stat label="Use / day" value={s.avgDaily} sub={`${forecast.trendPerWeek > 0 ? "+" : ""}${forecast.trendPerWeek}% /wk`} />
          <Stat label="Days left" value={s.daysOfStock >= 365 ? "365+" : s.daysOfStock} sub={s.stockoutDate ?? "no stock-out"} />
          <Stat label="Lead time" value={`${m.leadTimeDays}d`} sub={s.expiringUnits ? `${s.expiringUnits} expire unused` : undefined} />
        </div>

        <div className="mt-5">
          <ForecastChart history={ds.history[f.id][m.id]} forecast={forecast} status={s} today={ds.today} leadTimeDays={m.leadTimeDays} />
        </div>

        <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-blue-900">AI decision intelligence</h3>
            {!explain && <button onClick={askAI} disabled={loading} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60">{loading ? "Analysing…" : "Explain this risk"}</button>}
          </div>
          {explain && (
            <>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{explain.text}</p>
              <p className="mt-2 text-[11px] text-slate-400">{explain.source === "gemini" ? "Written by Gemini from the engine's computed figures" : "Template explanation (Gemini not configured)"}</p>
            </>
          )}
        </div>

        {transfers.length > 0 && (
          <div className="mt-5">
            <h3 className="mb-2 text-sm font-semibold">Transfer proposals</h3>
            {transfers.map((t) => (
              <div key={t.id} className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 p-3 text-sm">
                <div>
                  <b>{t.quantity} units</b> {name(t.fromFacilityId)} → {name(t.toFacilityId)}
                  <div className="text-xs text-slate-500">{t.distanceKm} km · cover {t.daysOfStockBefore}d → {t.daysOfStockAfter >= 90 ? "90+" : t.daysOfStockAfter}d{t.wasteAvoidedUnits ? ` · ${t.wasteAvoidedUnits} units saved from expiry` : ""}</div>
                </div>
                <button onClick={() => onApprove(t)} className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700">Approve</button>
              </div>
            ))}
          </div>
        )}
        {purchase && (
          <p className="mt-3 text-sm text-slate-600">Purchase recommendation: <b>{purchase.quantity} units</b> by <b>{purchase.orderBy}</b> ({money(purchase.cost)}).</p>
        )}

        <div className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">{m.name} across the network</h3>
          <div className="grid grid-cols-3 gap-2">
            {allStatus.filter((o) => o.medicineId === m.id).map((o) => (
              <div key={o.facilityId} className={`rounded-lg p-2 text-xs ${o.facilityId === f.id ? "ring-2 ring-blue-500" : ""} ${RISK_STYLE[o.risk]}`}>
                <div className="truncate font-medium">{name(o.facilityId)}</div>
                <div className="tabular">{o.onHand} units · {o.daysOfStock >= 90 ? "90+" : o.daysOfStock}d</div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-lg font-semibold tabular">{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}
