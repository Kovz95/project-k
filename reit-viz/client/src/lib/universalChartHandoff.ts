// Universal Hit-Rate → Charts research view: the series a qualified setup was
// detected on (price, a valuation metric, or the A/B ratio) plus the chart
// indicator that matches its detector, so Plot shows exactly what fired.
// Signals without a chart renderer (DeMark, events, patterns, fundamentals'
// per-ticker resolved series…) still get a clean price/ratio pane + markers.

import { getCatalogSignal, paramsForBars } from "@/lib/universalSignalCatalog";
import { registryMaTypeParam, type HandoffIndicator, type HandoffSeries } from "@/lib/chartIndicatorHandoff";

export interface UniversalChartConfig {
  series?: HandoffSeries;
  indicators: HandoffIndicator[];
}

const num = (v: unknown, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** The Charts research view for a qualified setup. `barMode` = the bars the library was built
 *  on: on weekly / monthly every indicator computes on those bars (a weekly SMA 20/50 setup
 *  draws 20/50-WEEK lines, not 20/50-day ones); an indicator that already names its own
 *  frequency (the HARSI pullback's weekly pane) keeps it. */
export function universalChartConfig(signalId: string, presetId: string, subject: string, mode: "single" | "pair", barMode: "daily" | "weekly" | "monthly" = "daily"): UniversalChartConfig {
  const cfg = baseChartConfig(signalId, presetId, subject, mode, barMode);
  if (barMode === "daily") return cfg;
  return { ...cfg, indicators: cfg.indicators.map((d) => (d.freq ? d : { ...d, freq: barMode })) };
}

function baseChartConfig(signalId: string, presetId: string, subject: string, mode: "single" | "pair", barMode: "daily" | "weekly" | "monthly" = "daily"): UniversalChartConfig {
  // presetId binds "Valuation z (any metric)" to the metric the row was built on.
  const sig = getCatalogSignal(signalId, presetId);
  // The windows detection used on these bars (a 252d z on weekly bars = a 50-bar window).
  const p: Record<string, number | string> = paramsForBars(signalId, sig?.paramPresets.find((x) => x.id === presetId)?.params ?? {}, barMode);
  const legs = mode === "pair" ? subject.split("/") : null;
  const ratio: HandoffSeries | undefined = legs && legs.length === 2 ? { kind: "ratio", a: legs[0], b: legs[1], metric: "close" } : undefined;
  const zscore = (w: number): HandoffIndicator => ({ kind: "registry", id: "zscore", params: { window: w } });

  switch (signalId) {
    // ── Trendlines v2 break: show the engine's lines (the page adds the as-of anchor) ──
    case "tech.trendline_break":
      return { indicators: [{ kind: "autoTrendlines" }] };
    // ── MACD S/R: the levels overlay (+ the script's MACD pane for the cross signal) ──
    case "tech.macdsr_break":
    case "tech.macdsr_cross":
    case "tech.macdsr_cross_any": {
      const macdP = { fast: num(p.fast, 12), slow: num(p.slow, 26), signal: num(p.signal, 9), oscMa: p.oscMa === "SMA" ? 1 : 0, sigMa: p.sigMa === "SMA" ? 1 : 0 };
      return {
        indicators: [
          { kind: "registry", id: "macdsr", params: { ...macdP, breakRule: p.breakRule === "close" ? 1 : 0 } },
          ...(signalId !== "tech.macdsr_break" ? [{ kind: "registry" as const, id: "macdsrosc", params: macdP }] : []),
        ],
      };
    }
    // ── Valuation: the multiple / yield itself + its rolling z ──
    case "val.pffo_z":
    case "val.ev_ebitda_z":
    case "val.ffo_yield_z":
    case "val.any_z": {
      const metric = sig?.requires.valuation?.[0];
      return metric ? { series: { kind: "metric", metric }, indicators: [zscore(num(p.window, 252))] } : { indicators: [] };
    }
    case "val.div_yield_pctile":
      return { series: { kind: "metric", metric: "Dividend Yield" }, indicators: [] };

    // ── Price technicals ──
    case "tech.zscore_revert":
      return { indicators: [zscore(num(p.window, 63))] };
    case "tech.fracdiff_zscore":
      return { indicators: [{ kind: "registry", id: "fracdiff", params: { d: num(p.d, 0.4) } }, zscore(num(p.window, 126))] };
    case "tech.robustz_revert":
      return { indicators: [{ kind: "registry", id: "robustz", params: { window: num(p.window, 63) } }] };
    case "tech.pctile_extreme":
      return { indicators: [{ kind: "registry", id: "pctrank", params: { window: num(p.window, 252) } }] };
    case "tech.rsi_extreme":
      return { indicators: [{ kind: "builtin", key: "rsi", params: { period: num(p.period, 14) } }] };
    case "tech.ma_cross": {
      const t = String(p.type || "sma").toLowerCase();
      return { indicators: [{ kind: "ma", maType: t, period: num(p.fast, 20) }, { kind: "ma", maType: t, period: num(p.slow, 50) }] };
    }
    case "tech.dist_200ma":
      return { indicators: [{ kind: "ma", maType: "sma", period: num(p.period, 200) }, { kind: "registry", id: "madist", params: { period: num(p.period, 200), ...registryMaTypeParam("SMA") } }] };
    case "tech.momentum_thresh":
      return { indicators: [{ kind: "builtin", key: "roc", params: { period: num(p.lookback, 63) } }] };
    case "tech.roc_pctile":
      return { indicators: [{ kind: "builtin", key: "roc", params: { period: num(p.period, 21) } }] };
    case "tech.slow_stoch":
      return { indicators: [{ kind: "registry", id: "slowstoch", params: { kPeriod: num(p.k, 14), dPeriod: num(p.d, 3), slowing: num(p.slowing, 3) } }] };
    case "tech.ind_response": {
      // reversal rides along so the chart shows the same legs the backtest fired on.
      const shared = { source: Number(p.source) || 0, period: num(p.period, 14), history: num(p.history, 500), reversal: num(p.reversal, 0), tol: 0.2, minAnalogs: num(p.minAnalogs, 3) };
      return { indicators: [
        { kind: "registry", id: "indresp", params: { ...shared, show: 0 } },
        { kind: "registry", id: "indresplegs", params: shared },
      ] };
    }
    case "tech.bollinger_touch":
      return { indicators: [{ kind: "builtin", key: "bollinger", params: { period: num(p.period, 20), mult: num(p.mult, 2) } }] };
    case "tech.macd_cross":
      return { indicators: [{ kind: "builtin", key: "macd", params: { fast: num(p.fast, 12), slow: num(p.slow, 26), signal: num(p.signal, 9) } }] };
    // HARSI decile cell: the weekly × daily decile pane (RSI 7, the cell's settings).
    case "tech.harsi_mtf_cell":
      return { indicators: [{ kind: "registry", id: "harsimtf", params: { mode: p.mode === "fixed" ? 1 : 0, weeklyMode: 0, minHistory: 252, rsiLines: 0, rsiLength: 7 } }] };
    // HARSI pullback: the daily and weekly HARSI candles the flip is read on,
    // plus the decile pane at the preset's RSI length.
    case "tech.harsi_pullback": {
      const len = num(p.rsiLength, 14);
      const harsi = { rsiLength: len, candleSmoothing: 1, rsiSmoothed: 1, stochLength: 14, smoothK: 3, smoothD: 3, stochFit: 80, ob: 20 };
      return {
        indicators: [
          { kind: "registry", id: "harsi", params: harsi },
          { kind: "registry", id: "harsi", params: harsi, freq: "weekly" },
          { kind: "registry", id: "harsimtf", params: { mode: 0, weeklyMode: 0, minHistory: 252, rsiLines: 0, rsiLength: len } },
        ],
      };
    }
    // Seasonal edge: price + entry markers; the score itself is the "Seasonal edge <H>" metric.
    case "tech.seasonal_edge":
      return { indicators: [] };
    // Regime edge: price + entry markers; the edge itself is the "Regime edge <driver>" metric.
    case "event.regime_edge":
      return { indicators: [] };
    case "tech.williams_r":
      return { indicators: [{ kind: "registry", id: "williamsr", params: { period: num(p.period, 14) } }] };

    // ── Pair ratio signals ──
    case "pair.ratio_z":
      return { series: ratio, indicators: [zscore(num(p.window, 126))] };
    case "pair.ratio_rsi":
      return { series: ratio, indicators: [{ kind: "builtin", key: "rsi", params: { period: num(p.period, 14) } }] };
    case "pair.ratio_dist200":
      return { series: ratio, indicators: [{ kind: "ma", maType: "sma", period: 200 }, { kind: "registry", id: "madist", params: { period: 200, ...registryMaTypeParam("SMA") } }] };
  }
  return { series: ratio, indicators: [] };
}
