// Pattern Screener engine (moved out of pages/PatternScreener.tsx so the page
// and its nightly alert — server/alerts/adapters.ts — run the same code):
// config → detector options, per-item loaders (ticker OHLC, A/B ratio,
// basket aggregate), and the per-item pattern + channel detection.
import { fetchTickerOHLCV, type OHLCVResult } from "@/lib/fetchTickerOHLCV";
import { finishRuleForDates, splitForming } from "@shared/formingPeriod";
import { getYahooPairsRatio, type PairRatioData } from "@/lib/yahooPairsRatio";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { detectPatterns, getDefaultPatternOptions, detectChannels, getDefaultChannelOptions } from "@/lib/computeAutoTrendlines";

export interface PatternDef {
  id: string;
  label: string;
  dir: 1 | -1 | 0;
}

export interface ScreenerConfig {
  /** Bars the detectors run on (Charts' pattern panel offers the same). */
  timeframe: "daily" | "weekly" | "monthly";
  patternsEnabled: boolean;
  patternPivotLookback: number;
  patternMinR2: number;
  /** 0–100, same scale/default as Charts' Pattern panel. */
  patternSensitivity: number;
  patternMinTouches: number;
  patternMinBars: number;
  patternMaxBars: number;
  patternLookbackBars: number;
  patternEnabled: Record<string, boolean>;
  channelsEnabled: boolean;
  channelMinR2: number;
  channelMinContainment: number;
  channelMinTouches: number;
  channelStdevMult: number;
  channelMaxChannels: number;
  channelLookbacks: number[];
  channelTypes: Record<string, boolean>;
  minConfidence: number;
  maxAgeBars: number;
  directionFilter: string;
}

export interface HitLine {
  kind: "resistance" | "support";
  date1: string;
  price1: number;
  date2: string;
  price2: number;
  dashed?: boolean;
}

export interface ScreenerHit {
  kind: "pattern" | "channel";
  ticker: string;
  scope: string;
  type: string;
  label: string;
  direction: 1 | -1 | 0;
  confidence: number;
  /** Fit R² — channels only; null on pattern rows (the detector has no fit R²). */
  r2: number | null;
  touches: number;
  startTime: string;
  endTime: string;
  ageBars: number;
  /** 2-point line geometry of the hit (pattern sides/necklines, channel
   *  upper/lower) so "Chart" can seed exactly what was found instead of
   *  relying on Charts re-detecting with its own settings. */
  geom?: HitLine[];
}

export interface OHLCBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export const PATTERN_DEFS: PatternDef[] = [
  { id: "asc_triangle", label: "Asc Triangle", dir: 1 },
  { id: "desc_triangle", label: "Desc Triangle", dir: -1 },
  { id: "sym_triangle", label: "Sym Triangle", dir: 0 },
  { id: "rising_wedge", label: "Rising Wedge", dir: -1 },
  { id: "falling_wedge", label: "Falling Wedge", dir: 1 },
  { id: "rectangle", label: "Rectangle", dir: 0 },
  { id: "head_shoulders", label: "H&S", dir: -1 },
  { id: "inv_head_shoulders", label: "Inverse H&S", dir: 1 },
  { id: "double_top", label: "Double Top", dir: -1 },
  { id: "double_bottom", label: "Double Bottom", dir: 1 },
  { id: "triple_top", label: "Triple Top", dir: -1 },
  { id: "triple_bottom", label: "Triple Bottom", dir: 1 },
  { id: "cup_handle", label: "Cup & Handle", dir: 1 },
  { id: "inv_cup_handle", label: "Inv Cup & Handle", dir: -1 },
  { id: "bull_flag", label: "Bull Flag", dir: 1 },
  { id: "bear_flag", label: "Bear Flag", dir: -1 },
  { id: "bull_pennant", label: "Bull Pennant", dir: 1 },
  { id: "bear_pennant", label: "Bear Pennant", dir: -1 },
  // Only keys emitted by lib/detectChartPatterns (via detectPatterns) belong
  // here; rounding tops/bottoms are not implemented.
];

export function getPatternLabel(id: string): string {
  return PATTERN_DEFS.find((p) => p.id === id)?.label ?? id;
}

