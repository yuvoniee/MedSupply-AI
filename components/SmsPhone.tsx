"use client";

export interface Sms { id: string; at: string; to: string; text: string }

/** A mock phone showing the SMS alerts pharmacists in charge would receive. */
export default function SmsPhone({ messages, onClose }: { messages: Sms[]; onClose: () => void }) {
  return (
    <div className="fixed bottom-4 right-4 z-30 w-[300px] rounded-[2rem] border-[6px] border-slate-900 bg-slate-900 shadow-2xl">
      <div className="flex items-center justify-between rounded-t-[1.6rem] bg-slate-100 px-4 py-2">
        <div>
          <div className="text-xs font-semibold">MedSupply Alerts</div>
          <div className="text-[10px] text-slate-500">SMS to pharmacists in charge</div>
        </div>
        <button onClick={onClose} className="text-lg leading-none text-slate-400 hover:text-slate-700">×</button>
      </div>
      <div className="h-[380px] space-y-2 overflow-y-auto rounded-b-[1.6rem] bg-white p-3">
        {!messages.length && <p className="pt-10 text-center text-xs text-slate-400">No alerts yet</p>}
        {messages.map((m) => (
          <div key={m.id}>
            <div className="mb-0.5 text-[10px] text-slate-400">{m.to} · {m.at}</div>
            <div className="rounded-2xl rounded-tl-sm bg-slate-100 px-3 py-2 text-[12px] leading-snug text-slate-800">{m.text}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
