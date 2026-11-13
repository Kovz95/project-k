// Seasonal group calls — page side (docs/seasonal-group-calls-plan.md G0/G1): turn the
// Seasonal Patterns rows the tables show into the engine's plain window records.
// Lives apart from lib/seasonalGroupCalls (pure, worker-safe) because the relevance
// helpers in lib/seasonalWindows import React-side modules.
import { seasonalWindowPool, liveTrack, type SeasonalPatternRow } from "./seasonalWindows";
import type { SGWindowIn } from "./seasonalGroupCalls";

export interface GroupWindowOpts {
  /** Pair rows: the two legs, numerator first (use lib/pairSet's legs, never split("/") — BRK/A). */
  legsOf?: (ticker: string) => [string, string] | null;
  /** Basket rows: the classification group an auto basket stands for (null = not a group basket). */
  basketGroupOf?: (ticker: string) => { level: string; value: string } | null;
}

/** Live and upcoming windows (within `lookaheadDays`) of the visible rows, placed in time. */
export function buildGroupWindows(rows: SeasonalPatternRow[], today: Date, lookaheadDays: number, opts: GroupWindowOpts = {}): SGWindowIn[] {
  const out: SGWindowIn[] = [];
  // "vs scope" rows (isEx) carry the name they stand for in `exOf` (their ticker is "EXR ÷ scope").
  const exOf = new Map(rows.filter((r: any) => r.isEx && r.exOf).map((r: any) => [r.ticker as string, r.exOf as string]));
  // "vs own group" rows (isIn) carry the name (inOf) and its group (inLevel / inGroup).
  const inOf = new Map(rows.filter((r: any) => r.isIn && r.inOf).map((r: any) => [r.ticker as string, { name: r.inOf as string, level: r.inLevel as string, value: r.inGroup as string }]));
  for (const it of seasonalWindowPool(rows, today, lookaheadDays, "all")) {
    if (it.daysUntilEnd < 0) continue; // recently ended — the Upcoming panel keeps a week of them
    const bullish = it.direction === "bullish";
    const base = {
      subject: it.ticker as string,
      bullish,
      tStat: it.window.tStat as number,
      daysUntilStart: it.daysUntilStart as number,
      daysUntilEnd: it.daysUntilEnd as number,
      label: `${it.window.startLabel} → ${it.window.endLabel}`,
      against: liveTrack(it.window, bullish) === "against",
    };
    const inInfo = inOf.get(it.ticker);
    const exName = exOf.get(it.ticker);
    if (inInfo) {
      out.push({ ...base, kind: "within", legs: [inInfo.name], basketGroup: { level: inInfo.level, value: inInfo.value } });
    } else if (exName) {
      out.push({ ...base, kind: "excess", legs: [exName] });
    } else if (it.isPair) {
      const legs = opts.legsOf?.(it.ticker) ?? null;
      if (legs) out.push({ ...base, kind: "pair", legs });
    } else if (it.isBasket) {
      const g = opts.basketGroupOf?.(it.ticker) ?? null;
      if (g) out.push({ ...base, kind: "basket", legs: [], basketGroup: g });
    } else {
      out.push({ ...base, kind: "single", legs: [it.ticker] });
    }
  }
  return out;
}
