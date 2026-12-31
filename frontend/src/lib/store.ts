import { useSyncExternalStore } from 'react';

/**
 * A tiny store that lives outside React.
 *
 * Long-running work (generating questions, building a paper) keeps its state here
 * instead of inside a page component, so leaving the page neither loses the
 * progress nor stops the work: the page simply reads the store again when it is
 * opened.
 */
export interface Store<T> {
  get: () => T;
  /** Merge a partial update, or compute one from the current state. */
  set: (update: Partial<T> | ((current: T) => Partial<T>)) => void;
  reset: () => void;
  subscribe: (listener: () => void) => () => void;
  /** React hook: the current state, re-rendering on every change. */
  use: () => T;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();

  const get = () => state;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const emit = () => listeners.forEach((l) => l());

  return {
    get,
    set: (update) => {
      const patch = typeof update === 'function' ? update(state) : update;
      state = { ...state, ...patch };
      emit();
    },
    reset: () => {
      state = initial;
      emit();
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, get, get),
  };
}
