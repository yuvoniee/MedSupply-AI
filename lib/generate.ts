import type { Batch, ConsumptionHistory, Dataset, Facility, Medicine } from "./types.ts";
import { addDays } from "./util.ts";

/** Deterministic PRNG so the demo data is the same on every run. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FACILITIES: Facility[] = [
  { id: "F1", name: "City General Hospital", type: "Hospital", lat: 12.97, lng: 77.59, coldStorage: true },
  { id: "F2", name: "Northside Medical Centre", type: "Hospital", lat: 13.06, lng: 77.6, coldStorage: true },
  { id: "F3", name: "Lakeview Community Clinic", type: "Clinic", lat: 12.92, lng: 77.67, coldStorage: true },
  { id: "F4", name: "Riverside District Hospital", type: "Hospital", lat: 12.88, lng: 77.52, coldStorage: true },
  { id: "F5", name: "Greenfield Health Centre", type: "Health Centre", lat: 13.02, lng: 77.7, coldStorage: false },
  { id: "F6", name: "Hilltop Rural Clinic", type: "Clinic", lat: 13.15, lng: 77.48, coldStorage: true },
];

export const MEDICINES: Medicine[] = [
  {
    id: "M01",
    name: "Amoxicillin 500mg",
    category: "Antibiotic",
    unitCost: 4,
    leadTimeDays: 7,
    essential: true,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M02",
    name: "Paracetamol 500mg",
    category: "Analgesic",
    unitCost: 1,
    leadTimeDays: 5,
    essential: true,
    coldChain: false,
    unitsPerCrate: 2000,
  },
  {
    id: "M03",
    name: "Insulin Glargine 100IU/ml",
    category: "Antidiabetic",
    unitCost: 38,
    leadTimeDays: 14,
    essential: true,
    coldChain: true,
    unitsPerCrate: 50,
  },
  {
    id: "M04",
    name: "Metformin 500mg",
    category: "Antidiabetic",
    unitCost: 2,
    leadTimeDays: 7,
    essential: true,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M05",
    name: "Oseltamivir 75mg",
    category: "Antiviral",
    unitCost: 22,
    leadTimeDays: 10,
    essential: true,
    coldChain: false,
    unitsPerCrate: 500,
  },
  {
    id: "M06",
    name: "Salbutamol Inhaler",
    category: "Respiratory",
    unitCost: 15,
    leadTimeDays: 10,
    essential: true,
    coldChain: false,
    unitsPerCrate: 100,
  },
  {
    id: "M07",
    name: "Ceftriaxone 1g Inj",
    category: "Antibiotic",
    unitCost: 12,
    leadTimeDays: 12,
    essential: true,
    coldChain: false,
    unitsPerCrate: 200,
  },
  {
    id: "M08",
    name: "ORS Sachet",
    category: "Rehydration",
    unitCost: 1,
    leadTimeDays: 4,
    essential: true,
    coldChain: false,
    unitsPerCrate: 200,
  },
  {
    id: "M09",
    name: "Amlodipine 5mg",
    category: "Cardiovascular",
    unitCost: 2,
    leadTimeDays: 7,
    essential: false,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M10",
    name: "Atorvastatin 20mg",
    category: "Cardiovascular",
    unitCost: 3,
    leadTimeDays: 7,
    essential: false,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M11",
    name: "Oxytocin 10IU Inj",
    category: "Maternal Health",
    unitCost: 9,
    leadTimeDays: 14,
    essential: true,
    coldChain: true,
    unitsPerCrate: 200,
  },
  {
    id: "M12",
    name: "Ibuprofen 400mg",
    category: "Analgesic",
    unitCost: 1,
    leadTimeDays: 5,
    essential: false,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M13",
    name: "Omeprazole 20mg",
    category: "Gastro",
    unitCost: 2,
    leadTimeDays: 6,
    essential: false,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M14",
    name: "Cetirizine 10mg",
    category: "Antihistamine",
    unitCost: 1,
    leadTimeDays: 5,
    essential: false,
    coldChain: false,
    unitsPerCrate: 1000,
  },
  {
    id: "M15",
    name: "Rabies Vaccine",
    category: "Vaccine",
    unitCost: 45,
    leadTimeDays: 21,
    essential: true,
    coldChain: true,
    unitsPerCrate: 50,
  },
];

/** Base daily demand per medicine at a mid-sized hospital. */
const BASE_DEMAND: Record<string, number> = {
  M01: 14,
  M02: 60,
  M03: 4,
  M04: 30,
  M05: 3,
  M06: 5,
  M07: 6,
  M08: 20,
  M09: 18,
  M10: 16,
  M11: 2,
  M12: 25,
  M13: 15,
  M14: 12,
  M15: 1.5,
};
/** Size multiplier per facility. */
const SCALE: Record<string, number> = { F1: 1.3, F2: 1.0, F3: 0.5, F4: 0.9, F5: 0.45, F6: 0.3 };
/** Mon..Sun demand pattern (clinics close-ish on Sunday). */
const WEEKDAY = [1.15, 1.1, 1.05, 1.0, 1.05, 0.85, 0.6];

