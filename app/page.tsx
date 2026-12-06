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
import type { ExplainContext } from "@/app/api/explain/route.ts";

const INITIAL = dataset as Dataset;
const STORE = "medsupply-state-v3";

const RISK_STYLE: Record<Risk, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-orange-400 text-white",
  medium: "bg-amber-100 text-amber-900",
  low: "bg-emerald-50 text-emerald-800",
};
const RISK_PILL: Record<Risk, string> = {
  critical: "bg-red-100 text-red-700 ring-red-200",
  high: "bg-orange-100 text-orange-700 ring-orange-200",
  medium: "bg-amber-100 text-amber-800 ring-amber-200",
  low: "bg-emerald-100 text-emerald-700 ring-emerald-200",
};
const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const pct = (p?: number) => (p === undefined ? "—" : `${Math.round(p * 100)}%`);
const days = (d: number) => (d >= 90 ? "90+" : String(d));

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
    if (!hydrated) return;
    const fresh: Sms[] = [];
    for (const s of a.status.filter((x) => x.risk === "critical")) {
      const k = `crit:${s.facilityId}:${s.medicineId}:${ds.today.slice(0, 7)}`;
      if (notified.current.has(k)) continue;
      notified.current.add(k);
      const t = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
      const p = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
      fresh.push({
        id: k, at: ds.today, to: `Pharmacist, ${F[s.facilityId].name}`,
        text: `MedSupply ALERT: ${M[s.medicineId].name} will run out in ~${s.daysOfStock} days (${pct(s.pStockout7)} chance within 7 days). ${t ? `Transfer ${t.id}: ${t.quantity} units from ${F[t.fromFacilityId].name} proposed.` : p ? `Order ${p.quantity} units today.` : "No surplus nearby — escalate to district store."} Open dashboard to approve.`,
      });
    }
    for (const o of a.outbreaks.filter((x) => x.cluster)) {
      const k = `out:${o.medicineId}:${o.facilityIds.join(",")}`;
      if (notified.current.has(k)) continue;
      notified.current.add(k);
      fresh.push({ id: k, at: ds.today, to: "District health officer", text: `MedSupply EARLY WARNING: ${o.message}` });
    }
    if (fresh.length) { setSms((x) => [...fresh, ...x]); setSmsUnread((n) => n + fresh.length); }
  }, [a, hydrated, ds.today, transfers, procurement, F, M]);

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
    { id: "overview", label: "Risk overview" },
    { id: "transfers", label: "Redistribution", count: transfers.length },
    { id: "procurement", label: "Procurement", count: procurement.length },
    { id: "expiry", label: "Expiry watch", count: a.status.filter((s) => s.expiringUnits > 0).length },
    { id: "impact", label: "Impact" },
    { id: "accuracy", label: "Forecast accuracy" },
    { id: "log", label: cloud ? "Audit log" : "Decision log", count: cloud ? sync.audit.length : log.length },
  ];
  const priorities = a.status.filter((s) => s.risk === "critical" || s.risk === "high").sort((x, y) => (y.pStockout7 ?? 0) - (x.pStockout7 ?? 0) || x.daysOfStock - y.daysOfStock);

  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 text-lg font-bold text-white">℞</div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">MedSupply AI</h1>
              <p className="text-xs text-slate-500">Medicine supply intelligence · {ds.facilities.length} facilities · {ds.medicines.length} medicines · today <span className="font-medium tabular text-slate-700">{ds.today}</span></p>
            </div>
          </div>
          <select value={facilityView} disabled={isPharmacist} onChange={(e) => { setFacilityView(e.target.value); setTab("overview"); }} aria-label="View as"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium">
            {!isPharmacist && <option value="">🏥 Network view (district manager)</option>}
            {ds.facilities.map((f) => <option key={f.id} value={f.id}>💊 {f.name} (pharmacist)</option>)}
          </select>
          <div className="ml-auto flex w-full items-center gap-2 overflow-x-auto pb-1 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0 [&>*]:shrink-0">
            <button onClick={() => { setAssistantOpen((o) => !o); setAssistantPrompt(null); }} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">✦ Ask AI</button>
            <button onClick={() => setScanOpen(true)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">📷 Scan stock card</button>
            <button onClick={() => setImportOpen(true)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">⬆ Import CSV</button>
            <button onClick={() => { setSmsOpen((o) => !o); setSmsUnread(0); }} className="relative rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">
              📱 Alerts{smsUnread > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{smsUnread}</span>}
            </button>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" title="What-if: scale all future demand, e.g. an outbreak">
              <span className="text-slate-500">What-if</span>
              <input type="range" min={0.7} max={2} step={0.1} value={mult} onChange={(e) => setMult(+e.target.value)} className="w-24 accent-blue-600" />
              <span className={`w-9 font-medium tabular ${mult > 1 ? "text-red-600" : ""}`}>×{mult.toFixed(1)}</span>
            </label>
            {undo.length > 0 && <button onClick={undoLast} title={`Undo: ${undo[undo.length - 1].label}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">↶ Undo</button>}
            {!isPharmacist && <>
            <button onClick={() => advance(1)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">+1 day</button>
            <button onClick={() => advance(7)} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700">+7 days</button>
            <button onClick={() => setDemoStep(demoStep === null ? 0 : null)} className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-1.5 text-sm font-medium text-violet-700 hover:bg-violet-100">▶ Demo</button>
            <button onClick={reset} title={cloud ? "Reload the starting stock for everyone (manager only)" : undefined} className="px-1 text-sm text-slate-500 hover:text-slate-900">Reset</button>
            </>}
            {cloud && <>
              <span title={sync.state === "synced" ? "All changes saved to the shared database" : sync.state} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${sync.state === "synced" ? "bg-emerald-50 text-emerald-700" : sync.state === "saving" || sync.state === "loading" ? "bg-blue-50 text-blue-700" : "bg-red-50 text-red-700"}`}>
                <span className={`h-2 w-2 rounded-full ${sync.state === "synced" ? "bg-emerald-500" : sync.state === "saving" || sync.state === "loading" ? "animate-pulse bg-blue-500" : "bg-red-500"}`} />{sync.state === "synced" ? "Live" : sync.state === "saving" ? "Saving…" : sync.state === "loading" ? "Loading…" : "Offline"}
              </span>
              <button onClick={() => setTeamOpen(true)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">👥 {sync.online.length} online</button>
              <button onClick={cloud.signOut} title={cloud.profile.email} className="px-1 text-sm text-slate-500 hover:text-slate-900">Sign out ({cloud.profile.full_name?.split(" ")[0] ?? cloud.profile.email})</button>
            </>}
          </div>
        </div>
        {whatIfLabel && (
          <div className="border-t border-red-100 bg-red-50 px-6 py-1.5 text-center text-xs text-red-700">
            What-if scenario active: {whatIfLabel} <button onClick={() => { setMult(1); setOverrides({}); }} className="ml-2 underline">clear</button>
          </div>
        )}
        {sync.notice && (
          <div className="border-t border-amber-200 bg-amber-50 px-6 py-1.5 text-center text-xs text-amber-900">{sync.notice} <button onClick={sync.clearNotice} className="ml-2 underline">dismiss</button></div>
        )}
      </header>
      {cloud && sync.state === "loading" && <div className="fixed inset-0 z-50 grid place-items-center bg-white text-sm text-slate-500">Loading the live network…</div>}

      <main className="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:px-6">
        {facilityView ? (
          <FacilityView ds={ds} a={view} facilityId={facilityView}
            onOpen={(m) => setSelected({ f: facilityView, m })}
            onApprove={(t) => approve(t)}
            onOrder={(p) => placeOrder(p.facilityId, p.medicineId, p.quantity)}
            onScan={() => setScanOpen(true)}
            onAsk={() => { setAssistantOpen(true); setAssistantPrompt(null); }} />
        ) : (<>
        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Kpi label="Critical (≤7 days)" value={a.summary.criticalCount} tone={a.summary.criticalCount ? "red" : "green"} />
          <Kpi label="High risk (inside lead time)" value={a.summary.highCount} tone={a.summary.highCount ? "orange" : "green"} />
          <Kpi label="Stock expiring unused" value={money(a.summary.valueAtRiskOfExpiry)} sub={`${a.summary.unitsAtRiskOfExpiry.toLocaleString()} units`} tone="amber" />
          <Kpi label="Forecast accuracy" value={`${Math.round((1 - a.summary.forecastWape) * 100)}%`} sub={`naive: ${Math.round((1 - a.summary.baselineWape) * 100)}%`} tone="blue" />
          <Kpi label="Stock-outs prevented" value={prevented.stockouts} sub="by approved transfers" tone="green" />
          <Kpi label="Waste avoided" value={money(prevented.wasteValue)} sub={`${prevented.wasteUnits} units`} tone="green" />
        </section>

        <nav className="flex gap-1 overflow-x-auto border-b border-slate-200">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === t.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
              {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{t.count}</span> : null}
            </button>
          ))}
        </nav>

        {tab === "overview" && (
          <>
            <section className="grid gap-4 lg:grid-cols-[440px_1fr]">
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-1 flex items-center justify-between px-1 text-sm font-medium">Network <span className="text-xs font-normal text-slate-400">dashed lines = planned delivery runs · ❄ = fridge</span></div>
                <div className="h-[300px]"><NetworkMap ds={ds} a={view} highlightRun={highlightRun} /></div>
              </div>
              <div className="space-y-3">
                {a.outbreaks.map((o) => (
                  <div key={o.medicineId} className={`rounded-xl border p-3 text-sm ${o.cluster ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                    <div className="mb-0.5 text-xs font-semibold uppercase tracking-wide">{o.cluster ? "⚠ Possible outbreak" : "Unusual demand"} · +{o.growthPct}%</div>
                    {o.message}
                  </div>
                ))}
                <div className="rounded-xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-medium">Today&apos;s priorities</div>
                  {priorities.length ? priorities.slice(0, 6).map((s) => {
                    const t = transfers.find((x) => x.toFacilityId === s.facilityId && x.medicineId === s.medicineId);
                    const p = procurement.find((x) => x.facilityId === s.facilityId && x.medicineId === s.medicineId);
                    return (
                      <button key={s.facilityId + s.medicineId} onClick={() => setSelected({ f: s.facilityId, m: s.medicineId })} className="flex w-full items-center gap-3 border-b border-slate-50 px-4 py-2 text-left text-sm hover:bg-slate-50">
                        <Pill risk={s.risk} />
                        <span className="flex-1"><b>{M[s.medicineId].name}</b> at {F[s.facilityId].name}<span className="block text-xs text-slate-500">{s.daysOfStock} days left · {pct(s.pStockout7)} chance of running out this week</span></span>
                        <span className="text-xs text-slate-500">{t ? `→ transfer ${t.id}` : p ? `→ order ${p.quantity}` : s.inTransit ? `${s.inTransit} in transit` : ""}</span>
                      </button>
                    );
                  }) : <p className="px-4 py-6 text-sm text-slate-500">No critical or high risks. 🎉</p>}
                </div>
              </div>
            </section>

            <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="sticky left-0 bg-white px-4 py-3 font-medium">Medicine · days of stock left</th>
                    {ds.facilities.map((f) => (
                      <th key={f.id} className="px-2 py-3 text-center font-medium">{f.name}<div className="font-normal text-slate-400">{f.type}{f.coldStorage ? " · ❄" : " · no fridge"}</div></th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ds.medicines.map((m) => (
                    <tr key={m.id} className="border-t border-slate-100">
                      <td className="sticky left-0 bg-white px-4 py-2">
                        <div className="font-medium">{m.name}{m.coldChain && <span title="Cold chain 2–8 °C" className="ml-1 text-sky-600">❄</span>}</div>
                        <div className="text-xs text-slate-400">{m.category} · lead {m.leadTimeDays}d{m.essential ? " · priority" : ""}</div>
                      </td>
                      {ds.facilities.map((f) => {
                        const s = st[`${f.id}:${m.id}`];
                        if (s.notStocked) return <td key={f.id} className="px-1.5 py-1.5"><div className="rounded-md bg-slate-50 py-2 text-center text-xs text-slate-300" title="Not stocked here">—</div></td>;
                        return (
                          <td key={f.id} className="px-1.5 py-1.5">
                            <button onClick={() => setSelected({ f: f.id, m: m.id })}
                              className={`relative w-full rounded-md px-2 py-1.5 text-center tabular leading-tight transition hover:ring-2 hover:ring-blue-400 ${RISK_STYLE[s.risk]}`}>
                              <span className="font-semibold">{days(s.daysOfStock)}</span><span className="text-xs opacity-75"> d</span>
                              {(s.risk === "critical" || s.risk === "high") && s.pStockoutLead !== undefined && <span className="block text-[10px] opacity-90">{pct(s.pStockoutLead)} risk</span>}
                              {s.expiringUnits > 0 && <span title={`${s.expiringUnits} units will expire unused`} className="absolute right-1 top-1 h-2 w-2 rounded-full bg-purple-600 ring-2 ring-white" />}
                              {s.inTransit > 0 && <span title={`${s.inTransit} units in transit`} className="absolute left-1 top-0.5 text-[10px]">🚚</span>}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap gap-4 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
                {(["critical", "high", "medium", "low"] as Risk[]).map((r) => <span key={r} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded ${RISK_STYLE[r]}`} />{r}</span>)}
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-purple-600" />will expire unused</span>
                <span>🚚 stock in transit</span>
                <span>% = chance of running out before a new order could arrive</span>
                <span className="ml-auto">Click a cell for forecast, probabilities and AI explanation</span>
              </div>
            </section>
          </>
        )}

        {tab === "transfers" && (
          <section className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
              <div className="space-y-3">
                {a.plannerComparison && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
                    <b className="text-slate-800">Network optimiser</b> (linear programme): maximises priority-weighted shortage covered plus stock rescued from expiry, minus distance, subject to donor safety stock, cold chain (fridge at both ends, ≤60 km) and use-before-expiry.
                    {" "}It covers <b>{Math.round(a.plannerComparison.optimal.priorityCoverage * 100)}%</b> of priority-weighted need
                    {a.plannerComparison.optimal.priorityCoverage > a.plannerComparison.greedy.priorityCoverage + 0.005 || a.plannerComparison.optimal.wasteAvoidedValue > a.plannerComparison.greedy.wasteAvoidedValue
                      ? <> vs <b>{Math.round(a.plannerComparison.greedy.priorityCoverage * 100)}%</b> for first-come matching, and rescues {money(a.plannerComparison.optimal.wasteAvoidedValue)} vs {money(a.plannerComparison.greedy.wasteAvoidedValue)} from expiry.</>
                      : <>; in this scenario simple first-come matching happens to reach the same plan.</>}
                  </div>
                )}
                {runs.length ? runs.map((r) => (
                  <div key={r.id} onMouseEnter={() => setHighlightRun(r.id)} onMouseLeave={() => setHighlightRun(null)}
                    className={`rounded-xl border bg-white p-4 ${r.vehicle === "cold-van" ? "border-sky-300" : "border-slate-200"} ${highlightRun === r.id ? "ring-2 ring-blue-400" : ""}`}>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xl">{r.vehicle === "cold-van" ? "❄" : "🚐"}</span>
                      <div className="flex-1">
                        <div className="font-medium">Run {r.id}: {F[r.fromFacilityId].name} → {r.stops.map((s) => F[s.facilityId].name).join(" → ")}</div>
                        <div className="text-xs text-slate-500">{r.vehicle === "cold-van" ? "Refrigerated van, 2–8 °C" : "Van"} · {r.km} km round trip · {r.crates}/{r.capacity} crates
                          <span className="ml-2 inline-block h-1.5 w-20 overflow-hidden rounded bg-slate-100 align-middle"><span className="block h-full bg-blue-500" style={{ width: `${(r.crates / r.capacity) * 100}%` }} /></span>
                        </div>
                      </div>
                      <button onClick={() => printTransferOrder(ds, r, transfers)} className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50">🖨 Transfer order</button>
                      <button onClick={() => approveRun(r)} className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700">Approve run</button>
                    </div>
                    <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
                      {r.stops.flatMap((s) => s.transferIds).map((id) => {
                        const t = transfers.find((x) => x.id === id)!;
                        return (
                          <div key={id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                            <span className="w-10 text-xs text-slate-400">{t.id}</span>
                            <button className="min-w-40 flex-1 text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: t.toFacilityId, m: t.medicineId })}>{t.quantity} × {M[t.medicineId].name}</button>
                            <span className="text-xs text-slate-500">to {F[t.toFacilityId].name} · {t.distanceKm} km</span>
                            <span className="tabular text-xs">cover <span className="text-red-600">{t.daysOfStockBefore}d</span> → <b className="text-emerald-700">{days(t.daysOfStockAfter)}d</b></span>
                            {t.wasteAvoidedUnits > 0 && <span className="rounded bg-purple-50 px-1.5 text-xs text-purple-700">{t.wasteAvoidedUnits} saved from expiry</span>}
                            {t.donorSafeProb !== undefined && <span className="text-xs text-slate-400" title="Chance the donor still does not run out during its own lead time">donor safe {pct(t.donorSafeProb)}</span>}
                            <button onClick={() => reject(t)} className="text-xs text-slate-400 hover:text-red-600">Reject</button>
                            <button onClick={() => approve(t)} className="text-xs font-medium text-emerald-700 hover:underline">Approve</button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )) : <Empty text="No redistribution needed right now." />}
              </div>
              <div className="h-fit rounded-xl border border-slate-200 bg-white p-3 lg:sticky lg:top-24">
                <div className="mb-1 px-1 text-sm font-medium">Delivery runs</div>
                <div className="h-[300px]"><NetworkMap ds={ds} a={view} highlightRun={highlightRun} /></div>
              </div>
            </div>
          </section>
        )}

        {tab === "procurement" && (
          <>
            <Table empty="No purchases needed: stock, transit and transfers cover the forecast."
              head={["Urgency", "Facility", "Medicine", "Order qty", "Order by", "Reorder point", "Cost", ""]}
              rows={procurement.map((p) => [
                <Pill key="u" risk={p.urgency} />,
                F[p.facilityId].name,
                <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: p.facilityId, m: p.medicineId })}>{M[p.medicineId].name}{M[p.medicineId].coldChain ? " ❄" : ""}</button>,
                <b key="q" className="tabular">{p.quantity}</b>,
                <span key="o" className={`tabular ${p.orderBy <= ds.today ? "font-medium text-red-600" : ""}`}>{p.orderBy <= ds.today ? "today" : p.orderBy}</span>,
                <span key="r" className="tabular">{p.reorderPoint}</span>,
                <span key="c" className="tabular">{money(p.cost)}</span>,
                <div key="a" className="text-right"><button onClick={() => placeOrder(p.facilityId, p.medicineId, p.quantity)} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700">Place order</button></div>,
              ])} />
            <h3 className="pt-2 text-sm font-semibold">In transit ({inTransit.length})</h3>
            <Table empty="Nothing in transit."
              head={["Medicine", "To", "Qty", "Arrives", "Source"]}
              rows={inTransit.map((b) => [M[b.medicineId].name, F[b.facilityId].name, <b key="q" className="tabular">{b.quantity}</b>, <span key="d" className="tabular">{b.availableFrom} ({daysBetween(ds.today, b.availableFrom!)}d)</span>, b.source ?? ""])} />
          </>
        )}

        {tab === "expiry" && (
          <Table empty="Nothing is projected to expire unused."
            head={["Facility", "Medicine", "Expiring unused", "Value", "Next expiry", "Recommended action"]}
            rows={a.status.filter((s) => s.expiringUnits > 0).sort((x, y) => y.expiringValue - x.expiringValue).map((s) => {
              const out = transfers.filter((t) => t.fromFacilityId === s.facilityId && t.medicineId === s.medicineId);
              const d = s.nextExpiry ? daysBetween(ds.today, s.nextExpiry) : 0;
              const action = out.length
                ? `Transfer ${out.reduce((n, t) => n + t.quantity, 0)} units to ${out.map((t) => F[t.toFacilityId].name).join(", ")} (see Redistribution)`
                : d <= 30 ? "No facility can use it in time: dispense first and ask the supplier about a return or credit"
                  : "Dispense this batch first and pause reorders until it is used";
              return [
                F[s.facilityId].name,
                <button key="m" className="text-left font-medium hover:text-blue-700" onClick={() => setSelected({ f: s.facilityId, m: s.medicineId })}>{M[s.medicineId].name}</button>,
                <b key="u" className="tabular">{s.expiringUnits}</b>,
                <span key="v" className="tabular">{money(s.expiringValue)}</span>,
                <span key="e" className="tabular">{s.nextExpiry} <span className="text-slate-400">({d}d)</span></span>,
                <span key="a" className="text-slate-600">{action}</span>,
              ];
            })} />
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
        <Drawer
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
      {smsOpen && <SmsPhone messages={sms} onClose={() => setSmsOpen(false)} />}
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
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone: "red" | "orange" | "amber" | "blue" | "green" }) {
  const c = { red: "text-red-600", orange: "text-orange-600", amber: "text-amber-700", blue: "text-blue-700", green: "text-emerald-700" }[tone];
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular ${c}`}>{value}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </div>
  );
}
function Pill({ risk }: { risk: Risk }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ${RISK_PILL[risk]}`}>{risk}</span>;
}
function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{text}</div>;
}
function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <Empty text={empty} />;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500">{head.map((h, i) => <th key={i} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-100">{r.map((c, j) => <td key={j} className="px-4 py-2.5">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Drawer({ onClose, ds, whatIf, autoExplain, status: s, allStatus, forecast, transfers, purchase, outbreak, onApprove }: {
  onClose: () => void; ds: Dataset; whatIf: string; autoExplain: boolean; status: StockStatus; allStatus: StockStatus[];
  forecast: Analysis["forecasts"][string]; transfers: TransferProposal[]; purchase: Analysis["procurement"][number] | null;
  outbreak: string | null; onApprove: (t: TransferProposal) => void;
}) {
  const f = ds.facilities.find((x) => x.id === s.facilityId)!;
  const m = ds.medicines.find((x) => x.id === s.medicineId)!;
  const name = (id: string) => ds.facilities.find((x) => x.id === id)!.name;
  const [explain, setExplain] = useState<{ text: string; source: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function askAI() {
    setLoading(true);
    const ctx: ExplainContext = {
      today: ds.today, facility: f.name, medicine: m.name, essential: m.essential, leadTimeDays: m.leadTimeDays,
      onHand: s.onHand, inTransit: s.inTransit, avgDailyUse: s.avgDaily, trendPerWeekPct: forecast.trendPerWeek,
      daysOfStock: s.daysOfStock, stockoutDate: s.stockoutDate, risk: s.risk,
      chanceOfStockoutWithin7Days: s.pStockout7 !== undefined ? pct(s.pStockout7) : null,
      chanceOfStockoutBeforeNewOrderArrives: s.pStockoutLead !== undefined ? pct(s.pStockoutLead) : null,
      pessimisticDaysOfStock: s.daysP10 ?? null,
      forecastMethod: forecast.method, forecastBacktestError: `${Math.round(forecast.wape * 100)}%`,
      coldChain: m.coldChain, facilityHasFridge: f.coldStorage, outbreakSignal: outbreak,
      unitsExpiringUnused: s.expiringUnits, nextExpiry: s.nextExpiry,
      otherFacilities: allStatus.filter((o) => o.medicineId === m.id && o.facilityId !== f.id && !o.notStocked)
        .map((o) => ({ name: name(o.facilityId), onHand: o.onHand, daysOfStock: o.daysOfStock, unitsExpiringUnused: o.expiringUnits })),
      proposedTransfers: transfers.map((t) => ({ from: name(t.fromFacilityId), to: name(t.toFacilityId), quantity: t.quantity, distanceKm: t.distanceKm, daysOfStockBefore: t.daysOfStockBefore, daysOfStockAfter: t.daysOfStockAfter, wasteAvoidedUnits: t.wasteAvoidedUnits })),
      purchaseRecommendation: purchase ? { quantity: purchase.quantity, orderBy: purchase.orderBy, cost: purchase.cost } : null,
      whatIfDemandMultiplier: 1,
    };
    try {
      const { data } = await aiPost<{ source?: string }>("/api/explain", { ...ctx, whatIf }, (d) => d.source === "gemini");
      setExplain(data as never);
    } finally { setLoading(false); }
  }
  useEffect(() => { setExplain(null); }, [s.facilityId, s.medicineId, ds.today, whatIf]);
  useEffect(() => { if (autoExplain && !explain && !loading) void askAI(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [autoExplain, s.facilityId, s.medicineId]);

  return (
    <div className="fixed inset-0 z-20 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">{f.name}{f.coldStorage ? " · ❄ fridge" : " · no fridge"}</div>
            <h2 className="text-xl font-semibold">{m.name}{m.coldChain && <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 align-middle text-xs font-medium text-sky-700">❄ 2–8 °C</span>}</h2>
          </div>
          <div className="flex items-center gap-3"><Pill risk={s.risk} /><button onClick={onClose} className="text-2xl leading-none text-slate-400 hover:text-slate-700">×</button></div>
        </div>

        {outbreak && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">⚠ {outbreak}</div>}

        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          <Stat label="On hand" value={s.onHand} sub={s.inTransit ? `+${s.inTransit} in transit` : undefined} />
          <Stat label="Use / day" value={s.avgDaily} sub={`${forecast.trendPerWeek > 0 ? "+" : ""}${forecast.trendPerWeek}% /wk`} />
          <Stat label="Days left" value={s.daysOfStock >= 365 ? "365+" : s.daysOfStock} sub={s.daysP10 !== undefined ? `range ${s.daysP10}–${days(s.daysP90!)}` : undefined} />
          <Stat label="Lead time" value={`${m.leadTimeDays}d`} sub={s.expiringUnits ? `${s.expiringUnits} expire unused` : undefined} />
        </div>
        {s.pStockout7 !== undefined && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Prob label="Chance of running out within 7 days" p={s.pStockout7} />
            <Prob label={`Chance of running out before a new order arrives (${m.leadTimeDays}d)`} p={s.pStockoutLead!} />
          </div>
        )}

        <div className="mt-4">
          <ForecastChart history={ds.history[f.id][m.id]} forecast={forecast} status={s} today={ds.today} leadTimeDays={m.leadTimeDays} />
          <p className="text-[11px] text-slate-400">Model: <b>{forecast.method}</b>, chosen by back-test · error on 4 unseen weeks {Math.round(forecast.wape * 100)}% (naive {Math.round(forecast.baselineWape * 100)}%) · Days-left range = 10th–90th percentile of 300 simulated futures</p>
        </div>

        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-blue-900">✦ AI decision intelligence</h3>
            {!explain && <button onClick={askAI} disabled={loading} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60">{loading ? "Analysing…" : "Explain this risk"}</button>}
          </div>
          {loading && !explain && <p className="mt-2 animate-pulse text-sm text-blue-800">Reading the engine&apos;s numbers…</p>}
          {explain && (
            <>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{explain.text}</p>
              <p className="mt-2 text-[11px] text-slate-400">{explain.source === "gemini" ? "Written by Gemini from the engine's computed figures" : "Template explanation (Gemini not configured)"}</p>
            </>
          )}
        </div>

        {transfers.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold">Transfer proposals</h3>
            {transfers.map((t) => (
              <div key={t.id} className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 p-3 text-sm">
                <div>
                  <b>{t.quantity} units</b> {name(t.fromFacilityId)} → {name(t.toFacilityId)}{t.coldChain ? " ❄" : ""}
                  <div className="text-xs text-slate-500">{t.distanceKm} km · cover {t.daysOfStockBefore}d → {days(t.daysOfStockAfter)}d{t.wasteAvoidedUnits ? ` · ${t.wasteAvoidedUnits} units saved from expiry` : ""}{t.donorSafeProb !== undefined ? ` · donor safe ${pct(t.donorSafeProb)}` : ""}</div>
                </div>
                <button onClick={() => onApprove(t)} className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700">Approve</button>
              </div>
            ))}
          </div>
        )}
        {purchase && <p className="mt-3 text-sm text-slate-600">Purchase recommendation: <b>{purchase.quantity} units</b> by <b>{purchase.orderBy}</b> ({money(purchase.cost)}).</p>}

        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold">{m.name} across the network</h3>
          <div className="grid grid-cols-3 gap-2">
            {allStatus.filter((o) => o.medicineId === m.id).map((o) => (
              <div key={o.facilityId} className={`rounded-lg p-2 text-xs ${o.facilityId === f.id ? "ring-2 ring-blue-500" : ""} ${o.notStocked ? "bg-slate-50 text-slate-400" : RISK_STYLE[o.risk]}`}>
                <div className="truncate font-medium">{name(o.facilityId)}</div>
                <div className="tabular">{o.notStocked ? "not stocked (no fridge)" : `${o.onHand} units · ${days(o.daysOfStock)}d`}</div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-lg font-semibold tabular">{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}
function Prob({ label, p }: { label: string; p: number }) {
  const tone = p >= 0.5 ? "bg-red-500" : p >= 0.2 ? "bg-orange-400" : p >= 0.05 ? "bg-amber-400" : "bg-emerald-500";
  return (
    <div className="rounded-lg border border-slate-200 p-2.5">
      <div className="flex items-baseline justify-between"><span className="text-[11px] text-slate-500">{label}</span><span className="text-lg font-semibold tabular">{pct(p)}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-100"><div className={`h-full ${tone}`} style={{ width: `${Math.max(2, p * 100)}%` }} /></div>
    </div>
  );
}
