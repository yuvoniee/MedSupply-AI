import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyse } from "../lib/engine.ts";
import type { AgentWorld } from "../lib/agentTools.ts";
import type { Dataset } from "../lib/types.ts";

export const ds = JSON.parse(readFileSync(resolve(process.cwd(), "data/dataset.json"), "utf8")) as Dataset;

/** A world for the assistant tools, with spies for the callbacks. */
export function world(data: Dataset = ds) {
  const calls = { overrides: [] as Record<string, number>[], approvals: [] as string[] };
  const opts = {};
  const w: AgentWorld = {
    ds: data,
    analysis: analyse(data, { monteCarlo: true }),
    opts,
    setOverrides: (o) => calls.overrides.push(o),
    requestApproval: (t) => calls.approvals.push(t.id),
  };
  return { w, calls };
}
