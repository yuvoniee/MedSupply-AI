"use client";
import { ArrowRight, CheckCircle2, PackagePlus, Truck } from "lucide-react";
import { Pill } from "@/components/ui.tsx";
import type { DashCtx } from "@/components/tabs/context.ts";

/**
 * Focus view: only the few things that need a decision today, one action each.
 * For busy or overwhelmed staff — no charts, no numbers they don't need.
 */
export default function FocusView({ ctx, onExit }: { ctx: DashCtx; onExit: () => void }) {
  const { priorities, transfers, procurement, F, M, approve, placeOrder, select } = ctx;
  const items = priorities.slice(0, 5);
  return (
    <section className="mx-auto max-w-2xl space-y-4 py-2">
      <div>
        <h2 className="text-2xl font-semibold">{items.length ? `${items.length} thing${items.length > 1 ? "s" : ""} need you today` : "Nothing urgent today"}</h2>
        <p className="mt-1 text-slate-500">{items.length ? "Most urgent first. Each has one suggested action." : "Every medicine has enough stock for its lead time."}</p>
      </div>
      {!items.length && <div className="grid place-items-center rounded-2xl bg-white p-10 text-emerald-700"><CheckCircle2 size={40} strokeWidth={1.5} /></div>}
      <ol className="space-y-3">
        {items.map((s, i) => {
          const t = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
          const p = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
          return (
            <li key={s.facilityId + s.medicineId} className="flex items-start gap-4 rounded-2xl bg-white p-4">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><b className="text-base">{M[s.medicineId].name}</b><Pill risk={s.risk} /></div>
                <p className="mt-0.5 text-slate-600">{F[s.facilityId].name} has about <b>{s.daysOfStock} days</b> left.{" "}
                  {t ? <>{F[t.fromFacilityId].name} can send {t.quantity} units.</> : p ? <>No surplus nearby; order {p.quantity} units.</> : s.inTransit ? <>{s.inTransit} units are on the way.</> : <>Check with the district store.</>}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {t && <button onClick={() => approve(t)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700"><Truck size={16} /> Approve transfer</button>}
                  {!t && p && <button onClick={() => placeOrder(p.facilityId, p.medicineId, p.quantity)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700"><PackagePlus size={16} /> Place order</button>}
                  <button onClick={() => select(s.facilityId, s.medicineId)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">Details <ArrowRight size={15} /></button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <button onClick={onExit} className="text-sm font-medium text-blue-700 hover:underline">Show the full dashboard</button>
    </section>
  );
}
