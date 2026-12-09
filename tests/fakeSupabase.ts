import type { SupabaseClient } from "@supabase/supabase-js";
import { batchRow, facilityRow, medicineRow, usageRows } from "../lib/cloud/mapping.ts";
import type { Dataset } from "../lib/types.ts";

interface Rpc {
  name: string;
  args: Record<string, unknown>;
}

/** A small in-memory stand-in for the Supabase client, with switches for failure cases. */
export function fakeSupabase(ds: Dataset) {
  const server = {
    version: 7,
    batches: ds.batches.map(batchRow) as unknown as Record<string, unknown>[],
    meta: { today: ds.today, history_days: ds.historyDays } as { today: string; history_days: number } | null,
    /** the next read fails like a dropped connection */
    down: false,
    /** results for the next commit_change calls, oldest first; an empty list means success */
    commits: [] as { error?: { code?: string; message: string } }[],
  };
  const usage = usageRows(ds);
  const tables = (): Record<string, unknown[]> => ({
    facilities: ds.facilities.map(facilityRow),
    medicines: ds.medicines.map(medicineRow),
    batches: server.batches,
    daily_usage: usage,
    audit_log: [],
  });
  const rpcs: Rpc[] = [];

  const chain = (rows: unknown[]) => {
    let out = rows;
    const c: Record<string, unknown> = {};
    for (const m of ["select", "order", "gte", "gt", "limit"]) c[m] = () => c;
    c.eq = (col: string, v: unknown) => {
      out = out.filter((r) => (r as Record<string, unknown>)[col] === v);
      return c;
    };
    c.range = (a: number, b: number) => Promise.resolve({ data: out.slice(a, b + 1), error: null });
    c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: out, error: null }).then(res);
    return c;
  };

  const channel = {
    on: () => channel,
    subscribe: () => channel,
    track: async () => "ok",
    presenceState: () => ({}),
    topic: "realtime:network",
  };

  const db = {
    from(t: string) {
      if (server.down) throw new TypeError("Failed to fetch");
      if (t === "network_meta")
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: server.meta && { ...server.meta, version: server.version }, error: null }),
            }),
          }),
        };
      return chain(tables()[t] ?? []);
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ name, args });
      if (name === "commit_change") {
        const next = server.commits.shift();
        if (next?.error) return Promise.resolve({ data: null, error: next.error });
        server.version += 1;
        return Promise.resolve({ data: server.version, error: null });
      }
      // usage_series is not available: callers fall back to per-facility queries
      return { range: () => Promise.resolve({ data: null, error: { message: "function does not exist" } }) } as never;
    },
    getChannels: () => [],
    channel: () => channel,
    removeChannel: async () => "ok",
  };
  return { client: db as unknown as SupabaseClient, server, rpcs, commitCalls: () => rpcs.filter((r) => r.name === "commit_change") };
}
