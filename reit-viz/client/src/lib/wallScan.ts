// Wall scan: find names on a Chart Wall that are sitting in a technical setup
// RIGHT NOW — a chart pattern that completed recently, price hugging an
// unbroken auto-trendline, or a fresh trendline break. Pure + worker-safe
// (workers/wallScan.worker.ts runs it; the wall page falls back to it inline).
//
// Same detectors the tiles draw (ChartPane's auto trendlines + Pattern
// Recognition), fed the tile's plotted series with high = low = close, so a hit
// here is what you see when you turn the overlays on.
import { detectChartPatterns, rankRelevance, type PatternBar } from "@/lib/detectChartPatterns";
import { detectTrendlines, TrendlinesPanel as TRENDLINE_CFG } from "@/components/Trendlines";

export type WallScanKind = "pattern" | "tl-near" | "tl-break";

export interface WallScanOptions {
  patterns: boolean;
  trendlines: boolean;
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
  recentBars: 10,
  sensitivity: 50,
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
  const recentFrom = n - 1 - Math.max(0, opts.recentBars);
  const hits: WallScanHit[] = [];

  if (opts.patterns) {
    const bars: PatternBar[] = tail.map((p) => ({ time: p.time, open: p.value, high: p.value, low: p.value, close: p.value }));
    let found: ReturnType<typeof detectChartPatterns> = [];
    try { found = detectChartPatterns(bars, { sensitivity: opts.sensitivity, maxPatterns: 0 }); } catch { found = []; }
    // Only confident fits; one per ticker per direction keeps the list scannable.
    const ranked = rankRelevance(found.filter((p) => p.endIdx >= recentFrom && p.confidence >= 0.6), bars, opts.recentBars);
    for (const p of ranked.filter((x, i, a) => a.findIndex((y) => y.direction === x.direction) === i).slice(0, 2)) {
      const bits = [`conf ${(p.confidence * 100).toFixed(0)}%`];
      if (p.neckline != null) bits.push(`trigger ${fmt(p.neckline)}`);
      if (p.target != null) bits.push(`target ${fmt(p.target)}`);
      hits.push({ ticker, kind: "pattern", label: p.label, direction: p.direction, score: p.relevance ?? p.confidence, date: bars[p.endIdx].time, detail: bits.join(" · ") });
    }
  }

  if (opts.trendlines) {
    const closes = tail.map((p) => p.value);
    let lines: ReturnType<typeof detectTrendlines> = [];
    try { lines = detectTrendlines({ dates: tail.map((p) => p.time), closes, highs: closes, lows: closes }, TRENDLINE_CFG).slice(0, 8); } catch { lines = []; }
    let near = 0, broke = 0;
    for (const l of lines) {
      const line = l.kind === "support" ? "support" : "resistance";
      if (l.broken && l.brokenAtIndex != null) {
        if (l.brokenAtIndex < recentFrom || broke >= 1) continue;
        broke++;
        const up = l.kind === "resistance";
        hits.push({
          ticker, kind: "tl-break",
          label: up ? "Broke above resistance trendline" : "Broke below support trendline",
          direction: up ? 1 : -1,
          score: Math.min(1, 0.5 + 0.1 * l.touchCount),
          date: l.brokenAtDate ?? lastDate,
          detail: `${l.touchCount} touches since ${l.date1} · ${(l.slopePctPerYear * 100).toFixed(0)}%/yr`,
        });
        continue;
      }
      // "At a line" only counts for the chart's strongest few live lines with
      // real history — any price sits near SOME weak line.
      if (l.broken || !(l.currentProjection > 0) || near >= 1 || l.touchCount < 4 || lines.indexOf(l) >= 3) continue;
      const distPct = ((last - l.currentProjection) / l.currentProjection) * 100;
      if (Math.abs(distPct) > opts.nearPct) continue;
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
  return hits;
}
