"use client";
import type { Analysis } from "@/lib/engine.ts";
import type { Dataset, Risk } from "@/lib/types.ts";

const RISK_FILL: Record<Risk, string> = { critical: "#dc2626", high: "#fb923c", medium: "#fbbf24", low: "#10b981" };
const ORDER: Risk[] = ["critical", "high", "medium", "low"];

export default function NetworkMap({
  ds,
  a,
  onSelectFacility,
  highlightRun,
}: {
  ds: Dataset;
  a: Analysis;
  onSelectFacility?: (id: string) => void;
  highlightRun?: string | null;
}) {
  const W = 420,
    H = 300,
    pad = 46;
  const lats = ds.facilities.map((f) => f.lat),
    lngs = ds.facilities.map((f) => f.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const xy = (id: string) => {
    const f = ds.facilities.find((x) => x.id === id)!;
    return {
      x: pad + ((f.lng - minLng) / (maxLng - minLng)) * (W - 2 * pad),
      y: pad + ((maxLat - f.lat) / (maxLat - minLat)) * (H - 2 * pad),
    };
  };
  const worst = (id: string) => {
    const rs = a.status.filter((s) => s.facilityId === id && !s.notStocked).map((s) => s.risk);
    return ORDER.find((r) => rs.includes(r)) ?? "low";
  };
  const outbreakAt = new Set(a.outbreaks.filter((o) => o.cluster).flatMap((o) => o.facilityIds));
  const kmPerPx = (111 * (maxLat - minLat)) / (H - 2 * pad);

  // screen readers get a sentence per facility instead of a picture
  const summary = ds.facilities
    .map((f) => `${f.name}: worst risk ${worst(f.id)}${outbreakAt.has(f.id) ? ", possible outbreak" : ""}`)
    .join(". ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      role="img"
      aria-label={`Map of ${ds.facilities.length} facilities. ${summary}.`}
    >
      <defs>
        <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M28 0H0V28" fill="none" stroke="var(--color-slate-200)" strokeWidth="0.6" />
        </pattern>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#475569" />
        </marker>
        <marker id="arrowc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#0284c7" />
        </marker>
      </defs>
      <rect width={W} height={H} fill="url(#grid)" rx="12" />
      {a.runs.map((r) => {
        const pts = [r.fromFacilityId, ...r.stops.map((s) => s.facilityId)].map(xy);
        const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
        const cold = r.vehicle === "cold-van";
        const dim = highlightRun && highlightRun !== r.id;
        return (
          <path
            key={r.id}
            d={d}
            fill="none"
            stroke={cold ? "#0284c7" : "#475569"}
            strokeWidth={highlightRun === r.id ? 3.5 : 2.2}
            strokeDasharray="7 5"
            markerEnd={`url(#${cold ? "arrowc" : "arrow"})`}
            opacity={dim ? 0.15 : 0.9}
            className="route-flow"
          >
            <title>{`${r.id}: ${cold ? "refrigerated van" : "van"}, ${r.crates}/${r.capacity} crates, ${r.km} km round trip`}</title>
          </path>
        );
      })}
      {ds.facilities.map((f) => {
        const { x, y } = xy(f.id);
        const risk = worst(f.id);
        const r = f.type === "Hospital" ? 13 : 10;
        return (
          <g key={f.id} className="cursor-pointer" onClick={() => onSelectFacility?.(f.id)}>
            {outbreakAt.has(f.id) && (
              <circle cx={x} cy={y} r={r + 6} fill="none" stroke="#dc2626" strokeWidth="2" className="outbreak-pulse" />
            )}
            <circle cx={x} cy={y} r={r} fill={RISK_FILL[risk]} stroke="white" strokeWidth="2.5" />
            <text x={x} y={y + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="white">
              {f.type === "Hospital" ? "H" : f.type === "Clinic" ? "C" : "HC"}
            </text>
            <text x={x} y={y + r + 13} textAnchor="middle" fontSize="10" fill="var(--color-slate-700)" fontWeight="600">
              {f.name.split(" ").slice(0, 2).join(" ")}
            </text>
            {f.coldStorage ? (
              <text x={x + r - 1} y={y - r + 3} fontSize="10">
                ❄
              </text>
            ) : null}
            <title>{`${f.name}: worst risk ${risk}${f.coldStorage ? ", has pharmacy fridge" : ", no fridge"}`}</title>
          </g>
        );
      })}
      <g transform={`translate(${W - 90} ${H - 16})`}>
        <line x1="0" x2={10 / kmPerPx} y1="0" y2="0" stroke="var(--color-slate-500)" strokeWidth="2" />
        <text x={10 / kmPerPx / 2} y="-4" textAnchor="middle" fontSize="9" fill="var(--color-slate-500)">
          10 km
        </text>
      </g>
    </svg>
  );
}
