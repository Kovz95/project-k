// Analogs on a pair: the A ÷ B ratio as one price series. Shared by the page and
// the nightly alert check (server/alerts/adapters.ts analogSetup), so a pair alert
// reads exactly the bars the page showed. Pure.
import type { OHLCVResult } from "@/lib/fetchTickerOHLCV";

type Px = Pick<OHLCVResult, "dates" | "opens" | "highs" | "lows" | "closes" | "adjCloses">;

/** A's dates where B also has a price. A ratio has one value a day, so open, high
 *  and low are that value; adjusted closes divide to the total-return ratio. */
export function ratioOhlcv(a: Px, b: Px): Px {
  const at = new Map(b.dates.map((d, i) => [d, i] as const));
  const keep: number[] = [];
  a.dates.forEach((d, i) => {
    const k = at.get(d);
    if (k != null && b.closes[k] > 0 && b.adjCloses[k] > 0) keep.push(i);
  });
  const closes = keep.map((i) => a.closes[i] / b.closes[at.get(a.dates[i])!]);
  return {
    dates: keep.map((i) => a.dates[i]),
    opens: closes, highs: closes, lows: closes, closes,
    adjCloses: keep.map((i) => a.adjCloses[i] / b.adjCloses[at.get(a.dates[i])!]),
  };
}
