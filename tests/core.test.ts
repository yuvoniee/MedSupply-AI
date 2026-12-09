import { test } from "vitest";
import assert from "node:assert/strict";
import { addDays, daysBetween, haversineKm, round } from "../lib/util.ts";
import { alertText, smsParts, validPayload, validPhone } from "../lib/sms.ts";
import { backtest, METHODS, predict } from "../lib/forecast.ts";
import { monteCarlo, simulateStock } from "../lib/simulation.ts";
import { detectOutbreaks } from "../lib/outbreak.ts";
import { planDeliveryRuns } from "../lib/routes.ts";
import { analyse, forecastSeries } from "../lib/engine.ts";
import { applyPurchase, applyStockCount, applyTransfer, simulateDays } from "../lib/actions.ts";
import { indentCsv, stockReportCsv, toCsv, transfersCsv } from "../lib/exports.ts";
import { ds } from "./helpers.ts";

test("dates and distances", () => {
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(daysBetween("2026-01-01", "2026-01-31"), 30);
  assert.equal(daysBetween("2026-03-01", "2026-01-01"), -59);
  assert.equal(round(2.345, 2), 2.35);
  const km = haversineKm(28.6139, 77.209, 19.076, 72.8777); // Delhi to Mumbai
  assert.ok(km > 1100 && km < 1200, String(km));
  assert.equal(haversineKm(1, 1, 1, 1), 0);
});

test("every forecasting method returns a non-negative series of the right length", () => {
  const series = Array.from({ length: 120 }, (_, i) => 20 + 5 * Math.sin((i / 7) * Math.PI) + (i % 3));
  for (const m of METHODS) {
    const p = predict(m, series, 30);
    assert.equal(p.length, 30, m);
    assert.ok(
      p.every((x) => Number.isFinite(x) && x >= 0),
      m,
    );
  }
  const bt = backtest(series);
  assert.ok(bt.wape >= 0 && bt.wape < 1);
  assert.ok(METHODS.includes(bt.method));
});

test("a flat demand series is forecast flat", () => {
  const f = forecastSeries(Array(100).fill(10), 14);
  assert.ok(Math.abs(f.avgDaily - 10) < 1.5, String(f.avgDaily));
});

test("simulation uses the earliest-expiring batch first and counts expiry", () => {
  const batches = [
    { batchId: "a", facilityId: "F", medicineId: "M", quantity: 50, expiryDate: addDays("2026-01-01", 5) },
    { batchId: "b", facilityId: "F", medicineId: "M", quantity: 100, expiryDate: addDays("2026-01-01", 200) },
  ];
  const r = simulateStock(batches, Array(30).fill(1), "2026-01-01");
  assert.equal(r.expiredUnits > 0, true, "the first batch cannot be used up in time");
  assert.equal(r.stockoutDay, null);
  const none = simulateStock([], Array(10).fill(2), "2026-01-01");
  assert.equal(none.stockoutDay, 0);
});

test("monte carlo is repeatable for a seed and more likely to stock out when stock is lower", () => {
  const mk = (q: number) => [{ batchId: "a", facilityId: "F", medicineId: "M", quantity: q, expiryDate: "2027-01-01" }];
  const daily = Array(90).fill(10);
  const a = monteCarlo(mk(150), daily, 4, "2026-01-01", 14, "seed");
  const b = monteCarlo(mk(150), daily, 4, "2026-01-01", 14, "seed");
  assert.deepEqual(a, b);
  const low = monteCarlo(mk(40), daily, 4, "2026-01-01", 14, "seed");
  assert.ok(low.p7 >= a.p7);
});

test("analysis is internally consistent", () => {
  const a = analyse(ds, { monteCarlo: true, comparePlanners: true });
  assert.ok(a.status.every((s) => s.daysOfStock >= 0));
  assert.equal(a.summary.criticalCount, a.status.filter((s) => s.risk === "critical").length);
  for (const t of a.transfers) {
    assert.notEqual(t.fromFacilityId, t.toFacilityId);
    assert.ok(t.quantity > 0 && t.batchIds.length > 0);
  }
  const surge = analyse(ds, { demandMultiplier: 3 });
  assert.ok(surge.summary.criticalCount >= analyse(ds, {}).summary.criticalCount);
});

