/** Checks the Dataset ⇄ database mapping and the commit diff without a database. Run: npm run test:sync */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { Dataset } from "../lib/types.ts";
import { batchRow, buildHistory, diff, rebase, toBatch, usageRows } from "../lib/cloud/mapping.ts";
import { applyTransfer, simulateDays } from "../lib/actions.ts";
import { analyse } from "../lib/engine.ts";

const ds = JSON.parse(readFileSync(new URL("../data/dataset.json", import.meta.url), "utf8")) as Dataset;

// 1. usage rows rebuild exactly the same history
const rows = usageRows(ds);
assert.equal(rows.length, ds.facilities.length * ds.medicines.length * ds.historyDays);
assert.deepEqual(buildHistory(ds.facilities, ds.medicines, ds.today, ds.historyDays, rows), ds.history);
// 2. batches survive the round trip
assert.deepEqual(
  ds.batches.map((b) => toBatch(batchRow(b))),
  ds.batches,
);
// 3. no change → empty diff
assert.equal(diff(ds, ds).empty, true);
// 4. a transfer changes batches only, never history or the clock
const t = analyse(ds).transfers[0];
const d1 = diff(ds, applyTransfer(ds, t));
assert.ok(d1.upserts.length > 0 && !d1.usage.length && d1.today === null);
// 5. simulating 3 days sends exactly 3 new days of usage, and applying them reproduces the history
const sim = simulateDays(ds, 3).ds;
const d2 = diff(ds, sim);
assert.equal(d2.usage.length, ds.facilities.length * ds.medicines.length * 3);
assert.equal(d2.today, sim.today);
const merged = [...rows, ...d2.usage.map((u) => ({ facility_id: u.f, medicine_id: u.m, day: u.day, units: u.units }))];
assert.deepEqual(buildHistory(ds.facilities, ds.medicines, sim.today, sim.historyDays, merged), sim.history);
// 6. undoing the simulation deletes those days again
assert.equal(diff(sim, ds).usageDeleteFrom, ds.today);
console.log("sync mapping: all 6 checks passed");

// 7. offline merge: my change and someone else's change to different batches both survive
{
  const [x, y] = ds.batches;
  const mine = { ...ds, batches: ds.batches.map((b) => (b.batchId === x.batchId ? { ...b, quantity: 1 } : b)) };
  const theirs = { ...ds, batches: ds.batches.map((b) => (b.batchId === y.batchId ? { ...b, quantity: 2 } : b)) };
  const merged = rebase(ds, mine, theirs)!;
  assert.ok(merged, "non-overlapping changes merge");
  assert.equal(merged.batches.find((b) => b.batchId === x.batchId)!.quantity, 1);
  assert.equal(merged.batches.find((b) => b.batchId === y.batchId)!.quantity, 2);
  assert.equal(merged.batches.length, ds.batches.length);
  // 8. both changed the same batch → conflict, never a silent overwrite
  const clash = { ...ds, batches: ds.batches.map((b) => (b.batchId === x.batchId ? { ...b, quantity: 7 } : b)) };
  assert.equal(rebase(ds, mine, clash), null);
  // 9. an offline transfer (new in-transit batch + reduced donor) merges onto newer data
  const t = analyse(ds).transfers[0];
  const m2 = rebase(ds, applyTransfer(ds, t), theirs)!;
  assert.ok(m2 && m2.batches.some((b) => b.source === `transfer ${t.id}`), "offline transfer merges");
  // 10. clock changes are never merged blindly
  assert.equal(rebase(ds, simulateDays(ds, 1).ds, theirs), null);
}
console.log("offline merge: all 4 checks passed");
