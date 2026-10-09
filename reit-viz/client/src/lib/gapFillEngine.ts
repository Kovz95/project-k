// Gap Fill — per-name open-gap detection on adjusted daily OHLC, moved
// verbatim out of pages/GapFillScreener.tsx (handleRun) so the page and its
// nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";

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
}

export interface GapScanSettings { dateRange: any; minGapPct: number; dirFilter: "both" | "up" | "down" | string; includeFilled: boolean }

/** One name's gap rows (or why it was skipped), exactly as handleRun builds them. */
export async function scanGapsItem(item: { ticker: string; name?: string }, st: GapScanSettings): Promise<{ rows: GapRow[] } | { skip: string }> {
  const { dateRange, minGapPct, dirFilter, includeFilled } = st;
  const out: GapRow[] = [];
      const ohlcv = await fetchTickerOHLCV(item.ticker);
      if (!ohlcv.dates.length) return { skip: "no data" };
      const sliced = sliceDateRange(ohlcv, dateRange);
      const n = sliced.adjCloses.length;
      if (n < MIN_BARS) return { skip: `only ${n} bars in range (need ${MIN_BARS})` };
      // Adjusted OHLC: scale highs/lows into adj space (same as Levels & Trendlines).
      const closes = sliced.adjCloses;
      const highs = sliced.highs.map((h: number, idx: number) => {
        const c = sliced.closes[idx], ac = sliced.adjCloses[idx];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? h * (ac / c) : h;
      });
      const lows = sliced.lows.map((l: number, idx: number) => {
        const c = sliced.closes[idx], ac = sliced.adjCloses[idx];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? l * (ac / c) : l;
      });
      const dates = sliced.dates;
      const currentPrice = closes[n - 1];
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) return { skip: "bad last close" };

      for (let t = 1; t < n; t++) {
        const prevHigh = highs[t - 1], prevLow = lows[t - 1];
        const curLow = lows[t], curHigh = highs[t];
        if (![prevHigh, prevLow, curLow, curHigh].every((v) => Number.isFinite(v) && v > 0)) continue;

        let direction: "up" | "down" | null = null;
        let fillLevel = 0;
        let gapSizePct = 0;
        if (curLow > prevHigh) {
          direction = "up";
          fillLevel = prevHigh;
          gapSizePct = ((curLow - prevHigh) / prevHigh) * 100;
        } else if (curHigh < prevLow) {
          direction = "down";
          fillLevel = prevLow;
          gapSizePct = ((prevLow - curHigh) / prevLow) * 100;
        }
        if (!direction || gapSizePct < minGapPct) continue;
        if (dirFilter !== "both" && direction !== dirFilter) continue;

        // Scan forward for a fill.
        let filled = false;
        let fillIdx = -1;
        for (let u = t + 1; u < n; u++) {
          if (direction === "up" ? lows[u] <= fillLevel : highs[u] >= fillLevel) { filled = true; fillIdx = u; break; }
        }
        if (filled && !includeFilled) continue;

        out.push({
          ticker: item.ticker,
          name: item.name || item.ticker,
          direction,
          gapDate: dates[t],
          gapSizePct,
          fillLevel,
          farLevel: direction === "up" ? curLow : curHigh,
          currentPrice,
          pctToFill: (fillLevel / currentPrice - 1) * 100,
          daysOpen: (filled ? fillIdx : n - 1) - t,
          filled,
          fillDate: filled ? dates[fillIdx] : null,
        });
      }
  return { rows: out };
}
