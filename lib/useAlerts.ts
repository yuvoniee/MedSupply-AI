import { useEffect, useMemo, useRef, useState } from "react";
import { newAlerts, sendAlert } from "@/lib/alerts.ts";
import type { Analysis } from "@/lib/engine.ts";
import type { Sms } from "@/lib/sms.ts";
import type { Facility, Medicine, TransferProposal } from "@/lib/types.ts";

interface AlertInputs {
  a: Analysis;
  today: string;
  transfers: TransferProposal[];
  procurement: Analysis["procurement"];
  F: Record<string, Facility>;
  M: Record<string, Medicine>;
  /** false while the real data is still loading: alerts raised on placeholder data would be wrong */
  ready: boolean;
  /** live mode: also send each alert as a real SMS */
  live: boolean;
}

/**
 * The SMS alert history: raises an alert the first time a medicine turns critical or an
 * outbreak cluster appears, counts unread ones, and (in live mode) sends them for real.
 */
export function useAlerts({ ready, live, ...world }: AlertInputs) {
  const [raised, setRaised] = useState<{ items: Sms[]; unread: number }>({ items: [], unread: 0 });
  const [delivery, setDelivery] = useState<Record<string, string>>({});
  const sent = useRef(new Set<string>());

  // Derived from the analysis, so it is settled while rendering instead of in an effect.
  if (ready) {
    const fresh = newAlerts({ ...world, seen: new Set(raised.items.map((m) => m.id)) });
    if (fresh.length) setRaised({ items: [...fresh, ...raised.items], unread: raised.unread + fresh.length });
  }

  useEffect(() => {
    if (!live) return;
    for (const alert of raised.items) {
      if (sent.current.has(alert.id)) continue;
      sent.current.add(alert.id);
      void sendAlert(alert).then((label) => setDelivery((d) => ({ ...d, [alert.id]: label })));
    }
  }, [live, raised.items]);

  const items = useMemo(() => raised.items.map((m) => (delivery[m.id] ? { ...m, delivery: delivery[m.id] } : m)), [raised.items, delivery]);

  return {
    items,
    unread: raised.unread,
    markRead: () => setRaised((r) => ({ ...r, unread: 0 })),
    reset: () => {
      setRaised({ items: [], unread: 0 });
      setDelivery({});
      sent.current.clear();
    },
  };
}