export function matchesDirectionFilter(dir: number, filter: string): boolean {
  if (filter === "any") return true;
  if (filter === "bull") return dir === 1;
  if (filter === "bear") return dir === -1;
  return dir === 0;
}

// ---------------------------------------------------------------------------
// Build detector options from config
// ---------------------------------------------------------------------------
export function buildPatternOptions(config: ScreenerConfig) {
  return {
    ...getDefaultPatternOptions(),
    pivotLookback: config.patternPivotLookback,
    minR2: config.patternMinR2,
    sensitivity: config.patternSensitivity ?? 60,
    minTouches: config.patternMinTouches,
    minBars: config.patternMinBars,
    maxBars: config.patternMaxBars,
    lookbackBars: config.patternLookbackBars,
    enabled: { ...config.patternEnabled },
    maxPatterns: 12,
  };
}

export function buildChannelOptions(config: ScreenerConfig) {
  const activeTypes = Object.keys(config.channelTypes).filter((k) => config.channelTypes[k]);
  return {
    ...getDefaultChannelOptions(),
    types: activeTypes.length > 0 ? activeTypes : ["regression"],
    stdevMult: config.channelStdevMult,
    minR2: config.channelMinR2,
    minContainment: config.channelMinContainment,
    minTouches: config.channelMinTouches,
    maxChannels: config.channelMaxChannels,
    lookbackBars: config.channelLookbacks,
  };
}

// ---------------------------------------------------------------------------
// Data converters + loaders
// ---------------------------------------------------------------------------
function ohlcvResultToBars(r: OHLCVResult): OHLCBar[] {
  return r.dates.map((time, i) => ({
    time,
    open: r.opens[i],
    high: r.highs[i],
    low: r.lows[i],
    close: r.closes[i],
  }));
}

function ohlcToCloseSeries(bars: OHLCBar[]) {
  return bars.map((b) => ({ time: b.time, value: b.close }));
}

function ohlcToBars(bars: OHLCBar[]) {
  return bars.map((b) => ({ time: b.time, value: b.close, high: b.high, low: b.low }));
}

/** Weekly / monthly bars from daily {time,value[,high,low]} points: last value,
 *  max high, min low per period, stamped with the period's last date. */
export function resampleBars<T extends { time: string; value: number; high?: number; low?: number }>(pts: T[], tf: "weekly" | "monthly"): T[] {
  const out: T[] = [];
  let key = "";
  for (const p of pts) {
    const k = tf === "monthly" ? p.time.slice(0, 7) : weekKey(p.time);
    if (k === key && out.length) {
      const a = out[out.length - 1];
      out[out.length - 1] = {
        ...p,
        ...(p.high !== undefined || a.high !== undefined ? { high: Math.max(a.high ?? a.value, p.high ?? p.value) } : {}),
        ...(p.low !== undefined || a.low !== undefined ? { low: Math.min(a.low ?? a.value, p.low ?? p.value) } : {}),
      };
    } else {
      out.push({ ...p });
      key = k;
    }
  }
  // Finished periods only (F1, shared/formingPeriod.ts): a pattern screen reads what an alert would.
  return splitForming(out, tf, finishRuleForDates(pts.slice(-60).map((p) => p.time))).final;
}

