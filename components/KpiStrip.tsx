"use client";
import type { Analysis } from "@/lib/engine.ts";
import type { Prevented } from "@/lib/dashboardState.ts";
import { useTr } from "@/lib/i18n.tsx";
import { Kpi, money } from "@/components/ui.tsx";

/** The six headline numbers above the tabs. */
export default function KpiStrip({ summary, prevented }: { summary: Analysis["summary"]; prevented: Prevented }) {
  const tr = useTr();
  const accuracy = Math.round((1 - summary.forecastWape) * 100);
  const naive = Math.round((1 - summary.baselineWape) * 100);

  return (
    <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
      <Kpi label={tr("Critical (≤7 days)", "गंभीर (≤7 दिन)")} value={summary.criticalCount} tone={summary.criticalCount ? "red" : "green"} />
      <Kpi
        label={tr("High risk (inside lead time)", "उच्च जोखिम (लीड टाइम के भीतर)")}
        value={summary.highCount}
        tone={summary.highCount ? "orange" : "green"}
      />
      <Kpi
        label={tr("Stock expiring unused", "बेकार एक्सपायर होने वाला स्टॉक")}
        value={money(summary.valueAtRiskOfExpiry)}
        sub={`${summary.unitsAtRiskOfExpiry.toLocaleString()} ${tr("units", "यूनिट")}`}
        tone="amber"
      />
      <Kpi
        label={tr("Forecast accuracy", "अनुमान की सटीकता")}
        value={`${accuracy}%`}
        sub={`${tr("naive", "सामान्य")}: ${naive}%`}
        tone="blue"
      />
      <Kpi
        label={tr("Stock-outs prevented", "रोकी गई कमी")}
        value={prevented.stockouts}
        sub={tr("by approved transfers", "स्वीकृत ट्रांसफ़र से")}
        tone="green"
      />
      <Kpi
        label={tr("Waste avoided", "बचाई गई बर्बादी")}
        value={money(prevented.wasteValue)}
        sub={`${prevented.wasteUnits} ${tr("units", "यूनिट")}`}
        tone="green"
      />
    </section>
  );
}
