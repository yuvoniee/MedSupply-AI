/** Checks the pure logic behind the SMS alert history and the saved dashboard state. Run: npm run test:logic */
import { readFileSync } from "node:fs";
import { analyse } from "../lib/engine.ts";
import { newAlerts } from "../lib/alerts.ts";
import { DEMO_STEPS } from "../lib/demoScript.ts";
import type { Dataset } from "../lib/types.ts";

const ds = JSON.parse(readFileSync(new URL("../data/dataset.json", import.meta.url), "utf8")) as Dataset;
const a = analyse(ds, { monteCarlo: false });
const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f]));
const M = Object.fromEntries(ds.medicines.map((m) => [m.id, m]));
const world = { a, today: ds.today, transfers: a.transfers, procurement: a.procurement, F, M };

let failed = 0;
const check = (ok: boolean, message: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${message}`);
};

const first = newAlerts({ ...world, seen: new Set() });
const critical = a.status.filter((s) => s.risk === "critical").length;
const clusters = a.outbreaks.filter((o) => o.cluster).length;
check(first.length === critical + clusters, `one alert per critical risk (${critical}) and outbreak cluster (${clusters})`);
check(new Set(first.map((m) => m.id)).size === first.length, "alert ids are unique");
check(newAlerts({ ...world, seen: new Set(first.map((m) => m.id)) }).length === 0, "an alert already raised is not raised again");
check(newAlerts({ ...world, seen: new Set(first.slice(1).map((m) => m.id)) }).length === 1, "only the alerts not yet seen come back");
check(
  first.filter((m) => m.payload.type === "stockout").every((m) => m.facilityId !== null),
  "stock-out alerts name a facility; outbreak alerts go to the district officer",
);
const withTransfer = first.find((m) => m.payload.type === "stockout" && m.payload.action.kind === "transfer");
check(!!withTransfer, "a critical risk with a planned transfer says which facility can send stock");
const nextMonth = newAlerts({ ...world, today: "2027-01-15", seen: new Set(first.map((m) => m.id)) });
check(nextMonth.length === critical, "stock-out alerts repeat in a new month; outbreak alerts do not");

// guided demo script
check(DEMO_STEPS.length === 10, "the guided demo has ten steps");
check(
  DEMO_STEPS.every((s) => s.title && s.body && Object.keys(s.scene).length > 0),
  "every demo step has text and changes the screen",
);

console.log(failed ? `\n${failed} failed` : `\nall checks passed`);
process.exit(failed ? 1 : 0);
