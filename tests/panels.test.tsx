// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { analyse } from "../lib/engine.ts";
import type { Sms } from "../lib/sms.ts";
import { ds } from "./helpers.ts";

const h = vi.hoisted(() => {
  const state = {
    people: [] as Record<string, unknown>[],
    updateError: null as { message: string } | null,
    rpcError: null as { message: string } | null,
  };
  const updates: { patch: unknown; id: unknown }[] = [];
  const rpcs: { name: string; args: unknown }[] = [];
  const supabase = {
    from: () => ({
      select: () => ({ order: () => Promise.resolve({ data: state.people, error: null }) }),
      update: (patch: unknown) => ({
        eq: (_c: string, id: unknown) => {
          updates.push({ patch, id });
          return Promise.resolve({ error: state.updateError });
        },
      }),
    }),
    rpc: (name: string, args: unknown) => {
      rpcs.push({ name, args });
      return Promise.resolve({ error: state.rpcError });
    },
  };
  return { state, updates, rpcs, supabase };
});
vi.mock("@/lib/cloud/client.ts", () => ({
  supabase: h.supabase,
  demoMode: false,
  authHeader: async () => ({}),
}));

const { default: TeamPanel } = await import("../components/TeamPanel.tsx");
const { default: SmsPhone } = await import("../components/SmsPhone.tsx");
const { default: AccuracyPanel } = await import("../components/AccuracyPanel.tsx");
const { default: ScanCard } = await import("../components/ScanCard.tsx");

const me = {
  id: "me",
  email: "me@x.org",
  full_name: "Me",
  role: "manager",
  approved: true,
  facility_id: null,
  sandbox: false,
  workspace_id: "w",
} as never;
const person = (over: Record<string, unknown>) => ({
  id: "p1",
  email: "p1@x.org",
  full_name: "Pia Patel",
  role: "pharmacist",
  approved: false,
  facility_id: null,
  ...over,
});

beforeEach(() => {
  h.state.people = [];
  h.state.updateError = null;
  h.state.rpcError = null;
  h.updates.length = 0;
  h.rpcs.length = 0;
  localStorage.clear();
});

