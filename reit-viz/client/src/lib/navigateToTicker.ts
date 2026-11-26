// navigateToTicker: open a single ticker on the Charts page.
// (navigateToPairs lives in @/lib/navigateToPairs — it pushes pair state and
//  navigates to a clean "#/pairs"; don't reintroduce a URL-query variant here.)

import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";

/** Display name of the page the click came from, for the Charts banner
 *  ("#/short-interest" → "Short Interest"). */
function currentPageLabel(): string {
  if (typeof window === "undefined") return "Charts";
  const path = window.location.hash.replace(/^#\/?/, "").split(/[?/]/)[0];
  if (!path) return "Charts";
  return path.split("-").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

/** Opens a ticker on Charts as a temporary research view: the user's own
 *  layout is parked ("Restore my layout"), and Charts offers "Back" to the
 *  page the click came from — the same hand-off as every table's chart icon
 *  (OpenInChartsButton). It used to rewrite the ?ticker= query param, which
 *  swapped the symbol inside the user's saved layout. */
export function navigateToTicker(ticker: string, source?: string): void {
  if (typeof window === "undefined") return;
  const sym = (ticker || "").trim();
  if (!sym) return;
  const src = source ?? currentPageLabel();
  const name = sym.startsWith("BASKET:") ? sym : sym.toUpperCase();
  // keepSignals: emitChartSignals ("Show on chart") stores its dates, then opens through here.
  sendConfigToCharts({ ticker: sym, label: `${name} · ${src}`, source: src, indicators: [] }, { keepSignals: true });
}
