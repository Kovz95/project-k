// Hand-off into the Universal Hit-Rate screener's signal picker (see
// components/BacktestInUniversalButton). One-shot slot from lib/alerts.
export const UNIVERSAL_SIGNALS_HANDOFF = "handoff:universal-signals";

export interface UniversalSignalsHandoff {
  /** UNIVERSAL_SIGNAL_CATALOG ids, e.g. "event.gap_reversion". */
  signalIds: string[];
  from: string;
  /** The source page's timeframe (absent = leave Universal's Bars as they are). */
  barMode?: "daily" | "weekly" | "monthly";
}

/** Catalog events matching each screen-only geometry page. */
export const GAP_FILL_SIGNALS = ["event.gap_reversion"];
export const LEVELS_SIGNALS = ["tech.trendline_break", "tech.sr_break", "tech.macdsr_break", "tech.pattern_breakout", "tech.donchian_break", "event.channel_break"];
export const PATTERN_SIGNALS = ["tech.pattern_breakout"];
