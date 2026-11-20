// buildBacktestResult + its result types — moved out of
// components/EvaluatorPanel.tsx (which re-exports them) so non-React code
// (lib/universalSweep, the nightly alert worker) can use it without pulling in
// a React component module.
import { HORIZONS, aggregateSignalProfiles, buildSignalProfile } from "@/lib/signalUtils";
import { horizonBars, type BarMode } from "@shared/barMode";

export interface SignalProfile {
  signalIdx?: number;
  returns: Record<string, number | null>;
  hitTarget: Record<string, boolean>;
  hitBand?: Record<string, boolean>;
}

export interface SignalDetailRow {
  num: number;
  date: string;
  entryPrice: number;
  returns: Record<string, number | null>;
  hitTarget: Record<string, boolean>;
}

export interface HorizonRow {
  horizon: string;
  count: number;
  hitRate: number;
  winRate: number;
  avgReturn: number;
  medianReturn: number;
  stdReturn: number;
  tStat: number;
  avgTrough: number;
}

export interface BacktestResult {
  count: number;
  rows: HorizonRow[];
  equityCurve: { date: string; cumReturn: number }[];
  signalCount: number;
  firstSignalDate: string | null;
  lastSignalDate: string | null;
  signals: SignalDetailRow[];
  profiles: SignalProfile[];
}

export function buildBacktestResult(
  prices: number[],
  dates: string[],
  signalIndices: number[],
  direction: "long" | "short",
  // Fraction units (0.05 = 5% favorable-excursion target), same convention
  // as forwardReturns.computeForwardProfile.
  targetPct = 0.05,
  cooldown = 0,
  benchmarkPrices?: number[],
  primaryHorizon = "1M",
  /** Bar size of `prices` (absent = daily): horizons stay calendar time (signalUtils). */
  bar?: BarMode | "hourly" | null
): BacktestResult {
  const side: "buy" | "sell" = direction === "long" ? "buy" : "sell";
  const profiles: SignalProfile[] = [];
  const signalDates: string[] = [];
  const entryPrices: number[] = [];
  let lastSignalIdx = -1;

  for (const idx of signalIndices) {
    if (cooldown > 0 && lastSignalIdx >= 0 && idx < lastSignalIdx + cooldown) continue;
    const profile = buildSignalProfile(
      prices,
      idx,
      targetPct,
      side,
      null,
      cooldown,
      benchmarkPrices,
      bar
    );
    profiles.push(profile);
    signalDates.push(dates[idx] ?? "");
    entryPrices.push(prices[idx]);
    lastSignalIdx = idx;
  }

  const agg = aggregateSignalProfiles(profiles, side);

  // A horizon shorter than half a bar (1W / 2W on monthly bars) has no row at all.
  const rows: HorizonRow[] = HORIZONS.filter(({ days }) => horizonBars(days, bar === "weekly" || bar === "monthly" ? bar : "daily") > 0).map(({ label }) => {
    const count = profiles.filter((p) => p.returns[label] !== null).length;
    const avgReturn = agg.avgReturn[label];
    const stdReturn = agg.stdReturn[label];
    const tStat =
      count > 1 && stdReturn > 0 ? avgReturn / (stdReturn / Math.sqrt(count)) : 0;
    return {
      horizon: label,
      count,
      hitRate: agg.hitRate?.[label] ?? 0,
      winRate: agg.winRate[label],
      avgReturn,
      medianReturn: agg.medianReturn[label],
      stdReturn,
      tStat,
      avgTrough: agg.avgTrough[label],
    };
  });

  const equityCurve: { date: string; cumReturn: number }[] = [];
  let cumRet = 0;
  for (let k = 0; k < profiles.length; k++) {
    const ret = profiles[k].returns[primaryHorizon];
    if (ret == null) continue;
    const adj = direction === "long" ? ret : -ret;
    cumRet += adj;
    equityCurve.push({ date: signalDates[k] ?? "", cumReturn: cumRet });
  }

  const signals: SignalDetailRow[] = profiles.map((p, k) => ({
    num: k + 1,
    date: signalDates[k] ?? "",
    entryPrice: entryPrices[k],
    returns: { ...p.returns },
    hitTarget: { ...p.hitTarget },
  }));

  return {
    count: profiles.length,
    rows,
    equityCurve,
    signalCount: profiles.length,
    firstSignalDate: signalDates[0] ?? null,
    lastSignalDate: signalDates[signalDates.length - 1] ?? null,
    signals,
    profiles,
  };
}
