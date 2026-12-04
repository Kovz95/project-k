// An alert's conditions → the indicators viz's Charts draws for them (merge
// plan P7), for "Open in Charts" from the alert pages. Only indicators both
// apps define the same way are carried: RSI, MACD, Bollinger Bands and the
// moving averages Charts has. The rest (HARSI above all: viz has its own
// HARSI, computed differently, and Charts has no HARSI pane) are named in
// `omitted`, so the hand-off says what it left out.

import type { HandoffFreq, HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { MA_KEYS } from "@/components/ChartPane";

export interface ConditionIndicators {
  indicators: HandoffIndicator[];
  /** Indicators in the conditions that Charts doesn't draw, e.g. ["HARSI"]. */
  omitted: string[];
}

const MA_SET = new Set<string>(MA_KEYS);
const num = (s: string | undefined, d: number) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** The bars an alert runs on, as a Charts indicator frequency. */
export function timeframeFreq(timeframe: string | undefined): HandoffFreq | undefined {
  if (timeframe === "1wk") return "weekly";
  if (timeframe === "1mo") return "monthly";
  return undefined;
}

export function conditionIndicators(conditions: string[], timeframe?: string): ConditionIndicators {
  const out: HandoffIndicator[] = [];
  const omitted = new Set<string>();
  const freq = timeframeFreq(timeframe);
  const add = (d: HandoffIndicator) => {
    const withFreq = freq ? { ...d, freq } : d;
    const key = JSON.stringify(withFreq);
    if (!out.some((x) => JSON.stringify(x) === key)) out.push(withFreq);
  };

  for (const raw of conditions) {
    const c = raw.trim();
    if (!c) continue;
    const lower = c.toLowerCase();
    let matched = false;

    // RSI on the close (an RSI of another input, e.g. rsi(14, input=obv()), isn't what Charts draws).
    for (const m of lower.matchAll(/\brsi\(\s*(\d+)\s*(,[^)]*)?\)/g)) {
      matched = true;
      if (m[2]) omitted.add("RSI of another series");
      else add({ kind: "builtin", key: "rsi", params: { period: num(m[1], 14) } });
    }

    // MACD: the shorthand conditions are 12/26/9; the long form names its periods.
    if (/\bmacd_(bullish_crossover|bearish_crossover|histogram_positive)\b/.test(lower)) {
      matched = true;
      add({ kind: "builtin", key: "macd", params: { fast: 12, slow: 26, signal: 9 } });
    }
    for (const m of lower.matchAll(/\bmacd\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
      matched = true;
      add({ kind: "builtin", key: "macd", params: { fast: num(m[1], 12), slow: num(m[2], 26), signal: num(m[3], 9) } });
    }

    // Bollinger Bands: the shorthand is 20 / 2.
    if (/^price_(above_upper|below_lower)_band\b/.test(lower)) {
      matched = true;
      add({ kind: "builtin", key: "bollinger", params: { period: 20, mult: 2 } });
    }
    for (const m of lower.matchAll(/\bbbands\(\s*(\d+)\s*,\s*([\d.]+)/g)) {
      matched = true;
      add({ kind: "builtin", key: "bollinger", params: { period: num(m[1], 20), mult: num(m[2], 2) } });
    }

    // Moving averages: "price_above_ma: 200 (SMA)", "ma_crossover: 50 > 200" (SMA), sma(50)…
    const short = /^price_(?:above|below|cross_above|cross_below)_ma:\s*(\d+)\s*(?:\(\s*(\w+)\s*\))?/.exec(lower);
    if (short) {
      matched = true;
      const t = (short[2] ?? "sma").toLowerCase();
      if (MA_SET.has(t)) add({ kind: "ma", maType: t, period: num(short[1], 200) });
      else omitted.add(t.toUpperCase());
    }
    const cross = /^ma_cross(?:over|under):\s*(\d+)\s*[<>]\s*(\d+)\s*(?:\(\s*(\w+)\s*\))?/.exec(lower);
    if (cross) {
      matched = true;
      const t = (cross[3] ?? "sma").toLowerCase();
      if (MA_SET.has(t)) {
        add({ kind: "ma", maType: t, period: num(cross[1], 50) });
        add({ kind: "ma", maType: t, period: num(cross[2], 200) });
      } else omitted.add(t.toUpperCase());
    }
    for (const m of lower.matchAll(/\b([a-z0-9]+)\(\s*(?:period\s*=\s*|length\s*=\s*)?(\d+)\s*\)/g)) {
      if (MA_SET.has(m[1])) {
        matched = true;
        add({ kind: "ma", maType: m[1], period: num(m[2], 20) });
      }
    }

    if (/\bharsi/.test(lower)) {
      matched = true;
      omitted.add("HARSI");
    }
    if (!matched) {
      const name = /^([a-z_]+?)(?:\(|:|\[|\s|$)/.exec(lower)?.[1];
      if (name && name !== "close" && name !== "open" && name !== "high" && name !== "low" && name !== "volume") omitted.add(name.toUpperCase());
    }
  }
  return { indicators: out, omitted: [...omitted] };
}
