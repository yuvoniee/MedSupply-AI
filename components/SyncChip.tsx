"use client";
import type { CloudSync } from "@/lib/cloud/useCloudSync.ts";
import { useTr } from "@/lib/i18n.tsx";

const CHIP = {
  synced: "bg-emerald-50 text-emerald-700",
  busy: "bg-blue-50 text-blue-700",
  offline: "bg-red-50 text-red-700",
};
const DOT = {
  synced: "bg-emerald-500",
  busy: "animate-pulse bg-blue-500",
  offline: "bg-red-500",
};

/** Live / saving / offline indicator for the shared database connection. */
export default function SyncChip({ sync }: { sync: CloudSync }) {
  const tr = useTr();
  const tone = sync.state === "synced" ? "synced" : sync.state === "saving" || sync.state === "loading" ? "busy" : "offline";

  const label =
    {
      synced: tr("Live", "लाइव"),
      saving: tr("Saving…", "सेव हो रहा है…"),
      loading: tr("Loading…", "लोड हो रहा है…"),
    }[sync.state as string] ?? (sync.pending ? tr("Offline · 1 change waiting", "ऑफ़लाइन · 1 बदलाव बाकी") : tr("Offline", "ऑफ़लाइन"));

  const title =
    sync.state === "synced"
      ? "All changes saved to the shared database"
      : sync.pending
        ? `Saved on this device at ${new Date(sync.pending.at).toLocaleTimeString()}; it will be sent when the connection returns`
        : sync.state;

  return (
    <span title={title} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${CHIP[tone]}`}>
      <span className={`h-2 w-2 rounded-full ${DOT[tone]}`} />
      {label}
    </span>
  );
}
