import type { Batch, Risk } from "./types.ts";

/** The numbers and rules the engine is calibrated on. */
export const HORIZON = 365;
export const Z80 = 1.28;
/**
 * Safety factor. Calibrated on real pharmacy sales (npm run backtest:real): demand
 * errors have heavier tails than a normal curve, so the textbook 1.65 under-protects.
 * 2.5 gave fewer stock-out days than the rule of thumb while holding less stock.
 * Essential medicines get extra protection.
 */
export const SAFETY_Z = 2.5,
  SAFETY_Z_ESSENTIAL = 3;
export const MAX_KM = 80; // ambient transfers
export const MAX_COLD_KM = 60; // 2–8 °C cool-box limit (~3 h door to door)
export const KM_PER_TRANSIT_DAY = 120;

export const key = (f: string, m: string) => `${f}:${m}`;

export function classify(daysOfStock: number, leadTime: number): Risk {
  if (daysOfStock <= 7) return "critical";
  if (daysOfStock <= leadTime) return "high";
  if (daysOfStock <= leadTime + 14) return "medium";
  return "low";
}

export const isAvailable = (b: Batch, today: string) => !b.availableFrom || b.availableFrom <= today;
