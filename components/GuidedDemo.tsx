"use client";
import { DEMO_STEPS } from "@/lib/demoScript.ts";

const PRIMARY = "rounded-md bg-violet-600 px-4 py-1 text-sm font-medium text-white hover:bg-violet-700";

/** The narration card for the guided demo. The page applies each step's scene to the dashboard. */
export default function GuidedDemo({ step, onStep }: { step: number; onStep: (step: number | null) => void }) {
  const current = DEMO_STEPS[step];
  const last = step === DEMO_STEPS.length - 1;

  return (
    <div className="fixed bottom-4 left-4 z-50 w-[min(480px,92vw)] rounded-2xl border border-violet-200 bg-white p-4 shadow-2xl">
      <div className="flex items-center justify-between text-xs text-violet-600">
        <span className="font-semibold uppercase tracking-wide">Guided demo</span>
        <button onClick={() => onStep(null)} className="text-slate-400 hover:text-slate-700">
          End ×
        </button>
      </div>
      <h3 className="mt-1 font-semibold">{current.title}</h3>
      <p className="mt-1 text-sm text-slate-600">{current.body}</p>
      <div className="mt-3 flex items-center justify-between">
        <div className="flex gap-1">
          {DEMO_STEPS.map((s, i) => (
            <span key={s.title} className={`h-1.5 w-5 rounded ${i <= step ? "bg-violet-500" : "bg-slate-200"}`} />
          ))}
        </div>
        <div className="flex gap-2">
          <button
            disabled={step === 0}
            onClick={() => onStep(step - 1)}
            className="rounded-md px-3 py-1 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          >
            Back
          </button>
          <button onClick={() => onStep(last ? null : step + 1)} className={PRIMARY}>
            {last ? "Finish" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
