// Pair Rank → Weekly Ranks hand-off.
//
// Pair Rank stashes a ready-made list (book, order, strongest pair calls) and
// navigates to /weekly-ranks; Weekly Ranks consumes it once, after its own
// server hydration, as a NEW named list so the analyst's existing books are
// never overwritten. Same module-cache + event shape as navigateToPairs: the
// event covers an already-mounted Weekly Ranks, the pending flag covers the
// remount-after-navigation case.

export interface WeeklyRanksImport {
  name: string;
  /** Book (added as manual extras so the list is basket-independent). */
  legs: string[];
  /** Full 1..N order. */
  order: string[];
  /** [winner, loser] calls. */
  pins: Array<[string, string]>;
  /** Provenance (plan L2): the ladder that produced the list and each pin's rung alignment. */
  note?: string;
}

export const WEEKLY_RANKS_IMPORT_EVENT = "reit-viz:weekly-ranks-import";

let pending: WeeklyRanksImport[] | null = null;

/** One list, or one list per classification group (a within-group Pair Rank
 *  run) — each becomes its own NEW Weekly Ranks list. */
export function stashWeeklyRanksImport(imp: WeeklyRanksImport | WeeklyRanksImport[]): void {
  const list = Array.isArray(imp) ? imp : [imp];
  if (!list.length) return;
  pending = list;
  if (typeof window !== "undefined") {
    window.location.hash = "#/weekly-ranks";
    window.dispatchEvent(new CustomEvent(WEEKLY_RANKS_IMPORT_EVENT, { detail: list }));
  }
}

/** Returns the pending import(s) once. */
export function takeWeeklyRanksImport(): WeeklyRanksImport[] | null {
  const p = pending;
  pending = null;
  return p;
}

export function weeklyRanksImportPending(): boolean {
  return pending !== null;
}
