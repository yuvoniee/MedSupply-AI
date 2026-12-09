import type { Dataset, DeliveryRun, TransferProposal } from "./types.ts";
import { haversineKm, round } from "./util.ts";

export const VAN_CRATES = 40;
export const COLD_VAN_CRATES = 8; // insulated boxes in a refrigerated van

/**
 * Group approved-or-proposed transfers into delivery runs: one vehicle leaves
 * a donor, visits receivers in nearest-neighbour order and returns.
 * Cold-chain items travel separately in a refrigerated van with less space.
 */
export function planDeliveryRuns(ds: Dataset, transfers: TransferProposal[]): DeliveryRun[] {
  const fac = Object.fromEntries(ds.facilities.map((f) => [f.id, f]));
  const groups = new Map<string, TransferProposal[]>();
  for (const t of transfers) {
    const k = `${t.fromFacilityId}|${t.coldChain ? "cold-van" : "van"}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const runs: DeliveryRun[] = [];
  let seq = 1;
  for (const [k, ts] of groups) {
    const [from, vehicle] = k.split("|") as [string, DeliveryRun["vehicle"]];
    const capacity = vehicle === "cold-van" ? COLD_VAN_CRATES : VAN_CRATES;
    let pending = [...ts];
    while (pending.length) {
      const run: DeliveryRun = {
        id: `R${String(seq++).padStart(2, "0")}`,
        vehicle,
        fromFacilityId: from,
        stops: [],
        crates: 0,
        capacity,
        km: 0,
      };
      let here = fac[from];
      while (pending.length) {
        // nearest remaining destination whose load still fits (a single oversize transfer gets its own run)
        const fits = pending.filter((t) => run.crates + t.crates <= capacity || run.crates === 0);
        if (!fits.length) break;
        const next = fits.reduce(
          (best, t) => {
            const d = haversineKm(here.lat, here.lng, fac[t.toFacilityId].lat, fac[t.toFacilityId].lng);
            return d < best.d ? { t, d } : best;
          },
          { t: fits[0], d: Infinity },
        ).t;
        const sameStop = pending.filter((t) => t.toFacilityId === next.toFacilityId && (run.crates + t.crates <= capacity || t === next));
        let stop = run.stops.find((s) => s.facilityId === next.toFacilityId);
        if (!stop) {
          run.km += haversineKm(here.lat, here.lng, fac[next.toFacilityId].lat, fac[next.toFacilityId].lng);
          stop = { facilityId: next.toFacilityId, transferIds: [] };
          run.stops.push(stop);
          here = fac[next.toFacilityId];
        }
        for (const t of sameStop) {
          if (run.crates + t.crates > capacity && run.crates > 0) continue;
          stop.transferIds.push(t.id);
          run.crates += t.crates;
          pending = pending.filter((p) => p !== t);
        }
      }
      run.km = round(run.km + haversineKm(here.lat, here.lng, fac[from].lat, fac[from].lng));
      runs.push(run);
    }
  }
  return runs;
}