describe("team panel", () => {
  test("a manager approves a waiting account", async () => {
    h.state.people = [person({})];
    render(<TeamPanel me={me} online={[]} facilities={ds.facilities} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(h.updates).toEqual([{ patch: { approved: true }, id: "p1" }]));
  });

  test("a manager assigns a facility and a role", async () => {
    h.state.people = [person({ approved: true })];
    render(<TeamPanel me={me} online={[]} facilities={ds.facilities} onClose={() => {}} />);
    await screen.findByText("Pia Patel");
    const [role, facility] = screen.getAllByRole("combobox");
    fireEvent.change(facility, { target: { value: ds.facilities[1].id } });
    fireEvent.change(role, { target: { value: "manager" } });
    await waitFor(() => expect(h.updates.length).toBe(2));
    expect(h.updates[0].patch).toEqual({ facility_id: ds.facilities[1].id });
    expect(h.updates[1].patch).toEqual({ role: "manager" });
  });

  test("nobody can demote or revoke themselves", async () => {
    h.state.people = [person({ id: "me", approved: true, role: "manager" })];
    render(<TeamPanel me={me} online={[]} facilities={ds.facilities} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(await screen.findByText(/cannot demote or remove yourself/)).toBeTruthy();
    expect(h.updates).toEqual([]);
  });

  test("a database refusal is shown", async () => {
    h.state.people = [person({})];
    h.state.updateError = { message: "not allowed" };
    render(<TeamPanel me={me} online={[]} facilities={ds.facilities} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("not allowed")).toBeTruthy();
  });

  test("a pharmacist only sees who is online", () => {
    render(
      <TeamPanel
        me={{ ...(me as object), role: "pharmacist" } as never}
        online={[{ key: "k", name: "Sam", role: "manager", facility: null }]}
        facilities={ds.facilities}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Online now (1)")).toBeTruthy();
    expect(screen.queryByText("Accounts")).toBeNull();
  });
});

describe("alerts phone", () => {
  const msg: Sms = {
    id: "a",
    at: ds.today,
    to: "Pharmacist, City General Hospital",
    facilityId: "F1",
    payload: {
      type: "stockout",
      medicine: "Amoxicillin 500mg",
      facility: "City General Hospital",
      days: 3,
      chance7: 1,
      action: { kind: "order", qty: 100 },
    },
    delivery: "✓ Sent by SMS to 1 person",
  };

  test("shows alerts in English and Hindi, with delivery status", () => {
    render(<SmsPhone messages={[msg]} onClose={() => {}} />);
    expect(screen.getByText(/MedSupply ALERT/)).toBeTruthy();
    expect(screen.getByText(/Sent by SMS/)).toBeTruthy();
    expect(screen.getByText(/demo mode/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "हिं" }));
    expect(screen.getByText(/MedSupply:/)).toBeTruthy();
  });

  test("an empty history says so", () => {
    render(<SmsPhone messages={[]} onClose={() => {}} />);
    expect(screen.getByText("No alerts yet")).toBeTruthy();
  });

  test("a signed-in person saves their phone number, and a bad one is refused", async () => {
    render(<SmsPhone messages={[]} me={me} onClose={() => {}} />);
    fireEvent.click(screen.getByTitle("My SMS settings"));
    const phone = screen.getByPlaceholderText("+91 98765 43210");
    fireEvent.change(phone, { target: { value: "98765" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/international format/)).toBeTruthy();
    expect(h.rpcs).toEqual([]);
    fireEvent.change(phone, { target: { value: "+91 98765-43210" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.rpcs).toEqual([{ name: "set_my_alerts", args: { p_phone: "+919876543210", p_lang: "en" } }]));
  });

  test("an out-of-date database is explained", async () => {
    h.state.rpcError = { message: "Could not find the function in the schema cache" };
    render(<SmsPhone messages={[]} me={me} onClose={() => {}} />);
    fireEvent.click(screen.getByTitle("My SMS settings"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/re-run supabase\/schema.sql/)).toBeTruthy();
  });
});

describe("accuracy panel", () => {
  test("lists every medicine with its forecast error", () => {
    const a = analyse(ds, { monteCarlo: false });
    render(<AccuracyPanel ds={ds} a={a} />);
    for (const m of ds.medicines) expect(screen.getAllByText(m.name).length).toBeGreaterThan(0);
  });
});

describe("stock card scan", () => {
  const scanned = {
    facility: ds.facilities[0].name,
    countDate: ds.today,
    notes: "",
    rows: [
      { written: "Paracetamol", medicineId: ds.medicines[0].id, quantity: 40, expiryDate: "2027-05-01", batchNo: "B7", confidence: "high" },
      { written: "Mystery", medicineId: "UNKNOWN", quantity: 5, expiryDate: null, batchNo: null, confidence: "low" },
    ],
  };

  function upload(file = new File([new Uint8Array([1, 2, 3])], "card.png", { type: "image/png" })) {
    Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1, 2, 3]).buffer });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
  }

  beforeEach(() => {
    URL.createObjectURL = () => "blob:preview";
  });

  test("a photo is read, reviewed, and only matched rows are applied", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(scanned), { status: 200 })),
    );
    const onApply = vi.fn(),
      onClose = vi.fn();
    render(<ScanCard ds={ds} onApply={onApply} onClose={onClose} />);
    upload();
    expect(await screen.findByText(/1 of 2 rows will update/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
    expect(onApply).toHaveBeenCalledWith(ds.facilities[0].id, [
      { medicineId: ds.medicines[0].id, quantity: 40, expiryDate: "2027-05-01", batchNo: "B7" },
    ]);
    expect(onClose).toHaveBeenCalled();
  });

  test("a failed scan shows the reason and applies nothing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Sign in to use the AI features." }), { status: 401 })),
    );
    const onApply = vi.fn();
    render(<ScanCard ds={ds} onApply={onApply} onClose={() => {}} />);
    upload();
    expect(await screen.findByText("Sign in to use the AI features.")).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    expect(within(document.body).queryByRole("button", { name: /Confirm/ })).toBeNull();
  });

  test("an offline phone reports the problem instead of hanging", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("Failed to fetch"))),
    );
    render(<ScanCard ds={ds} onApply={() => {}} onClose={() => {}} />);
    upload(new File([new Uint8Array([9])], "other.png", { type: "image/png" }));
    expect(await screen.findByText("Failed to fetch")).toBeTruthy();
  });
});
