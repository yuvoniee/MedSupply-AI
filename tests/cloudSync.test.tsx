// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import type { Dataset } from "../lib/types.ts";
import { ds } from "./helpers.ts";
import { fakeSupabase } from "./fakeSupabase.ts";

const h = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/cloud/client.ts", () => ({
  get supabase() {
    return h.current;
  },
}));
vi.mock("../lib/cloud/client.ts", () => ({
  get supabase() {
    return h.current;
  },
}));

const { useCloudSync } = await import("../lib/cloud/useCloudSync.ts");

const profile = { id: "u1", email: "m@x.org", full_name: "Mia", role: "manager", approved: true, facility_id: null } as never;
const stock = (d: Dataset) => d.batches[0].quantity;

function mount(initial: Dataset = ds, setup?: (fake: ReturnType<typeof fakeSupabase>) => void) {
  const fake = fakeSupabase(ds);
  setup?.(fake);
  h.current = fake.client;
  const log: { kind: string; text: string }[] = [{ kind: "transfer", text: "Moved stock" }];
  const hook = renderHook(() => {
    const [d, setD] = useState(initial);
    const sync = useCloudSync({ profile, ds: d, setDs: setD, log });
    return { sync, d, setD };
  });
  return { fake, hook, log };
}
const edit = (d: Dataset, qty: number): Dataset => ({ ...d, batches: d.batches.map((b, i) => (i === 0 ? { ...b, quantity: qty } : b)) });

/** an edit the way the app makes one: the change and a log line about it */
function editAndLog(log: { kind: string; text: string }[], d: Dataset, qty: number) {
  log.unshift({ kind: "transfer", text: "Moved stock" });
  return edit(d, qty);
}

beforeEach(() => localStorage.clear());

describe("cloud sync", () => {
  test("loads the shared data and reports live", async () => {
    const { hook } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    expect(hook.result.current.d.batches.length).toBe(ds.batches.length);
    expect(hook.result.current.sync.enabled).toBe(true);
  });

  test("an empty database says how to seed it", async () => {
    const { hook } = mount(ds, (f) => (f.server.meta = null));
    await waitFor(() => expect(hook.result.current.sync.state).toBe("error"));
    expect(hook.result.current.sync.notice).toMatch(/seed:cloud/);
  });

  test("a local change is saved as one commit and the version moves on", async () => {
    const { fake, hook, log } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    act(() => hook.result.current.setD(editAndLog(log, hook.result.current.d, 1)));
    await waitFor(() => expect(fake.commitCalls().length).toBe(1), { timeout: 3000 });
    const call = fake.commitCalls()[0].args;
    expect(call.p_expected_version).toBe(7);
    expect((call.p_upserts as unknown[]).length).toBe(1);
    expect(call.p_kind).toBe("transfer");
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
  });

  test("with no connection the change is kept on the device and sent when it returns", async () => {
    const { fake, hook, log } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    fake.server.commits.push({ error: { message: "Failed to fetch" } });
    act(() => hook.result.current.setD(editAndLog(log, hook.result.current.d, 2)));
    await waitFor(() => expect(hook.result.current.sync.state).toBe("offline"), { timeout: 3000 });
    expect(hook.result.current.sync.pending).not.toBeNull();
    expect(localStorage.getItem("medsupply-cloud-pending-u1")).toContain('"quantity":2');
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"), { timeout: 4000 });
    expect(hook.result.current.sync.pending).toBeNull();
    expect(localStorage.getItem("medsupply-cloud-pending-u1")).toBeNull();
    expect(fake.commitCalls().length).toBe(2);
  });

  test("when someone else saved first, my change is merged on top of theirs", async () => {
    const { fake, hook, log } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    fake.server.version = 9; // someone else committed, on a different batch
    fake.server.batches = fake.server.batches.map((b, i) => (i === 1 ? { ...b, quantity: 777 } : b));
    fake.server.commits.push({ error: { code: "40001", message: "version conflict" } });
    act(() => hook.result.current.setD(editAndLog(log, hook.result.current.d, 3)));
    await waitFor(() => expect(hook.result.current.sync.notice).toMatch(/merged with theirs/), { timeout: 4000 });
    await waitFor(() => expect(fake.commitCalls().length).toBe(2), { timeout: 4000 });
    expect(fake.commitCalls()[1].args.p_expected_version).toBe(9);
    const byId = (id: string) => hook.result.current.d.batches.find((b) => b.batchId === id)!.quantity;
    expect(byId(ds.batches[0].batchId)).toBe(3);
    expect(byId(ds.batches[1].batchId)).toBe(777);
  });

  test("when both changed the same batch nothing is overwritten and the user is told", async () => {
    const { fake, hook, log } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    fake.server.version = 9;
    fake.server.batches = fake.server.batches.map((b, i) => (i === 0 ? { ...b, quantity: 555 } : b));
    fake.server.commits.push({ error: { code: "40001", message: "version conflict" } });
    act(() => hook.result.current.setD(editAndLog(log, hook.result.current.d, 4)));
    await waitFor(() => expect(hook.result.current.sync.notice).toMatch(/please redo it/), { timeout: 4000 });
    expect(stock(hook.result.current.d)).toBe(555);
    expect(fake.commitCalls().length).toBe(1);
  });

  test("a refusal by the database is shown and the latest data is reloaded", async () => {
    const { fake, hook, log } = mount();
    await waitFor(() => expect(hook.result.current.sync.state).toBe("synced"));
    fake.server.commits.push({ error: { code: "42501", message: "permission denied" } });
    act(() => hook.result.current.setD(editAndLog(log, hook.result.current.d, 5)));
    await waitFor(() => expect(hook.result.current.sync.notice).toMatch(/Not saved: permission denied/), { timeout: 4000 });
    await waitFor(() => expect(stock(hook.result.current.d)).toBe(stock(ds)), { timeout: 4000 });
    act(() => hook.result.current.sync.clearNotice());
    expect(hook.result.current.sync.notice).toBeNull();
  });

  test("starting offline shows the last data this device saw", async () => {
    const first = mount();
    await waitFor(() => expect(first.hook.result.current.sync.state).toBe("synced"));
    first.hook.unmount();
    const second = mount(edit(ds, 0), (f) => (f.server.down = true));
    await waitFor(() => expect(second.hook.result.current.sync.state).toBe("offline"));
    expect(second.hook.result.current.sync.notice).toMatch(/No connection/);
    expect(stock(second.hook.result.current.d)).toBe(stock(ds));
  });

  test("starting offline with nothing saved is an error with the reason", async () => {
    const fake = fakeSupabase(ds);
    fake.server.down = true;
    h.current = fake.client;
    const hook = renderHook(() => {
      const [d, setD] = useState(ds);
      return useCloudSync({ profile, ds: d, setDs: setD, log: [] });
    });
    await waitFor(() => expect(hook.result.current.state).toBe("error"));
    expect(hook.result.current.notice).toMatch(/fetch/i);
  });
});
