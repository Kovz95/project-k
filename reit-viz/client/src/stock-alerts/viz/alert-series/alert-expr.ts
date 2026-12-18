// The pure parts of the Alert indicator's expression field (AlertExprField.tsx): the functions it offers and what it
// says under the expression (docs/indicator-set-parity-plan.md §5 step 6).
import catalog from "@shared/indicatorCatalog.json";
import type { AlertSeriesStatus } from "./alert-series";

type CatalogEntry = { id: string; label: string; group: string; engine?: string[]; status: string; draw?: { lines?: Record<string, unknown> } };

/** Whether Charts draws a function as a line of an indicator of its own: a `same` entry's plain line. The rest is an
 *  event or a side (`!`), a line Charts derives (`=`), marks, or a function of an entry Charts lacks or draws its own
 *  way. Since one-indicator-library step 3 part 3b every function only the engine had is an indicator of Charts' own. */
function chartsLine(e: CatalogEntry, fn: string): boolean {
  const l = e.draw?.lines?.[fn];
  return e.status === "same" && (typeof l === "object" || (typeof l === "string" && !/^[!=]|^marks$/.test(l)));
}

/** Every function Charts has no line of its own for, as a bare call (the engine's defaults). */
export const ALERT_EXPR_FUNCTIONS: { call: string; label: string; group: string }[] = (catalog.entries as CatalogEntry[])
  .filter((e) => e.status === "same" || e.status === "differs" || e.status === "engine-only")
  .flatMap((e) => (e.engine ?? []).filter((fn) => !chartsLine(e, fn)).map((fn) => ({ call: `${fn}()`, label: `${e.label} (${e.group})`, group: e.group })));

/** What the panel says under the expression: the engine's answer, or why there is no line. */
export function alertExprNote(status: AlertSeriesStatus | undefined, onPrice: boolean): { text: string; problem: boolean } {
  if (!status) return { text: "The alert engine computes it on this chart's bars.", problem: false };
  if (status.state === "pending") return { text: "Asking the alert engine…", problem: false };
  if (status.state === "error") return { text: `Alert engine: ${status.message}`, problem: true };
  if (onPrice && status.pane !== "price") {
    return { text: `${status.label} isn't in price units: add it as “Alert indicator” (its own pane) instead.`, problem: true };
  }
  if (!onPrice && status.pane === "price") {
    return { text: `${status.label}, in price units: “Alert indicator (on price)” draws it on the candles.`, problem: false };
  }
  return { text: `${status.label}, the alert engine's own numbers.`, problem: false };
}
