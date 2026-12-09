"use client";
import { aiPost } from "@/lib/aiCache.ts";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import dataset from "@/data/dataset.json";
import { analyse, type Analysis } from "@/lib/engine.ts";
import { applyPurchase, applyStockCount, applyTransfer, simulateDays } from "@/lib/actions.ts";
import { planDeliveryRuns } from "@/lib/routes.ts";
import { runImpact } from "@/lib/impact.ts";
import { printTransferOrder } from "@/lib/print.ts";
import type { AgentWorld } from "@/lib/agentTools.ts";
import type { Dataset, DeliveryRun, Risk, StockStatus, TransferProposal } from "@/lib/types.ts";
import { daysBetween } from "@/lib/util.ts";
import ForecastChart from "@/components/ForecastChart.tsx";
import NetworkMap from "@/components/NetworkMap.tsx";
import Assistant from "@/components/Assistant.tsx";
import ScanCard from "@/components/ScanCard.tsx";
import ImpactPanel, { type ImpactResult } from "@/components/ImpactPanel.tsx";
import AccuracyPanel from "@/components/AccuracyPanel.tsx";
import SmsPhone, { type Sms } from "@/components/SmsPhone.tsx";
import ImportCsv from "@/components/ImportCsv.tsx";
import FacilityView from "@/components/FacilityView.tsx";
import AuthGate, { type CloudUser } from "@/components/AuthGate.tsx";
import TeamPanel from "@/components/TeamPanel.tsx";
import { useCloudSync } from "@/lib/cloud/useCloudSync.ts";
import { authHeader } from "@/lib/cloud/client.ts";
import { download, stockReportCsv } from "@/lib/exports.ts";
import { Bell, Check, Contrast, Download, Languages, HeartPulse, LogOut, Moon, MoreHorizontal, Play, ScanLine, SlidersHorizontal, Sparkles, Sun, Target, Upload, Users, X } from "lucide-react";
import { LangContext, type UiLang } from "@/lib/i18n.tsx";
import FocusView from "@/components/FocusView.tsx";
import Welcome from "@/components/Welcome.tsx";
import MedicineDrawer from "@/components/MedicineDrawer.tsx";
import OverviewTab from "@/components/tabs/OverviewTab.tsx";
import TransfersTab from "@/components/tabs/TransfersTab.tsx";
import ProcurementTab from "@/components/tabs/ProcurementTab.tsx";
import ExpiryTab from "@/components/tabs/ExpiryTab.tsx";
import type { DashCtx } from "@/components/tabs/context.ts";
import { days, Kpi, money, Table } from "@/components/ui.tsx";

const INITIAL = dataset as Dataset;
const STORE = "medsupply-state-v3";


type Tab = "overview" | "transfers" | "procurement" | "expiry" | "impact" | "accuracy" | "log";
interface LogEntry { at: string; text: string; kind: "transfer" | "order" | "reject" | "sim" | "scan" | "ai" | "undo" | "import" | "reset" }

export default function Home() {
  return <AuthGate>{(user) => <Dashboard cloud={user} />}</AuthGate>;
}

