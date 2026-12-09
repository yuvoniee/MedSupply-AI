import type { Analysis, EngineOptions } from "./engine.ts";
import { analyse } from "./engine.ts";
import type { Dataset, Facility, Medicine, TransferProposal } from "./types.ts";

/**
 * Tools the Gemini assistant can call. Declarations are shared with the
 * server route; execution happens in the browser against the live
 * dashboard state, so every number the assistant quotes comes from the engine.
 */
export const TOOL_DECLARATIONS = [
  {
    name: "get_network_overview",
    description:
      "Headline numbers for the whole network today: critical and high stock-out risks, stock expiring unused, open transfer proposals, purchase orders due, outbreak alerts, and any active what-if scenario.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "find_stock",
    description:
      "Stock status for a facility and/or medicine: on hand, in transit, daily use, days of stock left, stock-out probability, risk level, expiry. Names can be partial (e.g. 'Hilltop', 'insulin').",
    parametersJsonSchema: { type: "object", properties: { facility: { type: "string" }, medicine: { type: "string" } } },
  },
  {
    name: "explain_risk",
    description:
      "All the facts needed to explain one facility's risk for one medicine: forecast trend and accuracy, probabilities, the same medicine at other facilities, proposed transfers and purchase orders.",
    parametersJsonSchema: {
      type: "object",
      properties: { facility: { type: "string" }, medicine: { type: "string" } },
      required: ["facility", "medicine"],
    },
  },
  {
    name: "run_what_if",
    description:
      "Apply a demand scenario to the dashboard (e.g. an outbreak) and report what changes. demand_multiplier 2 means demand doubles. Optionally limit it to one facility and/or one medicine. The scenario stays active on screen until cleared.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        demand_multiplier: { type: "number", minimum: 0.3, maximum: 4 },
        facility: { type: "string" },
        medicine: { type: "string" },
      },
      required: ["demand_multiplier"],
    },
  },
  {
    name: "clear_what_if",
    description: "Remove all what-if demand scenarios and return to the normal forecast.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "list_transfers",
    description:
      "Current transfer proposals between facilities (id, medicine, from, to, quantity, distance, cold chain, days of cover before and after, units saved from expiry).",
    parametersJsonSchema: { type: "object", properties: { medicine: { type: "string" }, facility: { type: "string" } } },
  },
  {
    name: "approve_transfer",
    description:
      "Ask the user to approve a transfer proposal by id (e.g. T001). This only shows a confirmation card on screen; the transfer is NOT approved until a person clicks Approve. Use it when the user asks to approve a transfer.",
    parametersJsonSchema: { type: "object", properties: { transfer_id: { type: "string" } }, required: ["transfer_id"] },
  },
  {
    name: "list_purchase_orders",
    description: "Recommended purchase orders with quantity, order-by date, urgency and cost.",
    parametersJsonSchema: { type: "object", properties: { facility: { type: "string" } } },
  },
  {
    name: "get_outbreak_alerts",
    description: "Unusual spikes in medicine use, including possible local outbreaks where nearby facilities rise together.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
] as const;

