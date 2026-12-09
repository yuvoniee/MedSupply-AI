"use client";
/** Stock projected to expire unused, with what to do about it. */
import { daysBetween } from "@/lib/util.ts";
import { money, Table } from "@/components/ui.tsx";
import type { DashCtx } from "./context.ts";

export default function ExpiryTab({ ctx }: { ctx: DashCtx }) {
  const { ds, a, F, M, transfers, select } = ctx;
  return (
    <Table
      empty="Nothing is projected to expire unused."
      head={["Facility", "Medicine", "Expiring unused", "Value", "Next expiry", "Recommended action"]}
      rows={a.status
        .filter((s) => s.expiringUnits > 0)
        .sort((x, y) => y.expiringValue - x.expiringValue)
        .map((s) => {
          const out = transfers.filter((t) => t.fromFacilityId === s.facilityId && t.medicineId === s.medicineId);
          const d = s.nextExpiry ? daysBetween(ds.today, s.nextExpiry) : 0;
          const action = out.length
            ? `Transfer ${out.reduce((n, t) => n + t.quantity, 0)} units to ${out.map((t) => F[t.toFacilityId].name).join(", ")} (see Redistribution)`
            : d <= 30
              ? "No facility can use it in time: dispense first and ask the supplier about a return or credit"
              : "Dispense this batch first and pause reorders until it is used";
          return [
            F[s.facilityId].name,
            <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => select(s.facilityId, s.medicineId)}>
              {M[s.medicineId].name}
            </button>,
            <b key="u" className="tabular">
              {s.expiringUnits}
            </b>,
            <span key="v" className="tabular">
              {money(s.expiringValue)}
            </span>,
            <span key="e" className="tabular">
              {s.nextExpiry} <span className="text-slate-400">({d}d)</span>
            </span>,
            <span key="a" className="text-slate-600">
              {action}
            </span>,
          ];
        })}
    />
  );
}
