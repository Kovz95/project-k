/**
 * Hand-off into the Data Explorer's company view (the fundamentals tear
 * sheet lives there): any surface can ask the explorer to show a ticker —
 * sessionStorage carries it across a route change, a window event reaches an
 * explorer that is already mounted, and the Data Management dialog closes so
 * the sheet is visible (the coverage panel opens tear sheets from inside it).
 */
export const DATA_EXPLORER_TICKER_KEY = "reit-viz:data-explorer-ticker";
export const DATA_EXPLORER_TICKER_EVENT = "reit-viz:data-explorer-ticker";
export const CLOSE_DATA_MANAGER_EVENT = "reit-viz:close-data-manager";

export function openTearSheet(ticker: string): void {
  const t = ticker.toUpperCase();
  try { sessionStorage.setItem(DATA_EXPLORER_TICKER_KEY, t); } catch { /* private mode */ }
  window.dispatchEvent(new Event(CLOSE_DATA_MANAGER_EVENT));
  window.dispatchEvent(new CustomEvent(DATA_EXPLORER_TICKER_EVENT, { detail: t }));
  if (!/^#\/data(\?|$)/.test(window.location.hash)) window.location.hash = "#/data";
}

/** The pending hand-off, consumed once (the explorer reads it on mount). */
export function takeDataExplorerTicker(): string | null {
  try {
    const t = sessionStorage.getItem(DATA_EXPLORER_TICKER_KEY);
    if (t) sessionStorage.removeItem(DATA_EXPLORER_TICKER_KEY);
    return t || null;
  } catch { return null; }
}

// A cold-loaded explorer restores its saved workspace (its own active ticker)
// around the same time it applies a hand-off; the hand-off is the user's last
// click, so a restore within a few seconds of one must not override it.
let applied: { ticker: string; at: number } | null = null;
export function markHandoffApplied(ticker: string): void { applied = { ticker: ticker.toUpperCase(), at: Date.now() }; }
/** The ticker of a hand-off applied in the last `maxMs` (default 10 s), else null. */
export function recentHandoff(maxMs = 10_000): string | null {
  return applied && Date.now() - applied.at <= maxMs ? applied.ticker : null;
}
