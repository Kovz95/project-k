// A Trend Template row → Add Alert pre-fill: the seven price criteria on the
// template's own bars. The RS rating ranks a name against others, which an alert
// can't. Daily bars can't reach the 52-week high and low (alerts load about 248),
// so the weekly template carries more. Compared with the alert engine in
// scripts/condition-bridge.test.ts.

import { criterionHeader, criterionLabel, TREND_FRAMES, type CriterionId, type TrendFrame, type TrendTemplateParams } from "@/lib/trendTemplate";
import { TF_TO_ALERT, tooLong, type CarriedCondition, type LeftOut } from "./condition-bridge";
import { carriedEntry, leftOutNote } from "./setup-prefill";
import type { AlertPrefill } from "./create-alert";

const FRAME_TF = { daily: "D", weekly: "W", monthly: "M" } as const;

/** Each price criterion as an alert expression, and the bars it needs. */
export function trendCriteriaExpressions(frame: TrendFrame, p: TrendTemplateParams): (CarriedCondition & { id: CriterionId; bars: number })[] {
  const f = TREND_FRAMES[frame];
  const step = f.month * Math.max(1, Math.round(p.slopeMonths));
  const C = "Close[-1]", ma = (n: number, back = 1) => `sma(${n})[-${back}]`;
  const both = (a: string, b: string) => `(${a}) and (${b})`;
  const ratio = (x: number) => Number(x.toFixed(4));
  const row = (id: CriterionId, expression: string, bars: number, label = criterionLabel(id, frame)) => ({ id, expression, label, bars });
  return [
    row("c1", both(`${C} > ${ma(f.mid)}`, `${C} > ${ma(f.slow)}`), f.slow),
    row("c2", `${ma(f.mid)} > ${ma(f.slow)}`, f.slow),
    row("c3", `${ma(f.slow)} > ${ma(f.slow, 1 + step)}`, f.slow + step),
    row("c4", both(`${ma(f.fast)} > ${ma(f.mid)}`, `${ma(f.fast)} > ${ma(f.slow)}`), f.slow),
    row("c5", `${C} > ${ma(f.fast)}`, f.fast),
    row("c6", `${C} / lowest(Low, ${f.year})[-1] >= ${ratio(1 + p.aboveLowPct / 100)}`, f.year, `At least ${p.aboveLowPct}% above the 52-week low`),
    row("c7", `${C} / highest(High, ${f.year})[-1] >= ${ratio(1 - p.withinHighPct / 100)}`, f.year, `Within ${p.withinHighPct}% of the 52-week high`),
  ];
}

export function trendAlertPrefill(symbol: string, frame: TrendFrame, p: TrendTemplateParams, metric?: string | null): AlertPrefill {
  const from = "Trend Template";
  if (metric) return { symbol, from, note: `Conditions not carried over: the template read ${metric}, and alerts read prices.` };
  const leftOut: LeftOut[] = [];
  const conditions = trendCriteriaExpressions(frame, p).flatMap((c) => {
    const long = tooLong(c.bars, FRAME_TF[frame]);
    if (!long) return [carriedEntry(c)];
    leftOut.push({ label: c.label, reason: long });
    return [];
  });
  leftOut.push({ label: criterionHeader("c8", frame, p), reason: "it ranks the stock against others" });
  return { symbol, timeframe: TF_TO_ALERT[FRAME_TF[frame]], conditions, once: true, from, note: leftOutNote(leftOut) };
}
