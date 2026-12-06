import Anthropic from "@anthropic-ai/sdk";

export const runtime = "nodejs";

/**
 * The engine does all the maths; Claude only turns the computed facts into
 * a short explanation for a pharmacist or supply manager. If no Claude
 * credentials are configured the route returns a template explanation, so
 * the demo still works offline.
 */
export interface ExplainContext {
  today: string;
  facility: string;
  medicine: string;
  essential: boolean;
  leadTimeDays: number;
  onHand: number;
  avgDailyUse: number;
  trendPerWeekPct: number;
  daysOfStock: number;
  stockoutDate: string | null;
  risk: string;
  unitsExpiringUnused: number;
  nextExpiry: string | null;
  otherFacilities: { name: string; onHand: number; daysOfStock: number; unitsExpiringUnused: number }[];
  proposedTransfers: { from: string; to: string; quantity: number; distanceKm: number; daysOfStockBefore: number; daysOfStockAfter: number; wasteAvoidedUnits: number }[];
  purchaseRecommendation: { quantity: number; orderBy: string; cost: number } | null;
  whatIfDemandMultiplier: number;
}

const SYSTEM = `You are the decision-support assistant inside MedSupply AI, a medicine supply-chain platform used by hospital pharmacists and supply managers.
You receive facts that the platform's forecasting engine has already computed. Use only those numbers; never invent or recalculate figures.
Write for a busy pharmacist: plain English, no jargon, no markdown headings, no bullet symbols other than "•".
Structure your answer as exactly four short labelled parts, each on its own line(s):
Why: the cause of the risk (demand trend, low stock, lead time vs days left, expiry).
Who is affected: this facility and any others in the network that matter.
Recommended action: the specific transfer and/or purchase, with quantities and dates.
If no action: what happens and when.
Keep it under 130 words. If the risk is low and nothing needs doing, say so in one or two sentences instead.`;

function fallback(c: ExplainContext): string {
  const t = c.proposedTransfers[0];
  const why = c.trendPerWeekPct > 10
    ? `demand is rising about ${Math.round(c.trendPerWeekPct)}% a week (now ${c.avgDailyUse}/day)`
    : `${c.onHand} units on hand covers about ${c.daysOfStock} days at ${c.avgDailyUse}/day`;
  const lines = [
    `Why: ${c.facility} is at ${c.risk} risk for ${c.medicine} because ${why}, while supplier lead time is ${c.leadTimeDays} days.`,
    `Who is affected: ${c.facility}${c.stockoutDate ? `, stock-out expected ${c.stockoutDate}` : ""}.`,
    t
      ? `Recommended action: transfer ${t.quantity} units from ${t.from} (${t.distanceKm} km), lifting cover from ${t.daysOfStockBefore} to ${t.daysOfStockAfter} days${t.wasteAvoidedUnits ? ` and saving ${t.wasteAvoidedUnits} units from expiry` : ""}.`
      : c.purchaseRecommendation
        ? `Recommended action: order ${c.purchaseRecommendation.quantity} units by ${c.purchaseRecommendation.orderBy}.`
        : "Recommended action: none needed now; keep monitoring.",
    `If no action: ${c.stockoutDate ? `patients go without ${c.medicine} from ${c.stockoutDate}.` : "no stock-out is expected in the forecast window."}`,
  ];
  if (c.unitsExpiringUnused > 0) lines.push(`Note: ${c.unitsExpiringUnused} units here will expire unused (next expiry ${c.nextExpiry}).`);
  return lines.join("\n");
}

export async function POST(req: Request) {
  const ctx = (await req.json()) as ExplainContext;
  try {
    const client = new Anthropic();
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{ role: "user", content: `Platform facts (JSON):\n${JSON.stringify(ctx, null, 2)}` }],
    });
    if (response.stop_reason === "refusal") return Response.json({ text: fallback(ctx), source: "template" });
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    return Response.json({ text: text || fallback(ctx), source: text ? "claude" : "template" });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) console.warn("explain: no valid Claude credentials, using template");
    else if (error instanceof Anthropic.RateLimitError) console.warn("explain: rate limited, using template");
    else if (error instanceof Anthropic.APIError) console.warn(`explain: API error ${error.status}`, error.message);
    else console.warn("explain:", (error as Error).message);
    return Response.json({ text: fallback(ctx), source: "template" });
  }
}
