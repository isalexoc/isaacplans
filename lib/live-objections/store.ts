/**
 * A tiny external store for values that change several times a second during a live call (the
 * client's audio level, the "what it's hearing" diagnostics).
 *
 * Kept OUT of React state on purpose: the listener hook lives in PresentationsDashboard, so a
 * setState there re-renders every script tab and objection card. On a two-hour call that was a
 * re-render on every partial transcript. With this store only the small components that subscribe
 * (the dock's meter, the diagnostics panel) re-render.
 */
export interface LiveStore<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createLiveStore<T>(initial: T): LiveStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
