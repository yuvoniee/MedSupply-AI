import { readFileSync, writeFileSync } from "node:fs";
import { analyse } from "../lib/engine.ts";
import type { Dataset } from "../lib/types.ts";

const mult = Number(process.argv[2] ?? 1);
const ds: Dataset = JSON.parse(readFileSync(new URL("../data/dataset.json", import.meta.url), "utf8"));
const a = analyse(ds, { demandMultiplier: mult });
const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f.name]));
const M = Object.fromEntries(ds.medicines.map((m) => [m.id, m.name]));

console.log(`\n=== Network analysis for ${a.today}${mult !== 1 ? ` (demand ×${mult})` : ""} ===`);
console.log(a.summary);

console.log("\n-- Critical / high stock-out risks --");
console.table(a.status.filter((s) => s.risk === "critical" || s.risk === "high")
  .sort((x, y) => x.daysOfStock - y.daysOfStock)
  .map((s) => ({ facility: F[s.facilityId], medicine: M[s.medicineId], onHand: s.onHand, perDay: s.avgDaily, daysLeft: s.daysOfStock, risk: s.risk })));

console.log("\n-- Expiry risk (units projected to expire unused) --");
console.table(a.status.filter((s) => s.expiringUnits > 0).sort((x, y) => y.expiringValue - x.expiringValue).slice(0, 10)
  .map((s) => ({ facility: F[s.facilityId], medicine: M[s.medicineId], expiring: s.expiringUnits, value: s.expiringValue, nextExpiry: s.nextExpiry })));

console.log("\n-- Transfer proposals --");
console.table(a.transfers.map((t) => ({ id: t.id, medicine: M[t.medicineId], from: F[t.fromFacilityId], to: F[t.toFacilityId], qty: t.quantity, km: t.distanceKm, daysLeft: `${t.daysOfStockBefore} → ${t.daysOfStockAfter}`, wasteAvoided: t.wasteAvoidedUnits })));

console.log("\n-- Purchase recommendations (top 12) --");
console.table(a.procurement.slice(0, 12).map((p) => ({ facility: F[p.facilityId], medicine: M[p.medicineId], qty: p.quantity, orderBy: p.orderBy, urgency: p.urgency, cost: p.cost })));

writeFileSync(new URL("../data/analysis.json", import.meta.url), JSON.stringify(a));
