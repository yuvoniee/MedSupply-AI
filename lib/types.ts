export interface Facility {
  id: string;
  name: string;
  type: "Hospital" | "Clinic" | "Health Centre";
  lat: number;
  lng: number;
}

export interface Medicine {
  id: string;
  name: string;
  category: string;
  unitCost: number; // currency units per unit
  leadTimeDays: number; // supplier replenishment lead time
  essential: boolean;
}

export interface Batch {
  batchId: string;
  facilityId: string;
  medicineId: string;
  quantity: number;
  expiryDate: string; // ISO date
}

/** Daily units consumed. history[facilityId][medicineId] = number[] (oldest → newest) */
export type ConsumptionHistory = Record<string, Record<string, number[]>>;

export interface Dataset {
  today: string; // ISO date of "now" in the simulation
  historyDays: number;
  facilities: Facility[];
  medicines: Medicine[];
  batches: Batch[];
  history: ConsumptionHistory;
}

export interface Forecast {
  facilityId: string;
  medicineId: string;
  avgDaily: number; // recent average daily demand
  daily: number[]; // forecast for the next N days
  lower: number[]; // 80% band
  upper: number[];
  trendPerWeek: number; // % change per week
}

export type Risk = "critical" | "high" | "medium" | "low";

export interface StockStatus {
  facilityId: string;
  medicineId: string;
  onHand: number;
  usableOnHand: number; // stock that will be usable before expiry
  avgDaily: number;
  daysOfStock: number; // until stock-out, using the forecast
  stockoutDate: string | null;
  risk: Risk;
  expiringUnits: number; // units projected to expire unused
  expiringValue: number;
  nextExpiry: string | null;
}

export interface TransferProposal {
  id: string;
  medicineId: string;
  fromFacilityId: string;
  toFacilityId: string;
  quantity: number;
  batchIds: string[];
  distanceKm: number;
  transitDays: number;
  score: number;
  daysOfStockBefore: number; // receiver
  daysOfStockAfter: number;
  wasteAvoidedUnits: number; // donor units that would otherwise expire
  valueSaved: number;
}

export interface PurchaseRecommendation {
  facilityId: string;
  medicineId: string;
  quantity: number;
  reorderPoint: number;
  projectedStockAtLeadTime: number;
  orderBy: string; // latest date to place the order
  urgency: Risk;
  cost: number;
}
