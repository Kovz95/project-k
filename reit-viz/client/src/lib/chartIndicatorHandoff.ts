// Research → Charts indicator hand-off (docs/screeners-optimizers-merge-plan.md §8.3).
//
// An optimizer / screener row describes the indicator configuration it found
// (MA 50/200 crossover, RSI 14 zones, Slow Stoch 14/3, Z-score window 63, …)
// as a list of HandoffIndicator descriptors. sendConfigToCharts() stores them
// in sessionStorage under `reit-viz:chart-indicators:<TICKER>` and jumps to
// Charts for that ticker; ChartArea drains the slot on arrival and applies each
// descriptor to the ticker's price pane through the existing per-instance
// indicator API (setMaLines / setInstances) — the same descriptors the
// IndicatorsPanel already renders, so nothing new is drawn by hand.
//
// Optional `signals` (dated entries of the config) ride along through
// lib/chartBridge so the chart shows the indicator AND the entries. Every
// payload carries `source: "research:<page>"` so the Charts side can list and
// clear what came from research separately from the user's own indicators.
//
// Only what Charts can render is expressible here: MA types (MA_KEYS), the
// built-in instance indicators (rsi / macd / atr / roc / stochastic / obv /
// bollinger) and registry ids (slowstoch, zscore, madist, maslope, williamsr…).
// HARSI / TVA / EWO have no chart renderer; their pages hand off signals only.

import { emitChartSignals, type ChartSignal } from "@/lib/chartBridge";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { markResearchOrigin } from "@/lib/researchReturn";
import { MA_TYPES as REGISTRY_MA_TYPES } from "@/lib/maEngine";

export type HandoffFreq = "chart" | "weekly" | "monthly";

export type HandoffIndicator =
  | { kind: "ma"; maType: string; period: number; freq?: HandoffFreq }
  | { kind: "builtin"; key: "rsi" | "macd" | "atr" | "roc" | "stochastic" | "obv" | "bollinger"; params: Record<string, number>; freq?: HandoffFreq }
  | { kind: "registry"; id: string; params: Record<string, number>; freq?: HandoffFreq };

export interface ChartIndicatorHandoff {
  ticker: string;
  /** Human label of the config, e.g. "EMA 20 × SMA 50 crossover". */
  label: string;
  /** "research:<page-key>" — see lib/researchRegistry keys. */
  source: string;
  indicators: HandoffIndicator[];
  /** Optional dated entries for the same config (drawn as vertical lines). */
  signals?: ChartSignal[];
  createdAt: number;
}

const PREFIX = "reit-viz:chart-indicators:";
const MAX_AGE_MS = 60 * 60 * 1000;

export const MA_TYPE_KEYS = ["sma", "ema", "hma", "wma", "dema", "tema", "kama", "frama", "t3", "alma", "lsma", "slsma"] as const;

/** Map an optimizer's MA type label ("EMA", "Hull", "SMMA"…) onto a Charts MA key; null when Charts has no such line. */
export function toChartMaType(label: string | undefined | null): string | null {
  if (!label) return null;
  const s = String(label).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const alias: Record<string, string> = {
    sma: "sma", simple: "sma", ema: "ema", exponential: "ema", hma: "hma", hull: "hma", wma: "wma", weighted: "wma",
    dema: "dema", tema: "tema", kama: "kama", frama: "frama", t3: "t3", alma: "alma", lsma: "lsma", linreg: "lsma", slsma: "slsma",
  };
  const k = alias[s];
  return k && (MA_TYPE_KEYS as readonly string[]).includes(k) ? k : null;
}

/** MA label → the `maType` option index of the registry indicators (maslope / madist); {} when unknown (registry default). */
export function registryMaTypeParam(label: string | undefined | null): { maType?: number } {
  const k = toChartMaType(label);
  const i = k ? REGISTRY_MA_TYPES.findIndex((t) => t.toLowerCase() === k) : -1;
  return i >= 0 ? { maType: i } : {};
}

const slot = (ticker: string) => PREFIX + ticker.toUpperCase();

export function writeIndicatorHandoff(payload: Omit<ChartIndicatorHandoff, "createdAt"> & { createdAt?: number }): void {
  const full: ChartIndicatorHandoff = { ...payload, ticker: payload.ticker.toUpperCase(), createdAt: payload.createdAt ?? Date.now() };
  try { sessionStorage.setItem(slot(full.ticker), JSON.stringify(full)); } catch {}
}

/** Read AND clear the slot for a ticker (Charts side). Expired slots are dropped. */
export function consumeIndicatorHandoff(ticker: string): ChartIndicatorHandoff | null {
  try {
    const raw = sessionStorage.getItem(slot(ticker));
    if (!raw) return null;
    sessionStorage.removeItem(slot(ticker));
    const parsed = JSON.parse(raw) as ChartIndicatorHandoff;
    if (!parsed || !Array.isArray(parsed.indicators)) return null;
    if (typeof parsed.createdAt === "number" && Date.now() - parsed.createdAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Peek without clearing (probes / diagnostics). */
export function peekIndicatorHandoff(ticker: string): ChartIndicatorHandoff | null {
  try { const raw = sessionStorage.getItem(slot(ticker)); return raw ? (JSON.parse(raw) as ChartIndicatorHandoff) : null; } catch { return null; }
}

/**
 * Store the config for `ticker` and jump to Charts. With signals the jump goes
 * through chartBridge (which also draws the entries); without, plain
 * navigateToTicker. Both are full reloads — research results survive them
 * (docs §8.1) and Charts offers "← Back to Research".
 */
export function sendConfigToCharts(payload: Omit<ChartIndicatorHandoff, "createdAt">): void {
  const ticker = payload.ticker.toUpperCase();
  if (!ticker || ticker.includes("/") || ticker.startsWith("BASKET:")) return;
  writeIndicatorHandoff({ ...payload, ticker });
  // Charts shows "← Back to Research" and returns to the page (or hub) the Plot came from.
  markResearchOrigin();
  const signals = (payload.signals ?? []).filter((s) => s && typeof s.date === "string" && s.date.length > 0);
  if (signals.length) emitChartSignals({ ticker, label: payload.label, signals: signals.map((s) => ({ ...s, ticker })) });
  else navigateToTicker(ticker);
}
