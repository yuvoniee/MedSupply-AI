"use client";
/** Purchase orders to place, and stock already on its way. */
import { daysBetween } from "@/lib/util.ts";
import { money, Pill, Table } from "@/components/ui.tsx";
import { Download } from "lucide-react";
import { download, indentCsv } from "@/lib/exports.ts";
import type { DashCtx } from "./context.ts";

export default function ProcurementTab({ ctx }: { ctx: DashCtx }) {
  const { ds, a, F, M, procurement, inTransit, select, placeOrder } = ctx;
  return (
    <>
      {procurement.length > 0 && (
        <div className="flex justify-end">
          <button
            onClick={() => download(`indent-${ds.today}.csv`, indentCsv(ds, procurement, a.status))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download size={15} /> Download indent (Excel)
          </button>
        </div>
      )}
      <Table
        empty="No purchases needed: stock, transit and transfers cover the forecast."
        head={["Urgency", "Facility", "Medicine", "Order qty", "Order by", "Reorder point", "Cost", ""]}
        rows={procurement.map((p) => [
          <Pill key="u" risk={p.urgency} />,
          F[p.facilityId].name,
          <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => select(p.facilityId, p.medicineId)}>
            {M[p.medicineId].name}
            {M[p.medicineId].coldChain ? " ❄" : ""}
          </button>,
          <b key="q" className="tabular">
            {p.quantity}
          </b>,
          <span key="o" className={`tabular ${p.orderBy <= ds.today ? "font-medium text-red-600" : ""}`}>
            {p.orderBy <= ds.today ? "today" : p.orderBy}
          </span>,
          <span key="r" className="tabular">
            {p.reorderPoint}
          </span>,
          <span key="c" className="tabular">
            {money(p.cost)}
          </span>,
          <div key="a" className="text-right">
            <button
              onClick={() => placeOrder(p.facilityId, p.medicineId, p.quantity)}
              className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              Place order
            </button>
          </div>,
        ])}
      />
      <h3 className="pt-2 text-sm font-semibold">In transit ({inTransit.length})</h3>
      <Table
        empty="Nothing in transit."
        head={["Medicine", "To", "Qty", "Arrives", "Source"]}
        rows={inTransit.map((b) => [
          M[b.medicineId].name,
          F[b.facilityId].name,
          <b key="q" className="tabular">
            {b.quantity}
          </b>,
          <span key="d" className="tabular">
            {b.availableFrom} ({daysBetween(ds.today, b.availableFrom!)}d)
          </span>,
          b.source ?? "",
        ])}
      />
    </>
  );
}
