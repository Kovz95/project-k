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
import { detectTrendlines, TrendlinesPanel as TRENDLINE_CFG } from "@/lib/trendlines";
import { detectSRLevels, DEFAULT_SR_CONFIG } from "@/lib/srLevels";
import { KEY_DEFAULTS, selectKeyDiagonals, selectKeyLevels, selectKeyPatterns, patternBreakouts, patternBounds, lastCross, lineBreak, trendlineValueAt } from "@/lib/keyTechnicals";
import { macdSrLevelStrength, type MacdSrLevel } from "@/lib/macdSrLevels";
import { computeMacdSr } from "@/lib/engine/charts";
import { barsFor, isPeriodComplete, resampleSeries } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";

export type WallScanKind = "pattern" | "tl-near" | "tl-break" | "sr-break" | "tl-intact" | "sr-intact" | "macdsr-break" | "macdsr-intact";

export interface WallScanOptions {
  patterns: boolean;
  trendlines: boolean;
  /** Horizontal support/resistance level breaks. */
  levels?: boolean;
  /** MACD-cross S/R levels (lib/macdSrLevels, ChartPrime port). Default off. */
  macdSr?: boolean;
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
  /** Bar size (frequency plan F3 #11): weekly scans each COMPLETED week's last value (dated its
   *  last trading day, so a hit still draws on a daily tile); recentBars / historyBars stay in
   *  trading days and convert to weeks. Absent = daily. */
  bars?: "daily" | "weekly";
}

/** A daily series → each completed week's last value (the forming week is left out). */
export function weeklyScanSeries(pts: { time: string; value: number }[], cal?: HolidayFn): { time: string; value: number }[] {
  const rs = resampleSeries(pts.map((p) => p.time), pts.map((p) => p.value), "weekly");
  const out: { time: string; value: number }[] = [];
  rs.dates.forEach((d, i) => { const v = rs.values[i]; if (v != null && Number.isFinite(v)) out.push({ time: d, value: v }); });
  if (out.length && !isPeriodComplete(out[out.length - 1].time.slice(0, 10), "weekly", cal)) out.pop();
  return out;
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
  /** What the detector found, in the scanned series' date/value space, so the
   *  wall can draw this one hit on its tile (click a row in the scan list). */
  geom?: WallScanGeom;
  /** Series the hit was found on (tile metric or "close"); set by the panel. */
  metric?: string;
}

export interface WallScanGeomLine {
  pts: { time: string; value: number }[];
  /** line = the trendline / level itself; bound = pattern boundary;
   *  shape = the pattern's own outline; target = measured-move target. */
  role: "line" | "bound" | "shape" | "target";
}
export interface WallScanGeom {
  lines: WallScanGeomLine[];
  /** Bar where the break happened (marker), if any. */
  breakTime?: string;
  breakDir?: "up" | "down";
}

/** Stable identity for one hit (toggle state of drawn hits). */
export function wallScanHitKey(h: WallScanHit): string {
  return `${h.ticker}|${h.kind}|${h.label}|${h.date}|${h.detail}`;
}

function fmt(v: number): string {
  const a = Math.abs(v);
  return a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : v.toFixed(2);
}

/** Sample `fn` on every bar from..to (inclusive) — the tile's time axis may
 *  hold extra dates, so a 2-point segment would bend off the detector's line. */
function sample(dates: string[], fn: (i: number) => number, from: number, to: number): { time: string; value: number }[] {
  const out: { time: string; value: number }[] = [];
  const a = Math.max(0, Math.floor(from)), b = Math.min(dates.length - 1, Math.ceil(to));
  for (let i = a; i <= b; i++) { const v = fn(i); if (Number.isFinite(v)) out.push({ time: dates[i], value: v }); }
  return out;
}

