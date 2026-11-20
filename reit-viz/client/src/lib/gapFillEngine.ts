// Gap Fill — per-name open-gap detection on adjusted daily OHLC. The page's
// Open gaps tab and its nightly alert (server/alerts/adapters.ts) run the same
// code. Detection is lib/gapAnalysis (full gaps); scripts/test-gap-analysis.ts
// pins it to the pre-engine loop row for row.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { detectGaps, fillOdds, DEFAULT_PCT_EDGES, type FillOdds, type GapBars, type GapEvent } from "@/lib/gapAnalysis";
import { barKey, isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor } from "@shared/usMarketCalendar";

export const MIN_BARS = 60;

export interface GapRow {
  ticker: string;
  name: string;
  direction: "up" | "down";
  gapDate: string;
  gapSizePct: number;   // size of the gap itself, %
  fillLevel: number;    // adjusted price that closes the gap
  farLevel?: number;    // the gap's other edge (up: gap day's low; down: gap day's high)
  currentPrice: number; // last adjusted close
  pctToFill: number;    // (fillLevel / currentPrice − 1) × 100
  daysOpen: number;     // trading bars since the gap (to fill date when filled)
  filled: boolean;
  fillDate: string | null;
  /** This name's history for gaps of this direction and size bucket (page only, not the alert). */
  odds?: FillOdds | null;
}

export interface GapScanSettings {
  dateRange: any; minGapPct: number; dirFilter: "both" | "up" | "down" | string; includeFilled: boolean;
  /** Attach historical fill odds (full history up to the range end; 20-bar horizon). */
  withOdds?: boolean;
  /** Bar size (frequency plan F3 #11): weekly full gaps = a week's low above the prior week's high
   *  (or high below its low), on weekly OHLC. The unfinished current week can fill a gap but never
   *  makes one. Odds horizon 20 days → 4 weeks. Absent = daily. */
  bars?: "daily" | "weekly";
}

/** Weekly OHLC from daily GapBars (Monday-based weeks): open = first, high = max, low = min,
 *  close = last, volume = sum; dated (and keyed) by the week's last trading day. */
export function weeklyGapBars(b: GapBars): GapBars {
  const out: GapBars = { freq: "weekly", keys: [], dates: [], opens: [], highs: [], lows: [], closes: [], volumes: b.volumes ? [] : null };
  let key = Number.NaN;
  for (let i = 0; i < b.dates.length; i++) {
    const k = barKey(b.dates[i].slice(0, 10), "weekly");
    if (k !== key) {
      key = k;
      out.keys.push(b.keys[i]); out.dates.push(b.dates[i]); out.opens.push(b.opens[i]); out.highs.push(b.highs[i]); out.lows.push(b.lows[i]); out.closes.push(b.closes[i]);
      if (out.volumes && b.volumes) out.volumes.push(b.volumes[i]);
      continue;
    }
    const j = out.dates.length - 1;
    out.keys[j] = b.keys[i]; out.dates[j] = b.dates[i];
    if (!(Number.isFinite(out.opens[j]))) out.opens[j] = b.opens[i];
    if (b.highs[i] > out.highs[j]) out.highs[j] = b.highs[i];
    if (b.lows[i] < out.lows[j]) out.lows[j] = b.lows[i];
    out.closes[j] = b.closes[i];
    if (out.volumes && b.volumes) out.volumes[j] += b.volumes[i];
  }
  return out;
}

/** Adjusted daily OHLC as GapBars: highs/lows/opens scaled into adjusted-close space. */
export function adjustedDailyBars(d: { dates: string[]; opens?: number[]; highs: number[]; lows: number[]; closes: number[]; adjCloses: number[]; volumes?: number[] }): GapBars {
  const scale = (v: number, idx: number) => {
    const c = d.closes[idx], ac = d.adjCloses[idx];
    return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? v * (ac / c) : v;
  };
  return {
    freq: "daily",
    keys: d.dates,
    dates: d.dates,
    opens: d.dates.map((_, i) => (d.opens && Number.isFinite(d.opens[i]) ? scale(d.opens[i], i) : NaN)),
    highs: d.highs.map(scale),
    lows: d.lows.map(scale),
    closes: d.adjCloses,
    volumes: d.volumes && d.volumes.length === d.dates.length ? d.volumes : null,
  };
}

const toRow = (item: { ticker: string; name?: string }, e: GapEvent, currentPrice: number): GapRow => ({
  ticker: item.ticker,
  name: item.name || item.ticker,
  direction: e.dir,
  gapDate: e.date,
  gapSizePct: e.sizePct,
  fillLevel: e.fillLevel,
  farLevel: e.edge,
  currentPrice,
  pctToFill: (e.fillLevel / currentPrice - 1) * 100,
  daysOpen: e.filled ? (e.barsToFill as number) : e.avail,
  filled: e.filled,
  fillDate: e.fillKey,
});

/** One name's gap rows (or why it was skipped). */
export async function scanGapsItem(item: { ticker: string; name?: string }, st: GapScanSettings): Promise<{ rows: GapRow[] } | { skip: string }> {
  const { dateRange, minGapPct, dirFilter, includeFilled } = st;
  const ohlcv = await fetchTickerOHLCV(item.ticker);
  if (!ohlcv.dates.length) return { skip: "no data" };
  const sliced = sliceDateRange(ohlcv, dateRange);
  const n = sliced.adjCloses.length;
  if (n < MIN_BARS) return { skip: `only ${n} bars in range (need ${MIN_BARS})` };
  const currentPrice = sliced.adjCloses[n - 1];
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return { skip: "bad last close" };

  const weekly = st.bars === "weekly";
  const toBars = (d: Parameters<typeof adjustedDailyBars>[0]) => (weekly ? weeklyGapBars(adjustedDailyBars(d)) : adjustedDailyBars(d));
  const bars = toBars(sliced);
  // The current week isn't over: it can fill a gap (that already happened) but can't make one.
  const lastI = bars.closes.length - 1;
  const formingLast = weekly && !isPeriodComplete(bars.dates[lastI].slice(0, 10), "weekly", holidayCalendarFor(item.ticker));
  const events = detectGaps(item.ticker, bars, {
    type: "full", minPct: minGapPct, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [],
  }).filter((e) => !(formingLast && e.i === lastI));
  let history: GapEvent[] | null = null;
  if (st.withOdds) {
    // Every full gap in the name's history up to the range end (the odds use only gaps before each row's date).
    const end = sliced.dates[n - 1];
    let cut = ohlcv.dates.length;
    while (cut > 0 && ohlcv.dates[cut - 1] > end) cut--;
    const all = { ...ohlcv, dates: ohlcv.dates.slice(0, cut), opens: ohlcv.opens.slice(0, cut), highs: ohlcv.highs.slice(0, cut), lows: ohlcv.lows.slice(0, cut), closes: ohlcv.closes.slice(0, cut), adjCloses: ohlcv.adjCloses.slice(0, cut) };
    history = detectGaps(item.ticker, toBars(all), { type: "full", minPct: 0, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [] });
  }
  const out: GapRow[] = [];
  for (const e of events) {
    if (dirFilter !== "both" && e.dir !== dirFilter) continue;
    if (e.filled && !includeFilled) continue;
    const row = toRow(item, e, currentPrice);
    if (history) row.odds = fillOdds(history, e.dir, e.sizePct, DEFAULT_PCT_EDGES, weekly ? 4 : 20, e.date);
    out.push(row);
  }
  return { rows: out };
}
