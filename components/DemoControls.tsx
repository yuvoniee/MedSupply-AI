"use client";
import { useState } from "react";
import { Play, SlidersHorizontal, X } from "lucide-react";
import { useTr } from "@/lib/i18n.tsx";

interface Props {
  /** demand multiplier for the what-if scenario */
  mult: number;
  onMult: (m: number) => void;
  onAdvance: (days: number) => void;
  onToggleGuidedDemo: () => void;
  onReset: () => void;
  /** live mode: Reset reloads the starting stock for everyone */
  live: boolean;
}

const SMALL_BUTTON = "rounded-lg border border-slate-300 px-2.5 py-1 hover:bg-slate-50";

/** Floating toolbar for presenting: what-if slider, time travel, guided demo and reset. Collapsed to one icon by default. */
export default function DemoControls({ mult, onMult, onAdvance, onToggleGuidedDemo, onReset, live }: Props) {
  const tr = useTr();
  const [open, setOpen] = useState(false);

  return (
    <div className="fixed bottom-4 left-20 z-20 flex max-w-[calc(100vw-6rem)] items-center gap-2 overflow-x-auto whitespace-nowrap rounded-full border border-slate-200 bg-white/95 p-1 text-sm opacity-80 shadow-lg backdrop-blur hover:opacity-100">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Demo controls"
        title={open ? "Hide demo controls" : "Demo controls: simulate days, what-if, guided demo"}
        className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
      >
        {open ? <X size={16} /> : <SlidersHorizontal size={16} />}
      </button>
      {open && (
        <>
          <label className="flex items-center gap-2 px-1" title="What-if: scale all future demand, e.g. an outbreak">
            <span className="text-slate-500">{tr("What-if", "क्या-अगर")}</span>
            <input
              type="range"
              min={0.7}
              max={2}
              step={0.1}
              value={mult}
              onChange={(e) => onMult(+e.target.value)}
              className="w-20 accent-blue-600"
            />
            <span className={`w-9 font-medium tabular ${mult > 1 ? "text-red-600" : ""}`}>×{mult.toFixed(1)}</span>
          </label>
          <button onClick={() => onAdvance(1)} className={SMALL_BUTTON}>
            {tr("+1 day", "+1 दिन")}
          </button>
          <button onClick={() => onAdvance(7)} className={SMALL_BUTTON}>
            {tr("+7 days", "+7 दिन")}
          </button>
          <button
            onClick={onToggleGuidedDemo}
            className="rounded-lg bg-violet-50 px-2.5 py-1 font-medium text-violet-700 hover:bg-violet-100"
          >
            <Play size={13} className="mr-1 inline" />
            {tr("Guided demo", "डेमो")}
          </button>
          <button
            onClick={onReset}
            title={live ? "Reload the starting stock for everyone (manager only)" : undefined}
            className="px-1 text-slate-500 hover:text-slate-900"
          >
            {tr("Reset", "रीसेट")}
          </button>
        </>
      )}
    </div>
  );
}
