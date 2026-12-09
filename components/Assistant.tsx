"use client";
import { useEffect, useRef, useState } from "react";
import type { Content, Part } from "@google/genai";
import { aiPost } from "@/lib/aiCache.ts";
import { useLatest } from "@/lib/useLatest.ts";
import { offlineAnswer } from "@/lib/offlineAssistant.ts";
import { executeTool, type AgentWorld } from "@/lib/agentTools.ts";

const TOOL_LABEL: Record<string, string> = {
  get_network_overview: "Checked network overview",
  find_stock: "Looked up stock",
  explain_risk: "Analysed risk factors",
  run_what_if: "Ran what-if scenario",
  clear_what_if: "Cleared scenario",
  list_transfers: "Checked transfer plan",
  approve_transfer: "Asked you to confirm a transfer",
  list_purchase_orders: "Checked purchase orders",
  get_outbreak_alerts: "Checked outbreak signals",
};

export const SUGGESTIONS = [
  "What happens if flu cases double at Greenfield next week?",
  "Which essential medicines could run out in the next 7 days?",
  "Why is Hilltop running short of insulin, and what should we do?",
  "Are there any outbreak signals I should know about?",
];

interface Bubble {
  role: "user" | "assistant" | "tool" | "error";
  text: string;
}

export default function Assistant({
  getWorld,
  onClose,
  initialPrompt,
}: {
  getWorld: () => AgentWorld;
  onClose: () => void;
  initialPrompt?: string | null;
}) {
  const [contents, setContents] = useState<Content[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const sentInitial = useRef<string | null>(null);
  const sendLatest = useLatest(send);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [bubbles, busy]);
  useEffect(() => {
    if (initialPrompt && sentInitial.current !== initialPrompt) {
      sentInitial.current = initialPrompt;
      void sendLatest.current(initialPrompt);
    }
  }, [initialPrompt, sendLatest]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setInput("");
    setBusy(true);
    setBubbles((b) => [...b, { role: "user", text }]);
    let convo: Content[] = [...contents, { role: "user", parts: [{ text }] }];
    try {
      for (let step = 0; step < 8; step++) {
        const { ok, data, fromCache } = await aiPost<{ content?: Content; error?: string }>(
          "/api/agent",
          { contents: convo },
          (d) => !!d.content,
        );
        if (fromCache) setBubbles((b) => [...b, { role: "tool", text: "Gemini unreachable: using saved answer" }]);
        if (!ok || !data.content) throw new Error(data.error ?? "Assistant unavailable");
        const content = data.content as Content;
        convo = [...convo, content];
        const parts: Part[] = content.parts ?? [];
        const calls = parts.filter((p) => p.functionCall);
        const said = parts
          .filter((p) => p.text && !p.thought)
          .map((p) => p.text)
          .join("")
          .trim();
        if (!calls.length) {
          setBubbles((b) => [...b, { role: "assistant", text: said || "(no answer)" }]);
          break;
        }
        const responses: Part[] = [];
        for (const p of calls) {
          const { name = "", args = {}, id } = p.functionCall!;
          setBubbles((b) => [...b, { role: "tool", text: TOOL_LABEL[name] ?? name }]);
          let output: Record<string, unknown>;
          try {
            output = executeTool(name, args, getWorld());
          } catch (e) {
            output = { error: (e as Error).message };
          }
          responses.push({ functionResponse: { name, id, response: { output } } });
          await new Promise((r) => setTimeout(r, 50)); // let the dashboard re-render after an action
        }
        convo = [...convo, { role: "user", parts: responses }];
      }
    } catch (e) {
      {
        // AI unavailable (no key, demo without sign-in, free quota used up, offline): answer from the engine directly
        const m = (e as Error).message;
        const why = /GEMINI_API_KEY/.test(m)
          ? "No AI key set"
          : /sign in/i.test(m)
            ? "Demo mode"
            : /limit|quota|429|too many/i.test(m)
              ? "AI limit reached"
              : "AI unavailable";
        const r = offlineAnswer(text, getWorld());
        setBubbles((b) => [
          ...b,
          { role: "tool", text: `${why}: answering from the forecasting engine` },
          ...r.tools.map((t) => ({ role: "tool" as const, text: TOOL_LABEL[t] ?? t })),
          { role: "assistant", text: r.text },
        ]);
        convo = contents; // keep the AI conversation clean
      }
    } finally {
      setContents(convo);
      setBusy(false);
    }
  }

  return (
    <aside className="fixed inset-x-2 bottom-2 z-30 flex h-[min(620px,85vh)] sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-4 py-3 text-white">
        <div>
          <div className="text-sm font-semibold">Supply assistant</div>
          <div className="text-[11px] text-slate-300">Gemini + the MedSupply engine · every number comes from the engine</div>
        </div>
        <button onClick={onClose} aria-label="Close" className="text-xl leading-none text-slate-300 hover:text-white">
          ×
        </button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-4 text-sm">
        {!bubbles.length && (
          <div className="space-y-2">
            <p className="text-slate-500">
              Ask about stock, shortages or &quot;what if&quot; scenarios. The assistant can run scenarios on the dashboard for you.
            </p>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => send(s)}
                className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-slate-700 hover:border-blue-400 hover:bg-blue-50"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {bubbles.map((b, i) =>
          b.role === "tool" ? (
            <div key={i} className="flex items-center gap-1.5 text-xs text-slate-400">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              {b.text}
            </div>
          ) : (
            <div
              key={i}
              className={`whitespace-pre-wrap rounded-xl px-3 py-2 leading-relaxed ${b.role === "user" ? "ml-10 bg-blue-600 text-white" : b.role === "error" ? "bg-red-50 text-red-700" : "mr-6 bg-slate-100 text-slate-800"}`}
            >
              {b.text}
            </div>
          ),
        )}
        {busy && (
          <div className="mr-6 w-16 rounded-xl bg-slate-100 px-3 py-2 text-slate-400">
            <span className="animate-pulse">•••</span>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="flex gap-2 border-t border-slate-200 p-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g. What if ORS demand rises 50%?"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
        />
        <button
          disabled={busy}
          className="rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </aside>
  );
}