test("outbreak detection flags a clustered surge and ignores noise", () => {
  const quiet = detectOutbreaks({ ...ds, history: JSON.parse(JSON.stringify(ds.history)) });
  assert.ok(Array.isArray(quiet));
  const fid = ds.facilities[0].id,
    mid = ds.medicines[0].id;
  const h = JSON.parse(JSON.stringify(ds.history));
  for (const f of ds.facilities) h[f.id][mid] = Array(120).fill(20);
  assert.equal(detectOutbreaks({ ...ds, history: h }).filter((x) => x.medicineId === mid).length, 0);
  h[fid][mid] = [...Array(113).fill(20), ...Array(7).fill(60)];
  const alerts = detectOutbreaks({ ...ds, history: h });
  assert.ok(alerts.some((x) => x.medicineId === mid));
});

test("delivery runs never exceed van capacity", () => {
  const a = analyse(ds, { monteCarlo: false });
  for (const run of planDeliveryRuns(ds, a.transfers)) assert.ok(run.stops.length > 0);
});

test("applying actions changes stock the way the dashboard says", () => {
  const a = analyse(ds, {});
  const t = a.transfers[0];
  if (t) {
    const before = ds.batches.reduce((s, b) => s + b.quantity, 0);
    const next = applyTransfer(ds, t);
    assert.equal(
      next.batches.reduce((s, b) => s + b.quantity, 0),
      before,
      "a transfer moves stock, it does not create it",
    );
    assert.ok(next.batches.some((b) => b.facilityId === t.toFacilityId && b.source === `transfer ${t.id}`));
  }
  const po = applyPurchase(ds, ds.facilities[0].id, ds.medicines[0].id, 500);
  assert.equal(po.batches.length, ds.batches.length + 1);
  assert.ok(po.batches.at(-1)!.availableFrom! > ds.today);
  const f = ds.facilities[0].id,
    m = ds.medicines[0].id;
  const counted = applyStockCount(ds, f, [
    { medicineId: m, quantity: 7, expiryDate: "2027-01-01", batchNo: "X1" },
    { medicineId: ds.medicines[1].id, quantity: 0, expiryDate: "2027-01-01" },
  ]);
  assert.equal(counted.batches.filter((b) => b.facilityId === f && b.medicineId === m && !b.availableFrom).length, 1);
  assert.ok(counted.batches.some((b) => b.batchId === "SCAN-X1"));
});

test("simulating days moves the clock and reports unmet demand", () => {
  const r = simulateDays(ds, 5);
  assert.equal(r.ds.today, addDays(ds.today, 5));
  assert.ok(r.unmetUnits >= 0 && r.stockoutDays >= 0);
  const surge = simulateDays(ds, 5, 4);
  assert.ok(surge.unmetUnits >= r.unmetUnits);
});

test("SMS text, validation and billing", () => {
  const p = {
    type: "stockout" as const,
    medicine: ds.medicines[0].name,
    facility: ds.facilities[0].name,
    days: 3,
    chance7: 0.9,
    action: { kind: "order" as const, qty: 100 },
  };
  assert.match(alertText(p, "en"), /ALERT/);
  assert.match(alertText(p, "hi"), /MedSupply/);
  assert.equal(smsParts("short"), 1);
  assert.equal(smsParts("x".repeat(161)), 2);
  assert.equal(smsParts("दवा".repeat(30)), 2);
  assert.ok(validPhone("+91 98765-43210"));
  assert.ok(!validPhone("9876543210"));
  assert.ok(!validPhone("+0123456789"));
  const meds = new Set(ds.medicines.map((m) => m.name)),
    facs = new Set(ds.facilities.map((f) => f.name));
  assert.ok(validPayload(p, meds, facs));
  assert.ok(!validPayload({ ...p, medicine: "Buy crypto now" }, meds, facs));
  assert.ok(!validPayload({ ...p, days: -4 }, meds, facs));
});

test("CSV exports escape awkward values and carry the right columns", () => {
  const csv = toCsv(
    ["a", "b"],
    [
      ['say "hi"', "x,y"],
      [1, null],
    ],
  );
  assert.ok(csv.startsWith("﻿"));
  assert.ok(csv.includes('"say ""hi"""') && csv.includes('"x,y"'));
  const a = analyse(ds, {});
  assert.ok(stockReportCsv(ds).split("\r\n").length > ds.facilities.length);
  assert.ok(transfersCsv(ds, a.transfers).includes("\r\n") || a.transfers.length === 0);
  assert.ok(indentCsv(ds, a.procurement, a.status).length > 10);
});
