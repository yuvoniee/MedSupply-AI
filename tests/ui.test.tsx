// @vitest-environment jsdom
import { describe, expect, test, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import KpiStrip from "../components/KpiStrip.tsx";
import TabBar from "../components/TabBar.tsx";
import Welcome from "../components/Welcome.tsx";
import AssistantApproval from "../components/AssistantApproval.tsx";
import SyncChip from "../components/SyncChip.tsx";
import OverflowMenu from "../components/OverflowMenu.tsx";
import { LangContext } from "../lib/i18n.tsx";
import { analyse } from "../lib/engine.ts";
import { usePreferences } from "../lib/usePreferences.ts";
import { useUndoStack } from "../lib/useUndoStack.ts";
import { useLatest } from "../lib/useLatest.ts";
import type { CloudSync } from "../lib/cloud/useCloudSync.ts";
import { ds } from "./helpers.ts";

const a = analyse(ds, { monteCarlo: true, comparePlanners: true });

describe("KPI strip", () => {
  test("shows the six headline numbers in English and Hindi", () => {
    const props = { summary: a.summary, prevented: { stockouts: 2, wasteUnits: 10, wasteValue: 500 } };
    const { unmount } = render(<KpiStrip {...props} />);
    expect(screen.getByText("Critical (≤7 days)")).toBeTruthy();
    expect(screen.getByText("Stock-outs prevented")).toBeTruthy();
    unmount();
    render(
      <LangContext.Provider value="hi">
        <KpiStrip {...props} />
      </LangContext.Provider>,
    );
    expect(screen.getByText("गंभीर (≤7 दिन)")).toBeTruthy();
  });
});

describe("tab bar", () => {
  test("marks the current tab and reports clicks", () => {
    const onTab = vi.fn();
    render(<TabBar tab="log" onTab={onTab} counts={{ transfers: 3, orders: 0, expiring: 1 }} />);
    expect(screen.getByRole("button", { name: /Reports/ }).getAttribute("aria-current")).toBe("page"); // the log tab lives under Reports
    expect(screen.getByRole("button", { name: /Risk/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByText("3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Transfers/ }));
    expect(onTab).toHaveBeenCalledWith("transfers");
  });
});

describe("welcome screen", () => {
  test("states the problem and starts on click", () => {
    const onStart = vi.fn();
    render(<Welcome critical={4} transfers={3} onStart={onStart} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/stock-outs/i);
    fireEvent.click(screen.getByRole("button"));
    expect(onStart).toHaveBeenCalled();
  });
});

describe("assistant approval", () => {
  test("a person approves or declines; the assistant cannot", () => {
    const t = a.transfers[0];
    const F = Object.fromEntries(ds.facilities.map((f) => [f.id, f]));
    const M = Object.fromEntries(ds.medicines.map((m) => [m.id, m]));
    const onApprove = vi.fn(),
      onDecline = vi.fn();
    render(<AssistantApproval transfer={t} F={F} M={M} onApprove={onApprove} onDecline={onDecline} />);
    expect(screen.getByText(/requests approval/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /decline|no/i }));
    expect(onDecline).toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
  });
});

describe("sync chip", () => {
  const sync = (over: Partial<CloudSync>) => ({ state: "synced", pending: null, ...over }) as unknown as CloudSync;
  test.each([
    ["synced", /Live/],
    ["saving", /Saving/],
    ["loading", /Loading/],
    ["offline", /Offline/],
  ])("%s", (state, re) => {
    render(<SyncChip sync={sync({ state: state as CloudSync["state"] })} />);
    expect(screen.getByText(re)).toBeTruthy();
  });
  test("says a change is waiting when offline with unsent work", () => {
    render(<SyncChip sync={sync({ state: "offline" as CloudSync["state"], pending: { at: 1 } as unknown as CloudSync["pending"] })} />);
    expect(screen.getByText(/1 change waiting/)).toBeTruthy();
  });
});

describe("preferences", () => {
  test("remember language, theme, focus and the welcome screen in this browser", () => {
    const { result } = renderHook(() => usePreferences());
    expect(result.current.welcome).toBe(true);
    expect(result.current.lang).toBe("en");
    act(() => result.current.toggleLang());
    act(() => result.current.toggleTheme());
    act(() => result.current.toggleHighContrast());
    act(() => result.current.setFocus(true));
    act(() => result.current.dismissWelcome());
    expect(result.current.tr("Yes", "हाँ")).toBe("हाँ");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("hc")).toBe(true);
    const again = renderHook(() => usePreferences()).result.current;
    expect(again.lang).toBe("hi");
    expect(again.focus).toBe(true);
    expect(again.welcome).toBe(false);
  });
});

describe("undo history", () => {
  test("keeps the newest 15 steps and forgets everything when someone else's change arrives", () => {
    const { result, rerender } = renderHook(({ k }) => useUndoStack<number>(k), { initialProps: { k: 0 } });
    act(() => {
      for (let i = 0; i < 20; i++) result.current.push(i);
    });
    expect(result.current.items.length).toBe(15);
    expect(result.current.last).toBe(19);
    act(() => result.current.pop());
    expect(result.current.last).toBe(18);
    rerender({ k: 1 });
    expect(result.current.items).toEqual([]);
  });
});

describe("useLatest", () => {
  test("always holds the newest value", () => {
    const { result, rerender } = renderHook(({ v }) => useLatest(v), { initialProps: { v: 1 } });
    rerender({ v: 2 });
    expect(result.current.current).toBe(2);
  });
});

describe("overflow menu", () => {
  const prefs = {
    lang: "en",
    toggleLang: vi.fn(),
    highContrast: false,
    toggleHighContrast: vi.fn(),
  } as never;
  const sync = { online: [] } as unknown as CloudSync;

  test("opens, runs an action and closes", () => {
    const onImport = vi.fn();
    render(<OverflowMenu ds={ds} prefs={prefs} cloud={null} sync={sync} isPharmacist={false} onImport={onImport} onTeam={vi.fn()} />);
    expect(screen.queryByText("Import CSV")).toBeNull();
    fireEvent.click(screen.getByLabelText("More"));
    fireEvent.click(screen.getByText("Import CSV"));
    expect(onImport).toHaveBeenCalled();
    expect(screen.queryByText("Import CSV")).toBeNull();
  });

  test("pharmacists cannot import stock for the whole network", () => {
    render(<OverflowMenu ds={ds} prefs={prefs} cloud={null} sync={sync} isPharmacist onImport={vi.fn()} onTeam={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("More"));
    expect(screen.queryByText("Import CSV")).toBeNull();
    expect(screen.getByText(/stock report/i)).toBeTruthy();
  });
});
