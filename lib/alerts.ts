import { authHeader } from "./cloud/client.ts";
import type { Analysis } from "./engine.ts";
import type { Sms } from "./sms.ts";
import type { Facility, Medicine, TransferProposal } from "./types.ts";

interface AlertWorld {
  a: Analysis;
  today: string;
  transfers: TransferProposal[];
  procurement: Analysis["procurement"];
  F: Record<string, Facility>;
  M: Record<string, Medicine>;
  /** ids of alerts already raised */
  seen: ReadonlySet<string>;
}

/** Alerts for critical risks and outbreak clusters that have not been raised yet (one per medicine, facility and month). */
export function newAlerts({ a, today, transfers, procurement, F, M, seen }: AlertWorld): Sms[] {
  const fresh: Sms[] = [];
  for (const s of a.status.filter((x) => x.risk === "critical")) {
    const id = `crit:${s.facilityId}:${s.medicineId}:${today.slice(0, 7)}`;
    if (seen.has(id)) continue;
    const transfer = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
    const order = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
    fresh.push({
      id,
      at: today,
      to: `Pharmacist, ${F[s.facilityId].name}`,
      facilityId: s.facilityId,
      payload: {
        type: "stockout",
        medicine: M[s.medicineId].name,
        facility: F[s.facilityId].name,
        days: s.daysOfStock,
        chance7: s.pStockout7 ?? 0,
        action: transfer
          ? { kind: "transfer", id: transfer.id, qty: transfer.quantity, from: F[transfer.fromFacilityId].name }
          : order
            ? { kind: "order", qty: order.quantity }
            : { kind: "escalate" },
      },
    });
  }
  for (const o of a.outbreaks.filter((x) => x.cluster)) {
    const id = `out:${o.medicineId}:${o.facilityIds.join(",")}`;
    if (seen.has(id)) continue;
    fresh.push({
      id,
      at: today,
      to: "District health officer",
      facilityId: null,
      payload: {
        type: "outbreak",
        medicine: M[o.medicineId].name,
        facilities: o.facilityIds.map((f) => F[f].name),
        growthPct: o.growthPct,
      },
    });
  }
  return fresh;
}

interface SmsResponse {
  status?: string;
  sent?: number;
  error?: string;
}

function describeDelivery(r: SmsResponse, httpStatus: number): string {
  switch (r.status) {
    case "sent":
      return `✓ Sent by SMS to ${r.sent} ${r.sent === 1 ? "person" : "people"}`;
    case "already-sent":
      return "✓ Already sent from another screen";
    case "no-recipients":
      return "Not sent: nobody has added a phone number (⚙)";
    case "not-configured":
      return "Preview only: SMS provider not set up";
    default:
      return `Not sent: ${r.error ?? httpStatus}`;
  }
}

/** Ask the server to send one alert as a real SMS. The server makes sure it goes out once, whoever has the dashboard open. */
export async function sendAlert(alert: Sms): Promise<string> {
  try {
    const res = await fetch("/api/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ key: `${alert.id}:${alert.at}`, facilityId: alert.facilityId, payload: alert.payload }),
    });
    return describeDelivery((await res.json()) as SmsResponse, res.status);
  } catch {
    return "Not sent: no connection";
  }
}