export interface AgentWorld {
  ds: Dataset;
  analysis: Analysis;
  opts: EngineOptions;
  setOverrides: (o: Record<string, number>) => void;
  requestApproval: (t: TransferProposal) => void;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
function matchFacility(ds: Dataset, q?: string): Facility[] {
  if (!q) return ds.facilities;
  const n = norm(q);
  return ds.facilities.filter((f) => norm(f.name).includes(n) || norm(f.id) === n || n.includes(norm(f.name.split(" ")[0])));
}
function matchMedicine(ds: Dataset, q?: string): Medicine[] {
  if (!q) return ds.medicines;
  const n = norm(q);
  return ds.medicines.filter(
    (m) => norm(m.name).includes(n) || norm(m.id) === n || n.includes(norm(m.name.split(" ")[0])) || norm(m.category).includes(n),
  );
}
const pct = (p?: number) => (p === undefined ? undefined : `${Math.round(p * 100)}%`);

export function executeTool(name: string, args: Record<string, unknown>, w: AgentWorld): Record<string, unknown> {
  const { ds, analysis: a } = w;
  const F = (id: string) => ds.facilities.find((f) => f.id === id)!.name;
  const M = (id: string) => ds.medicines.find((m) => m.id === id)!;
  const fq = args.facility as string | undefined,
    mq = args.medicine as string | undefined;
  const statusRow = (s: Analysis["status"][number]) => ({
    facility: F(s.facilityId),
    medicine: M(s.medicineId).name,
    onHand: s.onHand,
    inTransit: s.inTransit,
    usePerDay: s.avgDaily,
    daysOfStock: s.daysOfStock >= 365 ? "365+" : s.daysOfStock,
    stockoutDate: s.stockoutDate,
    risk: s.risk,
    chanceOfStockoutWithin7Days: pct(s.pStockout7),
    chanceOfStockoutBeforeNewOrderArrives: pct(s.pStockoutLead),
    unitsExpiringUnused: s.expiringUnits,
    nextExpiry: s.nextExpiry,
  });
  const transferRow = (t: TransferProposal) => ({
    id: t.id,
    medicine: M(t.medicineId).name,
    from: F(t.fromFacilityId),
    to: F(t.toFacilityId),
    quantity: t.quantity,
    distanceKm: t.distanceKm,
    coldChain: t.coldChain,
    receiverDaysOfCover: `${t.daysOfStockBefore} -> ${t.daysOfStockAfter >= 90 ? "90+" : t.daysOfStockAfter}`,
    unitsSavedFromExpiry: t.wasteAvoidedUnits,
  });

  switch (name) {
    case "get_network_overview":
      return {
        today: ds.today,
        criticalRisks: a.status
          .filter((s) => s.risk === "critical")
          .map((s) => `${M(s.medicineId).name} at ${F(s.facilityId)} (${s.daysOfStock} days)`),
        highRisks: a.status
          .filter((s) => s.risk === "high")
          .map((s) => `${M(s.medicineId).name} at ${F(s.facilityId)} (${s.daysOfStock} days)`),
        stockValueExpiringUnused: `₹${Math.round(a.summary.valueAtRiskOfExpiry)}`,
        openTransfers: a.transfers.length,
        purchaseOrdersDue: a.procurement.length,
        outbreakAlerts: a.outbreaks.map((o) => o.message),
        forecastAccuracy: `${Math.round(a.summary.forecastWape * 100)}% average error vs ${Math.round(a.summary.baselineWape * 100)}% for a naive baseline`,
        activeWhatIf: w.opts.overrides && Object.keys(w.opts.overrides).length ? w.opts.overrides : "none",
      };
    case "find_stock": {
      const fs = matchFacility(ds, fq).map((f) => f.id),
        ms = matchMedicine(ds, mq).map((m) => m.id);
      if (!fs.length || !ms.length)
        return {
          error: `No match for ${!fs.length ? `facility "${fq}"` : `medicine "${mq}"`}`,
          facilities: ds.facilities.map((f) => f.name),
          medicines: ds.medicines.map((m) => m.name),
        };
      const rows = a.status
        .filter((s) => fs.includes(s.facilityId) && ms.includes(s.medicineId) && !s.notStocked)
        .sort((x, y) => x.daysOfStock - y.daysOfStock);
      return { rows: rows.slice(0, 20).map(statusRow), moreRows: Math.max(0, rows.length - 20) };
    }
    case "explain_risk": {
      const f = matchFacility(ds, fq)[0],
        m = matchMedicine(ds, mq)[0];
      if (!f || !m) return { error: "Facility or medicine not found" };
      const s = a.status.find((x) => x.facilityId === f.id && x.medicineId === m.id)!;
      const fc = a.forecasts[`${f.id}:${m.id}`];
      return {
        ...statusRow(s),
        essential: m.essential,
        coldChain: m.coldChain,
        supplierLeadTimeDays: m.leadTimeDays,
        demandTrendPerWeek: `${fc.trendPerWeek}%`,
        forecastMethod: fc.method,
        forecastErrorInBacktest: `${Math.round(fc.wape * 100)}%`,
        sameMedicineElsewhere: a.status.filter((x) => x.medicineId === m.id && x.facilityId !== f.id && !x.notStocked).map(statusRow),
        transfers: a.transfers
          .filter((t) => t.medicineId === m.id && (t.toFacilityId === f.id || t.fromFacilityId === f.id))
          .map(transferRow),
        purchaseOrder:
          a.procurement
            .filter((p) => p.facilityId === f.id && p.medicineId === m.id)
            .map((p) => ({ quantity: p.quantity, orderBy: p.orderBy, cost: `₹${p.cost}` }))[0] ?? null,
        facilityHasFridge: f.coldStorage,
      };
    }
    case "run_what_if": {
      const mult = Number(args.demand_multiplier);
      const fs = fq ? matchFacility(ds, fq) : null,
        ms = mq ? matchMedicine(ds, mq) : null;
      if ((fq && !fs?.length) || (mq && !ms?.length)) return { error: "Facility or medicine not found" };
      const overrides = { ...(w.opts.overrides ?? {}) };
      const keys =
        fs && ms
          ? fs.flatMap((f) => ms.map((m) => `${f.id}:${m.id}`))
          : fs
            ? fs.map((f) => `${f.id}:*`)
            : ms
              ? ms.map((m) => `*:${m.id}`)
              : ["*:*"];
      for (const k of keys) {
        if (k === "*:*") for (const f of ds.facilities) overrides[`${f.id}:*`] = mult;
        else overrides[k] = mult;
      }
      const after = analyse(ds, { ...w.opts, overrides, monteCarlo: false });
      const before = new Set(
        a.status.filter((s) => s.risk === "critical" || s.risk === "high").map((s) => `${s.facilityId}:${s.medicineId}`),
      );
      w.setOverrides(overrides);
      return {
        applied: `demand ×${mult}${fs ? ` at ${fs.map((f) => f.name).join(", ")}` : ""}${ms ? ` for ${ms.map((m) => m.name).join(", ")}` : ""}`,
        criticalBefore: a.summary.criticalCount,
        criticalAfter: after.summary.criticalCount,
        highBefore: a.summary.highCount,
        highAfter: after.summary.highCount,
        newlyAtRisk: after.status
          .filter((s) => (s.risk === "critical" || s.risk === "high") && !before.has(`${s.facilityId}:${s.medicineId}`))
          .map(statusRow),
        transferPlanUnderScenario: after.transfers.map(transferRow),
        purchaseOrdersUnderScenario: after.procurement.slice(0, 10).map((p) => ({
          facility: F(p.facilityId),
          medicine: M(p.medicineId).name,
          quantity: p.quantity,
          orderBy: p.orderBy,
          urgency: p.urgency,
        })),
      };
    }
    case "clear_what_if":
      w.setOverrides({});
      return { cleared: true };
    case "list_transfers": {
      const ms = mq ? matchMedicine(ds, mq).map((m) => m.id) : null,
        fs = fq ? matchFacility(ds, fq).map((f) => f.id) : null;
      return {
        transfers: a.transfers
          .filter((t) => (!ms || ms.includes(t.medicineId)) && (!fs || fs.includes(t.fromFacilityId) || fs.includes(t.toFacilityId)))
          .map(transferRow),
      };
    }
    case "approve_transfer": {
      const t = a.transfers.find((x) => x.id.toLowerCase() === String(args.transfer_id).toLowerCase());
      if (!t) return { error: `No open transfer ${args.transfer_id}`, open: a.transfers.map((x) => x.id) };
      w.requestApproval(t);
      return {
        status: "awaiting_confirmation",
        transfer: transferRow(t),
        note: "A confirmation card is now on screen. Tell the user to review it and click Approve; nothing has moved yet.",
      };
    }
    case "list_purchase_orders": {
      const fs = fq ? matchFacility(ds, fq).map((f) => f.id) : null;
      return {
        orders: a.procurement
          .filter((p) => !fs || fs.includes(p.facilityId))
          .map((p) => ({
            facility: F(p.facilityId),
            medicine: M(p.medicineId).name,
            quantity: p.quantity,
            orderBy: p.orderBy,
            urgency: p.urgency,
            cost: `₹${p.cost}`,
          })),
      };
    }
    case "get_outbreak_alerts":
      return {
        alerts: a.outbreaks.map((o) => ({
          medicine: M(o.medicineId).name,
          facilities: o.facilityIds.map(F),
          growth: `+${o.growthPct}%`,
          possibleCluster: o.cluster,
          message: o.message,
        })),
      };
    default:
      return { error: `Unknown tool ${name}` };
  }
}
