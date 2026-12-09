import { useState } from "react";

const MAX_STEPS = 15;

/**
 * A bounded undo history that empties itself whenever `resetKey` changes.
 * Used with the shared database's revision number: a snapshot taken before
 * someone else's change must never be restored, or it would silently revert their work.
 */
export function useUndoStack<T>(resetKey: unknown) {
  const [state, setState] = useState<{ key: unknown; items: T[] }>({ key: resetKey, items: [] });
  const items = Object.is(state.key, resetKey) ? state.items : [];
  return {
    items,
    last: items[items.length - 1] as T | undefined,
    push: (item: T) => setState({ key: resetKey, items: [...items.slice(-(MAX_STEPS - 1)), item] }),
    pop: () => setState({ key: resetKey, items: items.slice(0, -1) }),
    clear: () => setState({ key: resetKey, items: [] }),
  };
}
