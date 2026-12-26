// The Reversion Scanner's settings as the page opens with them (pages/Scanner.tsx), and what its "Alert me" saves,
// in one place: the page's state starts here, and a screen made off the page (the connector's research_screen)
// builds the same spec. Pure.

/** What a Scanner pair alert needs before it fires. Picked on real groups: a
 *  bucket with a direction and enough samples passes about 97% of pairs. 20-day
 *  windows overlap, so n overstates the evidence and the bar on it is high. The
 *  nightly list is the strongest `top` that clear the bar. */
export const SCANNER_PAIR_ALERT = { minN: 100, minTradeHit: 75, minMovePct: 3, top: 25 };
export type ScannerPairAlertRule = typeof SCANNER_PAIR_ALERT;

export type ScannerScanMode = "singles" | "pairs";
export const SCANNER_DEFAULTS = {
  scanMode: "singles" as ScannerScanMode,
  /** Singles read daily or weekly bars; pairs are daily. */
  scanBars: "daily" as "daily" | "weekly",
  /** A row with fewer past cases than this in its best bucket is small. */
  minN: 20,
};

/** The screen's name on a saved alert, after "Reversion Scanner · ". */
export const scannerScreenLabel = (mode: ScannerScanMode, names: number) => `${mode} · ${names} names`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts signalScanner reads it). `metric`: the series the
 *  signals read where it isn't the price (singles only). `bars`: the bars the scan runs on (weekly is singles'). */
export function scannerScreenSpec(a: {
  tickers: string[]; mode: ScannerScanMode; minN: number; pairRule: ScannerPairAlertRule; universe: unknown; metric: string | null; bars: "daily" | "weekly";
}) {
  return {
    tickers: a.tickers, mode: a.mode, minN: a.minN, pairRule: a.pairRule, universe: a.universe,
    ...(a.mode === "singles" && a.metric ? { metric: a.metric } : {}), ...(a.bars === "weekly" ? { bars: "weekly" } : {}),
  };
}
/** The line under "Alert me". */
export const scannerScreenSummary = (a: { names: number; mode: ScannerScanMode; minN: number; pairRule: ScannerPairAlertRule; metric: string | null }) =>
  `Every night: scan ${a.mode === "pairs" ? `${(a.names * (a.names - 1)) / 2} pairs` : `${a.names} names${a.metric ? ` with the signal on ${a.metric} (returns on price)` : ""}`} and report ${a.mode === "pairs" ? "pairs" : "names"} that newly enter a long/short signal bucket (n ≥ ${a.minN}).${a.mode === "pairs" ? ` Pairs need ${a.pairRule.minN}+ samples, ${a.pairRule.minTradeHit}%+ worked and a ${a.pairRule.minMovePct}%+ move; the strongest ${a.pairRule.top} are kept.` : ""}`;
