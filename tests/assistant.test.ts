import { describe, expect, test } from "vitest";
import { executeTool, TOOL_DECLARATIONS } from "../lib/agentTools.ts";
import { offlineAnswer } from "../lib/offlineAssistant.ts";
import { ds, world } from "./helpers.ts";

describe("assistant tools", () => {
  test("every declared tool is implemented", () => {
    const { w } = world();
    for (const d of TOOL_DECLARATIONS) {
      const r = executeTool(d.name, {}, w);
      expect(r, d.name).toBeTypeOf("object");
      expect(String(r.error ?? ""), d.name).not.toMatch(/Unknown tool/);
    }
  });

  test("unknown tools are reported, not run", () => {
    expect(executeTool("drop_database", {}, world().w).error).toMatch(/Unknown tool/);
  });

  test("find_stock narrows by facility and medicine", () => {
    const { w } = world();
    const f = ds.facilities[0],
      m = ds.medicines[0];
    const r = executeTool("find_stock", { facility: f.name, medicine: m.name }, w) as { rows: { facility: string; medicine: string }[] };
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.facility === f.name && x.medicine === m.name)).toBe(true);
  });

  test("explain_risk rejects a place or medicine that does not exist", () => {
    expect(executeTool("explain_risk", { facility: "Atlantis", medicine: "Unobtainium" }, world().w).error).toBeTruthy();
  });

  test("what-if sets and clears the scenario through the callback", () => {
    const { w, calls } = world();
    executeTool("run_what_if", { demand_multiplier: 2 }, w);
    expect(calls.overrides.length).toBe(1);
    expect(executeTool("run_what_if", { demand_multiplier: 2, facility: "Atlantis" }, w).error).toBeTruthy();
    expect(executeTool("clear_what_if", {}, w)).toEqual({ cleared: true });
    expect(calls.overrides.at(-1)).toEqual({});
  });

  test("approving a transfer only asks the human; it never applies it", () => {
    const { w, calls } = world();
    const t = w.analysis.transfers[0];
    expect(t).toBeDefined();
    executeTool("approve_transfer", { transfer_id: t.id.toUpperCase() }, w);
    expect(calls.approvals).toEqual([t.id]);
    const bad = executeTool("approve_transfer", { transfer_id: "T999" }, w);
    expect(bad.error).toMatch(/T999/);
    expect(calls.approvals.length).toBe(1);
  });
});

describe("offline assistant", () => {
  const ask = (q: string) => offlineAnswer(q, world().w);

  test.each([
    ["what is going on across the network", /./],
    ["any outbreak signals", /./],
    ["which transfers should I do", /./],
    ["what should I order", /./],
  ])("answers %s from engine numbers", (q, re) => {
    const r = ask(q);
    expect(r.text).toMatch(re);
    expect(r.tools.length).toBeGreaterThan(0);
  });

  test("explains a named medicine at a named facility", () => {
    const r = ask(`why is ${ds.medicines[0].name.split(" ")[0]} low at ${ds.facilities[0].name.split(" ")[0]}`);
    expect(r.tools).toContain("explain_risk");
  });

  test('"approve T001" asks the person to confirm instead of showing the network overview', () => {
    const a = world();
    const id = a.w.analysis.transfers[0].id;
    const r = offlineAnswer(`Approve ${id}`, a.w);
    expect(r.tools).toEqual(["approve_transfer"]);
    expect(a.calls.approvals).toEqual([id]);
    expect(offlineAnswer("approve T999", a.w).text).toMatch(/No open transfer T999/);
  });

  test("a question it cannot answer says what it can do", () => {
    expect(ask("what is the weather").text).toMatch(/I can answer questions about/);
  });

  test("a surge question runs a what-if and a reset clears it", () => {
    const a = world();
    expect(offlineAnswer("what if flu cases double", a.w).tools).toContain("run_what_if");
    expect(a.calls.overrides.length).toBe(1);
    expect(offlineAnswer("clear the scenario", a.w).tools).toContain("clear_what_if");
  });
});
