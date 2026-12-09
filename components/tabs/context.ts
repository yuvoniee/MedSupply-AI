import type { Analysis } from "@/lib/engine.ts";
import type { Dataset, DeliveryRun, Facility, Medicine, PurchaseRecommendation, StockStatus, TransferProposal } from "@/lib/types.ts";

/** Everything the dashboard tabs read, plus the actions they can take. */
export interface DashCtx {
  ds: Dataset;
  a: Analysis;
  view: Analysis;
  st: Record<string, StockStatus>;
  F: Record<string, Facility>;
  M: Record<string, Medicine>;
  transfers: TransferProposal[];
  procurement: PurchaseRecommendation[];
  runs: DeliveryRun[];
  inTransit: Dataset["batches"];
  priorities: StockStatus[];
  highlightRun: string | null;
  setHighlightRun: (id: string | null) => void;
  select: (facilityId: string, medicineId: string) => void;
  approve: (t: TransferProposal) => void;
  reject: (t: TransferProposal) => void;
  approveRun: (r: DeliveryRun) => void;
  placeOrder: (facilityId: string, medicineId: string, quantity: number) => void;
}
