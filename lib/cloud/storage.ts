/** Small helpers for the offline copy kept on this device. */
export const isNetworkError = (e: { code?: string; message?: string } | null | undefined) =>
  (!!e && (!e.code || e.code === "") && /fetch|network|load failed|timeout|offline/i.test(e.message ?? "")) ||
  (typeof navigator !== "undefined" && !navigator.onLine);

export const store = {
  get<T>(k: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(k) ?? "null");
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage full: skip */
    }
  },
  del(k: string) {
    localStorage.removeItem(k);
  },
};
