import { describe, expect, test, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("next/dynamic", () => ({ default: () => () => null }));

const { default: Home } = await import("../app/page.tsx");

describe("server rendering (no database configured)", () => {
  const html = renderToString(<Home />);

  test("the dashboard is in the HTML the server sends, with real numbers", () => {
    expect(html).toContain("Critical (≤7 days)");
    expect(html).toContain("Today&#x27;s priorities");
    expect(html).toContain("days of stock");
    expect(html).not.toContain("Connecting");
  });

  test("first-time visitors get the welcome screen at once", () => {
    expect(html).toContain("welcome-modal");
    expect(html).toContain("Stop medicine stock-outs before they happen.");
  });

  test("nothing from this browser's storage leaks into the server HTML", () => {
    expect(html).not.toContain("Undid:");
    expect(html).not.toContain("What-if scenario active");
  });
});
