// "Open in Charts" for an alert's ticker, shown on inbox cards, alert rows and
// scanner results. This app has no charts, so here it renders nothing. viz,
// where these pages also run, supplies its own version of this module
// (reit-viz/client/src/stock-alerts/viz/chart-link.tsx, swapped in by
// reit-viz/scripts/stock-alerts-port.mjs) that opens the ticker on viz's
// Charts page, with the alert's indicators where viz draws the same ones and a
// marker on the trigger.

export type ChartLinkProps = {
  /** The symbol as stored here (FMP), or a ratio's first leg. */
  ticker: string;
  /** A ratio's second leg. */
  ticker2?: string;
  exchange?: string;
  isin?: string;
  /** "1h" | "1d" | "1wk" | … */
  timeframe?: string;
  /** The alert's condition strings, e.g. "rsi(14)[-1] < 30". */
  conditions?: string[];
  /** When it triggered (ISO time), for a marker on that bar. */
  triggeredAt?: string | null;
  /** Where the click came from, shown on Charts ("Inbox", "Alerts", "Scanner"). */
  source: string;
  className?: string;
};

export const ChartLink: (props: ChartLinkProps) => null = () => null;
