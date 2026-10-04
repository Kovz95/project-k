// Hand-written from call-site inference
// localStorage-backed useState hook. Used across optimizer pages.

import { useState, useEffect, useCallback, useRef } from "react";

type SetStateAction<T> = T | ((prev: T) => T);

function readStorage<T>(key: string, initial: T): T {
  if (typeof window === "undefined") return initial;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return initial;
    return JSON.parse(raw) as T;
  } catch {
    return initial;
  }
}

// localStorage is ~5 MB per origin, shared by every key in the app. A value
// this large (e.g. a PCA result with per-bar residuals) would fail or crowd out
// everything else (settings, prefs boot cache, seeds), so it is not stored.
const MAX_STORED_CHARS = 2_000_000;

function writeStorage<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    const json = JSON.stringify(value);
    if (json.length > MAX_STORED_CHARS) {
      window.localStorage.removeItem(key); // don't leave a stale older value behind
      return;
    }
    window.localStorage.setItem(key, json);
  } catch {
    // Quota exceeded — ignore silently
  }
}

export function usePersistedState<T>(
  key: string,
  initial: T
): [T, (next: SetStateAction<T>) => void] {
  const [state, setState] = useState<T>(() => readStorage<T>(key, initial));

  // Write once per change, from the effect only. (The setter also used to write
  // inside the state updater — 2–3 synchronous stringifies per update — and the
  // effect rewrote the just-read value on every mount: multi-MB results paid
  // that on every page visit.)
  const written = useRef<{ key: string; value: T }>({ key, value: state });
  useEffect(() => {
    if (written.current.key === key && written.current.value === state) return;
    written.current = { key, value: state };
    writeStorage(key, state);
  }, [key, state]);

  const set = useCallback(
    (next: SetStateAction<T>) => {
      setState((prev) =>
        typeof next === "function" ? (next as (p: T) => T)(prev) : next
      );
    },
    []
  );

  return [state, set];
}