/**
 * Planted scenarios so the demo always has a story to tell.
 * daysCover = current stock ÷ recent daily demand.
 * expiringShare / expiryInDays: part of the stock that sits in a batch expiring soon.
 * trend: multiplier applied to demand over the last 4 weeks (e.g. a flu wave).
 */
interface Plant {
  daysCover?: number;
  expiringShare?: number;
  expiryInDays?: number;
  trend?: number;
  demandScale?: number;
}
const PLANTS: Record<string, Plant> = {
  // The brief's example: A short on X, B has plenty that will partly expire.
  "F1:M01": { daysCover: 4 },
  "F2:M01": { daysCover: 75, expiringShare: 0.55, expiryInDays: 24 },
  // Insulin: rural clinic about to run out, district hospital overstocked with near-expiry vials.
  "F6:M03": { daysCover: 3, demandScale: 2.5 },
  "F4:M03": { daysCover: 90, expiringShare: 0.5, expiryInDays: 30 },
  // Flu wave: Oseltamivir demand rising fast at two sites.
  "F1:M05": { daysCover: 12, trend: 2.2 },
  "F5:M05": { daysCover: 9, trend: 2.6 },
  "F3:M05": { daysCover: 60, expiringShare: 0.6, expiryInDays: 35 },
  // Oxytocin: critical maternal-health stock-out with no surplus anywhere → must procure.
  "F4:M11": { daysCover: 5 },
  "F2:M11": { daysCover: 14 },
  // Pure wastage case: slow mover, lots expiring, nobody short.
  "F3:M10": { daysCover: 120, expiringShare: 0.7, expiryInDays: 18 },
  // Paediatric diarrhoea season → ORS short at a health centre.
  "F5:M08": { daysCover: 6, trend: 1.6 },
  "F1:M08": { daysCover: 70, expiringShare: 0.4, expiryInDays: 40 },
};

export function generateDataset(today = "2026-12-06", historyDays = 180, seed = 42): Dataset {
  const rand = mulberry32(seed);
  const noise = (sd: number) => {
    // Box–Muller
    const u = Math.max(rand(), 1e-9),
      v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * sd;
  };
  const start = addDays(today, -historyDays);
  const startWeekday = (new Date(start + "T00:00:00Z").getUTCDay() + 6) % 7; // 0 = Monday

  const history: ConsumptionHistory = {};
  const batches: Batch[] = [];
  let batchSeq = 1;

  for (const f of FACILITIES) {
    history[f.id] = {};
    for (const m of MEDICINES) {
      const plant = PLANTS[`${f.id}:${m.id}`] ?? {};
      const stocked = !(m.coldChain && !f.coldStorage);
      const base = (stocked ? 1 : 0) * BASE_DEMAND[m.id] * SCALE[f.id] * (plant.demandScale ?? 1) * (0.85 + rand() * 0.3);
      const drift = (rand() - 0.5) * 0.3; // ±15% gentle drift across 6 months
      const series: number[] = [];
      for (let d = 0; d < historyDays; d++) {
        const progress = d / historyDays;
        let level = base * (1 + drift * progress);
        // mild yearly seasonality
        level *= 1 + 0.1 * Math.sin((2 * Math.PI * (d + 300)) / 365);
        // planted late surge, ramping in over the last 28 days
        if (plant.trend && d > historyDays - 28) {
          const k = (d - (historyDays - 28)) / 28;
          level *= 1 + (plant.trend - 1) * k;
        }
        level *= WEEKDAY[(startWeekday + d) % 7];
        series.push(Math.max(0, Math.round(level + noise(Math.sqrt(level) * 0.9))));
      }
      history[f.id][m.id] = series;

      // Current stock: based on the last 2 weeks of demand
      const recent = series.slice(-14).reduce((a, b) => a + b, 0) / 14;
      const cover = plant.daysCover ?? 25 + rand() * 45;
      const total = Math.max(0, Math.round(recent * cover));

      const nearShare = plant.expiringShare ?? (rand() < 0.15 ? 0.2 + rand() * 0.2 : 0);
      const nearQty = Math.round(total * nearShare);
      const farQty = total - nearQty;
      if (nearQty > 0) {
        batches.push({
          batchId: `B${String(batchSeq++).padStart(4, "0")}`,
          facilityId: f.id,
          medicineId: m.id,
          quantity: nearQty,
          expiryDate: addDays(today, plant.expiryInDays ?? Math.round(20 + rand() * 40)),
        });
      }
      if (farQty > 0) {
        batches.push({
          batchId: `B${String(batchSeq++).padStart(4, "0")}`,
          facilityId: f.id,
          medicineId: m.id,
          quantity: farQty,
          expiryDate: addDays(today, Math.round(180 + rand() * 360)),
        });
      }
    }
  }

  return { today, historyDays, facilities: FACILITIES, medicines: MEDICINES, batches, history };
}
