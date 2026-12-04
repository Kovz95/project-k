// Universal Screener row → Add Alert pre-fill (merge plan P7), for
// CreateAlertButton (viz/create-alert.tsx). Screener signals fire on a cross
// ("RSI crosses into 30"); the alert conditions test a state ("RSI below 30"),
// so these hand-offs switch on "Alert once per setup" (trigger_on_change),
// which fires on the first bar the state holds: the same bar as the cross.
// Signals the alert app has no exact equivalent for open with the ticker only.

import { getCatalogSignal, paramsForBars, type SignalDirection } from "@/lib/universalSignalCatalog";
import type { AlertCondition, AlertPrefill } from "./create-alert";

const BAR_TIMEFRAME = { daily: "1d", weekly: "1wk", monthly: "1mo" } as const;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/** The alert condition for a Universal Screener setup, when the alert app has the same one. */
export function universalSetupCondition(signalId: string, presetId: string, direction: SignalDirection, barMode: "daily" | "weekly" | "monthly" = "daily"): AlertCondition | null {
  const sig = getCatalogSignal(signalId, presetId);
  const preset = sig?.paramPresets.find((x) => x.id === presetId);
  if (!preset) return null;
  const p = paramsForBars(signalId, preset.params, barMode);
  const long = direction === "long";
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
      // The alert's crossover is SMA only, and fast-over-slow only.
      if (String(p.type ?? "sma").toLowerCase() !== "sma" || !long) return null;
      const fast = num(p.fast);
      const slow = num(p.slow);
      if (!(fast > 0) || !(slow > 0)) return null;
      return { category: "moving_average", type: "ma_crossover", params: { fastPeriod: fast, slowPeriod: slow } };
    }
    default:
      return null;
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
