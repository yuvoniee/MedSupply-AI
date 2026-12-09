"use client";
import type { Tab } from "@/lib/dashboardState.ts";
import { useTr } from "@/lib/i18n.tsx";

/** The three tabs that live under "Reports". */
export const REPORT_TABS: Tab[] = ["impact", "accuracy", "log"];

interface Props {
  tab: Tab;
  onTab: (tab: Tab) => void;
  counts: { transfers: number; orders: number; expiring: number };
}

/** Main navigation: Risk, Transfers, Orders, Expiry, Reports. */
export default function TabBar({ tab, onTab, counts }: Props) {
  const tr = useTr();
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "overview", label: tr("Risk", "जोखिम") },
    { id: "transfers", label: tr("Transfers", "ट्रांसफ़र"), count: counts.transfers },
    { id: "procurement", label: tr("Orders", "ऑर्डर"), count: counts.orders },
    { id: "expiry", label: tr("Expiry", "एक्सपायरी"), count: counts.expiring },
    { id: "impact", label: tr("Reports", "रिपोर्ट") },
  ];
  const inReports = REPORT_TABS.includes(tab);

  return (
    <nav aria-label="Dashboard sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((t) => {
        const current = tab === t.id || (t.id === "impact" && inReports);
        return (
          <button
            key={t.id}
            onClick={() => onTab(t.id)}
            aria-current={current ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${current ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}
          >
            {t.label}
            {t.count ? <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{t.count}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
