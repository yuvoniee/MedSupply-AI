"use client";
import { useState, type ReactNode } from "react";
import { Check, Contrast, Download, Languages, LogOut, MoreHorizontal, Upload, Users } from "lucide-react";
import type { CloudUser } from "@/components/AuthGate.tsx";
import type { CloudSync } from "@/lib/cloud/useCloudSync.ts";
import { download, stockReportCsv } from "@/lib/exports.ts";
import { useTr } from "@/lib/i18n.tsx";
import type { Dataset } from "@/lib/types.ts";
import type { Preferences } from "@/lib/usePreferences.ts";

const ITEM = "flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50";
const ICON = "text-slate-500";

function Item({
  icon,
  onClick,
  className = "",
  children,
}: {
  icon: ReactNode;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button onClick={onClick} className={`${ITEM} ${className}`}>
      {icon}
      {children}
    </button>
  );
}

interface Props {
  ds: Dataset;
  prefs: Preferences;
  cloud: CloudUser | null;
  sync: CloudSync;
  isPharmacist: boolean;
  onImport: () => void;
  onTeam: () => void;
}

/** The "⋯" menu: import, export, language, contrast, team and sign out. */
export default function OverflowMenu({ ds, prefs, cloud, sync, isPharmacist, onImport, onTeam }: Props) {
  const tr = useTr();
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="More"
        className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900"
      >
        <MoreHorizontal size={18} />
      </button>
      {open && <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />}
      {open && (
        <div
          onClick={() => setOpen(false)}
          className="absolute right-0 top-10 z-30 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-xl"
        >
          {!isPharmacist && (
            <Item icon={<Upload size={16} className={ICON} />} onClick={onImport}>
              {tr("Import CSV", "CSV आयात करें")}
            </Item>
          )}
          <Item icon={<Download size={16} className={ICON} />} onClick={() => download(`stock-report-${ds.today}.csv`, stockReportCsv(ds))}>
            {tr("Download stock report", "स्टॉक रिपोर्ट डाउनलोड")}
          </Item>
          <Item icon={<Languages size={16} className={ICON} />} onClick={prefs.toggleLang}>
            <span className="flex-1">{prefs.lang === "hi" ? "English" : "हिन्दी"}</span>
          </Item>
          <Item icon={<Contrast size={16} className={ICON} />} onClick={prefs.toggleHighContrast}>
            <span className="flex-1">{tr("High contrast", "हाई कॉन्ट्रास्ट")}</span>
            {prefs.highContrast && <Check size={16} className="text-blue-600" />}
          </Item>
          {cloud && !cloud.profile.sandbox && (
            <Item icon={<Users size={16} className={ICON} />} onClick={onTeam}>
              {tr("Team", "टीम")} · {sync.online.length} {tr("online", "ऑनलाइन")}
            </Item>
          )}
          {cloud && (
            <Item icon={<LogOut size={16} className={ICON} />} onClick={cloud.signOut} className="border-t border-slate-100 text-slate-600">
              {tr("Sign out", "साइन आउट")} ({cloud.profile.full_name?.split(" ")[0] ?? cloud.profile.email})
            </Item>
          )}
          {!cloud && isPharmacist && <div className="px-4 py-2 text-slate-400">Nothing here</div>}
        </div>
      )}
    </div>
  );
}
