"use client";
import type { Analysis } from "@/lib/engine.ts";
import type { Dataset, PurchaseRecommendation, StockStatus, TransferProposal } from "@/lib/types.ts";
import { daysBetween } from "@/lib/util.ts";

const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/**
 * A pharmacist's view of one facility, designed for a phone: what to do
 * today in plain words, what is arriving, and every medicine at a glance.
 */
export default function FacilityView({ ds, a, facilityId, onOpen, onApprove, onOrder, onScan, onAsk }: {
  ds: Dataset; a: Analysis; facilityId: string;
  onOpen: (medicineId: string) => void;
  onApprove: (t: TransferProposal) => void;
  onOrder: (p: PurchaseRecommendation) => void;
  onScan: () => void; onAsk: () => void;
}) {
  const f = ds.facilities.find((x) => x.id === facilityId)!;
  const M = (id: string) => ds.medicines.find((m) => m.id === id)!;
  const F = (id: string) => ds.facilities.find((x) => x.id === id)!.name;
  const mine = a.status.filter((s) => s.facilityId === facilityId && !s.notStocked);
  const incoming = a.transfers.filter((t) => t.toFacilityId === facilityId);
  const outgoing = a.transfers.filter((t) => t.fromFacilityId === facilityId);
  const orders = a.procurement.filter((p) => p.facilityId === facilityId);
  const expiring = mine.filter((s) => s.expiringUnits > 0 && !outgoing.some((t) => t.medicineId === s.medicineId));
  const arriving = ds.batches.filter((b) => b.facilityId === facilityId && b.availableFrom && b.availableFrom > ds.today);
  const outbreak = a.outbreaks.filter((o) => o.facilityIds.includes(facilityId));

  type Action = { key: string; tone: "red" | "amber" | "blue" | "purple"; title: string; detail: string; button?: { label: string; onClick: () => void } };
  const actions: Action[] = [];
  for (const t of incoming) actions.push({
    key: t.id, tone: t.daysOfStockBefore <= 7 ? "red" : "amber",
    title: `Request ${t.quantity} ${M(t.medicineId).name} from ${F(t.fromFacilityId)}`,
    detail: `You run out in ${t.daysOfStockBefore} days. This covers you for ${t.daysOfStockAfter >= 90 ? "90+" : t.daysOfStockAfter} days. ${t.distanceKm} km away${t.coldChain ? ", cold chain" : ""}.`,
    button: { label: "Approve", onClick: () => onApprove(t) },
  });
  for (const p of orders.filter((x) => !incoming.some((t) => t.medicineId === x.medicineId))) actions.push({
    key: `po${p.medicineId}`, tone: p.urgency === "critical" ? "red" : "blue",
    title: `Order ${p.quantity} ${M(p.medicineId).name}${p.orderBy <= ds.today ? " today" : ` by ${p.orderBy}`}`,
    detail: `No nearby facility can spare it. Supplier takes ${M(p.medicineId).leadTimeDays} days. Cost ${money(p.cost)}.`,
    button: { label: "Place order", onClick: () => onOrder(p) },
  });
  for (const t of outgoing) actions.push({
    key: `out${t.id}`, tone: "purple",
    title: `Send ${t.quantity} ${M(t.medicineId).name} to ${F(t.toFacilityId)}`,
    detail: `${t.wasteAvoidedUnits ? `${t.wasteAvoidedUnits} of these would expire here unused. ` : ""}You keep enough for your own needs.`,
    button: { label: "Approve", onClick: () => onApprove(t) },
  });
  for (const s of expiring) actions.push({
    key: `exp${s.medicineId}`, tone: "purple",
    title: `Use ${M(s.medicineId).name} batch expiring ${s.nextExpiry} first`,
    detail: `${s.expiringUnits} units (${money(s.expiringValue)}) will expire before they are used. Dispense this batch first; ask the supplier about a return.`,
  });
  const toneCls = { red: "border-l-red-500", amber: "border-l-orange-400", blue: "border-l-blue-500", purple: "border-l-purple-500" };

  const sorted = [...mine].sort((x, y) => x.daysOfStock - y.daysOfStock);
  const label = (s: StockStatus) => s.daysOfStock >= 90 ? "Plenty (90+ days)" : s.daysOfStock <= 0 ? "Out of stock" : `Runs out in ${s.daysOfStock} day${s.daysOfStock === 1 ? "" : "s"}`;
  const bar = (s: StockStatus) => s.risk === "critical" ? "bg-red-500" : s.risk === "high" ? "bg-orange-400" : s.risk === "medium" ? "bg-amber-400" : "bg-emerald-500";

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="rounded-2xl bg-slate-900 p-5 text-white">
        <div className="text-xs text-slate-300">{f.type} · {f.coldStorage ? "❄ has fridge" : "no fridge"} · {ds.today}</div>
        <h2 className="text-xl font-semibold">{f.name}</h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-white/10 p-2"><div className="text-2xl font-bold text-red-300">{mine.filter((s) => s.risk === "critical").length}</div><div className="text-[11px] text-slate-300">run out this week</div></div>
          <div className="rounded-lg bg-white/10 p-2"><div className="text-2xl font-bold">{actions.length}</div><div className="text-[11px] text-slate-300">actions today</div></div>
          <div className="rounded-lg bg-white/10 p-2"><div className="text-2xl font-bold text-purple-300">{money(mine.reduce((x, s) => x + s.expiringValue, 0))}</div><div className="text-[11px] text-slate-300">may expire unused</div></div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button onClick={onScan} className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-900">📷 Scan stock card</button>
          <button onClick={onAsk} className="rounded-lg bg-blue-500 px-3 py-2 text-sm font-medium text-white">✦ Ask AI</button>
        </div>
      </div>

      {outbreak.map((o) => <div key={o.medicineId} className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">⚠ {o.message}</div>)}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">To do today</h3>
        {actions.length ? (
          <div className="space-y-2">
            {actions.map((x) => (
              <div key={x.key} className={`rounded-xl border border-l-4 border-slate-200 bg-white p-3 ${toneCls[x.tone]}`}>
                <div className="font-medium">{x.title}</div>
                <div className="mt-0.5 text-sm text-slate-600">{x.detail}</div>
                {x.button && <button onClick={x.button.onClick} className="mt-2 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white hover:bg-emerald-700 sm:w-auto sm:px-4">{x.button.label}</button>}
              </div>
            ))}
          </div>
        ) : <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">Nothing to do today. All medicines are covered. ✅</div>}
      </section>

      {arriving.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">On the way</h3>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {arriving.map((b) => (
              <div key={b.batchId} className="flex items-center justify-between px-3 py-2 text-sm">
                <span>🚚 {b.quantity} × {M(b.medicineId).name}<span className="block text-xs text-slate-500">{b.source}</span></span>
                <span className="text-xs text-slate-500">arrives {b.availableFrom} ({daysBetween(ds.today, b.availableFrom!)}d)</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">All medicines</h3>
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {sorted.map((s) => (
            <button key={s.medicineId} onClick={() => onOpen(s.medicineId)} className="block w-full px-3 py-2.5 text-left hover:bg-slate-50">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{M(s.medicineId).name}{M(s.medicineId).coldChain ? " ❄" : ""}</span>
                <span className={`text-sm ${s.risk === "critical" ? "font-semibold text-red-600" : s.risk === "high" ? "text-orange-600" : "text-slate-500"}`}>{label(s)}</span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded bg-slate-100"><div className={`h-full ${bar(s)}`} style={{ width: `${Math.min(100, (s.daysOfStock / 60) * 100)}%` }} /></div>
                <span className="w-24 text-right text-xs tabular text-slate-400">{s.onHand} on shelf{s.inTransit ? ` +${s.inTransit}` : ""}</span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
