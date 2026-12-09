import { guard } from "@/lib/cloud/server.ts";
import { GoogleGenAI } from "@google/genai";

export const runtime = "nodejs";

const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";

/**
 * The engine does all the maths; Gemini only turns the computed facts into
 * a short explanation for a pharmacist or supply manager. If GEMINI_API_KEY
 * is not set (or the call fails) the route returns a template explanation,
 * so the demo still works offline.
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
  proposedTransfers: {
    from: string;
    to: string;
    quantity: number;
    distanceKm: number;
    daysOfStockBefore: number;
    daysOfStockAfter: number;
    wasteAvoidedUnits: number;
  }[];
  purchaseRecommendation: { quantity: number; orderBy: string; cost: number } | null;
  whatIfDemandMultiplier: number;
  inTransit: number;
  chanceOfStockoutWithin7Days: string | null;
  chanceOfStockoutBeforeNewOrderArrives: string | null;
  pessimisticDaysOfStock: number | null; // 10th percentile of simulated futures
  forecastMethod: string;
  forecastBacktestError: string;
  coldChain: boolean;
  facilityHasFridge: boolean;
  outbreakSignal: string | null;
}

const SYSTEM = `You are the decision-support assistant inside MedSupply AI, a medicine supply-chain platform used by hospital pharmacists and supply managers.
You receive facts that the platform's forecasting engine has already computed. Use only those numbers; never invent or recalculate figures.
Write for a busy pharmacist: plain English, no jargon, no markdown headings, no bullet symbols other than "•".
Structure your answer as exactly four short labelled parts, each on its own line(s):
Why: the cause of the risk (demand trend, low stock, lead time vs days left, expiry, outbreak signal). Mention the stock-out probability when given.
Who is affected: this facility and any others in the network that matter.
Recommended action: the specific transfer and/or purchase, with quantities and dates. Mention cold-chain handling if coldChain is true.
If no action: what happens and when.
Keep it under 130 words. If the risk is low and nothing needs doing, say so in one or two sentences instead.`;

function fallback(c: ExplainContext): string {
  const t = c.proposedTransfers[0];
  const why =
    c.trendPerWeekPct > 10
      ? `demand is rising about ${Math.round(c.trendPerWeekPct)}% a week (now ${c.avgDailyUse}/day)`
      : `${c.onHand} units on hand covers about ${c.daysOfStock} days at ${c.avgDailyUse}/day`;
  const lines = [
    `Why: ${c.facility} is at ${c.risk} risk for ${c.medicine} because ${why}, while supplier lead time is ${c.leadTimeDays} days.`,
    `Who is affected: ${c.facility}${c.stockoutDate ? `, stock-out expected ${c.stockoutDate}` : ""}${c.chanceOfStockoutWithin7Days ? ` (${c.chanceOfStockoutWithin7Days} chance within 7 days)` : ""}.`,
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
  const denied = await guard(req);
  if (denied) return denied;
  const ctx = (await req.json()) as ExplainContext;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return Response.json({ text: fallback(ctx), source: "template" });
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: `Platform facts (JSON):\n${JSON.stringify(ctx, null, 2)}`,
      config: { systemInstruction: SYSTEM, maxOutputTokens: 2000, temperature: 0.3 },
    });
    const text = response.text?.trim();
    return Response.json({ text: text || fallback(ctx), source: text ? "gemini" : "template" });
  } catch (error) {
    console.warn("explain: Gemini call failed, using template:", (error as Error).message);
    return Response.json({ text: fallback(ctx), source: "template" });
  }
}
