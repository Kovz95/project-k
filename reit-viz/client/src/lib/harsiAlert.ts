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

/** go-talib Rsi: 0 before bar `period` and where the average gain and loss are both about 0. Needs more than
 *  `period` bars (the engine panics, and reads an error, on fewer). */
export function talibRsi(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  if (period < 2 || n <= period) return out;
  let prev = x[0], gain = 0, loss = 0, today = 1;
  for (let i = period; i > 0; i--) {
    const v = x[today++];
    const d = v - prev;
    prev = v;
    if (d < 0) loss -= d; else gain += d;
  }
  loss /= period;
  gain /= period;
  let at = period;
  const put = () => {
    const s = gain + loss;
    out[at++] = !(-1e-14 < s && s < 1e-14) ? 100 * (gain / s) : 0;
  };
  put();
  while (today < n) {
    const v = x[today++];
    const d = v - prev;
    prev = v;
    loss *= period - 1;
    gain *= period - 1;
    if (d < 0) loss -= d; else gain += d;
    loss /= period;
    gain /= period;
    put();
  }
  return out;
}

/** go-talib Ema: the average of the first `period` values at bar period − 1, then k = 2 / (period + 1); 0 before. */
export function talibEma(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  if (period < 1 || n < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += x[i];
  let ma = sum / period;
  out[period - 1] = ma;
  for (let i = period; i < n; i++) {
    ma = (x[i] - ma) * k + ma;
    out[i] = ma;
  }
  return out;
}

/** go-talib Sma (a running total); 0 before bar period − 1. */
export function talibSma(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  if (period < 1 || n < period) return out;
  let total = 0, i = 0, trailing = 0;
  if (period > 1) for (; i < period - 1; i++) total += x[i];
  for (let at = period - 1; i < n; i++, at++) {
    total += x[i];
    const t = total;
    total -= x[trailing++];
    out[at] = t / period;
  }
  return out;
}

/** go-talib Wma (running sums); 0 before bar period − 1. */
export function talibWma(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  if (period < 1 || n < period) return out;
  if (period === 1) return x.slice();
  const divider = (period * (period + 1)) >> 1;
  let sum = 0, sub = 0, i = 0;
  for (let w = 1; i < period - 1; i++, w++) {
    sub += x[i];
    sum += x[i] * w;
  }
  let trailingValue = 0, trailing = 0;
  for (let at = period - 1; i < n; i++, at++) {
    sub += x[i];
    sub -= trailingValue;
    sum += x[i] * period;
    trailingValue = x[trailing++];
    out[at] = sum / divider;
    sum -= sub;
  }
  return out;
}

/** The engine's HMA (indicator/advanced.go computeHMA): TA-Lib WMAs, half and √ rounded down, run through their zeros. */
export function engineHma(x: number[], period: number): number[] {
  const half = Math.floor(period / 2);
  const root = Math.floor(Math.sqrt(period));
  const a = talibWma(x, half), b = talibWma(x, period);
  return talibWma(x.map((_, i) => 2 * a[i] - b[i]), root);
}

/** The engine's RMA (indicator/types.go): seeded with the first value, alpha = 1 / length. */
export function engineRma(x: number[], length: number): number[] {
  if (!x.length || length <= 0) return [];
  const alpha = 1 / length;
  const out = new Array<number>(x.length);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = alpha * x[i] + (1 - alpha) * out[i - 1];
  return out;
}

/** The first bar an MA of a complete series has a real reading (TA-Lib's lookback). */
function maStart(type: HarsiAlertMaType, period: number): number {
  if (type === "RMA") return 0;
  if (type === "HMA") return period - 1 + Math.floor(Math.sqrt(period)) - 1;
  return period - 1;
}

function maOf(x: number[], type: HarsiAlertMaType, period: number): number[] {
  switch (type) {
    case "SMA": return talibSma(x, period);
    case "EMA": return talibEma(x, period);
    case "HMA": return engineHma(x, period);
    case "WMA": return talibWma(x, period);
    case "RMA": return engineRma(x, period);
  }
}

/** The first bar each part of the engine's HARSI is real on n bars: the candles (`start`, the RSI's length), the RSI
 *  line and the MA. Null when the engine has nothing there (settings it refuses, or no more bars than the RSI's
 *  length: it errors). Charts draws the engine's numbers from these bars (lib/engine/charts.ts). */
export function harsiAlertStarts(n: number, o: HarsiAlertOptions): { start: number; rsiStart: number; maFrom: number } | null {
  if (!(o.period >= 2) || n <= o.period || !(o.maPeriod >= 2) || !(o.smoothing >= 0)) return null;
  const start = o.period;
  return { start, rsiStart: Math.max(start, o.smoothing > 1 ? o.smoothing - 1 : 0), maFrom: Math.max(start, maStart(o.maType, o.maPeriod)) };
}

/** The engine's HARSI on bars (high, low, close), every output as the engine reads it, null where it isn't real. */
export function harsiAlert(bars: readonly { high: number; low: number; close: number }[], o: HarsiAlertOptions): HarsiAlert {
  const n = bars.length;
  const none = () => new Array<number | null>(n).fill(null);
  const empty: HarsiAlert = { open: none(), high: none(), low: none(), close: none(), rsi: none(), ma: none(), flip: none(), start: n };
  const starts = harsiAlertStarts(n, o);
  if (!starts) return empty;

  const c = talibRsi(bars.map((b) => b.close), o.period).map((v) => v - 50);
  const h = talibRsi(bars.map((b) => b.high), o.period).map((v) => v - 50);
  const l = talibRsi(bars.map((b) => b.low), o.period).map((v) => v - 50);
  // The open's previous RSI: the bar before's, the first bar's own on the first.
  const oRsi = c.map((v, i) => (i === 0 ? v : c[i - 1]));
  const closeHA = c.map((v, i) => (oRsi[i] + Math.max(h[i], l[i]) + Math.min(h[i], l[i]) + v) / 4);
  const openHA = new Array<number>(n);
  openHA[0] = (oRsi[0] + c[0]) / 2;
  const sm = o.smoothing;
  for (let i = 1; i < n; i++) openHA[i] = (openHA[i - 1] * sm + closeHA[i - 1]) / (sm + 1);

  const rsiLine = o.smoothing > 1 ? talibEma(c, o.smoothing) : c;
  const ma = maOf(closeHA, o.maType, o.maPeriod);

  const { start, rsiStart, maFrom } = starts;
  const out: HarsiAlert = { ...empty, start };
  for (let i = start; i < n; i++) {
    out.open[i] = openHA[i];
    out.close[i] = closeHA[i];
    out.high[i] = Math.max(h[i], l[i], openHA[i], closeHA[i]);
    out.low[i] = Math.min(h[i], l[i], openHA[i], closeHA[i]);
    // Green when the close is above the open, else red; a flip is a change of colour from the bar before.
    const green = closeHA[i] > openHA[i], wasGreen = closeHA[i - 1] > openHA[i - 1];
    out.flip[i] = wasGreen && !green ? 1 : !wasGreen && green ? 2 : 0;
    if (i >= rsiStart) out.rsi[i] = rsiLine[i];
    if (i >= maFrom && i < ma.length) out.ma[i] = ma[i];
  }
  return out;
}
