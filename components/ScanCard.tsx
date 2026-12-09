"use client";
import { aiPost } from "@/lib/aiCache.ts";
import { useState } from "react";
import type { Dataset } from "@/lib/types.ts";
import type { ScanResult, ScanRow } from "@/app/api/scan/route.ts";

async function toBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The sample card is an SVG; turn it into a PNG photo-like image for the vision model. */
async function rasterise(url: string): Promise<Blob> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || 1000;
  c.height = img.naturalHeight || 720;
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b!), "image/png"));
}

export default function ScanCard({
  ds,
  onApply,
  onClose,
}: {
  ds: Dataset;
  onApply: (facilityId: string, rows: { medicineId: string; quantity: number; expiryDate: string; batchNo?: string }[]) => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [facilityId, setFacilityId] = useState(ds.facilities[ds.facilities.length - 1].id);

  async function read(blob: Blob) {
    setBusy(true);
    setError(null);
    setResult(null);
    setPreview(URL.createObjectURL(blob));
    try {
      const { ok, data } = await aiPost<ScanResult & { error?: string }>(
        "/api/scan",
        {
          image: await toBase64(blob),
          mimeType: blob.type || "image/png",
          medicines: ds.medicines.map((m) => ({ id: m.id, name: m.name })),
          facilities: ds.facilities.map((f) => f.name),
        },
        (d) => Array.isArray(d.rows),
      );
      if (!ok) throw new Error(data.error ?? "Scan failed");
      setResult(data);
      setRows(data.rows);
      const match = ds.facilities.find(
        (f) => data.facility && f.name.toLowerCase().includes(String(data.facility).toLowerCase().split(" ")[0]),
      );
      if (match) setFacilityId(match.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const name = (id: string) => ds.medicines.find((m) => m.id === id)?.name ?? "Not in catalogue";
  const current = (mId: string) =>
    ds.batches
      .filter((b) => b.facilityId === facilityId && b.medicineId === mId && (!b.availableFrom || b.availableFrom <= ds.today))
      .reduce((a, b) => a + b.quantity, 0);
  const valid = rows.filter((r) => r.medicineId !== "UNKNOWN" && r.expiryDate);

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">Scan a paper stock card</h2>
            <p className="text-sm text-slate-500">
              For clinics without a digital system: photograph the stock card or register. Gemini reads it, matches medicines to the
              catalogue, and nothing changes until you confirm.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-slate-400 hover:text-slate-700">
            ×
          </button>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-[260px_1fr]">
          <div className="space-y-2">
            <label className="flex h-40 cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-sm text-slate-500 hover:border-blue-400">
              {preview ? (
                <PhotoPreview src={preview} />
              ) : (
                <span>
                  Upload or take a photo
                  <br />
                  <span className="text-xs">JPG / PNG</span>
                </span>
              )}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && read(e.target.files[0])}
              />
            </label>
            <button
              onClick={async () => read(await rasterise("/sample-stock-card.svg"))}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              Use the sample handwritten card
            </button>
            {busy && (
              <p className="text-sm text-blue-700">
                <span className="animate-pulse">Reading the card…</span>
              </p>
            )}
            {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          </div>

          <div>
            {result ? (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-slate-500">Facility</span>
                  <select
                    value={facilityId}
                    onChange={(e) => setFacilityId(e.target.value)}
                    className="rounded-md border border-slate-300 px-2 py-1"
                  >
                    {ds.facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  {result.countDate && <span className="text-slate-500">· counted {result.countDate}</span>}
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-1">On the card</th>
                      <th>Matched to</th>
                      <th>Count</th>
                      <th>System now</th>
                      <th>Expiry</th>
                      <th>Batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} className={`border-t border-slate-100 ${r.medicineId === "UNKNOWN" ? "opacity-50" : ""}`}>
                        <td className="py-1.5 pr-2 italic text-slate-600">
                          {r.written}
                          {r.confidence !== "high" && (
                            <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] not-italic text-amber-800">
                              {r.confidence} confidence
                            </span>
                          )}
                        </td>
                        <td className="pr-2">
                          <select
                            value={r.medicineId}
                            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, medicineId: e.target.value } : x)))}
                            className="w-full rounded border border-slate-200 px-1 py-0.5 text-xs"
                          >
                            {ds.medicines.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                            <option value="UNKNOWN">Not in catalogue (skip)</option>
                          </select>
                        </td>
                        <td>
                          <input
                            type="number"
                            value={r.quantity}
                            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, quantity: +e.target.value } : x)))}
                            className="w-16 rounded border border-slate-200 px-1 py-0.5 tabular"
                          />
                        </td>
                        <td
                          className={`tabular ${r.medicineId !== "UNKNOWN" && current(r.medicineId) !== r.quantity ? "text-amber-700" : "text-slate-400"}`}
                        >
                          {r.medicineId === "UNKNOWN" ? "—" : current(r.medicineId)}
                        </td>
                        <td>
                          <input
                            type="date"
                            value={r.expiryDate ?? ""}
                            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, expiryDate: e.target.value } : x)))}
                            className="rounded border border-slate-200 px-1 py-0.5 text-xs"
                          />
                        </td>
                        <td className="text-xs text-slate-500">{r.batchNo ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.notes && (
                  <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">Notes from the reader: {result.notes}</p>
                )}
                <div className="mt-4 flex items-center justify-between">
                  <p className="text-xs text-slate-500">
                    {valid.length} of {rows.length} rows will update {ds.facilities.find((f) => f.id === facilityId)?.name}.{" "}
                    {rows.length - valid.length ? "Rows without a match or expiry are skipped." : ""}
                  </p>
                  <button
                    disabled={!valid.length}
                    onClick={() => {
                      onApply(
                        facilityId,
                        valid.map((r) => ({
                          medicineId: r.medicineId,
                          quantity: r.quantity,
                          expiryDate: r.expiryDate!,
                          batchNo: r.batchNo ?? undefined,
                        })),
                      );
                      onClose();
                    }}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Confirm &amp; update stock
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">Matched medicines: {valid.map((r) => name(r.medicineId)).join(", ")}</p>
              </>
            ) : (
              <div className="grid h-full place-items-center rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
                The extracted rows appear here for review.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A photo the user just picked: a local file preview, so next/image's optimisation does not apply. */
function PhotoPreview({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="Stock card" className="h-full w-full object-contain" />;
}
