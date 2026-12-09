/**
 * Answers when no AI key is configured (e.g. a judge running the code without
 * GEMINI_API_KEY). Picks the right engine tool from keywords and writes the
 * answer from its output, so every number still comes from the engine.
 */
import { executeTool, type AgentWorld } from "./agentTools.ts";

type R = Record<string, unknown>;
const list = (xs: string[], none: string) => (xs.length ? xs.map((x) => `• ${x}`).join("\n") : none);

export function offlineAnswer(question: string, w: AgentWorld): { tools: string[]; text: string } {
  const q = question.toLowerCase();
  const fac = w.ds.facilities.find((f) => q.includes(f.name.split(" ")[0].toLowerCase()));
  const med = w.ds.medicines.find((m) => q.includes(m.name.split(" ")[0].toLowerCase()));
  const mult = /tripl/.test(q)
    ? 3
    : /double|twice|2x|×2/.test(q)
      ? 2
      : /(\d+)\s*%/.test(q)
        ? 1 + Number(q.match(/(\d+)\s*%/)![1]) / 100
        : null;

  if (mult && /what if|if |cases|demand|flu|surge/.test(q)) {
    const r = executeTool("run_what_if", { demand_multiplier: mult, facility: fac?.name, medicine: med?.name }, w) as R;
    if (r.error) return { tools: ["run_what_if"], text: String(r.error) };
    const newly = (r.newlyAtRisk as R[]).map((s) => `${s.medicine} at ${s.facility}: ${s.daysOfStock} days left (${s.risk})`);
    const ts = (r.transferPlanUnderScenario as R[]).slice(0, 4).map((t) => `${t.id}: ${t.quantity} × ${t.medicine}, ${t.from} → ${t.to}`);
    return {
      tools: ["run_what_if"],
      text: `Scenario applied on the dashboard: ${r.applied}.\n\nCritical risks: ${r.criticalBefore} → ${r.criticalAfter}. High risks: ${r.highBefore} → ${r.highAfter}.\n\nNewly at risk:\n${list(newly, "• none")}\n\nTransfers the plan would make:\n${list(ts, "• none needed")}\n\nClear it with “clear what-if” or the bar at the top.`,
    };
  }
  if (/clear|reset the scenario|undo the what/.test(q)) {
    executeTool("clear_what_if", {}, w);
    return { tools: ["clear_what_if"], text: "Scenario cleared; the dashboard is back to the normal forecast." };
  }
  if (/outbreak|signal|spike|unusual/.test(q)) {
    const r = executeTool("get_outbreak_alerts", {}, w) as { alerts: R[] };
    return {
      tools: ["get_outbreak_alerts"],
      text: r.alerts.length
        ? `Signals in recent usage:\n${list(
            r.alerts.map((x) => String(x.message)),
            "",
          )}`
        : "No unusual demand spikes in recent usage.",
    };
  }
  if (/why|explain/.test(q) && fac && med) {
    const r = executeTool("explain_risk", { facility: fac.name, medicine: med.name }, w) as R;
    if (r.error) return { tools: ["explain_risk"], text: String(r.error) };
    const ts = (r.transfers as R[]).map(
      (t) => `Transfer ${t.id}: ${t.quantity} units from ${t.from} (${t.distanceKm} km), cover ${t.receiverDaysOfCover} days`,
    );
    const po = r.purchaseOrder as R | null;
    return {
      tools: ["explain_risk"],
      text: `${r.medicine} at ${r.facility}: ${r.onHand} on hand, using about ${r.usePerDay}/day → ${r.daysOfStock} days left (${r.risk}). Chance of running out within 7 days: ${r.chanceOfStockoutWithin7Days}. Demand trend ${r.demandTrendPerWeek} per week; supplier lead time ${r.supplierLeadTimeDays} days.\n\nWhat to do:\n${list([...ts, ...(po ? [`Order ${po.quantity} units by ${po.orderBy} (${po.cost})`] : [])], "• Nothing needed right now")}`,
    };
  }
  const approving = /\bapprove\b/.test(q) && q.match(/\bt\d+\b/);
  if (approving) {
    const r = executeTool("approve_transfer", { transfer_id: approving[0].toUpperCase() }, w) as R;
    if (r.error)
      return {
        tools: ["approve_transfer"],
        text: `${r.error}. Open transfers: ${(r.open as string[] | undefined)?.join(", ") || "none"}.`,
      };
    return {
      tools: ["approve_transfer"],
      text: `A confirmation card for ${approving[0].toUpperCase()} is on screen. Review it and click Approve: nothing has moved yet, and I cannot approve a transfer myself.`,
    };
  }
  if (/transfer|move|send/.test(q)) {
    const r = executeTool("list_transfers", { facility: fac?.name, medicine: med?.name }, w) as { transfers: R[] };
    return {
      tools: ["list_transfers"],
      text: `Proposed transfers:\n${list(
        r.transfers.map((t) => `${t.id}: ${t.quantity} × ${t.medicine}, ${t.from} → ${t.to} (${t.distanceKm} km)`),
        "• none",
      )}`,
    };
  }
  if (/order|purchase|buy|procure/.test(q)) {
    const r = executeTool("list_purchase_orders", { facility: fac?.name }, w) as { orders: R[] };
    return {
      tools: ["list_purchase_orders"],
      text: `Purchase orders:\n${list(
        r.orders.map((o) => `${o.quantity} × ${o.medicine} for ${o.facility}, order by ${o.orderBy} (${o.urgency}, ${o.cost})`),
        "• none needed",
      )}`,
    };
  }
  if (fac || med) {
    const r = executeTool("find_stock", { facility: fac?.name, medicine: med?.name }, w) as { rows?: R[]; error?: string };
    if (r.rows)
      return {
        tools: ["find_stock"],
        text: list(
          r.rows.slice(0, 8).map((s) => `${s.medicine} at ${s.facility}: ${s.onHand} on hand, ${s.daysOfStock} days left (${s.risk})`),
          "No matching stock.",
        ),
      };
  }
  const r = executeTool("get_network_overview", {}, w) as R;
  return {
    tools: ["get_network_overview"],
    text: `I can answer questions about stock, risks, transfers, orders, outbreaks and what-if scenarios. Here is where things stand.

Today (${r.today}):\n\nCould run out within 7 days:\n${list(r.criticalRisks as string[], "• none")}\n\nRunning out before a new order could arrive:\n${list(r.highRisks as string[], "• none")}\n\n${r.openTransfers} transfers and ${r.purchaseOrdersDue} purchase orders are ready in their tabs.`,
  };
}
