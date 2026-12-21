// When Charts' engine starts (./chartsBoot), charts drawn before it draw again: put useChartsEngineRev() in a drawing
// effect's dependencies. Kept apart from ./chartsBoot, which loads the engine's file and so only the page imports, while
// ChartPane is also imported by code that runs in Node (the alert hand-off, the fixtures).
import { useSyncExternalStore } from "react";

let rev = 0;
let failure: string | null = null;
const listeners = new Set<() => void>();

/** Called by ./chartsBoot once the engine has started, or failed to (with why). */
export function chartsEngineSettled(failed?: string): void {
  failure = failed ?? null;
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

/** Why the engine didn't start in this page, or null. With no TypeScript behind Charts' indicators since
 *  one-indicator-library step 8, a page without the engine draws none, and says so (EngineOffBanner). */
export function useChartsEngineFailure(): string | null {
  useSyncExternalStore(subscribe, () => rev, () => 0);
  return failure;
}
