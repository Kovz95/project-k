// Wall scan: find names on a Chart Wall that are sitting in a technical setup
// RIGHT NOW — a chart-pattern breakout (or a key pattern still forming), price
// hugging a key trendline, or a fresh break of a key trendline / S/R level.
// Pure + worker-safe (workers/wallScan.worker.ts runs it; the wall page falls
// back to it inline).
//
// Same selection + break rule as Charts' "Main lines only" and the Levels
// breakouts screener (lib/keyTechnicals), fed the tile's plotted series with
// high = low = close, so a hit here is what you see on the tile.
import { detectChartPatterns, type PatternBar } from "@/lib/detectChartPatterns";
import { detectTrendlines, TrendlinesPanel as TRENDLINE_CFG } from "@/components/Trendlines";
import { detectSRLevels, DEFAULT_SR_CONFIG } from "@/lib/srLevels";
import { KEY_DEFAULTS, selectKeyDiagonals, selectKeyLevels, selectKeyPatterns, patternBreakouts, lastCross, trendlineValueAt } from "@/lib/keyTechnicals";

export type WallScanKind = "pattern" | "tl-near" | "tl-break" | "sr-break" | "tl-intact" | "sr-intact";

export interface WallScanOptions {
  patterns: boolean;
  trendlines: boolean;
  /** Horizontal support/resistance level breaks. */
  levels?: boolean;
  /** Also list key trendlines / S/R levels that have NOT broken (with distance). */
  intact?: boolean;
  /** A pattern must END (or a line must BREAK) within this many bars of the last bar. */
  recentBars: number;
  /** Pattern sensitivity 0 (strict) .. 100 (loose), as in Pattern Recognition. */
  sensitivity: number;
  /** "Near a trendline" = last value within this % of the line's projection. */
  nearPct: number;
  /** Bars of history the detectors see (0 = all). Recent history keeps the lines current. */
  historyBars: number;
}

export const DEFAULT_WALL_SCAN: WallScanOptions = {
  patterns: true,
  trendlines: true,
  levels: true,
  intact: true,
  recentBars: KEY_DEFAULTS.lookbackBars,
  sensitivity: KEY_DEFAULTS.patternSensitivity,
  nearPct: 1,
  historyBars: 756,
};

export interface WallScanHit {
  ticker: string;
  kind: WallScanKind;
  label: string;
  /** +1 bullish, -1 bearish, 0 neutral. */
  direction: number;
  /** 0..1, for ranking. */
  score: number;
  /** Date the setup completed / the line was broken / the last bar. */
  date: string;
  detail: string;
}

function fmt(v: number): string {
  const a = Math.abs(v);
  return a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : v.toFixed(2);
}

