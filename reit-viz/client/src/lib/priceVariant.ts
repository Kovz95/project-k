// Price-variant inputs offered by the optimizers' Input Series picker
// (lib/inputSeriesSelector): the series an optimizer runs on instead of the
// plain close. Pure, index-aligned with the input bars.
//
//   close  — the close
//   hl2    — (high + low) / 2
//   ohlc4  — (open + high + low + close) / 4
//   heikin — Heikin-Ashi close, which is the bar's (O + H + L + C) / 4 (the
//            same value as OHLC/4; the HA open/high/low differ, not the close)
//   log    — natural log of the close (highs / lows are logged too, so
//            range-based indicators stay consistent)

export type PriceVariant = "close" | "hl2" | "ohlc4" | "heikin" | "log";

export const PRICE_VARIANT_LABELS: Record<PriceVariant, string> = {
  close: "Close",
  hl2: "HL/2",
  ohlc4: "OHLC/4",
  heikin: "Heikin Ashi",
  log: "Log Close",
};

/** The selection's price variant, or null for plain close / a workbook metric. */
export function priceVariantOf(sel: { kind?: string; series?: string } | null | undefined): PriceVariant | null {
  if (!sel || sel.kind === "workbook") return null;
  const s = sel.series;
  return s === "hl2" || s === "ohlc4" || s === "heikin" || s === "log" ? s : null;
}

export interface OhlcArrays {
  opens?: number[];
  highs: number[];
  lows: number[];
  closes: number[];
}

/** Transform OHLC arrays into the variant; returns new arrays (input untouched).
 *  Missing opens fall back to the close. Non-finite inputs stay NaN. */
export function applyPriceVariant<T extends OhlcArrays>(d: T, variant: PriceVariant | null): T {
  if (!variant || variant === "close") return d;
  const n = d.closes.length;
  const o = d.opens && d.opens.length === n ? d.opens : d.closes;
  const closes = new Array<number>(n);
  let highs = d.highs;
  let lows = d.lows;
  if (variant === "log") {
    const lg = (v: number) => (Number.isFinite(v) && v > 0 ? Math.log(v) : NaN);
    for (let i = 0; i < n; i++) closes[i] = lg(d.closes[i]);
    highs = d.highs.map(lg);
    lows = d.lows.map(lg);
  } else {
    for (let i = 0; i < n; i++) {
      const h = d.highs[i], l = d.lows[i], c = d.closes[i];
      closes[i] = variant === "hl2" ? (h + l) / 2 : (o[i] + h + l + c) / 4;
    }
  }
  return { ...d, closes, highs, lows };
}

/** An OHLCV result (lib/fetchTickerOHLCV) rewritten to the variant, on the
 *  dividend-ADJUSTED basis the optimizers use: opens/highs/lows are scaled by
 *  adj/close, the variant is computed from those, and closes === adjCloses so
 *  any later adj/close re-scaling is a no-op. Volumes / dates untouched. */
export function withPriceVariant<T extends { opens?: number[]; highs: number[]; lows: number[]; closes: number[]; adjCloses: number[] }>(
  r: T,
  variant: PriceVariant | null,
): T;
export function withPriceVariant<T extends { opens?: number[]; highs: number[]; lows: number[]; closes: number[]; adjCloses: number[] }>(
  r: T | null | undefined,
  variant: PriceVariant | null,
): T | null | undefined;
export function withPriceVariant<T extends { opens?: number[]; highs: number[]; lows: number[]; closes: number[]; adjCloses: number[] }>(
  r: T | null | undefined,
  variant: PriceVariant | null,
): T | null | undefined {
  if (!r || !variant || variant === "close") return r;
  const n = r.adjCloses.length;
  const opens = new Array<number>(n), highs = new Array<number>(n), lows = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const c = r.closes[i], a = r.adjCloses[i];
    const k = Number.isFinite(c) && c > 0 && Number.isFinite(a) ? a / c : 1;
    opens[i] = (r.opens?.[i] ?? c) * k;
    highs[i] = r.highs[i] * k;
    lows[i] = r.lows[i] * k;
  }
  const v = applyPriceVariant({ opens, highs, lows, closes: r.adjCloses.slice(0, n) }, variant);
  return { ...r, opens, highs: v.highs, lows: v.lows, closes: v.closes, adjCloses: v.closes };
}
