"use client";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { analyse, type Analysis } from "@/lib/engine.ts";
import { applyPurchase, applyStockCount, applyTransfer, simulateDays } from "@/lib/actions.ts";
import { planDeliveryRuns } from "@/lib/routes.ts";
import { runImpact } from "@/lib/impact.ts";
import type { AgentWorld } from "@/lib/agentTools.ts";
import type { Dataset, DeliveryRun, TransferProposal } from "@/lib/types.ts";
import { INITIAL, NO_PREVENTED, STORE, loadSaved, saveState, type LogEntry, type Prevented, type Tab } from "@/lib/dashboardState.ts";
import { DEMO_STEPS, type Scene } from "@/lib/demoScript.ts";
import { LangContext } from "@/lib/i18n.tsx";
import { useAlerts } from "@/lib/useAlerts.ts";
import { useLatest } from "@/lib/useLatest.ts";
import { usePreferences } from "@/lib/usePreferences.ts";
import { useUndoStack } from "@/lib/useUndoStack.ts";
import { useCloudSync } from "@/lib/cloud/useCloudSync.ts";
import dynamic from "next/dynamic";
import AuthGate, { type CloudUser } from "@/components/AuthGate.tsx";
import Header from "@/components/Header.tsx";
import KpiStrip from "@/components/KpiStrip.tsx";
import TabBar, { REPORT_TABS } from "@/components/TabBar.tsx";
import DemoControls from "@/components/DemoControls.tsx";
import GuidedDemo from "@/components/GuidedDemo.tsx";
import AssistantApproval from "@/components/AssistantApproval.tsx";
import Welcome from "@/components/Welcome.tsx";
import FocusView from "@/components/FocusView.tsx";
import FacilityView from "@/components/FacilityView.tsx";
import { type ImpactResult } from "@/components/ImpactPanel.tsx";
import OverviewTab from "@/components/tabs/OverviewTab.tsx";
import TransfersTab from "@/components/tabs/TransfersTab.tsx";
import ProcurementTab from "@/components/tabs/ProcurementTab.tsx";
import ExpiryTab from "@/components/tabs/ExpiryTab.tsx";
import ReportsTab from "@/components/tabs/ReportsTab.tsx";
import type { DashCtx } from "@/components/tabs/context.ts";

// Opened on demand, so they stay out of the first download.
const MedicineDrawer = dynamic(() => import("@/components/MedicineDrawer.tsx"), { ssr: false });
const Assistant = dynamic(() => import("@/components/Assistant.tsx"), { ssr: false });
const ScanCard = dynamic(() => import("@/components/ScanCard.tsx"), { ssr: false });
const ImportCsv = dynamic(() => import("@/components/ImportCsv.tsx"), { ssr: false });
const SmsPhone = dynamic(() => import("@/components/SmsPhone.tsx"), { ssr: false });
const TeamPanel = dynamic(() => import("@/components/TeamPanel.tsx"), { ssr: false });

export default function Home() {
  return <AuthGate>{(user) => <Dashboard cloud={user} />}</AuthGate>;
}

const transferKey = (t: TransferProposal) => `${t.medicineId}:${t.fromFacilityId}>${t.toFacilityId}`;
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

interface Snapshot {
  label: string;
  ds: Dataset;
  rejected: string[];
  prevented: Prevented;
  log: LogEntry[];
}

