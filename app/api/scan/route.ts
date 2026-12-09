import { guard } from "@/lib/cloud/server.ts";
import { GoogleGenAI } from "@google/genai";

export const runtime = "nodejs";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";

export interface ScanRow {
  written: string;
  medicineId: string;
  quantity: number;
  expiryDate: string | null;
  batchNo: string | null;
  confidence: "high" | "medium" | "low";
}
export interface ScanResult {
  facility: string | null;
  countDate: string | null;
  rows: ScanRow[];
  notes: string;
}

/**
 * Reads a photo of a paper stock card / register with Gemini vision and
 * returns structured rows matched to the medicine catalogue. Nothing is
 * changed until a person reviews the rows and confirms in the UI.
 */
export async function POST(req: Request) {
  const denied = await guard(req, { maxBytes: 6_000_000 });
  if (denied) return denied;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey)
    return Response.json(
      {
        error:
          "Reading photos needs a Gemini API key (GEMINI_API_KEY in .env.local; free at aistudio.google.com). Without it, stock counts can still be loaded with Import CSV.",
      },
      { status: 503 },
    );
  const { image, mimeType, medicines, facilities } = (await req.json()) as {
    image: string;
    mimeType: string;
    medicines: { id: string; name: string }[];
    facilities: string[];
  };
  const ids = medicines.map((m) => m.id);
  const schema = {
    type: "object",
    properties: {
      facility: {
        type: ["string", "null"],
        description: `Facility named on the card, matched to one of: ${facilities.join("; ")}. null if not shown.`,
      },
      countDate: { type: ["string", "null"], description: "Date of the stock count, YYYY-MM-DD, or null" },
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: {
            written: { type: "string", description: "The medicine exactly as written on the card" },
            medicineId: { type: "string", enum: [...ids, "UNKNOWN"] },
            quantity: { type: "integer", description: "Current balance / closing stock in units" },
            expiryDate: {
              type: ["string", "null"],
              description: "YYYY-MM-DD; if only month/year is written use the last day of that month",
            },
            batchNo: { type: ["string", "null"] },
            confidence: { type: "string", enum: ["high", "medium", "low"], description: "How legible the row is" },
          },
          required: ["written", "medicineId", "quantity", "expiryDate", "batchNo", "confidence"],
        },
      },
      notes: { type: "string", description: "Anything unclear, crossed out or illegible" },
    },
    required: ["facility", "countDate", "rows", "notes"],
  };
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { data: image, mimeType } },
            {
              text: `This is a photo of a pharmacy stock card or stock register, possibly handwritten. Extract the CURRENT balance for each medicine (if a card shows several transactions, use the latest running balance).\nMatch each medicine to this catalogue by meaning (brand names, abbreviations and misspellings are common):\n${medicines.map((m) => `${m.id}: ${m.name}`).join("\n")}\nUse UNKNOWN if a medicine is not in the catalogue. Do not invent rows that are not on the card.
Dates on these cards are written day-first (DD/MM/YY or MM/YY for expiry), as is standard in India.`,
            },
          ],
        },
      ],
      config: { responseMimeType: "application/json", responseJsonSchema: schema, temperature: 0, maxOutputTokens: 4000 },
    });
    const parsed = JSON.parse(response.text ?? "{}") as ScanResult;
    return Response.json(parsed);
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 502 });
  }
}
