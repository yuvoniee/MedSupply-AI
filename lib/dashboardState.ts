import dataset from "@/data/dataset.json";
import type { Dataset } from "./types.ts";

/** The simulated network every demo session starts from. */
export const INITIAL = dataset as Dataset;

/** localStorage key for the dashboard's saved state (cloud mode adds the user id). */
export const STORE = "medsupply-state-v3";

export type Tab = "overview" | "transfers" | "procurement" | "expiry" | "impact" | "accuracy" | "log";

export interface LogEntry {
  at: string;
  text: string;
  kind: "transfer" | "order" | "reject" | "sim" | "scan" | "ai" | "undo" | "import" | "reset";
}

export interface Prevented {
  stockouts: number;
  wasteUnits: number;
  wasteValue: number;
}

export const NO_PREVENTED: Prevented = { stockouts: 0, wasteUnits: 0, wasteValue: 0 };

/** What survives a page reload. In cloud mode the dataset itself lives in the database, so `ds` is left out. */
export interface SavedState {
  ds?: Dataset;
  mult?: number;
  overrides?: Record<string, number>;
  rejected?: string[];
  log?: LogEntry[];
  prevented?: Prevented;
  facilityView?: string;
}

export function loadSaved(key: string): SavedState | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return saved && typeof saved === "object" ? (saved as SavedState) : null;
  } catch {
    return null; // corrupt or unavailable storage: start fresh
  }
}

export function saveState(key: string, state: SavedState) {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    /* storage full or blocked: the session still works, it just will not survive a reload */
  }
}