function Dashboard({ cloud }: { cloud: CloudUser | null }) {
  const prefs = usePreferences();
  const isPharmacist = cloud?.profile.role === "pharmacist";
  const store = cloud ? `${STORE}-cloud-${cloud.profile.id}` : STORE;

  // ── state that survives a reload ──
  const [saved] = useState(() => loadSaved(store));
  const [ds, setDs] = useState<Dataset>(() => (!cloud && saved?.ds) || INITIAL);
  const [mult, setMult] = useState(saved?.mult ?? 1);
  const [overrides, setOverrides] = useState<Record<string, number>>(saved?.overrides ?? {});
  const [rejected, setRejected] = useState<string[]>(saved?.rejected ?? []);
  const [log, setLog] = useState<LogEntry[]>(saved?.log ?? []);
  const [prevented, setPrevented] = useState<Prevented>(saved?.prevented ?? NO_PREVENTED);
  const [facilityChoice, setFacilityView] = useState(saved?.facilityView ?? ""); // "" = network manager view
  const facilityView = isPharmacist ? (cloud?.profile.facility_id ?? "") : facilityChoice;

  // ── what is on screen ──
  const [tab, setTab] = useState<Tab>("overview");
  const [selected, setSelected] = useState<{ f: string; m: string } | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantPrompt, setAssistantPrompt] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [smsOpen, setSmsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [autoExplain, setAutoExplain] = useState(false);
  const [highlightRun, setHighlightRun] = useState<string | null>(null);
  const [demoStep, setDemoStep] = useState<number | null>(null);
  const [pendingAI, setPendingAI] = useState<TransferProposal | null>(null);
  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [impactProgress, setImpactProgress] = useState<number | null>(null);

  const sync = useCloudSync({ profile: cloud?.profile ?? null, ds, setDs, log });
  const undo = useUndoStack<Snapshot>(sync.remoteRev);

  useEffect(() => {
    saveState(store, { ds: cloud ? undefined : ds, mult, overrides, rejected, log, prevented, facilityView: facilityChoice });
  }, [store, cloud, ds, mult, overrides, rejected, log, prevented, facilityChoice]);

  // ── analysis ──
  const deferredMult = useDeferredValue(mult);
  // The first screen uses the fast pass (stock, risk, transfers); the probability simulation joins right after it is painted.
  const [detailed, setDetailed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDetailed(true), 50);
    return () => clearTimeout(t);
  }, []);
  const a = useMemo(
    () => analyse(ds, { demandMultiplier: deferredMult, overrides, monteCarlo: detailed, comparePlanners: true }),
    [ds, deferredMult, overrides, detailed],
  );
  const F = useMemo(() => Object.fromEntries(ds.facilities.map((f) => [f.id, f])), [ds]);
  const M = useMemo(() => Object.fromEntries(ds.medicines.map((m) => [m.id, m])), [ds]);
  const st = useMemo(() => Object.fromEntries(a.status.map((s) => [`${s.facilityId}:${s.medicineId}`, s])), [a]);
  const transfers = useMemo(() => a.transfers.filter((t) => !rejected.includes(transferKey(t))), [a, rejected]);
  const runs = useMemo(() => planDeliveryRuns(ds, transfers), [ds, transfers]);
  const view: Analysis = useMemo(() => ({ ...a, transfers, runs }), [a, transfers, runs]);
  const procurement = a.procurement;
  const inTransit = ds.batches.filter((b) => b.availableFrom && b.availableFrom > ds.today);
  const priorities = a.status
    .filter((s) => s.risk === "critical" || s.risk === "high")
    .sort((x, y) => (y.pStockout7 ?? 0) - (x.pStockout7 ?? 0) || x.daysOfStock - y.daysOfStock);
  const whatIfLabel = [
    mult !== 1 ? `all demand ×${mult.toFixed(1)}` : "",
    ...Object.entries(overrides).map(([key, factor]) => {
      const [f, m] = key.split(":");
      return `${m === "*" ? "all medicines" : M[m]?.name.split(" ")[0]}${f === "*" ? "" : ` at ${F[f]?.name.split(" ")[0]}`} ×${factor}`;
    }),
  ]
    .filter(Boolean)
    .join(", ");

  const alerts = useAlerts({
    a,
    today: ds.today,
    transfers,
    procurement,
    F,
    M,
    ready: detailed && !(cloud && sync.state === "loading"),
    live: !!cloud,
  });
  const addLog = useCallback((kind: LogEntry["kind"], text: string) => setLog((l) => [{ at: ds.today, text, kind }, ...l]), [ds.today]);

  // ── actions ──
  /** Save the current state so the next action can be undone. */
  function checkpoint(label: string) {
    undo.push({ label, ds, rejected, prevented, log });
  }
  function undoLast() {
    const last = undo.last;
    if (!last) return;
    setDs(last.ds);
    setRejected(last.rejected);
    setPrevented(last.prevented);
    setLog([{ at: last.ds.today, text: `Undid: ${last.label}`, kind: "undo" }, ...last.log]);
    undo.pop();
  }
  function approve(t: TransferProposal, saveUndo = true) {
    if (saveUndo) checkpoint(`approve ${t.id}`);
    setDs((d) => applyTransfer(d, t));
    setPrevented((p) => ({
      stockouts: p.stockouts + (t.daysOfStockBefore <= 7 && t.daysOfStockAfter > 7 ? 1 : 0),
      wasteUnits: p.wasteUnits + t.wasteAvoidedUnits,
      wasteValue: p.wasteValue + t.wasteAvoidedUnits * M[t.medicineId].unitCost,
    }));
    addLog(
      "transfer",
      `Approved ${t.id}: ${t.quantity} × ${M[t.medicineId].name}, ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}${t.coldChain ? " (cold chain)" : ""}`,
    );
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
    setRejected((r) => [...r, transferKey(t)]);
    addLog("reject", `Rejected ${t.id}: ${M[t.medicineId].name}, ${F[t.fromFacilityId].name} → ${F[t.toFacilityId].name}`);
  }
  function placeOrder(facilityId: string, medicineId: string, quantity: number) {
    checkpoint(`order ${M[medicineId].name.split(" ")[0]}`);
    setDs((d) => applyPurchase(d, facilityId, medicineId, quantity));
    addLog(
      "order",
      `Purchase order: ${quantity} × ${M[medicineId].name} for ${F[facilityId].name}, arriving in ${M[medicineId].leadTimeDays} days`,
    );
  }
  function advance(n: number) {
    checkpoint(`simulate ${plural(n, "day")}`);
    const demandFactor = (f: string, m: string) =>
      mult * (overrides[`${f}:${m}`] ?? 1) * (overrides[`${f}:*`] ?? 1) * (overrides[`*:${m}`] ?? 1);
    const r = simulateDays(ds, n, demandFactor);
    setDs(r.ds);
    addLog(
      "sim",
      `Simulated ${plural(n, "day")} → ${r.ds.today}: ${r.stockoutDays} facility-days short, ${r.unmetUnits} doses unmet, ${r.expiredUnits} units expired.`,
    );
  }
  function reset() {
    undo.clear();
    setPendingAI(null);
    setDs(INITIAL);
    setMult(1);
    setOverrides({});
    setRejected([]);
    setLog(cloud ? [{ at: INITIAL.today, text: "Network reset to the starting data", kind: "reset" }] : []);
    setSelected(null);
    setImpact(null);
    setPrevented(NO_PREVENTED);
    alerts.reset();
    setDemoStep(null);
    localStorage.removeItem(store);
  }
  async function runComparison() {
    setImpactProgress(0);
    const r = await runImpact(ds, 30, { demandMultiplier: mult, overrides }, setImpactProgress);
    setImpact({ ...r, from: ds.today, whatIf: whatIfLabel });
    setImpactProgress(null);
  }

  // ── guided demo ──
  function applyScene(scene: Scene) {
    if (scene.facilityView !== undefined) setFacilityView(scene.facilityView);
    if (scene.tab) setTab(scene.tab);
    if (scene.selected !== undefined) setSelected(scene.selected);
    if (scene.autoExplain !== undefined) setAutoExplain(scene.autoExplain);
    if (scene.assistant !== undefined) setAssistantOpen(scene.assistant);
    if (scene.assistantPrompt) setAssistantPrompt(scene.assistantPrompt);
    if (scene.scan !== undefined) setScanOpen(scene.scan);
    if (scene.sms !== undefined) {
      setSmsOpen(scene.sms);
      if (scene.sms) alerts.markRead();
    }
    if (scene.highlight) setHighlightRun(scene.highlight === "first-run" ? (runs[0]?.id ?? null) : null);
    if (scene.compare && !impact && impactProgress === null) void runComparison();
  }
  function goToDemoStep(step: number | null) {
    setDemoStep(step);
    if (step !== null) applyScene(DEMO_STEPS[step].scene);
  }

  // The assistant's tools always see the current world.
  const world: AgentWorld = {
    ds,
    analysis: view,
    opts: { demandMultiplier: mult, overrides },
    setOverrides: (o) => {
      setOverrides(o);
      addLog("ai", `Assistant applied what-if: ${JSON.stringify(o)}`);
    },
    requestApproval: (t) => setPendingAI(t),
  };
  const worldRef = useLatest(world);

  const ctx: DashCtx = {
    ds,
    a,
    view,
    st,
    F,
    M,
    transfers,
    procurement,
    runs,
    inTransit,
    priorities,
    highlightRun,
    setHighlightRun,
    select: (f, m) => setSelected({ f, m }),
    approve: (t) => approve(t),
    reject,
    approveRun,
    placeOrder,
  };

  return (
    <LangContext.Provider value={prefs.lang}>
      <div className="min-h-screen pb-24">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-white"
        >
          Skip to main content
        </a>
        {prefs.welcome && <Welcome critical={a.summary.criticalCount} transfers={transfers.length} onStart={prefs.dismissWelcome} />}
        <Header
          ds={ds}
          prefs={prefs}
          cloud={cloud}
          sync={sync}
          isPharmacist={isPharmacist}
          facilityView={facilityView}
          onFacilityView={(id) => {
            setFacilityView(id);
            setTab("overview");
          }}
          smsUnread={alerts.unread}
          undoLabel={undo.last?.label ?? null}
          whatIfLabel={whatIfLabel}
          onToggleAssistant={() => {
            setAssistantOpen((o) => !o);
            setAssistantPrompt(null);
          }}
          onScan={() => setScanOpen(true)}
          onToggleSms={() => {
            setSmsOpen((o) => !o);
            alerts.markRead();
          }}
          onUndo={undoLast}
          onClearWhatIf={() => {
            setMult(1);
            setOverrides({});
          }}
          onImport={() => setImportOpen(true)}
          onTeam={() => setTeamOpen(true)}
        />
        {cloud && sync.state === "loading" && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-white text-sm text-slate-500">
            {prefs.tr("Loading the live network…", "लाइव नेटवर्क लोड हो रहा है…")}
          </div>
        )}

        {!isPharmacist && (
          <DemoControls
            mult={mult}
            onMult={setMult}
            onAdvance={advance}
            onToggleGuidedDemo={() => goToDemoStep(demoStep === null ? 0 : null)}
            onReset={reset}
            live={!!cloud}
          />
        )}

        <main id="main" tabIndex={-1} className="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:px-6">
          {facilityView ? (
            <FacilityView
              ds={ds}
              a={view}
              facilityId={facilityView}
              onOpen={(m) => setSelected({ f: facilityView, m })}
              onApprove={(t) => approve(t)}
              onOrder={(p) => placeOrder(p.facilityId, p.medicineId, p.quantity)}
              onScan={() => setScanOpen(true)}
              onAsk={() => {
                setAssistantOpen(true);
                setAssistantPrompt(null);
              }}
            />
          ) : prefs.focus ? (
            <FocusView ctx={ctx} onExit={() => prefs.setFocus(false)} />
          ) : (
            <>
              <KpiStrip summary={a.summary} prevented={prevented} />
              <TabBar
                tab={tab}
                onTab={setTab}
                counts={{
                  transfers: transfers.length,
                  orders: procurement.length,
                  expiring: a.status.filter((s) => s.expiringUnits > 0).length,
                }}
              />
              {tab === "overview" && <OverviewTab ctx={ctx} />}
              {tab === "transfers" && <TransfersTab ctx={ctx} />}
              {tab === "procurement" && <ProcurementTab ctx={ctx} />}
              {tab === "expiry" && <ExpiryTab ctx={ctx} />}
              {REPORT_TABS.includes(tab) && (
                <ReportsTab
                  tab={tab}
                  onTab={setTab}
                  ds={ds}
                  a={a}
                  impact={impact}
                  impactProgress={impactProgress}
                  onRunImpact={runComparison}
                  audit={cloud ? sync.audit : null}
                  log={log}
                />
              )}
            </>
          )}
        </main>

        {selected && (
          <MedicineDrawer
            onClose={() => {
              setSelected(null);
              setAutoExplain(false);
            }}
            ds={ds}
            whatIf={whatIfLabel}
            autoExplain={autoExplain}
            status={st[`${selected.f}:${selected.m}`]}
            allStatus={a.status}
            forecast={a.forecasts[`${selected.f}:${selected.m}`]}
            transfers={transfers.filter(
              (t) => t.medicineId === selected.m && (t.toFacilityId === selected.f || t.fromFacilityId === selected.f),
            )}
            purchase={procurement.find((p) => p.facilityId === selected.f && p.medicineId === selected.m) ?? null}
            outbreak={a.outbreaks.find((o) => o.medicineId === selected.m && o.facilityIds.includes(selected.f))?.message ?? null}
            onApprove={approve}
          />
        )}
        {assistantOpen && (
          <Assistant getWorld={() => worldRef.current} onClose={() => setAssistantOpen(false)} initialPrompt={assistantPrompt} />
        )}
        {scanOpen && (
          <ScanCard
            ds={ds}
            onClose={() => setScanOpen(false)}
            onApply={(f, rows) => {
              checkpoint(`scan ${F[f].name.split(" ")[0]}`);
              setDs((d) => applyStockCount(d, f, rows));
              addLog("scan", `Stock card scanned for ${F[f].name}: ${rows.length} medicines updated`);
            }}
          />
        )}
        {pendingAI && (
          <AssistantApproval
            transfer={pendingAI}
            F={F}
            M={M}
            onApprove={() => {
              approve(pendingAI);
              addLog("ai", `Approved ${pendingAI.id} after the assistant's request`);
              setPendingAI(null);
            }}
            onDecline={() => {
              addLog("ai", `Declined the assistant's request to approve ${pendingAI.id}`);
              setPendingAI(null);
            }}
          />
        )}
        {teamOpen && cloud && (
          <TeamPanel me={cloud.profile} online={sync.online} facilities={ds.facilities} onClose={() => setTeamOpen(false)} />
        )}
        {importOpen && (
          <ImportCsv
            ds={ds}
            onClose={() => setImportOpen(false)}
            onApply={(byFacility, summary) => {
              checkpoint("CSV import");
              setDs((d) => Object.entries(byFacility).reduce((acc, [f, rows]) => applyStockCount(acc, f, rows), d));
              addLog("import", `Imported stock count ${summary}`);
            }}
          />
        )}
        {smsOpen && <SmsPhone messages={alerts.items} me={cloud?.profile} onClose={() => setSmsOpen(false)} />}
        {demoStep !== null && <GuidedDemo step={demoStep} onStep={goToDemoStep} />}
      </div>
    </LangContext.Provider>
  );
}