function weekKey(date: string): string {
  const dt = new Date(date + "T00:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + 4 - (dt.getUTCDay() || 7));
  const y0 = Date.UTC(dt.getUTCFullYear(), 0, 1);
  return `${dt.getUTCFullYear()}-W${Math.ceil(((dt.getTime() - y0) / 86400000 + 1) / 7)}`;
}

function filterFiniteValues(series: { time: string; value: number }[]) {
  return series.filter((p) => Number.isFinite(p.value)).map((p) => ({ time: p.time, value: p.value }));
}

function ratioToSeries(data: PairRatioData | null): { time: string; value: number }[] {
  if (!data) return [];
  const ratio = data.ratio ?? [];
  const dates = data.dates ?? [];
  return ratio.map((value, i) => ({ time: dates[i] ?? String(i), value }));
}

export interface LoadedItem {
  ohlcLike: OHLCVResult | null;
  series: { time: string; value: number }[];
  bars: { time: string; value: number; high?: number; low?: number }[];
}

/** One scope item, as plain data (what an alert stores). */
export type PatternItemSource =
  | { kind: "ticker"; ticker: string }
  | { kind: "pair"; a: string; b: string }
  | { kind: "basket"; basket: { id?: string; name: string; tickers: string[]; weighting?: any; rebalance?: any } };

export async function loadPatternItem(src: PatternItemSource): Promise<LoadedItem> {
  if (src.kind === "ticker") {
    const result = await fetchTickerOHLCV(src.ticker);
    const bars = ohlcvResultToBars(result);
    return { ohlcLike: result, series: ohlcToCloseSeries(bars), bars: ohlcToBars(bars) };
  }
  if (src.kind === "pair") {
    const data = await getYahooPairsRatio(src.a, src.b, "close", "close");
    const series = filterFiniteValues(ratioToSeries(data));
    return { ohlcLike: null, series, bars: series };
  }
  // Weighted basket aggregate (same path as Levels): closes + highs/lows when available.
  const basket = src.basket;
  const agg = basket.tickers?.length
    ? await getBasketOhlc(buildBasketOhlc(basket.tickers, basket as any, { weighting: basket.weighting, rebalance: basket.rebalance })).catch(() => null)
    : null;
  if (!agg || !agg.dates?.length) throw new Error("no basket data");
  const n = agg.closes.length;
  const hi = Array.isArray(agg.highs) && agg.highs.length === n ? agg.highs : agg.closes;
  const lo = Array.isArray(agg.lows) && agg.lows.length === n ? agg.lows : agg.closes;
  const series = filterFiniteValues(agg.dates.map((t: string, i: number) => ({ time: t, value: agg.closes[i] })));
  const bars = agg.dates.flatMap((t: string, i: number) => (Number.isFinite(agg.closes[i]) ? [{ time: t, value: agg.closes[i], high: hi[i], low: lo[i] }] : []));
  return { ohlcLike: null, series, bars };
}

/** The loaded item cut after `asOf` (YYYY-MM-DD) — the "As of" replay; the
 *  item is returned untouched when the date is empty or past the last bar. */
export function cutLoadedItemAsOf(loaded: LoadedItem, asOf?: string | null): LoadedItem {
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return loaded;
  const series = loaded.series.filter((p) => p.time <= asOf);
  if (series.length === loaded.series.length) return loaded;
  return { ohlcLike: null, series, bars: (loaded.bars as any[]).filter((b) => b.time <= asOf) as LoadedItem["bars"] };
}

/** Patterns + channels on one loaded item (hits sorted by confidence, best
 *  first). "skipped" = fewer bars than the detectors need. */
export function scanPatternItem(
  key: string,
  label: string,
  loaded: LoadedItem,
  config: ScreenerConfig,
  patternOpts = buildPatternOptions(config),
  channelOpts = buildChannelOptions(config),
): { status: "ok"; hits: ScreenerHit[] } | { status: "skipped"; reason: string } {
  const tf = config.timeframe ?? "daily";
  const series = tf === "daily" ? loaded.series : resampleBars(loaded.series, tf);
  const bars = tf === "daily" ? loaded.bars : resampleBars(loaded.bars as any[], tf);
  const minBars = Math.max(patternOpts.minBars ?? 0, channelOpts.minBars ?? 0);
  if (series.length < minBars) return { status: "skipped", reason: "Too few bars" };

  const hits: ScreenerHit[] = [];
  const lastIdx = series.length - 1;

  if (config.patternsEnabled) {
    try {
      const patterns = detectPatterns(series, patternOpts);
      for (const p of patterns) {
        const lastClose = Number((series[lastIdx] as { value?: number } | undefined)?.value ?? NaN);
        const geom: HitLine[] = [];
        const cand: { mid: number; line: HitLine }[] = [];
        for (const ln of (p.lines ?? []) as { points: { idx: number; price: number }[]; dashed?: boolean }[]) {
          let pts = ln?.points ?? [];
          if (pts.length < 2) continue;
          // Polylines (H&S shoulders, cup arc, flag handle) travel as
          // consecutive 2-point segments; long arcs are thinned to ≤8.
          if (pts.length > 9) {
            const step = (pts.length - 1) / 8;
            pts = Array.from({ length: 9 }, (_, k) => pts[Math.round(k * step)]);
          }
          for (let k = 0; k + 1 < pts.length; k++) {
            const t1 = series[pts[k].idx]?.time, t2 = series[pts[k + 1].idx]?.time;
            if (!t1 || !t2 || String(t1) >= String(t2)) continue;
            const mid = (pts[k].price + pts[k + 1].price) / 2;
            cand.push({ mid, line: { kind: Number.isFinite(lastClose) && mid < lastClose ? "support" : "resistance", date1: String(t1), price1: pts[k].price, date2: String(t2), price2: pts[k + 1].price, dashed: !!ln.dashed } });
          }
        }
        // Two solid boundary lines (triangle/wedge/rectangle sides): the
        // upper one is resistance, the lower one support, whatever the
        // last close is doing. Necklines (dashed) keep the close rule.
        const solid = cand.filter((c) => !c.line.dashed);
        if (solid.length === 2) {
          const [a, b] = solid;
          (a.mid >= b.mid ? a : b).line.kind = "resistance";
          (a.mid >= b.mid ? b : a).line.kind = "support";
        }
        for (const c of cand) geom.push(c.line);
        hits.push({
          kind: "pattern",
          ticker: key,
          scope: label,
          type: p.type,
          label: p.label || getPatternLabel(p.type),
          direction: p.direction,
          confidence: p.confidence,
          r2: typeof p.r2 === "number" && Number.isFinite(p.r2) ? p.r2 : null,
          touches: p.touches ?? 0,
          startTime: p.startTime,
          endTime: p.endTime,
          ageBars: Math.max(0, lastIdx - p.endIndex),
          geom: geom.length ? geom : undefined,
        });
      }
    } catch {}
  }

  if (config.channelsEnabled) {
    try {
      const channels = detectChannels(bars, channelOpts);
      for (const ch of channels) {
        const dir: 1 | -1 | 0 =
          ch.slope > 1e-4 ? 1 : ch.slope < -1e-4 ? -1 : 0;
        const d1 = String(bars[ch.startIdx]?.time ?? ""), d2 = String(bars[ch.endIdx]?.time ?? "");
        const up = ch.upper ?? [], lo = ch.lower ?? [];
        const geom: HitLine[] = d1 && d2 && d1 < d2 && up.length > 1 && lo.length > 1
          ? ([
              { kind: "resistance" as const, date1: d1, price1: up[0], date2: d2, price2: up[up.length - 1] },
              { kind: "support" as const, date1: d1, price1: lo[0], date2: d2, price2: lo[lo.length - 1] },
            ] as HitLine[]).filter((l) => Number.isFinite(l.price1) && Number.isFinite(l.price2))
          : [];
        hits.push({
          kind: "channel",
          ticker: key,
          scope: label,
          type: ch.type,
          label: ch.label,
          direction: dir,
          confidence: ch.score,
          r2: typeof ch.r2 === "number" && Number.isFinite(ch.r2) ? ch.r2 : null,
          touches: typeof ch.touches === "number" && Number.isFinite(ch.touches) ? ch.touches : 0,
          startTime: String(bars[ch.startIdx]?.time ?? ""),
          endTime: String(bars[ch.endIdx]?.time ?? ""),
          ageBars: Math.max(0, lastIdx - ch.endIdx),
          geom: geom.length ? geom : undefined,
        });
      }
    } catch {}
  }

  hits.sort((a, b) => b.confidence - a.confidence);
  return { status: "ok", hits };
}

/** The results-table filter (min confidence, max age, direction). */
export function passesHitFilters(hit: ScreenerHit, config: Pick<ScreenerConfig, "minConfidence" | "maxAgeBars" | "directionFilter">): boolean {
  if (hit.confidence < config.minConfidence) return false;
  if (config.maxAgeBars > 0 && hit.ageBars > config.maxAgeBars) return false;
  return matchesDirectionFilter(hit.direction, config.directionFilter);
}
