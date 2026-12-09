import type { Dataset, DeliveryRun, TransferProposal } from "./types.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Opens a printable transfer order (save as PDF from the print dialog). */
export function printTransferOrder(ds: Dataset, run: DeliveryRun, transfers: TransferProposal[]) {
  const F = (id: string) => ds.facilities.find((f) => f.id === id)!.name;
  const M = (id: string) => ds.medicines.find((m) => m.id === id)!;
  const batch = (id: string) => ds.batches.find((b) => b.batchId === id);
  const ts = run.stops
    .flatMap((s) => s.transferIds)
    .map((id) => transfers.find((t) => t.id === id))
    .filter(Boolean) as TransferProposal[];
  const cold = run.vehicle === "cold-van";
  const rows = ts
    .map((t) => {
      const m = M(t.medicineId);
      const batches = t.batchIds
        .map((b) => {
          const x = batch(b);
          return x ? `${esc(b)} (exp ${x.expiryDate})` : esc(b);
        })
        .join("<br>");
      return `<tr><td>${t.id}</td><td>${esc(m.name)}${m.coldChain ? " ❄" : ""}</td><td>${esc(F(t.toFacilityId))}</td><td class="r">${t.quantity}</td><td class="r">${t.crates}</td><td>${batches}</td><td></td></tr>`;
    })
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Transfer order ${run.id}</title><style>
    body{font-family:system-ui,Segoe UI,sans-serif;color:#0f172a;margin:32px;font-size:13px}
    h1{font-size:20px;margin:0} .muted{color:#64748b} table{width:100%;border-collapse:collapse;margin-top:16px}
    th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top} th{background:#f1f5f9;font-size:12px} .r{text-align:right}
    .box{border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;margin-top:14px} .cold{border-color:#0284c7;background:#f0f9ff}
    .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:40px} .sig div{border-top:1px solid #0f172a;padding-top:6px}
    @media print{button{display:none}}
  </style></head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div><h1>Inter-facility stock transfer order</h1><div class="muted">MedSupply AI · generated ${ds.today} · run ${run.id}</div></div>
      <button onclick="print()">Print / Save PDF</button>
    </div>
    <div class="box"><b>From:</b> ${esc(F(run.fromFacilityId))} &nbsp;·&nbsp; <b>Route:</b> ${run.stops.map((s) => esc(F(s.facilityId))).join(" → ")} → return &nbsp;·&nbsp; <b>Distance:</b> ${run.km} km &nbsp;·&nbsp; <b>Vehicle:</b> ${cold ? "refrigerated van" : "van"} (${run.crates}/${run.capacity} crates)</div>
    ${cold ? `<div class="box cold"><b>❄ Cold chain:</b> keep at 2–8 °C in validated cool boxes with a temperature logger. Do not freeze. Maximum 3 hours door to door. Receiver must record the logger reading on arrival and quarantine stock if any excursion is recorded.</div>` : ""}
    <table><thead><tr><th>Ref</th><th>Medicine</th><th>Deliver to</th><th class="r">Qty</th><th class="r">Crates</th><th>Batch (earliest expiry first)</th><th>Received qty</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted">Batches are picked earliest-expiry-first and only where the receiving facility is forecast to use them before they expire.</p>
    <div class="sig"><div>Authorised by (pharmacist in charge)</div><div>Dispatched by / date</div><div>Received by / date</div></div>
  </body></html>`;
  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) return;
  w.document.write(html);
  w.document.close();
}
