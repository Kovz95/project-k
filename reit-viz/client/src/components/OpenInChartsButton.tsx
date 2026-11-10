// Small icon button that opens a ticker on the Charts tab as a temporary view
// (lib/chartIndicatorHandoff.sendConfigToCharts): the user's own Charts layout
// is parked and comes back with "Restore my layout", and Charts offers a
// "← Back" to the page the click came from. Used by the Universe tables
// (Workbook + Global) so any listed name is one click from its chart.
import { LineChart } from "lucide-react";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";

export function OpenInChartsButton({
  ticker,
  source,
  testId,
  className = "",
}: {
  /** A chartable symbol: workbook ticker, Yahoo symbol, or Global scope symbol. */
  ticker: string | null | undefined;
  /** Shown on the Charts research-view banner, e.g. "Universe · Global". */
  source: string;
  testId?: string;
  className?: string;
}) {
  const sym = (ticker ?? "").trim();
  if (!sym) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        sendConfigToCharts({ ticker: sym, label: `${sym.toUpperCase()} · ${source}`, source, indicators: [] });
      }}
      className={`inline-flex items-center align-middle text-muted-foreground hover:text-primary ${className}`}
      title={`Open ${sym.toUpperCase()} on the Charts tab`}
      aria-label={`Open ${sym.toUpperCase()} on the Charts tab`}
      data-testid={testId}
    >
      <LineChart className="w-3 h-3" />
    </button>
  );
}
