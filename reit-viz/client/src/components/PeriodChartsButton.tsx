// Icon button: open a seasonal window's every-year period on Charts (lib/periodCharts).
// Loads the window's paths on click (server for workbook names, bars for composites).
import { useState } from "react";
import { CalendarRange, Loader2 } from "lucide-react";
import type { SeasonalPaths } from "@shared/seasonalScan";
import { seasonalBands, openPeriodInCharts, rangeForYears } from "@/lib/periodCharts";

export function PeriodChartsButton({ symbol, label, source, bullish, load, testId, className = "" }: {
  /** Ticker, "A/B" pair or BASKET:<id>; null = not chartable. */
  symbol: string | null | undefined;
  label: string;
  source: string;
  bullish: boolean;
  load: () => Promise<SeasonalPaths>;
  testId?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!symbol) return null;
  return (
    <button
      type="button"
      className={`inline-flex items-center text-muted-foreground hover:text-primary align-middle ${className}`}
      title={err || "Period in Charts: this window shaded in every year (green/red = went the pattern's way, grey = didn't, amber = this year)"}
      onClick={async (e) => {
        e.stopPropagation();
        if (busy) return;
        setBusy(true); setErr("");
        try {
          const paths = await load();
          const bands = seasonalBands(paths, bullish);
          if (!bands.length) throw new Error("No priced years for this window");
          openPeriodInCharts(symbol, label, source, bands, rangeForYears(paths.years.length + (paths.current ? 1 : 0)));
        } catch (x: any) { setErr(String(x?.message ?? x)); }
        finally { setBusy(false); }
      }}
      onMouseDown={(e) => e.stopPropagation()}
      data-testid={testId}
    >
      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CalendarRange className="w-3 h-3" />}
    </button>
  );
}
