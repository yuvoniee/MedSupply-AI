"use client";
import dynamic from "next/dynamic";
import type { ImpactResult } from "@/components/ImpactPanel.tsx";
import { Table } from "@/components/ui.tsx";
import type { Tab, LogEntry } from "@/lib/dashboardState.ts";
import type { Analysis } from "@/lib/engine.ts";
import { useTr } from "@/lib/i18n.tsx";
import type { Dataset } from "@/lib/types.ts";
import type { AuditEntry } from "@/lib/cloud/useCloudSync.ts";

const AccuracyPanel = dynamic(() => import("@/components/AccuracyPanel.tsx"), { ssr: false });
const ImpactPanel = dynamic(() => import("@/components/ImpactPanel.tsx"), { ssr: false });

interface Props {
  tab: Tab;
  onTab: (tab: Tab) => void;
  ds: Dataset;
  a: Analysis;
  impact: ImpactResult | null;
  impactProgress: number | null;
  onRunImpact: () => void;
  /** shared audit log in live mode; null in demo mode, which shows the local decision log */
  audit: AuditEntry[] | null;
  log: LogEntry[];
}

const whenFormat = { dateStyle: "short", timeStyle: "short" } as const;

/** Reports: measured impact, forecast accuracy, and the decision or audit log. */
export default function ReportsTab({ tab, onTab, ds, a, impact, impactProgress, onRunImpact, audit, log }: Props) {
  const tr = useTr();
  const sections = [
    ["impact", tr("Impact", "प्रभाव")],
    ["accuracy", tr("Forecast accuracy", "अनुमान की सटीकता")],
    ["log", audit ? tr("Audit log", "ऑडिट लॉग") : tr("Decision log", "निर्णय लॉग")],
  ] as const;

  return (
    <>
      <div className="flex w-fit gap-1 rounded-xl bg-slate-100 p-1 text-sm">
        {sections.map(([id, label]) => (
          <button
            key={id}
            onClick={() => onTab(id)}
            className={`rounded-lg px-3 py-1 font-medium ${tab === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "impact" && <ImpactPanel result={impact} progress={impactProgress} onRun={onRunImpact} />}
      {tab === "accuracy" && <AccuracyPanel ds={ds} a={a} />}
      {tab === "log" && audit && (
        <Table
          empty="No changes recorded yet."
          head={["When", "Who", "Change"]}
          rows={audit.map((e) => [
            <span key="d" className="whitespace-nowrap tabular text-slate-500">
              {new Date(e.at).toLocaleString("en-IN", whenFormat)}
            </span>,
            <span key="w" className="whitespace-nowrap">
              {e.actor ?? "system"}
            </span>,
            <span key="t">
              <span className="mr-1.5 rounded bg-slate-100 px-1.5 text-xs text-slate-600">{e.kind}</span>
              {e.message}
            </span>,
          ])}
        />
      )}
      {tab === "log" && !audit && (
        <Table
          empty="No decisions yet. Approve a transfer or place an order."
          head={["Sim date", "Decision"]}
          rows={log.map((l) => [
            <span key="d" className="tabular text-slate-500">
              {l.at}
            </span>,
            <span key="t">
              {l.kind === "ai" ? "✦ " : ""}
              {l.text}
            </span>,
          ])}
        />
      )}
    </>
  );
}
