// Since one-indicator-library step 8 (2026-12-21) this module keeps the alert version's settings and the bars it starts
// on; the indicator itself is the alert engine's, through lib/engine/charts (harsiAlert).
//
// The alert engine's own HARSI on Charts' bars, number for number (docs/indicator-set-parity-plan.md §5, step 4):
// stockalert/indicator/advanced.go computeHARSI and the four functions read from it, harsi_close (the candle close),
// harsi_rsi (the RSI line), harsi_ma (an MA of the close) and harsi_flip (2 on a red-to-green bar, 1 on green-to-red).
// It is not Charts' own HARSI (lib/harsi, what harsi_charts_* reads): the engine builds Heikin-Ashi candles from the
// RSIs of the close, high and low, centred on 0 (about ±50); Charts' takes the RSI of the Heikin-Ashi close.
//
// The routines are TA-Lib's as the engine runs them (go-talib). Its RSI writes 0 on the warm-up bars (−50 once
// centred) and on a window without movement; its EMA starts from the average of the first N values, the warm-up's
// included; its SMA and WMA write 0 before their first reading. The candles' open is recursive, so it carries that
// start forward: everything is computed from the first bar as the engine does, and drawn from the first bar each
// reading is real. Pure and worker-safe (no chart import).

export const HARSI_ALERT_MA_TYPES = ["SMA", "EMA", "HMA", "WMA", "RMA"] as const;
export type HarsiAlertMaType = (typeof HARSI_ALERT_MA_TYPES)[number];

export interface HarsiAlertOptions {
  /** The RSI length (harsi_*'s timeperiod, harsi_ma's harsi_period). */
  period: number;
  /** The candle open's blend: open = (open[-1]·s + close[-1]) / (s + 1). Above 1 it also smooths the RSI line (EMA). */
  smoothing: number;
  /** harsi_ma's MA, over the candle close. */
  maPeriod: number;
  maType: HarsiAlertMaType;
}

export interface HarsiAlert {
  /** The candles (null before `start`): open, close, and high/low for drawing (the RSIs of high and low, and the body). */
  open: (number | null)[];
  high: (number | null)[];
  low: (number | null)[];
  close: (number | null)[];
  /** harsi_rsi: RSI(close) − 50, EMA-smoothed when the smoothing is above 1. */
  rsi: (number | null)[];
  /** harsi_ma. */
  ma: (number | null)[];
  /** harsi_flip: 0, 1 (green to red) or 2 (red to green). */
  flip: (number | null)[];
  /** The first bar the RSI is real; the bar count when there is none (too few bars: the engine errors). */
  start: number;
}

/** The first bar an MA of a complete series has a real reading (TA-Lib's lookback). */
function maStart(type: HarsiAlertMaType, period: number): number {
  if (type === "RMA") return 0;
  if (type === "HMA") return period - 1 + Math.floor(Math.sqrt(period)) - 1;
  return period - 1;
}

/** The first bar each part of the engine's HARSI is real on n bars: the candles (`start`, the RSI's length), the RSI
 *  line and the MA. Null when the engine has nothing there (settings it refuses, or no more bars than the RSI's
 *  length: it errors). Charts draws the engine's numbers from these bars (lib/engine/charts.ts). */
export function harsiAlertStarts(n: number, o: HarsiAlertOptions): { start: number; rsiStart: number; maFrom: number } | null {
  if (!(o.period >= 2) || n <= o.period || !(o.maPeriod >= 2) || !(o.smoothing >= 0)) return null;
  const start = o.period;
  return { start, rsiStart: Math.max(start, o.smoothing > 1 ? o.smoothing - 1 : 0), maFrom: Math.max(start, maStart(o.maType, o.maPeriod)) };
}