function patternGeom(p: any, dates: string[], closes: number[], trigIdx: number | null): WallScanGeom {
  const n = closes.length;
  const lines: WallScanGeomLine[] = [];
  // Boundaries run from the pattern's start to a little past the break (or to
  // today while it's still forming) — extended triangles diverge quickly.
  const end = trigIdx != null ? Math.min(n - 1, Math.max(p.endIdx, trigIdx) + 5) : n - 1;
  const { upper, lower } = patternBounds(p);
  const seen = new Set<string>();
  for (const fn of [upper, lower]) {
    if (!fn) continue;
    const pts = sample(dates, fn, p.startIdx, end);
    const sig = pts.length ? `${pts[0].value.toFixed(6)}:${pts[pts.length - 1].value.toFixed(6)}` : "";
    if (pts.length >= 2 && !seen.has(sig)) { seen.add(sig); lines.push({ pts, role: "bound" }); }
  }
  for (const pl of (p.lines ?? []) as { points: { idx: number; price: number }[] }[]) {
    const pts = (pl.points ?? [])
      .filter((q) => q && q.idx >= 0 && q.idx < n && Number.isFinite(q.price))
      .sort((x, y) => x.idx - y.idx)
      .filter((q, i, arr) => i === 0 || q.idx !== arr[i - 1].idx)
      .map((q) => ({ time: dates[q.idx], value: q.price }));
    if (pts.length >= 2) lines.push({ pts, role: "shape" });
  }
  if (p.target != null && Number.isFinite(p.target)) {
    const t = p.target as number;
    lines.push({ pts: sample(dates, () => t, Math.max(p.endIdx, trigIdx ?? p.endIdx), n - 1), role: "target" });
  }
  return { lines, ...(trigIdx != null ? { breakTime: dates[trigIdx], breakDir: closes[trigIdx] >= closes[Math.max(0, trigIdx - 1)] ? "up" as const : "down" as const } : {}) };
}

