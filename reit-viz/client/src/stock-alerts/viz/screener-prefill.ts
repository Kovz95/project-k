// A Stock Screener match → Add Alert pre-fill. Only conditions on the close
// carry over (alerts read prices, not P/FFO or yields), and only indicators both
// engines calculate the same way (viz/condition-bridge.ts). The rest are named
// in the note. Compared with the alert engine in scripts/condition-bridge.test.ts.

import { conditionLabel, condFreqOf, isAlertCondition, OPERATOR_LABELS, type IndicatorConfig, type ScreenerCondition } from "@/lib/stockScreenerEngine";
import type { AlertTests } from "@/lib/stockScreenerEngine";
import type { Timeframe } from "@/lib/mtfData";
import { closeOperand, TF_TO_ALERT, tooLong, type CarriedCondition, type LeftOut } from "./condition-bridge";
import { carriedEntry, leftOutNote } from "./setup-prefill";
import type { AlertPrefill } from "./create-alert";

const FREQ_TF = { daily: "D", weekly: "W", monthly: "M" } as const;
const isClose = (m: string | undefined) => (m ?? "").toLowerCase() === "close";

const sideLabel = (metric: string | undefined, ind?: IndicatorConfig) =>
  ind ? `${ind.type.startsWith("MACD") ? ind.type : `${ind.type}(${ind.period})`}${isClose(metric) ? "" : ` of ${metric}`}` : metric ?? "";

/** "RSI(14) < 30". */
export function screenerConditionLabel(c: ScreenerCondition): string {
  const right =
    c.rightType === "value" ? String(c.rightValue ?? 0)
      : c.rightType === "percentile" ? `its ${c.rightPercentile ?? 50}th percentile`
        : sideLabel(c.rightMetric, c.rightIndicator);
  return `${sideLabel(c.leftMetric, c.leftIndicator)} ${OPERATOR_LABELS[c.operator]} ${right}`;
}

/** The Screener's own HMA rounds half the period and its square root; the alert
 *  engine cuts them down. The two are the same average only where that agrees. */
const hmaAgrees = (p: number) => p % 2 === 0 && Math.round(Math.sqrt(p)) === Math.floor(Math.sqrt(p));

/** One Screener condition as an alert expression on its own bars, or why not. */
export function screenerConditionToAlert(c: ScreenerCondition): ({ ok: true; tf: Timeframe; bars: number } & CarriedCondition) | ({ ok: false } & LeftOut) {
  const label = screenerConditionLabel(c);
  const no = (reason: string) => ({ ok: false as const, label, reason });
  const tf = FREQ_TF[condFreqOf(c)];
  if ((c.sourceType ?? "metric") !== "metric") return no("it compares the stock with another one");
  if (!isClose(c.leftMetric)) return no(`it reads ${c.leftMetric}, and alerts read prices`);
  if ((c.lookbackMode ?? "now") !== "now") return no("it looks for any past day in a window, and alerts test the latest bar");
  if (c.rightType === "percentile") return no("it ranks the value against its own past, which the alert engine does differently");
  const side = (ind?: IndicatorConfig) =>
    !ind ? { op: "Close", bars: 1 } : ind.type === "HMA" && !hmaAgrees(ind.period) ? null : closeOperand(ind.type, ind.period);
  const left = side(c.leftIndicator);
  if (!left) return no(`the two apps calculate ${c.leftIndicator!.type} differently`);
  let right: { op: string; bars: number; number?: boolean };
  if (c.rightType === "value") {
    if (typeof c.rightValue !== "number" || !Number.isFinite(c.rightValue)) return no("it has no value to compare with");
    right = { op: String(c.rightValue), bars: 0, number: true };
  } else {
    if (!isClose(c.rightMetric)) return no(`it reads ${c.rightMetric}, and alerts read prices`);
    const r = side(c.rightIndicator);
    if (!r) return no(`the two apps calculate ${c.rightIndicator!.type} differently`);
    right = r;
  }
  const cross = c.operator === "crosses_above" || c.operator === "crosses_below";
  const bars = Math.max(left.bars, right.bars) + (cross ? 1 : 0);
  const long = tooLong(bars, tf);
  if (long) return no(long);
  const l = (n: number) => `${left.op}[-${n}]`, r = (n: number) => (right.number ? right.op : `${right.op}[-${n}]`);
  const expression = !cross
    ? `${l(1)} ${c.operator} ${r(1)}`
    : c.operator === "crosses_above"
      ? `(${l(1)} > ${r(1)}) and (${l(2)} <= ${r(2)})`
      : `(${l(1)} < ${r(1)}) and (${l(2)} >= ${r(2)})`;
  return { ok: true, tf, bars, expression, label };
}

type Carried = { ok: true; timeframe: AlertTests["timeframe"]; tests: CarriedCondition[] } | ({ ok: false } & LeftOut);

/** An alert condition is already in the alert engine's words: it carries as it
 *  is, except that an alert has no "any of the last n bars". */
function alertConditionToAlert(c: ScreenerCondition): Carried {
  const a = c.alert;
  if (!a?.tests.length) return { ok: false, label: conditionLabel(c), reason: "it has no test in it" };
  if (a.lookbackBars) return { ok: false, label: conditionLabel(c), reason: "it looks for any of several bars, and alerts test the latest one" };
  if (a.logic === "AND" || a.tests.length === 1) return { ok: true, timeframe: a.timeframe, tests: a.tests };
  return { ok: true, timeframe: a.timeframe, tests: [{ expression: a.tests.map((t) => `(${t.expression})`).join(" or "), label: a.tests.map((t) => t.label).join(" or ") }] };
}

/** The pre-fill for a match of these conditions. */
export function screenerAlertPrefill(symbol: string, conditions: ScreenerCondition[]): AlertPrefill {
  const from = "Stock Screener";
  const results = conditions.map((c): Carried => {
    if (isAlertCondition(c)) return alertConditionToAlert(c);
    const r = screenerConditionToAlert(c);
    return r.ok ? { ok: true, timeframe: TF_TO_ALERT[r.tf], tests: [{ expression: r.expression, label: r.label }] } : r;
  });
  const note = leftOutNote(results.flatMap((r) => (r.ok ? [] : [{ label: r.label, reason: r.reason }])));
  const groups = (["1h", "1d", "1wk", "1mo"] as const).flatMap((timeframe) => {
    const list = results.flatMap((r) => (r.ok && r.timeframe === timeframe ? r.tests.map(carriedEntry) : []));
    return list.length ? [{ timeframe, conditions: list }] : [];
  });
  if (!groups.length) return { symbol, from, ...(note ? { note } : {}) };
  return {
    symbol,
    timeframe: groups[0].timeframe,
    ...(groups.length === 1 ? { conditions: groups[0].conditions } : { groups }),
    once: true,
    from,
    ...(note ? { note } : {}),
  };
}
