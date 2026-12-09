/**
 * Export files for district systems. Government stores (eAushadhi, DVDMS and
 * state equivalents) and most district offices accept Excel/CSV uploads for
 * indents and stock reports; these files use their usual column layout:
 * one row per facility × drug, quantities in units, dates as DD-MM-YYYY.
 * Files start with a byte-order mark so Excel shows ₹ and Hindi correctly.
 */
import type { Dataset, PurchaseRecommendation, StockStatus, TransferProposal } from "./types.ts";

const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (head: string[], rows: unknown[][]) => "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "");

/** Indent (purchase requisition) for the district or state store. */
export function indentCsv(ds: Dataset, recs: PurchaseRecommendation[], status: StockStatus[]) {
  const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f])),
    M = Object.fromEntries(ds.medicines.map((m) => [m.id, m]));
  const st = (f: string, m: string) => status.find((s) => s.facilityId === f && s.medicineId === m);
  return toCsv(
    [
      "S.No",
      "Indent Date",
      "Facility Code",
      "Facility Name",
      "Drug Code",
      "Drug Name",
      "Category",
      "Essential (EDL)",
      "Current Stock",
      "Avg Daily Consumption",
      "Days of Stock",
      "Quantity Required",
      "Required By",
      "Unit Rate (INR)",
      "Estimated Value (INR)",
      "Urgency",
    ],
    recs.map((p, i) => {
      const s = st(p.facilityId, p.medicineId);
      const m = M[p.medicineId];
      return [
        i + 1,
        dmy(ds.today),
        p.facilityId,
        F[p.facilityId].name,
        m.id,
        m.name,
        m.category,
        m.essential ? "Yes" : "No",
        s?.onHand ?? "",
        s ? s.avgDaily.toFixed(1) : "",
        s?.daysOfStock ?? "",
        p.quantity,
        dmy(p.orderBy),
        m.unitCost,
        Math.round(p.cost),
        p.urgency,
      ];
    }),
  );
}

/** Inter-facility transfer (stock transfer note) list. */
export function transfersCsv(ds: Dataset, ts: TransferProposal[]) {
  const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f])),
    M = Object.fromEntries(ds.medicines.map((m) => [m.id, m]));
  return toCsv(
    [
      "Transfer No",
      "Date",
      "From Facility Code",
      "From Facility",
      "To Facility Code",
      "To Facility",
      "Drug Code",
      "Drug Name",
      "Quantity",
      "Cold Chain",
    ],
    ts.map((t) => [
      t.id,
      dmy(ds.today),
      t.fromFacilityId,
      F[t.fromFacilityId].name,
      t.toFacilityId,
      F[t.toFacilityId].name,
      t.medicineId,
      M[t.medicineId].name,
      t.quantity,
      M[t.medicineId].coldChain ? "Yes (2-8 C)" : "No",
    ]),
  );
}

/** Closing stock report: what each facility holds, batch by batch (for monthly returns). */
export function stockReportCsv(ds: Dataset) {
  const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f])),
    M = Object.fromEntries(ds.medicines.map((m) => [m.id, m]));
  const rows = ds.batches
    .filter((b) => b.quantity > 0 && (!b.availableFrom || b.availableFrom <= ds.today))
    .sort(
      (a, b) =>
        a.facilityId.localeCompare(b.facilityId) || a.medicineId.localeCompare(b.medicineId) || a.expiryDate.localeCompare(b.expiryDate),
    );
  return toCsv(
    ["As On", "Facility Code", "Facility Name", "Drug Code", "Drug Name", "Batch No", "Expiry Date", "Closing Stock", "Value (INR)"],
    rows.map((b) => [
      dmy(ds.today),
      b.facilityId,
      F[b.facilityId].name,
      b.medicineId,
      M[b.medicineId].name,
      b.batchId,
      dmy(b.expiryDate),
      b.quantity,
      Math.round(b.quantity * M[b.medicineId].unitCost),
    ]),
  );
}

export function download(name: string, csv: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