export function scanSeries(ticker: string, pts: { time: string; value: number }[], opts: WallScanOptions): WallScanHit[] {
  const weekly = opts.bars === "weekly";
  const clean0 = pts.filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value));
  const clean = weekly ? weeklyScanSeries(clean0, holidayCalendarFor(ticker)) : clean0;
  const hist = weekly && opts.historyBars > 0 ? barsFor(opts.historyBars, "weekly") : opts.historyBars;
  const tail = hist > 0 ? clean.slice(-hist) : clean;
  const n = tail.length;
  if (n < 40) return [];
  const last = tail[n - 1].value;
  const lastDate = tail[n - 1].time;
  const lb = Math.max(1, weekly ? barsFor(opts.recentBars, "weekly") : opts.recentBars);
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
      const geom = patternGeom(p, dates, closes, trigger.idx);
      geom.breakDir = trigger.direction === "up" ? "up" : "down";
      hits.push({ ticker, kind: "pattern", label: `${p.label} breakout`, direction: d, score: Math.min(1, 0.5 + p.confidence / 2), date: dates[trigger.idx], detail: bits.join(" · "), geom });
    }
    // Key pattern still forming (not yet through its trigger) — watch item.
    if (seenDir.size === 0) {
      const forming = selectKeyPatterns(found, closes, { max: 1, maxAgeBars: lb }).find((x) => x.trigger.status === "forming" && x.pattern.confidence >= 0.6);
      if (forming) {
        const p = forming.pattern;
        const bits = [`conf ${(p.confidence * 100).toFixed(0)}%`];
        if (p.neckline != null) bits.push(`trigger ${fmt(p.neckline)}`);
        if (p.target != null) bits.push(`target ${fmt(p.target)}`);
        hits.push({ ticker, kind: "pattern", label: `${p.label} (forming)`, direction: p.direction, score: p.confidence * 0.6, date: dates[p.endIdx], detail: bits.join(" · "), geom: patternGeom(p, dates, closes, null) });
      }
    }
  }

  if (opts.trendlines) {
    let lines: ReturnType<typeof detectTrendlines> = [];
    try { lines = selectKeyDiagonals(detectTrendlines({ dates, closes, highs: closes, lows: closes }, TRENDLINE_CFG), n - 1, { lookbackBars: lb }); } catch { lines = []; }
    let near = 0, broke = 0;
    for (const l of lines) {
      const line = l.kind === "support" ? "support" : "resistance";
      const x = lineBreak(l, closes, lb);
      const tlGeom = (breakIdx?: number, dir?: "up" | "down"): WallScanGeom => ({
        lines: [{ pts: sample(dates, (i) => trendlineValueAt(l, i), l.i1, n - 1), role: "line" }],
        ...(breakIdx != null ? { breakTime: dates[breakIdx], breakDir: dir } : {}),
      });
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
          geom: tlGeom(x.idx, x.direction),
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
            geom: tlGeom(),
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
        geom: tlGeom(),
      });
    }
  }

  if (opts.levels !== false) {
    let k = { support: [] as any[], resistance: [] as any[] };
    try { k = selectKeyLevels(detectSRLevels({ dates, closes, highs: closes, lows: closes }, { ...DEFAULT_SR_CONFIG, enableMA: false, enableFib: false }), last); } catch { /* none */ }
    let best: WallScanHit | null = null;
    for (const lv of [...k.support, ...k.resistance]) {
      const x = lastCross(closes, () => lv.price, 0, lb);
      // Level drawn from its first touch in the window (else the window start).
      const t0 = Math.max(0, Math.min(...((lv.touches ?? []) as { index: number }[]).map((t) => t.index).filter(Number.isFinite), n - 60));
      const lvGeom: WallScanGeom = {
        lines: [{ pts: sample(dates, () => lv.price, t0, n - 1), role: "line" }],
        ...(x ? { breakTime: dates[x.idx], breakDir: x.direction } : {}),
      };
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
            geom: lvGeom,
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
        geom: lvGeom,
      };
      if (!best || hit.date > best.date) best = hit; // most recent level break
    }
    if (best) hits.push(best);
  }

  if (opts.macdSr) {
    // MACD-cross S/R levels: close-only hosts (tiles) make the wick rule == close rule.
    let out: ReturnType<typeof computeMacdSr> | null = null;
    try { out = computeMacdSr({ highs: closes, lows: closes, closes }); } catch { /* none */ }
    if (out) {
      const last_i = n - 1;
      const lvGeom = (lv: MacdSrLevel, endIdx: number, brk?: { idx: number; direction: "up" | "down" }): WallScanGeom => ({
        lines: [{ pts: sample(dates, () => lv.price, lv.anchorIdx, endIdx), role: "line" }],
        ...(brk ? { breakTime: dates[brk.idx], breakDir: brk.direction } : {}),
      });
      let best: WallScanHit | null = null;
      for (const b of out.breaks) {
        if (last_i - b.idx >= lb) continue;
        const up = b.direction === "up";
        const hit: WallScanHit = {
          ticker, kind: "macdsr-break",
          label: up ? `Broke above MACD resistance ${fmt(b.level.price)}` : `Broke below MACD support ${fmt(b.level.price)}`,
          direction: up ? 1 : -1,
          score: Math.min(1, 0.4 + 0.6 * macdSrLevelStrength(b.level, b.idx)),
          date: dates[b.idx],
          detail: `anchored ${dates[b.level.anchorIdx]} · held ${b.idx - b.level.createdIdx} bars · now ${(((last - b.level.price) / b.level.price) * 100).toFixed(1)}% from level`,
          geom: lvGeom(b.level, b.idx, b),
        };
        if (!best || hit.date > best.date) best = hit;
      }
      if (best) hits.push(best);
      if (opts.intact !== false) {
        for (const lv of out.live) {
          const dist = ((last - lv.price) / lv.price) * 100;
          hits.push({
            ticker, kind: "macdsr-intact",
            label: `Intact MACD ${lv.side} ${fmt(lv.price)}`,
            direction: lv.side === "support" ? 1 : -1,
            score: Math.min(0.5, 0.3 * macdSrLevelStrength(lv, last_i) + 0.2 * Math.max(0, 1 - Math.abs(dist) / 15)),
            date: lastDate,
            detail: `${dist >= 0 ? "+" : ""}${dist.toFixed(1)}% from level · anchored ${dates[lv.anchorIdx]} · held ${last_i - lv.createdIdx} bars`,
            geom: lvGeom(lv, n - 1),
          });
        }
      }
    }
  }
  return hits;
}
