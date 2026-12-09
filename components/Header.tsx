"use client";
import { Bell, HeartPulse, Moon, ScanLine, Sparkles, Sun, Target } from "lucide-react";
import type { CloudUser } from "@/components/AuthGate.tsx";
import OverflowMenu from "@/components/OverflowMenu.tsx";
import SyncChip from "@/components/SyncChip.tsx";
import type { CloudSync } from "@/lib/cloud/useCloudSync.ts";
import { useTr } from "@/lib/i18n.tsx";
import type { Dataset } from "@/lib/types.ts";
import type { Preferences } from "@/lib/usePreferences.ts";

const OUTLINE_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50";
const ICON_BUTTON =
  "grid h-9 w-9 place-items-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900";

interface Props {
  ds: Dataset;
  prefs: Preferences;
  cloud: CloudUser | null;
  sync: CloudSync;
  isPharmacist: boolean;
  /** "" = the district manager's network view */
  facilityView: string;
  onFacilityView: (facilityId: string) => void;
  smsUnread: number;
  /** label of the action Undo would revert, if any */
  undoLabel: string | null;
  whatIfLabel: string;
  onToggleAssistant: () => void;
  onScan: () => void;
  onToggleSms: () => void;
  onUndo: () => void;
  onClearWhatIf: () => void;
  onImport: () => void;
  onTeam: () => void;
}

/** Sticky top bar: who and when, the main actions, and any scenario or sync notices. */
export default function Header(p: Props) {
  const tr = useTr();
  const { ds, prefs, sync } = p;

  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-sm">
            <HeartPulse size={22} strokeWidth={2.2} />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">MedSupply AI</h1>
            <p className="text-xs text-slate-500">
              {ds.facilities.length} {tr("facilities", "सुविधाएँ")} · {tr("today", "आज")}{" "}
              <span className="font-medium tabular text-slate-700">{ds.today}</span>
            </p>
          </div>
        </div>

        <select
          value={p.facilityView}
          disabled={p.isPharmacist}
          onChange={(e) => p.onFacilityView(e.target.value)}
          aria-label="View as"
          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium"
        >
          {!p.isPharmacist && <option value="">{tr("Network view · district manager", "नेटवर्क दृश्य · ज़िला प्रबंधक")}</option>}
          {ds.facilities.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} · {tr("pharmacist", "फ़ार्मासिस्ट")}
            </option>
          ))}
        </select>

        <div className="ml-auto flex w-full items-center gap-2 overflow-x-auto pb-1 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0 [&>*]:shrink-0">
          {!p.facilityView && (
            <button
              onClick={() => prefs.setFocus(!prefs.focus)}
              aria-pressed={prefs.focus}
              title="Focus: only what needs a decision today"
              className={`${OUTLINE_BUTTON} ${prefs.focus ? "!border-blue-600 !bg-blue-50 !text-blue-800" : ""}`}
            >
              <Target size={16} /> {tr("Focus", "फ़ोकस")}
            </button>
          )}
          <button
            onClick={p.onToggleAssistant}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-blue-700"
          >
            <Sparkles size={16} /> {tr("Ask AI", "AI से पूछें")}
          </button>
          <button onClick={p.onScan} className={OUTLINE_BUTTON}>
            <ScanLine size={16} /> {tr("Scan stock card", "स्टॉक कार्ड स्कैन")}
          </button>
          <button onClick={p.onToggleSms} className={`relative ${OUTLINE_BUTTON}`}>
            <Bell size={16} /> {tr("Alerts", "अलर्ट")}
            {p.smsUnread > 0 && (
              <span className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">
                {p.smsUnread}
              </span>
            )}
          </button>
          {p.undoLabel && (
            <button
              onClick={p.onUndo}
              title={`Undo: ${p.undoLabel}`}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              ↶ Undo
            </button>
          )}
          {p.cloud && <SyncChip sync={sync} />}
          <button
            onClick={prefs.toggleTheme}
            title={prefs.dark ? "Switch to light mode" : "Switch to dark mode"}
            aria-label="Toggle dark mode"
            className={ICON_BUTTON}
          >
            {prefs.dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <OverflowMenu
            ds={ds}
            prefs={prefs}
            cloud={p.cloud}
            sync={sync}
            isPharmacist={p.isPharmacist}
            onImport={p.onImport}
            onTeam={p.onTeam}
          />
        </div>
      </div>

      {p.whatIfLabel && (
        <div role="status" className="border-t border-red-100 bg-red-50 px-6 py-1.5 text-center text-xs text-red-700">
          What-if scenario active: {p.whatIfLabel}{" "}
          <button onClick={p.onClearWhatIf} className="-my-1 ml-1 px-2 py-2 underline">
            clear
          </button>
        </div>
      )}
      {sync.notice && (
        <div role="alert" className="border-t border-amber-200 bg-amber-50 px-6 py-1.5 text-center text-xs text-amber-900">
          {sync.notice}{" "}
          <button onClick={sync.clearNotice} className="-my-1 ml-1 px-2 py-2 underline">
            dismiss
          </button>
        </div>
      )}
    </header>
  );
}