export function scanSeries(ticker: string, pts: { time: string; value: number }[], opts: WallScanOptions): WallScanHit[] {
  const clean = pts.filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value));
  const tail = opts.historyBars > 0 ? clean.slice(-opts.historyBars) : clean;
  const n = tail.length;
  if (n < 40) return [];
  const last = tail[n - 1].value;
  const lastDate = tail[n - 1].time;
  const lb = Math.max(1, opts.recentBars);
  const dates = tail.map((p) => p.time);
  const closes = tail.map((p) => p.value);
  const hits: WallScanHit[] = [];

  if (opts.patterns) {
    const bars: PatternBar[] = tail.map((p) => ({ time: p.time, open: p.value, high: p.value, low: p.value, close: p.value }));
    let found: ReturnType<typeof detectChartPatterns> = [];
    try { found = detectChartPatterns(bars, { sensitivity: opts.sensitivity, maxPatterns: 0 }); } catch { found = []; }
    // Breakouts: close through the trigger within the window (one per direction).
    const seenDir = new Set<number>();
    for (const { pattern: p, trigger } of patternBreakouts(found, closes, lb)) {
      const d = trigger.direction === "up" ? 1 : -1;
      if (seenDir.has(d) || trigger.idx == null) continue;
      seenDir.add(d);
      const bits = [`conf ${(p.confidence * 100).toFixed(0)}%`];
      if (p.neckline != null) bits.push(`trigger ${fmt(p.neckline)}`);
      if (p.target != null) bits.push(`target ${fmt(p.target)}`);
      hits.push({ ticker, kind: "pattern", label: `${p.label} breakout`, direction: d, score: Math.min(1, 0.5 + p.confidence / 2), date: dates[trigger.idx], detail: bits.join(" · ") });
    }
    // Key pattern still forming (not yet through its trigger) — watch item.
    if (seenDir.size === 0) {
      const forming = selectKeyPatterns(found, closes, { max: 1, maxAgeBars: lb }).find((x) => x.trigger.status === "forming" && x.pattern.confidence >= 0.6);
      if (forming) {
        const p = forming.pattern;
        const bits = [`conf ${(p.confidence * 100).toFixed(0)}%`];
        if (p.neckline != null) bits.push(`trigger ${fmt(p.neckline)}`);
        if (p.target != null) bits.push(`target ${fmt(p.target)}`);
        hits.push({ ticker, kind: "pattern", label: `${p.label} (forming)`, direction: p.direction, score: p.confidence * 0.6, date: dates[p.endIdx], detail: bits.join(" · ") });
      }
    }
  }

  if (opts.trendlines) {
    let lines: ReturnType<typeof detectTrendlines> = [];
    try { lines = selectKeyDiagonals(detectTrendlines({ dates, closes, highs: closes, lows: closes }, TRENDLINE_CFG), n - 1, { lookbackBars: lb }); } catch { lines = []; }
    let near = 0, broke = 0;
    for (const l of lines) {
      const line = l.kind === "support" ? "support" : "resistance";
      const x = lastCross(closes, (i) => trendlineValueAt(l, i), l.i2, lb);
      if (x) {
        if (broke >= 1) continue; // one trendline break per ticker keeps the list scannable
        broke++;
        const up = x.direction === "up";
        hits.push({
          ticker, kind: "tl-break",
          label: up ? `Broke above ${line} trendline` : `Broke below ${line} trendline`,
          direction: up ? 1 : -1,
          score: Math.min(1, 0.5 + 0.1 * l.touchCount),
          date: dates[x.idx],
          detail: `${l.touchCount} touches since ${l.date1} · ${(l.slopePctPerYear * 100).toFixed(0)}%/yr`,
        });
        continue;
      }
      if (l.broken || !(l.currentProjection > 0)) continue;
      const distPct = ((last - l.currentProjection) / l.currentProjection) * 100;
      // "At a line" only counts for live key lines with real history; other live
      // key lines are listed as intact (when enabled).
      if (near >= 1 || l.touchCount < 4 || Math.abs(distPct) > opts.nearPct) {
        if (opts.intact !== false) {
          hits.push({
            ticker, kind: "tl-intact",
            label: `Intact ${line} trendline`,
            direction: l.kind === "support" ? 1 : -1,
            score: Math.min(0.5, 0.05 * l.touchCount + 0.2 * Math.max(0, 1 - Math.abs(distPct) / 15)),
            date: lastDate,
            detail: `${distPct >= 0 ? "+" : ""}${distPct.toFixed(1)}% vs line ${fmt(l.currentProjection)} · ${l.touchCount} touches · ${(l.slopePctPerYear * 100).toFixed(0)}%/yr`,
          });
        }
        continue;
      }
      near++;
      hits.push({
        ticker, kind: "tl-near",
        label: `At ${line} trendline`,
        // Sitting on support = bounce setup; pressing resistance = rejection risk.
        direction: l.kind === "support" ? 1 : -1,
        score: Math.max(0, 1 - Math.abs(distPct) / Math.max(0.01, opts.nearPct)) * 0.6 + Math.min(0.4, 0.08 * l.touchCount),
        date: lastDate,
        detail: `${distPct >= 0 ? "+" : ""}${distPct.toFixed(1)}% vs line ${fmt(l.currentProjection)} · ${l.touchCount} touches · ${(l.slopePctPerYear * 100).toFixed(0)}%/yr`,
      });
    }
  }

  if (opts.levels !== false) {
    let k = { support: [] as any[], resistance: [] as any[] };
    try { k = selectKeyLevels(detectSRLevels({ dates, closes, highs: closes, lows: closes }, { ...DEFAULT_SR_CONFIG, enableMA: false, enableFib: false }), last); } catch { /* none */ }
    let best: WallScanHit | null = null;
    for (const lv of [...k.support, ...k.resistance]) {
      const x = lastCross(closes, () => lv.price, 0, lb);
      if (!x) {
        if (opts.intact !== false) {
          const side = lv.price <= last ? "support" : "resistance";
          const dist = ((last - lv.price) / lv.price) * 100;
          hits.push({
            ticker, kind: "sr-intact",
            label: `Intact ${side} ${fmt(lv.price)}`,
            direction: side === "support" ? 1 : -1,
            score: Math.min(0.5, 0.3 * (lv.compositeScore ?? 0) + 0.2 * Math.max(0, 1 - Math.abs(dist) / 15)),
            date: lastDate,
            detail: `${dist >= 0 ? "+" : ""}${dist.toFixed(1)}% from level · ${lv.touchCount} touches`,
          });
        }
        continue;
      }
      const up = x.direction === "up";
      const hit: WallScanHit = {
        ticker, kind: "sr-break",
        label: up ? `Broke above resistance ${fmt(lv.price)}` : `Broke below support ${fmt(lv.price)}`,
        direction: up ? 1 : -1,
        score: Math.min(1, 0.4 + 0.6 * (lv.compositeScore ?? 0)),
        date: dates[x.idx],
        detail: `${lv.touchCount} touches · now ${(((last - lv.price) / lv.price) * 100).toFixed(1)}% from level`,
      };
      if (!best || hit.date > best.date) best = hit; // most recent level break
    }
    if (best) hits.push(best);
  }
  return hits;
}
