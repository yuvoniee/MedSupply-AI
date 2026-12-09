import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { analyse, type Analysis } from "./engine.ts";
import { planDeliveryRuns } from "./routes.ts";
import type { Dataset, TransferProposal } from "./types.ts";

export const transferKey = (t: TransferProposal) => `${t.medicineId}:${t.fromFacilityId}>${t.toFacilityId}`;

/** Everything the screens need, derived from the stock data and the what-if settings. */
export function useAnalysis(ds: Dataset, mult: number, overrides: Record<string, number>, rejected: string[]) {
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

  return { a, F, M, st, transfers, runs, view, procurement, inTransit, priorities, whatIfLabel, detailed };
}
