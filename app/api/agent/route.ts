import { guard } from "@/lib/cloud/server.ts";
import { GoogleGenAI, type Content } from "@google/genai";
import { TOOL_DECLARATIONS } from "@/lib/agentTools.ts";

export const runtime = "nodejs";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";

const SYSTEM = `You are the MedSupply AI assistant for pharmacists and supply managers across a network of six healthcare facilities.
Answer questions about medicine stock, shortages, expiry, transfers, purchasing and outbreaks by calling the tools. Never guess a number: every figure you state must come from a tool result in this conversation.
For "what if" questions, call run_what_if (it also updates the dashboard) and describe what changes. Call clear_what_if only when asked to reset.
approve_transfer never approves anything by itself: it puts a confirmation card on screen for a person to approve. Never say a transfer has been approved.
Style: plain text for a busy pharmacist. Short paragraphs or lines starting with "• ". No markdown headings, tables or bold. Lead with the answer. Use ₹ for money. Keep it under 150 words unless asked for detail.`;

/**
 * One model turn. The browser runs the tool calls against the live
 * dashboard state and sends the results back, so the conversation is
 * kept on the client and this route stays stateless.
 */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return Response.json({ error: "GEMINI_API_KEY is not set in .env.local" }, { status: 503 });
  const { contents: all } = (await req.json()) as { contents: Content[] };
  if (!Array.isArray(all) || !all.length) return Response.json({ error: "contents required" }, { status: 400 });
  // keep cost bounded: the last ~30 turns, starting at a plain user message so tool calls stay paired
  let contents = all.slice(-30);
  const start = contents.findIndex((c) => c.role === "user" && c.parts?.some((p) => typeof p.text === "string"));
  if (all.length > 30 && start > 0) contents = contents.slice(start);
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS.map((t) => ({ ...t })) }],
        temperature: 0.2,
        maxOutputTokens: 2000,
      },
    });
    const content = response.candidates?.[0]?.content;
    if (!content) return Response.json({ error: "No response from Gemini" }, { status: 502 });
    return Response.json({ content });
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 502 });
  }
}
