// ATR, Stochastic, OBV and VWAP as Charts draws them (docs/indicator-set-parity-plan.md step 4).
//
// On a stock's own candles they are the alert engine's indicators:
//   - ATR from the true range, seeded as TA-Lib seeds it (`atr`);
//   - the Stochastic from the highs and lows, with no slowing (`stoch_k(k, 1, d)`, `stoch_d(k, 1, d)`);
//   - OBV from the volume, starting at the first bar's volume as TA-Lib's does (`obv`);
//   - VWAP as a rolling average of (H+L+C)/3 weighted by volume over `period` bars (`vwap(20)`).
// A pair's candles are the engine's ratio candles (lib/ratioCandles: high ÷ high, low ÷ low, volume 0), so the same
// rules give the scan's numbers on a pair; a pair trades nothing, so OBV is flat and VWAP has no reading, as the
// engine's. On a line without candles (a metric, a transform) the line stands in as o=h=l=c bars, which gives the
// close-only versions: the true range becomes |change in close|, the Stochastic reads the high and low of closes. OBV
// and VWAP need volume through the last bar. The stored volume stops at the workbook's last day, and the days the daily
// update adds after it have none; without it each bar counts as one share.
// The lines are the engine's (lib/engine/charts atrLine, stochLines, obvLine, vwapLine, one-indicator-library step 8);
// this module keeps what Charts decides around them: which bars an indicator reads, whether they carry volume, and the
// panel's note.

import type { OhlcBar } from "./indicators";
import { indicatorCandles, keepRatioTag, ratioTagOf } from "./ratioCandles";

type Pt = { time: string | number; value: number };

/** The candles under a line, one per point (same times, same order), or null when any point has none. The caller
 *  decides whether the line is the stock's own close. A pair's candles must also be the line's own closes (its legs'
 *  closes divided): a line from other prices (a leg's adjusted closes) would mix two sources, so its closes stand in. */
export function candlesUnder(line: readonly Pt[], drawn: unknown): OhlcBar[] | null {
  // A pair's drawn candles become the engine's (lib/ratioCandles).
  const candles = indicatorCandles(drawn);
  const bars = Array.isArray(candles) ? (candles as OhlcBar[]) : [];
  if (!bars.length || !line.length) return null;
  const byTime = new Map<string, OhlcBar>(bars.map((b) => [String(b.time), b]));
  const out: (OhlcBar | undefined)[] = line.map((p) => byTime.get(String(p.time)));
  if (!out.every((b): b is OhlcBar => !!b)) return null;
  if (ratioTagOf(candles)) {
    const same = out.every((b, i) => Math.abs(b.close - line[i].value) <= 1e-9 * Math.max(1, Math.abs(b.close)));
    if (!same) return null;
  }
  return keepRatioTag(candles, out);
}

/** Whether the bars carry volume: a pair's (all 0, as the engine's) don't. */
export function hasVolume(bars: readonly OhlcBar[]): boolean {
  const v = volumesOf(bars);
  return !!v && v.some((x) => x !== 0);
}

/** What an indicator reads: the candles when they match the line bar for bar, else the line as o=h=l=c bars. */
export function indicatorBars(line: readonly Pt[], candles: OhlcBar[] | null | undefined): { bars: OhlcBar[]; candles: boolean } {
  if (candles && candles.length === line.length && candles.every((b, i) => String(b.time) === String(line[i].time))) {
    return { bars: candles, candles: true };
  }
  return { bars: line.map((p) => ({ time: p.time as string, open: p.value, high: p.value, low: p.value, close: p.value })), candles: false };
}

/** A week's or month's volume as its days are added: the sum, kept only while the latest day has one, so a period
 *  running past the stored volume has none. */
export function periodVolume(sum: number | undefined, next: number | undefined): number | undefined {
  return Number.isFinite(next) ? (Number.isFinite(sum) ? (sum as number) : 0) + (next as number) : undefined;
}

/** Each bar's volume, when the bars carry it through the last one; a gap before that counts as none traded. */
export function volumesOf(bars: readonly OhlcBar[]): number[] | null {
  if (!bars.length || !Number.isFinite(bars[bars.length - 1].volume)) return null;
  return bars.map((b) => (Number.isFinite(b.volume) ? (b.volume as number) : 0));
}

/** The default period of the engine's `vwap`. */
export const VWAP_PERIOD = 20;

/** The series title's note for a line read without what it needs. */
export function sourceNote(candles: boolean, needsVolume: boolean, volume: boolean): string {
  if (!candles) return " (close only)";
  return needsVolume && !volume ? " (no volume)" : "";
}
