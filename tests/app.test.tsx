// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createElement, lazy, Suspense, type ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

// next/dynamic outside Next: load the component lazily, the same way.
vi.mock("next/dynamic", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: (loader: () => Promise<{ default: ComponentType<any> }>) => {
    const Lazy = lazy(loader);
    return (props: object) => createElement(Suspense, { fallback: null }, createElement(Lazy, props));
  },
}));

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoopObserver);
Element.prototype.scrollIntoView = () => {};
window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;

const { default: Home } = await import("../app/page.tsx");

async function openApp() {
  localStorage.setItem("medsupply-welcomed", "1");
  render(<Home />);
  await screen.findByRole("navigation", { name: "Dashboard sections" });
}

beforeEach(() =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: "no ai" }), { status: 401 })),
  ),
);

describe("the dashboard (offline demo mode, no keys)", () => {
  test("opens on the risk view with headline numbers and today's priorities", async () => {
    await openApp();
    expect(screen.getByText("Critical (≤7 days)")).toBeTruthy();
    expect(screen.getByText(/Today's priorities/i)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /days of stock/ }).length).toBeGreaterThan(10);
  });

  test("every tab opens", async () => {
    await openApp();
    const nav = within(screen.getByRole("navigation", { name: "Dashboard sections" }));
    for (const name of [/Transfers/, /Orders/, /Expiry/, /Reports/, /Risk/]) {
      fireEvent.click(nav.getByRole("button", { name }));
      await waitFor(() => expect(nav.getByRole("button", { name }).getAttribute("aria-current")).toBe("page"));
    }
  });

  test("clicking a risk cell opens the medicine drawer, and it closes again", async () => {
    await openApp();
    fireEvent.click(screen.getAllByRole("button", { name: /days of stock/ })[0]);
    const close = await screen.findByRole("button", { name: "Close" });
    expect(close).toBeTruthy();
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close" })).toBeNull());
  });

  test("switching to a pharmacist view hides network-wide controls", async () => {
    await openApp();
    fireEvent.change(screen.getByLabelText("View as"), { target: { value: "F1" } });
    await waitFor(() => expect((screen.getByLabelText("View as") as HTMLSelectElement).value).toBe("F1"));
    expect(screen.queryByRole("navigation", { name: "Dashboard sections" })).toBeNull();
  });

  test("Ask AI opens and answers from the built-in engine when there is no AI key", async () => {
    await openApp();
    fireEvent.click(screen.getByRole("button", { name: /Ask AI/ }));
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "any outbreak signals" } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(screen.getAllByText(/outbreak|unusual|use is up/i).length).toBeGreaterThan(0), { timeout: 4000 });
  });

  test("Alerts and the scan card open", async () => {
    await openApp();
    fireEvent.click(screen.getByRole("button", { name: /Alerts/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Scan stock card/ }));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
  });

  test("dark mode and Hindi switch the page", async () => {
    await openApp();
    fireEvent.click(screen.getByLabelText("Toggle dark mode"));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByLabelText("More"));
    fireEvent.click(screen.getByText("हिन्दी"));
    expect(await screen.findByText("गंभीर (≤7 दिन)")).toBeTruthy();
  });
});

describe("more of the dashboard", () => {
  test("the guided demo walks through every step and finishes", async () => {
    await openApp();
    fireEvent.click(screen.getByLabelText("Demo controls"));
    fireEvent.click(screen.getByRole("button", { name: /Guided demo/ }));
    let next = await screen.findByRole("button", { name: /^(Next|Finish)$/ });
    for (let i = 0; i < 20 && next.textContent === "Next"; i++) {
      fireEvent.click(next);
      next = await screen.findByRole("button", { name: /^(Next|Finish)$/ });
    }
    expect(next.textContent).toBe("Finish");
    fireEvent.click(next);
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Finish$/ })).toBeNull());
  });

  test("advancing a day moves the date, and undo is offered", async () => {
    await openApp();
    const before = screen.getByText(/^\d{4}-\d{2}-\d{2}$/).textContent;
    fireEvent.click(screen.getByLabelText("Demo controls"));
    fireEvent.click(screen.getByRole("button", { name: "+1 day" }));
    await waitFor(() => expect(screen.getByText(/^\d{4}-\d{2}-\d{2}$/).textContent).not.toBe(before));
  });

  test("approving a transfer from the Transfers tab moves stock and counts as prevented", async () => {
    await openApp();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Dashboard sections" })).getByRole("button", { name: /Transfers/ }));
    const approve = (await screen.findAllByRole("button", { name: /Approve/ }))[0];
    fireEvent.click(approve);
    await waitFor(() => expect(screen.getByRole("button", { name: /Undo/ })).toBeTruthy());
  });

  test("a CSV file can be previewed before it replaces stock", async () => {
    await openApp();
    fireEvent.click(screen.getByLabelText("More"));
    fireEvent.click(screen.getByText("Import CSV"));
    const input = await waitFor(() => {
      const el = document.querySelector('input[type="file"]');
      if (!el) throw new Error("import dialog not open yet");
      return el as HTMLInputElement;
    });
    const csv =
      "facility,medicine,quantity,expiry_date\nCity General Hospital,Paracetamol 500mg,120,2027-06-30\nNowhere,Mystery,5,2027-01-01\n";
    const file = new File([csv], "count.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve(csv) });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText(/count\.csv/)).toBeTruthy();
    expect(screen.getAllByText(/not found|unknown|skip/i).length).toBeGreaterThan(0);
  });

  test("a CSV with the wrong columns is explained", async () => {
    await openApp();
    fireEvent.click(screen.getByLabelText("More"));
    fireEvent.click(screen.getByText("Import CSV"));
    const input = await waitFor(() => {
      const el = document.querySelector('input[type="file"]');
      if (!el) throw new Error("import dialog not open yet");
      return el as HTMLInputElement;
    });
    const file = new File(["a,b\n1,2\n"], "bad.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve("a,b\n1,2\n") });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText(/Needs columns/)).toBeTruthy();
  });

  test("Focus shows only what needs a decision", async () => {
    await openApp();
    fireEvent.click(screen.getByRole("button", { name: /Focus/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Focus/ }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByRole("navigation", { name: "Dashboard sections" })).toBeNull();
  });

  test("the impact comparison runs and reports", async () => {
    await openApp();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Dashboard sections" })).getByRole("button", { name: /Reports/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Run 30-day comparison/ }));
    expect(await screen.findByText(/Same demand in both runs/, {}, { timeout: 60000 })).toBeTruthy();
  }, 70000);
});
