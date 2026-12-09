"use client";
import { useEffect } from "react";
import { authHeader } from "@/lib/cloud/client.ts";

/** Sends uncaught browser errors to /api/log (at most 10 per page load). */
export default function ErrorReporter() {
  useEffect(() => {
    let sent = 0;
    const report = async (message: string, detail: Record<string, unknown>) => {
      if (sent++ >= 10) return;
      try {
        await fetch("/api/log", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await authHeader()) },
          body: JSON.stringify({ message, detail: { ...detail, page: location.pathname, ua: navigator.userAgent } }),
        });
      } catch {
        /* offline: nothing to do */
      }
    };
    const onError = (e: ErrorEvent) =>
      void report(e.message, { source: e.filename, line: e.lineno, stack: e.error?.stack?.slice(0, 1500) });
    const onRejection = (e: PromiseRejectionEvent) =>
      void report(String(e.reason?.message ?? e.reason), { stack: e.reason?.stack?.slice(0, 1500) });
    addEventListener("error", onError);
    addEventListener("unhandledrejection", onRejection);
    return () => {
      removeEventListener("error", onError);
      removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
