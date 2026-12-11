// Universal Screener row → Add Alert pre-fill (merge plan P7), for
// CreateAlertButton (viz/create-alert.tsx). Screener signals fire on a cross
// ("RSI crosses into 30"); the alert conditions test a state ("RSI below 30"),
// so these hand-offs switch on "Alert once per setup" (trigger_on_change),
// which fires on the first bar the state holds: the same bar as the cross.
// Signals the alert app has no exact equivalent for open with the ticker only.
// The bars each one fires on are compared with the alert engine's in
// scripts/condition-bridge.test.ts and stockalert/expr/viz_parity_test.go.

import { getCatalogSignal, paramsForBars, type SignalDirection } from "@/lib/universalSignalCatalog";
import type { AlertCondition, AlertPrefill } from "./create-alert";
import { closeOperand, tooLong } from "./condition-bridge";
import { carriedEntry } from "./setup-prefill";

const BAR_TIMEFRAME = { daily: "1d", weekly: "1wk", monthly: "1mo" } as const;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

const BAR_TF = { daily: "D", weekly: "W", monthly: "M" } as const;

/** A signal written as an alert expression: the state it enters, and the bars that needs. */
export function universalSignalExpression(signalId: string, p: Record<string, number | string>, direction: SignalDirection): { expression: string; bars: number } | null {
  const long = direction === "long";
  const at = (a: string, b = "") => (long ? a : b);
  switch (signalId) {
    case "tech.ma_cross": {
      const type = String(p.type ?? "sma").toUpperCase();
      const fast = closeOperand(type, num(p.fast)), slow = closeOperand(type, num(p.slow));
      return fast && slow ? { expression: `${fast.op}[-1] ${at(">", "<")} ${slow.op}[-1]`, bars: slow.bars } : null;
    }
    case "tech.dist_200ma": {
      const ma = closeOperand("SMA", num(p.period) || 200), d = num(p.dist);
      return ma && d > 0 ? { expression: `Close[-1] / ${ma.op}[-1] ${at("<=", ">=")} ${(1 + (long ? -d : d) / 100).toFixed(4)}`, bars: ma.bars } : null;
    }
    case "tech.momentum_thresh": {
      const roc = closeOperand("ROC", num(p.lookback));
      return roc ? { expression: `${roc.op}[-1] ${at(">=", "<")} 0`, bars: roc.bars } : null;
    }
    case "tech.slow_stoch": {
      const [k, d, slowing] = [num(p.k), num(p.d), num(p.slowing)];
      if (!(k > 0) || !(d > 0) || !(slowing > 0)) return null;
      // Not slow_stoch_k: its %K smoothing is always 3.
      return { expression: `stoch_k(${k}, ${slowing}, ${d})[-1] ${at(`>= ${num(p.os ?? 20)}`, `<= ${num(p.ob ?? 80)}`)}`, bars: k + d + slowing };
    }
    case "tech.williams_r":
      return num(p.period) > 1 ? { expression: `willr(${num(p.period)})[-1] ${at(`>= ${num(p.low)}`, `<= ${num(p.high)}`)}`, bars: num(p.period) } : null;
    case "tech.supertrend_flip":
      return num(p.period) > 1 && num(p.mult) > 0 ? { expression: `supertrend(${num(p.period)}, multiplier=${num(p.mult).toFixed(1)})[-1] ${at("> 0", "< 0")}`, bars: 15 * num(p.period) } : null;
    case "tech.donchian_break":
      return num(p.period) > 1 ? { expression: `Close[-1] ${at(`> donchian_upper(${num(p.period)})[-2]`, `< donchian_lower(${num(p.period)})[-2]`)}`, bars: num(p.period) + 1 } : null;
    case "event.52wk_break":
      return num(p.window) > 1 ? { expression: `Close[-1] ${at(`> highest(Close, ${num(p.window)})[-2]`, `< lowest(Close, ${num(p.window)})[-2]`)}`, bars: num(p.window) + 1 } : null;
    case "tech.demarker_extreme":
      return num(p.period) > 1 ? { expression: `td_demarker(${num(p.period)})[-1] ${at(`<= ${num(p.low)}`, `>= ${num(p.high)}`)}`, bars: 2 * num(p.period) } : null;
    default:
      return null;
  }
}

/** The alert condition for a Universal Screener setup, when the alert app has the same one. */
export function universalSetupCondition(signalId: string, presetId: string, direction: SignalDirection, barMode: "daily" | "weekly" | "monthly" = "daily"): AlertCondition | null {
  const sig = getCatalogSignal(signalId, presetId);
  const preset = sig?.paramPresets.find((x) => x.id === presetId);
  if (!preset) return null;
  const p = paramsForBars(signalId, preset.params, barMode);
  const long = direction === "long";
  const expressionCondition = (): AlertCondition | null => {
    const e = universalSignalExpression(signalId, p, direction);
    if (!e || tooLong(e.bars, BAR_TF[barMode])) return null;
    return carriedEntry({ expression: e.expression, label: `${sig!.label} ${preset.label}` });
  };
  switch (signalId) {
    case "tech.rsi_extreme":
    case "pair.ratio_rsi": {
      const period = num(p.period);
      const level = num(long ? p.low : p.high);
      if (!(period > 0) || !Number.isFinite(level)) return null;
      return long
        ? { category: "rsi", type: "rsi_oversold", params: { rsiPeriod: period, oversoldLevel: level } }
        : { category: "rsi", type: "rsi_overbought", params: { rsiPeriod: period, overboughtLevel: level } };
    }
    case "tech.macd_cross":
      // The alert's MACD conditions are 12/26/9 only.
      if (num(p.fast) !== 12 || num(p.slow) !== 26 || num(p.signal) !== 9) return null;
      return { category: "macd", type: long ? "macd_bullish_crossover" : "macd_bearish_crossover", params: {} };
    case "tech.bollinger_touch": {
      const period = num(p.period);
      const mult = num(p.mult);
      if (!(period > 0) || !(mult > 0)) return null;
      return { category: "bollinger", type: long ? "price_below_lower_band" : "price_above_upper_band", params: { bbPeriod: period, bbStd: mult } };
    }
    case "tech.ma_cross": {
      // The alert form's crossover is SMA only, and fast-over-slow only; the rest go as an expression.
      if (String(p.type ?? "sma").toLowerCase() !== "sma" || !long) return expressionCondition();
      const fast = num(p.fast);
      const slow = num(p.slow);
      if (!(fast > 0) || !(slow > 0)) return null;
      return { category: "moving_average", type: "ma_crossover", params: { fastPeriod: fast, slowPeriod: slow } };
    }
    default:
      return expressionCondition();
  }
}

/** The pre-fill for a Universal Screener row. A signal on a metric (row.source) has no alert
 *  equivalent (alerts read prices), so it opens with the ticker only. */
export function universalSetupPrefill(
  row: { subject: string; signalId: string; presetId: string; direction: SignalDirection; signalLabel: string; paramsLabel: string; source?: string },
  barMode: "daily" | "weekly" | "monthly" = "daily",
): AlertPrefill {
  const cond = row.source ? null : universalSetupCondition(row.signalId, row.presetId, row.direction, barMode);
  const from = `Universal Screener: ${row.signalLabel} ${row.paramsLabel} (${row.direction})`;
  return cond
    ? { symbol: row.subject, timeframe: BAR_TIMEFRAME[barMode], conditions: [cond], once: true, from }
    : { symbol: row.subject, timeframe: BAR_TIMEFRAME[barMode], from: `${from}, no matching alert condition` };
}
