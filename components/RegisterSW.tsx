"use client";
import { useEffect } from "react";

/** Installs the offline service worker in production builds (in development it would fight hot reload). */
export default function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator)
      void navigator.serviceWorker.register("/sw.js", { scope: "/" });
  }, []);
  return null;
}
