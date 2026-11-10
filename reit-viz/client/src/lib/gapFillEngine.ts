// Gap Fill — per-name open-gap detection on adjusted daily OHLC. The page's
// Open gaps tab and its nightly alert (server/alerts/adapters.ts) run the same
// code. Detection is lib/gapAnalysis (full gaps); scripts/test-gap-analysis.ts
// pins it to the pre-engine loop row for row.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { detectGaps, fillOdds, DEFAULT_PCT_EDGES, type FillOdds, type GapBars, type GapEvent } from "@/lib/gapAnalysis";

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

  const events = detectGaps(item.ticker, adjustedDailyBars(sliced), {
    type: "full", minPct: minGapPct, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [],
  });
  let history: GapEvent[] | null = null;
  if (st.withOdds) {
    // Every full gap in the name's history up to the range end (the odds use only gaps before each row's date).
    const end = sliced.dates[n - 1];
    let cut = ohlcv.dates.length;
    while (cut > 0 && ohlcv.dates[cut - 1] > end) cut--;
    const all = { ...ohlcv, dates: ohlcv.dates.slice(0, cut), opens: ohlcv.opens.slice(0, cut), highs: ohlcv.highs.slice(0, cut), lows: ohlcv.lows.slice(0, cut), closes: ohlcv.closes.slice(0, cut), adjCloses: ohlcv.adjCloses.slice(0, cut) };
    history = detectGaps(item.ticker, adjustedDailyBars(all), { type: "full", minPct: 0, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [] });
  }
  const out: GapRow[] = [];
  for (const e of events) {
    if (dirFilter !== "both" && e.dir !== dirFilter) continue;
    if (e.filled && !includeFilled) continue;
    const row = toRow(item, e, currentPrice);
    if (history) row.odds = fillOdds(history, e.dir, e.sizePct, DEFAULT_PCT_EDGES, 20, e.date);
    out.push(row);
  }
  return { rows: out };
}
