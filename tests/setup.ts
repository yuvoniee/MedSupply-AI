import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  if (typeof document === "undefined") return; // the data and logic tests run without a browser
  cleanup();
  localStorage.clear();
  document.documentElement.className = "";
});
