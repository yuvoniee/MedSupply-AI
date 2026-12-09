import { writeFileSync } from "node:fs";
import { generateDataset } from "../lib/generate.ts";

const ds = generateDataset();
writeFileSync(new URL("../data/dataset.json", import.meta.url), JSON.stringify(ds));
console.log(
  `Wrote data/dataset.json: ${ds.facilities.length} facilities, ${ds.medicines.length} medicines, ${ds.historyDays} days, ${ds.batches.length} batches`,
);
