"use client";
import { days } from "@/components/ui.tsx";
import type { Facility, Medicine, TransferProposal } from "@/lib/types.ts";

interface Props {
  transfer: TransferProposal;
  F: Record<string, Facility>;
  M: Record<string, Medicine>;
  onApprove: () => void;
  onDecline: () => void;
}

/** The assistant may propose a transfer, but only a person can approve it. */
export default function AssistantApproval({ transfer: t, F, M, onApprove, onDecline }: Props) {
  return (
    <div className="fixed inset-x-0 top-24 z-[60] mx-auto w-[min(460px,92vw)] rounded-2xl border-2 border-amber-300 bg-white p-4 shadow-2xl">
      <div className="text-xs font-semibold uppercase tracking-wide text-amber-700">✦ Assistant requests approval</div>
      <p className="mt-1 text-sm">
        Move{" "}
        <b>
          {t.quantity} × {M[t.medicineId].name}
        </b>{" "}
        from <b>{F[t.fromFacilityId].name}</b> to <b>{F[t.toFacilityId].name}</b> ({t.distanceKm} km{t.coldChain ? ", cold chain" : ""}).
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Receiver cover {t.daysOfStockBefore} → {days(t.daysOfStockAfter)} days
        {t.wasteAvoidedUnits ? ` · ${t.wasteAvoidedUnits} units saved from expiry` : ""}. Only an authorised person can approve.
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <button onClick={onDecline} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
          Decline
        </button>
        <button onClick={onApprove} className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700">
          Approve
        </button>
      </div>
    </div>
  );
}