function Dashboard({ cloud }: { cloud: CloudUser | null }) {
  const [ds, setDs] = useState<Dataset>(INITIAL);
  const [mult, setMult] = useState(1);
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<Tab>("overview");
  const isReport = tab === "impact" || tab === "accuracy" || tab === "log";
  const [menuOpen, setMenuOpen] = useState(false);
  const [demoBar, setDemoBar] = useState(false);
  const [dark, setDark] = useState(false);
  const [hc, setHc] = useState(false);
  const [lang, setLang] = useState<UiLang>("en");
  useEffect(() => { const l = localStorage.getItem("medsupply-lang"); if (l === "hi") setLang("hi"); }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const tr = (en: string, hi: string) => (lang === "hi" ? hi : en);
  const toggleLang = () => setLang((l) => { const n = l === "hi" ? "en" : "hi"; localStorage.setItem("medsupply-lang", n); return n; });
  const [focus, setFocus] = useState(false);
  useEffect(() => { setHc(document.documentElement.classList.contains("hc")); setFocus(localStorage.getItem("medsupply-focus") === "1"); }, []);
  const toggleHc = () => setHc((v) => { const n = !v; document.documentElement.classList.toggle("hc", n); localStorage.setItem("medsupply-hc", n ? "1" : "0"); return n; });
  useEffect(() => { setDark(document.documentElement.classList.contains("dark")); }, []);
  const toggleTheme = () => setDark((d) => { const n = !d; document.documentElement.classList.toggle("dark", n); localStorage.setItem("medsupply-theme", n ? "dark" : "light"); return n; });
  const [selected, setSelected] = useState<{ f: string; m: string } | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [prevented, setPrevented] = useState({ stockouts: 0, wasteUnits: 0, wasteValue: 0 });
  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [impactProgress, setImpactProgress] = useState<number | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantPrompt, setAssistantPrompt] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [smsOpen, setSmsOpen] = useState(false);
  const [sms, setSms] = useState<Sms[]>([]);
  const [smsUnread, setSmsUnread] = useState(0);
  const [demoStep, setDemoStep] = useState<number | null>(null);
  const [highlightRun, setHighlightRun] = useState<string | null>(null);
  const [autoExplain, setAutoExplain] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [undo, setUndo] = useState<{ label: string; ds: Dataset; rejected: string[]; prevented: typeof prevented; log: LogEntry[] }[]>([]);
  const [pendingAI, setPendingAI] = useState<TransferProposal | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [facilityView, setFacilityView] = useState<string>(""); // "" = network manager view
  const [teamOpen, setTeamOpen] = useState(false);
  const isPharmacist = cloud?.profile.role === "pharmacist";
  const sync = useCloudSync({ profile: cloud?.profile ?? null, ds, setDs, log });
  const store = cloud ? `${STORE}-cloud-${cloud.profile.id}` : STORE;
  // undo snapshots predate other people's changes; restoring one would silently revert their work
  useEffect(() => { setUndo([]); }, [sync.remoteRev]);
  useEffect(() => { if (isPharmacist) setFacilityView(cloud!.profile.facility_id!); }, [isPharmacist, cloud]);
  const notified = useRef(new Set<string>());

  // ── persistence ──
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(store) ?? "null");
      if (s) { if (!cloud && s.ds) setDs(s.ds); setMult(s.mult); setOverrides(s.overrides); setRejected(s.rejected); setLog(s.log); setPrevented(s.prevented); setFacilityView(s.facilityView ?? ""); }
    } catch { /* ignore corrupt state */ }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (hydrated) localStorage.setItem(store, JSON.stringify({ ds: cloud ? undefined : ds, mult, overrides, rejected, log, prevented, facilityView }));
  }, [hydrated, store, cloud, ds, mult, overrides, rejected, log, prevented, facilityView]);

  const dMult = useDeferredValue(mult);
  const a = useMemo(() => analyse(ds, { demandMultiplier: dMult, overrides, monteCarlo: true, comparePlanners: true }), [ds, dMult, overrides]);
  const F = useMemo(() => Object.fromEntries(ds.facilities.map((f) => [f.id, f])), [ds]);
  const M = useMemo(() => Object.fromEntries(ds.medicines.map((m) => [m.id, m])), [ds]);
  const st = useMemo(() => Object.fromEntries(a.status.map((s) => [`${s.facilityId}:${s.medicineId}`, s])), [a]);
  const tKey = (t: TransferProposal) => `${t.medicineId}:${t.fromFacilityId}>${t.toFacilityId}`;
  const transfers = useMemo(() => a.transfers.filter((t) => !rejected.includes(tKey(t))), [a, rejected]);
  const runs = useMemo(() => planDeliveryRuns(ds, transfers), [ds, transfers]);
  const view: Analysis = useMemo(() => ({ ...a, transfers, runs }), [a, transfers, runs]);
  const inTransit = ds.batches.filter((b) => b.availableFrom && b.availableFrom > ds.today);
  const procurement = a.procurement;
  const whatIfLabel = [mult !== 1 ? `all demand ×${mult.toFixed(1)}` : "", ...Object.entries(overrides).map(([k, v]) => {
    const [f, m] = k.split(":");
    return `${m === "*" ? "all medicines" : M[m]?.name.split(" ")[0]}${f === "*" ? "" : ` at ${F[f]?.name.split(" ")[0]}`} ×${v}`;
  })].filter(Boolean).join(", ");

  const addLog = useCallback((kind: LogEntry["kind"], text: string) => setLog((l) => [{ at: ds.today, text, kind }, ...l]), [ds.today]);

  // ── SMS alerts for new critical risks and outbreak clusters ──
  useEffect(() => {
    if (!hydrated || (cloud && sync.state === "loading")) return; // wait for the real data before alerting
    const fresh: Sms[] = [];
    for (const s of a.status.filter((x) => x.risk === "critical")) {
      const k = `crit:${s.facilityId}:${s.medicineId}:${ds.today.slice(0, 7)}`;
      if (notified.current.has(k)) continue;
      notified.current.add(k);
      const t = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
      const p = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
      fresh.push({
        id: k, at: ds.today, to: `Pharmacist, ${F[s.facilityId].name}`, facilityId: s.facilityId,
        payload: { type: "stockout", medicine: M[s.medicineId].name, facility: F[s.facilityId].name, days: s.daysOfStock, chance7: s.pStockout7 ?? 0,
          action: t ? { kind: "transfer", id: t.id, qty: t.quantity, from: F[t.fromFacilityId].name } : p ? { kind: "order", qty: p.quantity } : { kind: "escalate" } },
      });
    }
    for (const o of a.outbreaks.filter((x) => x.cluster)) {
      const k = `out:${o.medicineId}:${o.facilityIds.join(",")}`;
      if (notified.current.has(k)) continue;
      notified.current.add(k);
      fresh.push({ id: k, at: ds.today, to: "District health officer", facilityId: null,
        payload: { type: "outbreak", medicine: M[o.medicineId].name, facilities: o.facilityIds.map((id) => F[id].name), growthPct: o.growthPct } });
    }
    if (fresh.length) { setSms((x) => [...fresh, ...x]); setSmsUnread((n) => n + fresh.length); }
    // live mode: send each alert as a real SMS (the server makes sure it goes out once, whoever has the dashboard open)
    if (cloud) for (const m of fresh) void (async () => {
      const mark = (delivery: string) => setSms((x) => x.map((y) => (y.id === m.id ? { ...y, delivery } : y)));
      try {
        const r = await fetch("/api/sms", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ key: `${m.id}:${ds.today}`, facilityId: m.facilityId, payload: m.payload }) });
        const j = await r.json();
        mark(j.status === "sent" ? `✓ Sent by SMS to ${j.sent} ${j.sent === 1 ? "person" : "people"}` : j.status === "already-sent" ? "✓ Already sent from another screen" : j.status === "no-recipients" ? "Not sent: nobody has added a phone number (⚙)" : j.status === "not-configured" ? "Preview only: SMS provider not set up" : `Not sent: ${j.error ?? r.status}`);
      } catch { mark("Not sent: no connection"); }
    })();
  }, [a, hydrated, ds.today, transfers, procurement, F, M, cloud, sync.state]);

  // ── actions ──
  /** Save the current state so the next action can be undone. */
  function checkpoint(label: string) {
    setUndo((u) => [...u.slice(-14), { label, ds, rejected, prevented, log }]);
  }
  function undoLast() {
    const last = undo[undo.length - 1];
    if (!last) return;
    setDs(last.ds); setRejected(last.rejected); setPrevented(last.prevented);
    setLog([{ at: last.ds.today, text: `Undid: ${last.label}`, kind: "undo" }, ...last.log]);
    setUndo((u) => u.slice(0, -1));
  }
  function approve(t: TransferProposal, saveUndo = true) {
    if (saveUndo) checkpoint(`approve ${t.id}`);
    setDs((d) => applyTransfer(d, t));
    setPrevented((p) => ({
      stockouts: p.stockouts + (t.daysOfStockBefore <= 7 && t.daysOfStockAfter > 7 ? 1 : 0),
      wasteUnits: p.wasteUnits + t.wasteAvoidedUnits,
      wasteValue: p.wasteValue + t.wasteAvoidedUnits * M[t.medicineId].unitCost,
    }));
    addLog("transfer", `Approved ${t.id}: ${t.quantity} × ${M[t.medicineId].name}, ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}${t.coldChain ? " (cold chain)" : ""}`);
  }
  function approveRun(r: DeliveryRun) {
    checkpoint(`approve run ${r.id}`);
    for (const id of r.stops.flatMap((s) => s.transferIds)) {
      const t = transfers.find((x) => x.id === id);
      if (t) approve(t, false);
    }
  }
  function reject(t: TransferProposal) {
    checkpoint(`reject ${t.id}`);
    setRejected((r) => [...r, tKey(t)]);
    addLog("reject", `Rejected ${t.id}: ${M[t.medicineId].name}, ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}`);
  }
  function placeOrder(facilityId: string, medicineId: string, quantity: number) {
    checkpoint(`order ${M[medicineId].name.split(" ")[0]}`);
    setDs((d) => applyPurchase(d, facilityId, medicineId, quantity));
    addLog("order", `Purchase order: ${quantity} × ${M[medicineId].name} for ${F[facilityId].name}, arriving in ${M[medicineId].leadTimeDays} days`);
  }
  function advance(n: number) {
    checkpoint(`simulate ${n} day${n > 1 ? "s" : ""}`);
    const r = simulateDays(ds, n, (f, m) => mult * (overrides[`${f}:${m}`] ?? 1) * (overrides[`${f}:*`] ?? 1) * (overrides[`*:${m}`] ?? 1));
    setDs(r.ds);
    addLog("sim", `Simulated ${n} day${n > 1 ? "s" : ""} → ${r.ds.today}: ${r.stockoutDays} facility-days short, ${r.unmetUnits} doses unmet, ${r.expiredUnits} units expired.`);
  }
  function reset() {
    setUndo([]); setPendingAI(null);
    setDs(INITIAL); setMult(1); setOverrides({}); setRejected([]); setLog(cloud ? [{ at: INITIAL.today, text: "Network reset to the starting data", kind: "reset" }] : []); setSelected(null); setImpact(null);
    setPrevented({ stockouts: 0, wasteUnits: 0, wasteValue: 0 }); setSms([]); setSmsUnread(0); notified.current.clear(); setDemoStep(null);
    localStorage.removeItem(store);
  }
  async function runComparison() {
    setImpactProgress(0);
    const r = await runImpact(ds, 30, { demandMultiplier: mult, overrides }, setImpactProgress);
    setImpact({ ...r, from: ds.today, whatIf: whatIfLabel });
    setImpactProgress(null);
  }

  // live world for the assistant's tools
  const worldRef = useRef<AgentWorld>(null!);
  worldRef.current = {
    ds, analysis: view, opts: { demandMultiplier: mult, overrides },
    setOverrides: (o) => { setOverrides(o); addLog("ai", `Assistant applied what-if: ${JSON.stringify(o)}`); },
    requestApproval: (t) => setPendingAI(t),
  };

  // ── guided demo ──
  const DEMO: { title: string; body: string; go: () => void }[] = [
    { title: "1 · The problem", body: "Six facilities, fifteen medicines. Each cell shows days of stock left; red means it runs out within a week. City General runs out of Amoxicillin in 3 days, while Northside has stock that will expire unused.", go: () => { setFacilityView(""); setTab("overview"); setSelected(null); setAssistantOpen(false); setScanOpen(false); } },
    { title: "2 · Probability, not guesswork", body: "300 simulated futures per medicine, sized from each model's measured error. The forecast picks the best of four models for this series, and the band shows the uncertainty.", go: () => { setTab("overview"); setAutoExplain(false); setSelected({ f: "F1", m: "M01" }); } },
    { title: "3 · Explained in plain English", body: "Gemini turns the engine's numbers into a recommendation a pharmacist can act on. It never invents figures: everything comes from the engine.", go: () => { setAutoExplain(true); setSelected({ f: "F1", m: "M01" }); } },
    { title: "4 · Network-wide redistribution", body: "An optimiser matches surplus to shortage across the whole network: near-expiry stock first, cold-chain items only between facilities with a fridge and within 60 km, then groups transfers into delivery runs by vehicle capacity.", go: () => { setSelected(null); setTab("transfers"); setHighlightRun(runs[0]?.id ?? null); } },
    { title: "5 · Human approval and paperwork", body: "Nothing moves without an authorised person. Approve a run, print the transfer order with batch numbers and signatures, and the decision is logged.", go: () => setTab("transfers") },
    { title: "6 · Outbreak early warning", body: "Oseltamivir use has doubled at two nearby facilities: a possible flu cluster. The map pulses, and the district health officer gets an SMS before shelves are empty.", go: () => { setTab("overview"); setHighlightRun(null); setSmsOpen(true); setSmsUnread(0); } },
    { title: "7 · Ask anything", body: "The assistant calls the engine as tools: it runs the scenario, updates the dashboard, and answers with real numbers.", go: () => { setSmsOpen(false); setAssistantOpen(true); setAssistantPrompt("What happens if flu cases double at Greenfield next week?"); } },
    { title: "8 · Works with paper records", body: "Many rural clinics keep handwritten stock cards. Photograph one, Gemini reads it, a person confirms, and the network sees the clinic's real stock.", go: () => { setAssistantOpen(false); setScanOpen(true); } },
    { title: "9 · Proof: measured impact", body: "Same 30 days of patient demand, replayed twice: reorder-when-empty versus following MedSupply AI.", go: () => { setScanOpen(false); setTab("impact"); if (!impact && impactProgress === null) void runComparison(); } },
    { title: "10 · Proof: forecast accuracy", body: "Back-tested on four weeks the models never saw, compared with a naive forecast.", go: () => setTab("accuracy") },
  ];
  useEffect(() => { if (demoStep !== null) DEMO[demoStep].go(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [demoStep]);

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "overview", label: tr("Risk", "जोखिम") },
    { id: "transfers", label: tr("Transfers", "ट्रांसफ़र"), count: transfers.length },
    { id: "procurement", label: tr("Orders", "ऑर्डर"), count: procurement.length },
    { id: "expiry", label: tr("Expiry", "एक्सपायरी"), count: a.status.filter((s) => s.expiringUnits > 0).length },
    { id: "impact", label: tr("Reports", "रिपोर्ट") },
  ];
  const priorities = a.status.filter((s) => s.risk === "critical" || s.risk === "high").sort((x, y) => (y.pStockout7 ?? 0) - (x.pStockout7 ?? 0) || x.daysOfStock - y.daysOfStock);
  const [welcome, setWelcome] = useState(false);
  useEffect(() => { if (!localStorage.getItem("medsupply-welcomed")) setWelcome(true); }, []);
  const ctx: DashCtx = {
    ds, a, view, st, F, M, transfers, procurement, runs, inTransit, priorities, highlightRun, setHighlightRun,
    select: (f, m) => setSelected({ f, m }), approve: (t) => approve(t), reject, approveRun, placeOrder,
  };

  return (
    <LangContext.Provider value={lang}>
    <div className="min-h-screen pb-24">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-white">Skip to main content</a>
      {welcome && <Welcome critical={a.summary.criticalCount} transfers={transfers.length} onStart={() => { setWelcome(false); localStorage.setItem("medsupply-welcomed", "1"); }} />}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-sm"><HeartPulse size={22} strokeWidth={2.2} /></div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">MedSupply AI</h1>
              <p className="text-xs text-slate-500">{ds.facilities.length} {tr("facilities", "सुविधाएँ")} · {tr("today", "आज")} <span className="font-medium tabular text-slate-700">{ds.today}</span></p>
            </div>
          </div>
          <select value={facilityView} disabled={isPharmacist} onChange={(e) => { setFacilityView(e.target.value); setTab("overview"); }} aria-label="View as"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium">
            {!isPharmacist && <option value="">{tr("Network view · district manager", "नेटवर्क दृश्य · ज़िला प्रबंधक")}</option>}
            {ds.facilities.map((f) => <option key={f.id} value={f.id}>{f.name} · {tr("pharmacist", "फ़ार्मासिस्ट")}</option>)}
          </select>
          <div className="ml-auto flex w-full items-center gap-2 overflow-x-auto pb-1 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0 [&>*]:shrink-0">
            {!facilityView && <button onClick={() => setFocus((v) => { localStorage.setItem("medsupply-focus", v ? "0" : "1"); return !v; })} aria-pressed={focus} title="Focus: only what needs a decision today" className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50 ${focus ? "!border-blue-600 !bg-blue-50 !text-blue-800" : ""}`}><Target size={16} /> {tr("Focus", "फ़ोकस")}</button>}
            <button onClick={() => { setAssistantOpen((o) => !o); setAssistantPrompt(null); }} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-blue-700"><Sparkles size={16} /> {tr("Ask AI", "AI से पूछें")}</button>
            <button onClick={() => setScanOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50"><ScanLine size={16} /> {tr("Scan stock card", "स्टॉक कार्ड स्कैन")}</button>
            <button onClick={() => { setSmsOpen((o) => !o); setSmsUnread(0); }} className="relative inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50">
              <Bell size={16} /> {tr("Alerts", "अलर्ट")}{smsUnread > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{smsUnread}</span>}
            </button>
            {undo.length > 0 && <button onClick={undoLast} title={`Undo: ${undo[undo.length - 1].label}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">↶ Undo</button>}
            {cloud && (
              <span title={sync.state === "synced" ? "All changes saved to the shared database" : sync.pending ? `Saved on this device at ${new Date(sync.pending.at).toLocaleTimeString()}; it will be sent when the connection returns` : sync.state} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${sync.state === "synced" ? "bg-emerald-50 text-emerald-700" : sync.state === "saving" || sync.state === "loading" ? "bg-blue-50 text-blue-700" : "bg-red-50 text-red-700"}`}>
                <span className={`h-2 w-2 rounded-full ${sync.state === "synced" ? "bg-emerald-500" : sync.state === "saving" || sync.state === "loading" ? "animate-pulse bg-blue-500" : "bg-red-500"}`} />{sync.state === "synced" ? tr("Live", "लाइव") : sync.state === "saving" ? tr("Saving…", "सेव हो रहा है…") : sync.state === "loading" ? tr("Loading…", "लोड हो रहा है…") : sync.pending ? tr("Offline · 1 change waiting", "ऑफ़लाइन · 1 बदलाव बाकी") : tr("Offline", "ऑफ़लाइन")}
              </span>
            )}
            <button onClick={toggleTheme} title={dark ? "Switch to light mode" : "Switch to dark mode"} aria-label="Toggle dark mode" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
            <div className="relative">
              <button onClick={() => setMenuOpen((o) => !o)} aria-label="More" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900"><MoreHorizontal size={18} /></button>
              {menuOpen && <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />}
              {menuOpen && (
                <div onClick={() => setMenuOpen(false)} className="absolute right-0 top-10 z-30 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-xl">
                  {!isPharmacist && <button onClick={() => setImportOpen(true)} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"><Upload size={16} className="text-slate-500" /> {tr("Import CSV", "CSV आयात करें")}</button>}
                  <button onClick={() => download(`stock-report-${ds.today}.csv`, stockReportCsv(ds))} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"><Download size={16} className="text-slate-500" /> {tr("Download stock report", "स्टॉक रिपोर्ट डाउनलोड")}</button>
                  <button onClick={toggleLang} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"><Languages size={16} className="text-slate-500" /> <span className="flex-1">{lang === "hi" ? "English" : "हिन्दी"}</span></button>
                  <button onClick={toggleHc} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"><Contrast size={16} className="text-slate-500" /> <span className="flex-1">{tr("High contrast", "हाई कॉन्ट्रास्ट")}</span>{hc && <Check size={16} className="text-blue-600" />}</button>
                  {cloud && !cloud.profile.sandbox && <button onClick={() => setTeamOpen(true)} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"><Users size={16} className="text-slate-500" /> {tr("Team", "टीम")} · {sync.online.length} {tr("online", "ऑनलाइन")}</button>}
                  {cloud && <button onClick={cloud.signOut} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50 border-t border-slate-100 text-slate-600"><LogOut size={16} className="text-slate-500" /> {tr("Sign out", "साइन आउट")} ({cloud.profile.full_name?.split(" ")[0] ?? cloud.profile.email})</button>}
                  {!cloud && isPharmacist && <div className="px-4 py-2 text-slate-400">Nothing here</div>}
                </div>
              )}
            </div>
          </div>
        </div>
        {whatIfLabel && (
          <div role="status" className="border-t border-red-100 bg-red-50 px-6 py-1.5 text-center text-xs text-red-700">
            What-if scenario active: {whatIfLabel} <button onClick={() => { setMult(1); setOverrides({}); }} className="ml-2 underline">clear</button>
          </div>
        )}
        {sync.notice && (
          <div role="alert" className="border-t border-amber-200 bg-amber-50 px-6 py-1.5 text-center text-xs text-amber-900">{sync.notice} <button onClick={sync.clearNotice} className="ml-2 underline">dismiss</button></div>
        )}
      </header>
      {cloud && sync.state === "loading" && <div className="fixed inset-0 z-50 grid place-items-center bg-white text-sm text-slate-500">{tr("Loading the live network…", "लाइव नेटवर्क लोड हो रहा है…")}</div>}

      {!isPharmacist && (
        <div className="fixed bottom-4 left-20 z-20 flex max-w-[calc(100vw-6rem)] overflow-x-auto whitespace-nowrap items-center gap-2 rounded-full border border-slate-200 bg-white/95 p-1 text-sm opacity-80 shadow-lg backdrop-blur hover:opacity-100">
          <button onClick={() => setDemoBar((o) => !o)} aria-label="Demo controls" title={demoBar ? "Hide demo controls" : "Demo controls: simulate days, what-if, guided demo"} className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800">{demoBar ? <X size={16} /> : <SlidersHorizontal size={16} />}</button>
          {demoBar && <>
            <label className="flex items-center gap-2 px-1" title="What-if: scale all future demand, e.g. an outbreak">
              <span className="text-slate-500">{tr("What-if", "क्या-अगर")}</span>
              <input type="range" min={0.7} max={2} step={0.1} value={mult} onChange={(e) => setMult(+e.target.value)} className="w-20 accent-blue-600" />
              <span className={`w-9 font-medium tabular ${mult > 1 ? "text-red-600" : ""}`}>×{mult.toFixed(1)}</span>
            </label>
            <button onClick={() => advance(1)} className="rounded-lg border border-slate-300 px-2.5 py-1 hover:bg-slate-50">{tr("+1 day", "+1 दिन")}</button>
            <button onClick={() => advance(7)} className="rounded-lg border border-slate-300 px-2.5 py-1 hover:bg-slate-50">{tr("+7 days", "+7 दिन")}</button>
            <button onClick={() => setDemoStep(demoStep === null ? 0 : null)} className="rounded-lg bg-violet-50 px-2.5 py-1 font-medium text-violet-700 hover:bg-violet-100"><Play size={13} className="mr-1 inline" />{tr("Guided demo", "डेमो")}</button>
            <button onClick={reset} title={cloud ? "Reload the starting stock for everyone (manager only)" : undefined} className="px-1 text-slate-500 hover:text-slate-900">{tr("Reset", "रीसेट")}</button>
          </>}
        </div>
      )}
      <main id="main" tabIndex={-1} className="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:px-6">
        {facilityView ? (
          <FacilityView ds={ds} a={view} facilityId={facilityView}
            onOpen={(m) => setSelected({ f: facilityView, m })}
            onApprove={(t) => approve(t)}
            onOrder={(p) => placeOrder(p.facilityId, p.medicineId, p.quantity)}
            onScan={() => setScanOpen(true)}
            onAsk={() => { setAssistantOpen(true); setAssistantPrompt(null); }} />
        ) : focus ? (
          <FocusView ctx={ctx} onExit={() => { setFocus(false); localStorage.setItem("medsupply-focus", "0"); }} />
        ) : (<>
        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Kpi label={tr("Critical (≤7 days)", "गंभीर (≤7 दिन)")} value={a.summary.criticalCount} tone={a.summary.criticalCount ? "red" : "green"} />
          <Kpi label={tr("High risk (inside lead time)", "उच्च जोखिम (लीड टाइम के भीतर)")} value={a.summary.highCount} tone={a.summary.highCount ? "orange" : "green"} />
          <Kpi label={tr("Stock expiring unused", "बेकार एक्सपायर होने वाला स्टॉक")} value={money(a.summary.valueAtRiskOfExpiry)} sub={`${a.summary.unitsAtRiskOfExpiry.toLocaleString()} ${tr("units", "यूनिट")}`} tone="amber" />
          <Kpi label={tr("Forecast accuracy", "अनुमान की सटीकता")} value={`${Math.round((1 - a.summary.forecastWape) * 100)}%`} sub={`${tr("naive", "सामान्य")}: ${Math.round((1 - a.summary.baselineWape) * 100)}%`} tone="blue" />
          <Kpi label={tr("Stock-outs prevented", "रोकी गई कमी")} value={prevented.stockouts} sub={tr("by approved transfers", "स्वीकृत ट्रांसफ़र से")} tone="green" />
          <Kpi label={tr("Waste avoided", "बचाई गई बर्बादी")} value={money(prevented.wasteValue)} sub={`${prevented.wasteUnits} ${tr("units", "यूनिट")}`} tone="green" />
        </section>

        <nav aria-label="Dashboard sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              aria-current={(tab === t.id || (t.id === "impact" && isReport)) ? "page" : undefined}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${(tab === t.id || (t.id === "impact" && isReport)) ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
              {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{t.count}</span> : null}
            </button>
          ))}
        </nav>

        {isReport && (
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1 text-sm w-fit">
            {([["impact", tr("Impact", "प्रभाव")], ["accuracy", tr("Forecast accuracy", "अनुमान की सटीकता")], ["log", cloud ? tr("Audit log", "ऑडिट लॉग") : tr("Decision log", "निर्णय लॉग")]] as const).map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1 font-medium ${tab === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>{label}</button>
            ))}
          </div>
        )}
        {tab === "overview" && (
          <>
            <OverviewTab ctx={ctx} />
          </>
        )}

        {tab === "transfers" && (
          <TransfersTab ctx={ctx} />
        )}

        {tab === "procurement" && (
          <ProcurementTab ctx={ctx} />
        )}

        {tab === "expiry" && (
          <ExpiryTab ctx={ctx} />
        )}

        {tab === "impact" && <ImpactPanel result={impact} progress={impactProgress} onRun={runComparison} />}
        {tab === "accuracy" && <AccuracyPanel ds={ds} a={a} />}
        {tab === "log" && cloud && (
          <Table empty="No changes recorded yet."
            head={["When", "Who", "Change"]}
            rows={sync.audit.map((e) => [<span key="d" className="whitespace-nowrap tabular text-slate-500">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</span>, <span key="w" className="whitespace-nowrap">{e.actor ?? "system"}</span>, <span key="t"><span className="mr-1.5 rounded bg-slate-100 px-1.5 text-xs text-slate-600">{e.kind}</span>{e.message}</span>])} />
        )}
        {tab === "log" && !cloud && (
          <Table empty="No decisions yet. Approve a transfer or place an order."
            head={["Sim date", "Decision"]}
            rows={log.map((l) => [<span key="d" className="tabular text-slate-500">{l.at}</span>, <span key="t">{l.kind === "ai" ? "✦ " : ""}{l.text}</span>])} />
        )}
        </>)}
      </main>

      {selected && (
        <MedicineDrawer
          onClose={() => { setSelected(null); setAutoExplain(false); }}
          ds={ds} whatIf={whatIfLabel} autoExplain={autoExplain}
          status={st[`${selected.f}:${selected.m}`]} allStatus={a.status}
          forecast={a.forecasts[`${selected.f}:${selected.m}`]}
          transfers={transfers.filter((t) => t.medicineId === selected.m && (t.toFacilityId === selected.f || t.fromFacilityId === selected.f))}
          purchase={procurement.find((p) => p.facilityId === selected.f && p.medicineId === selected.m) ?? null}
          outbreak={a.outbreaks.find((o) => o.medicineId === selected.m && o.facilityIds.includes(selected.f))?.message ?? null}
          onApprove={approve}
        />
      )}
      {assistantOpen && <Assistant getWorld={() => worldRef.current} onClose={() => setAssistantOpen(false)} initialPrompt={assistantPrompt} />}
      {scanOpen && <ScanCard ds={ds} onClose={() => setScanOpen(false)} onApply={(f, rows) => { checkpoint(`scan ${F[f].name.split(" ")[0]}`); setDs((d) => applyStockCount(d, f, rows)); addLog("scan", `Stock card scanned for ${F[f].name}: ${rows.length} medicines updated`); }} />}
      {pendingAI && (
        <div className="fixed inset-x-0 top-24 z-[60] mx-auto w-[min(460px,92vw)] rounded-2xl border-2 border-amber-300 bg-white p-4 shadow-2xl">
          <div className="text-xs font-semibold uppercase tracking-wide text-amber-700">✦ Assistant requests approval</div>
          <p className="mt-1 text-sm">Move <b>{pendingAI.quantity} × {M[pendingAI.medicineId].name}</b> from <b>{F[pendingAI.fromFacilityId].name}</b> to <b>{F[pendingAI.toFacilityId].name}</b> ({pendingAI.distanceKm} km{pendingAI.coldChain ? ", cold chain" : ""}).</p>
          <p className="mt-1 text-xs text-slate-500">Receiver cover {pendingAI.daysOfStockBefore} → {days(pendingAI.daysOfStockAfter)} days{pendingAI.wasteAvoidedUnits ? ` · ${pendingAI.wasteAvoidedUnits} units saved from expiry` : ""}. Only an authorised person can approve.</p>
          <div className="mt-3 flex justify-end gap-2">
            <button onClick={() => { addLog("ai", `Declined the assistant's request to approve ${pendingAI.id}`); setPendingAI(null); }} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">Decline</button>
            <button onClick={() => { approve(pendingAI); addLog("ai", `Approved ${pendingAI.id} after the assistant's request`); setPendingAI(null); }} className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700">Approve</button>
          </div>
        </div>
      )}
      {teamOpen && cloud && <TeamPanel me={cloud.profile} online={sync.online} facilities={ds.facilities} onClose={() => setTeamOpen(false)} />}
      {importOpen && <ImportCsv ds={ds} onClose={() => setImportOpen(false)} onApply={(by, summary) => {
        checkpoint("CSV import");
        setDs((d) => Object.entries(by).reduce((acc, [f, rows]) => applyStockCount(acc, f, rows), d));
        addLog("import", `Imported stock count ${summary}`);
      }} />}
      {smsOpen && <SmsPhone messages={sms} me={cloud?.profile} onClose={() => setSmsOpen(false)} />}
      {demoStep !== null && (
        <div className="fixed bottom-4 left-4 z-50 w-[min(480px,92vw)] rounded-2xl border border-violet-200 bg-white p-4 shadow-2xl">
          <div className="flex items-center justify-between text-xs text-violet-600"><span className="font-semibold uppercase tracking-wide">Guided demo</span><button onClick={() => setDemoStep(null)} className="text-slate-400 hover:text-slate-700">End ×</button></div>
          <h3 className="mt-1 font-semibold">{DEMO[demoStep].title}</h3>
          <p className="mt-1 text-sm text-slate-600">{DEMO[demoStep].body}</p>
          <div className="mt-3 flex items-center justify-between">
            <div className="flex gap-1">{DEMO.map((_, i) => <span key={i} className={`h-1.5 w-5 rounded ${i <= demoStep ? "bg-violet-500" : "bg-slate-200"}`} />)}</div>
            <div className="flex gap-2">
              <button disabled={demoStep === 0} onClick={() => setDemoStep(demoStep - 1)} className="rounded-md px-3 py-1 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40">Back</button>
              {demoStep < DEMO.length - 1
                ? <button onClick={() => setDemoStep(demoStep + 1)} className="rounded-md bg-violet-600 px-4 py-1 text-sm font-medium text-white hover:bg-violet-700">Next</button>
                : <button onClick={() => setDemoStep(null)} className="rounded-md bg-violet-600 px-4 py-1 text-sm font-medium text-white hover:bg-violet-700">Finish</button>}
            </div>
          </div>
        </div>
      )}
    </div>
    </LangContext.Provider>
  );
}
