"use client";
import { useTr } from "@/lib/i18n.tsx";
import real from "@/data/real/backtest-results.json";

/** A one-screen summary shown on first visit: the problem, what the app does, and the evidence. */
export default function Welcome({ critical, transfers, onStart }: { critical: number; transfers: number; onStart: () => void }) {
  const tr = useTr();
  const o = real.overall;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-700">MedSupply AI</div>
        <h2 className="text-2xl font-semibold leading-tight">
          {tr("Stop medicine stock-outs before they happen.", "दवाइयाँ खत्म होने से पहले ही रोकें।")}
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          {tr(
            "Clinics run out of essential medicines while nearby facilities hold surplus that expires. MedSupply forecasts demand per facility, warns staff by SMS, and proposes the transfer or order that fixes it.",
            "क्लिनिकों में ज़रूरी दवाइयाँ खत्म हो जाती हैं, जबकि पास की सुविधाओं में अतिरिक्त स्टॉक एक्सपायर हो जाता है। MedSupply हर सुविधा की माँग का अनुमान लगाता है, स्टाफ़ को SMS से चेतावनी देता है, और समाधान के लिए ट्रांसफ़र या ऑर्डर सुझाता है।",
          )}
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Box
            n={String(critical)}
            t={tr("medicines at risk of running out this week", "दवाइयाँ इस हफ़्ते खत्म होने के खतरे में")}
            tone="text-red-600"
          />
          <Box
            n={String(transfers)}
            t={tr("transfers ready to approve, from surplus nearby", "पास के अतिरिक्त स्टॉक से ट्रांसफ़र, स्वीकृति के लिए तैयार")}
            tone="text-blue-700"
          />
          <Box
            n={`${Math.round(o.improvementVsNaive * 100)}%`}
            t={tr(
              `lower forecast error than naive, tested on ${real.period.days.toLocaleString()} days of real pharmacy sales`,
              `कम अनुमान त्रुटि, ${real.period.days.toLocaleString()} दिनों की असली फ़ार्मेसी बिक्री पर जाँचा गया`,
            )}
            tone="text-emerald-700"
          />
        </div>
        <ol className="mt-5 space-y-1 text-sm text-slate-700">
          <li>
            <b>1.</b>{" "}
            {tr("Red rows on the dashboard need action. Click one to see why.", "डैशबोर्ड पर लाल पंक्तियों पर ध्यान दें। कारण देखने के लिए क्लिक करें।")}
          </li>
          <li>
            <b>2.</b>{" "}
            {tr(
              "Approve a transfer in the Transfers tab; stock updates for everyone live.",
              "ट्रांसफ़र टैब में ट्रांसफ़र स्वीकृत करें; स्टॉक सबके लिए तुरंत अपडेट होता है।",
            )}
          </li>
          <li>
            <b>3.</b> {tr("Ask AI anything, e.g. “what runs out first at Hilltop?”", "AI से कुछ भी पूछें, जैसे “Hilltop में सबसे पहले क्या खत्म होगा?”")}
          </li>
        </ol>
        <button onClick={onStart} className="mt-6 w-full rounded-xl bg-blue-600 py-2.5 font-medium text-white hover:bg-blue-700">
          {tr("Open the dashboard", "डैशबोर्ड खोलें")}
        </button>
      </div>
    </div>
  );
}
const Box = ({ n, t, tone }: { n: string; t: string; tone: string }) => (
  <div className="rounded-xl border border-slate-200 p-3">
    <div className={`text-3xl font-semibold tabular ${tone}`}>{n}</div>
    <div className="mt-1 text-xs text-slate-500">{t}</div>
  </div>
);
