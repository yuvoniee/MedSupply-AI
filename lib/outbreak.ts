import type { Dataset, OutbreakAlert } from "./types.ts";
import { haversineKm } from "./util.ts";

const CLUSTER_KM = 30;

/**
 * Early-warning signal: compares the last 7 days of use with a normal week
 * (the 8 weeks before the last month). A facility is flagged when use is at least 35% above its normal
 * week AND more than 3 standard deviations out (so ordinary noise is ignored).
 * Two or more flagged facilities within 30 km = a possible local outbreak.
 */
export function detectOutbreaks(ds: Dataset): OutbreakAlert[] {
  const flagged = new Map<string, { f: string; growth: number; z: number }[]>();
  for (const f of ds.facilities)
    for (const m of ds.medicines) {
      const s = ds.history[f.id][m.id];
      if (s.length < 91) continue;
      const recent = s.slice(-7).reduce((a, b) => a + b, 0);
      // baseline = the 8 weeks before the last 4, so a rise that has been building for a few weeks is not hidden in its own baseline
      const weeks = Array.from({ length: 8 }, (_, w) => s.slice(-7 * (w + 5), -7 * (w + 4)).reduce((a, b) => a + b, 0));
      const mean = weeks.reduce((a, b) => a + b, 0) / weeks.length;
      const sd = Math.sqrt(weeks.reduce((a, b) => a + (b - mean) ** 2, 0) / (weeks.length - 1)) || 1;
      const growth = recent / (mean || 1e-9) - 1,
        z = (recent - mean) / sd;
      if (mean >= 5 && growth >= 0.35 && z >= 3) flagged.set(m.id, [...(flagged.get(m.id) ?? []), { f: f.id, growth, z }]);
    }
  const fac = Object.fromEntries(ds.facilities.map((f) => [f.id, f]));
  const alerts: OutbreakAlert[] = [];
  for (const [mId, hits] of flagged) {
    const m = ds.medicines.find((x) => x.id === mId)!;
    const near = hits.some((a) =>
      hits.some((b) => a !== b && haversineKm(fac[a.f].lat, fac[a.f].lng, fac[b.f].lat, fac[b.f].lng) <= CLUSTER_KM),
    );
    const growthPct = Math.round((hits.reduce((a, h) => a + h.growth, 0) / hits.length) * 100);
    const names = hits.map((h) => fac[h.f].name).join(" and ");
    alerts.push({
      medicineId: mId,
      facilityIds: hits.map((h) => h.f),
      cluster: near,
      growthPct,
      zScore: Math.round(Math.max(...hits.map((h) => h.z)) * 10) / 10,
      message: near
        ? `${m.name} use is up ${growthPct}% at ${names}, which are close together. This pattern can indicate a local ${m.category === "Antiviral" ? "influenza" : m.category === "Rehydration" ? "diarrhoeal disease" : ""} outbreak. Pre-position stock and alert the district health office.`.replace(
            "local  outbreak",
            "local outbreak",
          )
        : `${m.name} use is up ${growthPct}% at ${names}, well above normal variation. Check for a local cause and review stock.`,
    });
  }
  return alerts.sort((a, b) => Number(b.cluster) - Number(a.cluster) || b.growthPct - a.growthPct);
}
