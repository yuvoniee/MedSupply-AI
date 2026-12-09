"use client";
import { useState } from "react";
import type { Dataset } from "@/lib/types.ts";

type Row = {
  line: number;
  facilityId?: string;
  medicineId?: string;
  quantity: number;
  expiryDate?: string;
  batchNo?: string;
  raw: string[];
  errors: string[];
};

/** Minimal RFC-4180 CSV parser (quoted fields, commas and newlines inside quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Accepts 2027-03-31, 31/03/2027, 31-03-2027 (day first) and 03/2027 (end of month). */
function parseDate(s: string): string | undefined {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const last = new Date(Date.UTC(+m[2], +m[1], 0)).getUTCDate();
    return `${m[2]}-${m[1].padStart(2, "0")}-${last}`;
  }
  return undefined;
}

export function stockCsv(ds: Dataset): string {
  const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f.name]));
  const M = Object.fromEntries(ds.medicines.map((m) => [m.id, m.name]));
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = ["facility,medicine,quantity,expiry_date,batch_no"];
  for (const b of ds.batches
    .filter((x) => !x.availableFrom || x.availableFrom <= ds.today)
    .sort((a, c) => a.facilityId.localeCompare(c.facilityId) || a.medicineId.localeCompare(c.medicineId))) {
    lines.push([F[b.facilityId], M[b.medicineId], String(b.quantity), b.expiryDate, b.batchId].map(q).join(","));
  }
  return lines.join("\n");
}

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function ImportCsv({
  ds,
  onApply,
  onClose,
}: {
  ds: Dataset;
  onApply: (
    byFacility: Record<string, { medicineId: string; quantity: number; expiryDate: string; batchNo?: string }[]>,
    summary: string,
  ) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [headerError, setHeaderError] = useState<string | null>(null);

  const matchF = (s: string) =>
    ds.facilities.find((f) => norm(f.id) === norm(s) || norm(f.name) === norm(s)) ??
    ds.facilities.find((f) => norm(f.name).includes(norm(s)) && norm(s).length >= 4);
  const matchM = (s: string) =>
    ds.medicines.find((m) => norm(m.id) === norm(s) || norm(m.name) === norm(s)) ??
    ds.medicines.find((m) => norm(s).length >= 4 && (norm(m.name).startsWith(norm(s)) || norm(s).startsWith(norm(m.name.split(" ")[0]))));

  async function load(file: File) {
    setFileName(file.name);
    setHeaderError(null);
    const table = parseCsv(await file.text());
    if (!table.length) {
      setHeaderError("The file is empty.");
      setRows(null);
      return;
    }
    const head = table[0].map(norm);
    const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
    const iF = col("facility", "site"),
      iM = col("medicine", "item", "drug", "product"),
      iQ = col("quantity", "qty", "balance", "stock");
    const iE = col("expiry", "expirydate", "exp"),
      iB = col("batch", "lot");
    if (iF < 0 || iM < 0 || iQ < 0 || iE < 0) {
      setHeaderError(
        "Needs columns: facility, medicine, quantity, expiry_date (batch_no optional). Download the template to see the format.",
      );
      setRows(null);
      return;
    }
    setRows(
      table.slice(1).map((r, i) => {
        const errors: string[] = [];
        const f = matchF(r[iF] ?? ""),
          m = matchM(r[iM] ?? "");
        const qty = Number(String(r[iQ] ?? "").replace(/,/g, ""));
        const exp = parseDate(r[iE] ?? "");
        if (!f) errors.push(`unknown facility "${r[iF]}"`);
        if (!m) errors.push(`unknown medicine "${r[iM]}"`);
        if (!Number.isFinite(qty) || qty < 0) errors.push(`bad quantity "${r[iQ]}"`);
        if (!exp) errors.push(`bad date "${r[iE]}"`);
        else if (f && m && m.coldChain && !f.coldStorage) errors.push("cold-chain item at a facility with no fridge");
        return {
          line: i + 2,
          facilityId: f?.id,
          medicineId: m?.id,
          quantity: Math.round(qty),
          expiryDate: exp,
          batchNo: iB >= 0 ? r[iB]?.trim() || undefined : undefined,
          raw: r,
          errors,
        };
      }),
    );
  }

  const ok = rows?.filter((r) => !r.errors.length) ?? [];
  const bad = rows?.filter((r) => r.errors.length) ?? [];
  const F = (id?: string) => ds.facilities.find((f) => f.id === id)?.name ?? "—";
  const M = (id?: string) => ds.medicines.find((m) => m.id === id)?.name ?? "—";

  function apply() {
    const by: Record<string, { medicineId: string; quantity: number; expiryDate: string; batchNo?: string }[]> = {};
    for (const r of ok)
      (by[r.facilityId!] ??= []).push({ medicineId: r.medicineId!, quantity: r.quantity, expiryDate: r.expiryDate!, batchNo: r.batchNo });
    onApply(
      by,
      `${fileName}: ${ok.length} rows for ${Object.keys(by).length} facilities${bad.length ? `, ${bad.length} rows skipped` : ""}`,
    );
    onClose();
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">Import stock from a spreadsheet</h2>
            <p className="text-sm text-slate-500">
              Upload a CSV stock count (from Excel: File → Save As → CSV). Each row is one batch; it replaces the on-shelf stock of that
              medicine at that facility. You review everything before it changes.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-slate-400 hover:text-slate-700">
            ×
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <label className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            Choose CSV file
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          </label>
          <button
            onClick={() =>
              download(
                "medsupply-stock-template.csv",
                "facility,medicine,quantity,expiry_date,batch_no\nHilltop Rural Clinic,Amoxicillin 500mg,410,31/08/2027,AMX-889\nHilltop Rural Clinic,Insulin Glargine 100IU/ml,9,2027-03-31,LG2231\n",
              )
            }
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
          >
            Download template
          </button>
          <button
            onClick={() => download(`medsupply-stock-${ds.today}.csv`, stockCsv(ds))}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
          >
            Export current stock
          </button>
        </div>
        {headerError && <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{headerError}</p>}
        {rows && (
          <>
            <p className="mt-4 text-sm">
              <b>{fileName}</b>: <span className="text-emerald-700">{ok.length} rows ready</span>
              {bad.length ? (
                <>
                  , <span className="text-red-600">{bad.length} with problems (skipped)</span>
                </>
              ) : null}
            </p>
            <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50">
                  <tr className="text-left text-slate-500">
                    <th className="px-2 py-1.5">Line</th>
                    <th>Facility</th>
                    <th>Medicine</th>
                    <th className="text-right">Qty</th>
                    <th className="px-2">Expiry</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {[...bad, ...ok].map((r) => (
                    <tr key={r.line} className={`border-t border-slate-100 ${r.errors.length ? "bg-red-50/60" : ""}`}>
                      <td className="px-2 py-1 text-slate-400">{r.line}</td>
                      <td>{F(r.facilityId)}</td>
                      <td>{M(r.medicineId)}</td>
                      <td className="text-right tabular">{r.quantity}</td>
                      <td className="px-2 tabular">{r.expiryDate ?? "—"}</td>
                      <td className={r.errors.length ? "text-red-600" : "text-emerald-700"}>
                        {r.errors.length ? r.errors.join("; ") : "ok"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                disabled={!ok.length}
                onClick={apply}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Import {ok.length} rows
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
