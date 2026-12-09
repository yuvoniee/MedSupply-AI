import { readFileSync } from "node:fs";
import { analyse } from "../lib/engine.ts";
import { runImpact } from "../lib/impact.ts";
import type { Dataset } from "../lib/types.ts";

const ds: Dataset = JSON.parse(readFileSync(new URL("../data/dataset.json", import.meta.url), "utf8"));
const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f.name.split(" ")[0]]));
const M = Object.fromEntries(ds.medicines.map((m) => [m.id, m.name.split(" ")[0]]));
let t = performance.now();
const a = analyse(ds, { monteCarlo: true, comparePlanners: true });
console.log(`analyse (MC + compare): ${Math.round(performance.now() - t)} ms`);
console.log({ ...a.summary });
console.log("planner comparison", a.plannerComparison);
console.table(
  a.status
    .filter((s) => s.risk === "critical" || s.risk === "high")
    .map((s) => ({
      f: F[s.facilityId],
      m: M[s.medicineId],
      days: s.daysOfStock,
      p7: s.pStockout7,
      pLead: s.pStockoutLead,
      p10: s.daysP10,
      p90: s.daysP90,
    })),
);
console.table(
  a.transfers.map((x) => ({
    id: x.id,
    m: M[x.medicineId],
    from: F[x.fromFacilityId],
    to: F[x.toFacilityId],
    qty: x.quantity,
    cold: x.coldChain,
    crates: x.crates,
    cover: `${x.daysOfStockBefore}->${x.daysOfStockAfter}`,
    waste: x.wasteAvoidedUnits,
    donorSafe: x.donorSafeProb,
  })),
);
console.log("runs", JSON.stringify(a.runs));
console.log(
  "outbreaks",
  a.outbreaks.map((o) => o.message),
);
t = performance.now();
const days = Number(process.argv[2] ?? 30);
const imp = await runImpact(ds, days, {});
console.log(`impact ${days}d: ${Math.round(performance.now() - t)} ms`);
const strip = <T extends object>(s: T) => ({ ...s, daily: undefined });
console.log("BAU", strip(imp.businessAsUsual));
console.log("AI ", strip(imp.medsupply));
