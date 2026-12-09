import { useEffect, useRef } from "react";

/**
 * A ref that always holds the latest value, updated after each render.
 * Lets long-lived callbacks (timers, subscriptions, async work) read current state
 * without re-subscribing every time it changes.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
