/** Conversions between the engine's Dataset and the Supabase tables, plus the diff that a commit sends. */
import type { Batch, Dataset, Facility, Medicine } from "../types.ts";
import { addDays, daysBetween } from "../util.ts";

export interface UsageRow {
  facility_id: string;
  medicine_id: string;
  day: string;
  units: number;
}
export interface BatchRow {
  batch_id: string;
  facility_id: string;
  medicine_id: string;
  quantity: number;
  expiry_date: string;
  available_from: string | null;
  source: string | null;
}
export interface MetaRow {
  today: string;
  history_days: number;
  version: number;
}

export const facilityRow = (f: Facility) => ({ id: f.id, name: f.name, type: f.type, lat: f.lat, lng: f.lng, cold_storage: f.coldStorage });
export const medicineRow = (m: Medicine) => ({
  id: m.id,
  name: m.name,
  category: m.category,
  unit_cost: m.unitCost,
  lead_time_days: m.leadTimeDays,
  essential: m.essential,
  cold_chain: m.coldChain,
  units_per_crate: m.unitsPerCrate,
});
export const batchRow = (b: Batch): BatchRow => ({
  batch_id: b.batchId,
  facility_id: b.facilityId,
  medicine_id: b.medicineId,
  quantity: b.quantity,
  expiry_date: b.expiryDate,
  available_from: b.availableFrom ?? null,
  source: b.source ?? null,
});

/** Rows as Postgres returns them. */
interface FacilityDb {
  id: string;
  name: string;
  type: Facility["type"];
  lat: number;
  lng: number;
  cold_storage: boolean;
}
interface MedicineDb {
  id: string;
  name: string;
  category: Medicine["category"];
  unit_cost: number | string;
  lead_time_days: number;
  essential: boolean;
  cold_chain: boolean;
  units_per_crate: number;
}
interface BatchDb {
  batch_id: string;
  facility_id: string;
  medicine_id: string;
  quantity: number;
  expiry_date: string;
  available_from?: string | null;
  source?: string | null;
}

export const toFacility = (r: FacilityDb): Facility => ({
  id: r.id,
  name: r.name,
  type: r.type,
  lat: r.lat,
  lng: r.lng,
  coldStorage: r.cold_storage,
});
export const toMedicine = (r: MedicineDb): Medicine => ({
  id: r.id,
  name: r.name,
  category: r.category,
  unitCost: Number(r.unit_cost),
  leadTimeDays: r.lead_time_days,
  essential: r.essential,
  coldChain: r.cold_chain,
  unitsPerCrate: r.units_per_crate,
});
export const toBatch = (r: BatchDb): Batch => ({
  batchId: r.batch_id,
  facilityId: r.facility_id,
  medicineId: r.medicine_id,
  quantity: r.quantity,
  expiryDate: r.expiry_date,
  ...(r.available_from ? { availableFrom: r.available_from } : {}),
  ...(r.source ? { source: r.source } : {}),
});

/** history[f][m][i] is the day (today − len + i). */
export function usageRows(ds: Dataset, fromDay?: string): UsageRow[] {
  const out: UsageRow[] = [];
  for (const [f, byM] of Object.entries(ds.history))
    for (const [m, series] of Object.entries(byM)) {
      const start = addDays(ds.today, -series.length);
      series.forEach((units, i) => {
        const day = addDays(start, i);
        if (!fromDay || day >= fromDay) out.push({ facility_id: f, medicine_id: m, day, units });
      });
    }
  return out;
}

export function buildHistory(facilities: Facility[], medicines: Medicine[], today: string, historyDays: number, rows: UsageRow[]) {
  const start = addDays(today, -historyDays);
  const h: Dataset["history"] = {};
  for (const f of facilities) {
    h[f.id] = {};
    for (const m of medicines) h[f.id][m.id] = new Array(historyDays).fill(0);
  }
  for (const r of rows) {
    const i = daysBetween(start, r.day);
    if (i >= 0 && i < historyDays && h[r.facility_id]?.[r.medicine_id]) h[r.facility_id][r.medicine_id][i] = r.units;
  }
  return h;
}

const same = (a: Batch, b: Batch) =>
  a.facilityId === b.facilityId &&
  a.medicineId === b.medicineId &&
  a.quantity === b.quantity &&
  a.expiryDate === b.expiryDate &&
  (a.availableFrom ?? null) === (b.availableFrom ?? null) &&
  (a.source ?? null) === (b.source ?? null);

/** What changed between the last synced state and the local one, in commit_change's terms. */
export function diff(base: Dataset, next: Dataset) {
  const old = new Map(base.batches.map((b) => [b.batchId, b]));
  const now = new Map(next.batches.map((b) => [b.batchId, b]));
  const upserts = next.batches.filter((b) => !old.has(b.batchId) || !same(old.get(b.batchId)!, b));
  const deletes = base.batches.filter((b) => !now.has(b.batchId)).map((b) => b.batchId);
  let usage: { f: string; m: string; day: string; units: number }[] = [];
  let usageDeleteFrom: string | null = null;
  if (next.today > base.today)
    usage = usageRows(next, base.today).map((r) => ({ f: r.facility_id, m: r.medicine_id, day: r.day, units: r.units }));
  if (next.today < base.today) usageDeleteFrom = next.today;
  const clock = next.today !== base.today || next.historyDays !== base.historyDays;
  return {
    upserts: upserts.map((b) => ({
      batchId: b.batchId,
      facilityId: b.facilityId,
      medicineId: b.medicineId,
      quantity: b.quantity,
      expiryDate: b.expiryDate,
      availableFrom: b.availableFrom ?? null,
      source: b.source ?? null,
    })),
    deletes,
    usage,
    usageDeleteFrom,
    today: clock ? next.today : null,
    historyDays: clock ? next.historyDays : null,
    empty: !upserts.length && !deletes.length && !clock,
  };
}

/**
 * Re-apply my unsaved stock changes on top of newer server data ("theirs").
 * Only possible when nobody else touched the same batches and my change does
 * not move the clock; otherwise returns null and the caller reports a conflict.
 */
export function rebase(base: Dataset, mine: Dataset, theirs: Dataset): Dataset | null {
  const d = diff(base, mine);
  if (d.empty) return theirs;
  if (d.today !== null || d.usage.length || d.usageDeleteFrom) return null;
  const was = new Map(base.batches.map((b) => [b.batchId, b]));
  const now = new Map(theirs.batches.map((b) => [b.batchId, b]));
  for (const id of [...d.upserts.map((u) => u.batchId), ...d.deletes]) {
    const a = was.get(id),
      b = now.get(id);
    if (!a && !b) continue; // a batch only I created
    if (!a || !b || !same(a, b)) return null; // someone else changed or removed it too
  }
  const touched = new Set([...d.upserts.map((u) => u.batchId), ...d.deletes]);
  const mineById = new Map(mine.batches.map((b) => [b.batchId, b]));
  const batches = [...theirs.batches.filter((b) => !touched.has(b.batchId)), ...d.upserts.map((u) => mineById.get(u.batchId)!)];
  return { ...theirs, batches };
}
