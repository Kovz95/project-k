// When Charts' engine starts (./chartsBoot), charts drawn before it draw again: put useChartsEngineRev() in a drawing
// effect's dependencies. Kept apart from ./chartsBoot, which loads the engine's file and so only the page imports, while
// ChartPane is also imported by code that runs in Node (the alert hand-off, the fixtures).
import { useSyncExternalStore } from "react";

let rev = 0;
const listeners = new Set<() => void>();

/** Called by ./chartsBoot once the engine has started, or failed to. */
export function chartsEngineSettled(): void {
  rev++;
  for (const f of listeners) f();
}

function subscribe(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Changes once, when the engine starts (or fails to): put it in an effect's dependencies to draw again then. */
export function useChartsEngineRev(): number {
  return useSyncExternalStore(subscribe, () => rev, () => 0);
}
