// Small icon button that opens a ticker on the Charts tab as a temporary view
// (lib/chartIndicatorHandoff.sendConfigToCharts): the user's own Charts layout
// is parked and comes back with "Restore my layout", and Charts offers a
// "← Back" to the page the click came from. Used by the Universe tables
// (Workbook + Global) and the Baskets manager (members, and the basket
// itself as `BASKET:<id>`) so any listed name is one click from its chart.
import { LineChart } from "lucide-react";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { pairToCharts } from "@/lib/pairToCharts";

export function OpenInChartsButton({
  ticker,
  source,
  label,
  testId,
  className = "",
  iconClassName = "w-3 h-3",
  pairB,
}: {
  /** A chartable symbol: workbook ticker, Yahoo symbol, or Global scope symbol. */
  ticker: string | null | undefined;
  /** Shown on the Charts research-view banner, e.g. "Universe · Global". */
  source: string;
  /** Display name; defaults to the symbol (pass the basket name for BASKET: ids). */
  label?: string;
  testId?: string;
  className?: string;
  iconClassName?: string;
  /** Open the ticker ÷ pairB ratio (the Charts RELVAL pane, lib/pairToCharts) instead of the ticker. */
  pairB?: string;
}) {
  const sym = (ticker ?? "").trim();
  if (!sym) return null;
  // Basket ids are case-sensitive; plain symbols display upper-case.
  const b = (pairB ?? "").trim().toUpperCase();
  const name = label ?? (b ? `${sym.toUpperCase()}/${b}` : sym.startsWith("BASKET:") ? sym : sym.toUpperCase());
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (b) pairToCharts(sym, b, `${name} · ${source}`, []);
        else sendConfigToCharts({ ticker: sym, label: `${name} · ${source}`, source, indicators: [] }, { keepSignals: true });
      }}
      className={`inline-flex items-center align-middle ${/(^|\s)text-/.test(className) ? "" : "text-muted-foreground hover:text-primary"} ${className}`}
      title={`Open ${name} on the Charts tab`}
      aria-label={`Open ${name} on the Charts tab`}
      data-testid={testId}
    >
      <LineChart className={iconClassName} />
    </button>
  );
}
