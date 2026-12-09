import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** false while rendering on the server and during hydration, true once the page runs in the browser. */
export function useHydrated() {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
