export interface Facility {
  id: string;
  name: string;
  type: "Hospital" | "Clinic" | "Health Centre";
  lat: number;
  lng: number;
  coldStorage: boolean; // has a pharmacy fridge
}

export interface Medicine {
  id: string;
  name: string;
  category: string;
  unitCost: number; // currency units per unit
  leadTimeDays: number; // supplier replenishment lead time
  essential: boolean; // life-saving / priority item (outranks others when stock is scarce)
  coldChain: boolean; // must stay at 2–8 °C
  unitsPerCrate: number; // for vehicle capacity
}

export interface Batch {
  batchId: string;
  facilityId: string;
  medicineId: string;
  quantity: number;
  expiryDate: string; // ISO date
  availableFrom?: string; // ISO date it arrives (in transit until then)
  source?: string; // e.g. "PO", "transfer T001", "scan"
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
  method: string; // forecasting method chosen by back-test
  wape: number; // back-test error of the chosen method (0.2 = 20%)
  baselineWape: number; // back-test error of the seasonal-naive baseline
  rmse: number;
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
  inTransit: number; // ordered/transferred units not yet arrived
  notStocked: boolean; // facility does not stock this item
  /** Monte Carlo (when enabled) */
  pStockout7?: number; // P(stock-out within 7 days)
  pStockoutLead?: number; // P(stock-out before a new order could arrive)
  daysP10?: number; // pessimistic days of stock (10th percentile)
  daysP90?: number;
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
  coldChain: boolean;
  crates: number;
  donorSafeProb?: number; // P(donor stays above zero for its lead time after giving)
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

export interface DeliveryRun {
  id: string;
  vehicle: "van" | "cold-van";
  fromFacilityId: string;
  stops: { facilityId: string; transferIds: string[] }[];
  crates: number;
  capacity: number;
  km: number; // route length incl. return
}

export interface OutbreakAlert {
  medicineId: string;
  facilityIds: string[];
  cluster: boolean; // 2+ nearby facilities
  growthPct: number; // last 7 days vs baseline weekly average
  zScore: number;
  message: string;
}
