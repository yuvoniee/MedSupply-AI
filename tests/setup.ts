import { afterEach } from "vitest";
import { cleanup, configure } from "@testing-library/react";

// Lazy-loaded panels take longer to appear when coverage is being measured.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  if (typeof document === "undefined") return; // the data and logic tests run without a browser
  cleanup();
  localStorage.clear();
  document.documentElement.className = "";
});
