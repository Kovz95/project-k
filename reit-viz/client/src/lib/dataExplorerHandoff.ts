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
