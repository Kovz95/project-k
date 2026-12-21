/**
 * TradingView "Trend Lines v2" (LonesomeTheBlue, Pine v4, MPL-2.0) — a faithful
 * port used as the app's default diagonal-trendline engine (docs/tv-trendlines-plan.md).
 *
 * The indicator, per bar:
 *  1. pivothigh(prd, prd) / pivotlow(prd, prd): a bar is a pivot when its high
 *     (low) is the extreme of the `prd` bars on each side; it is CONFIRMED `prd`
 *     bars after it prints.
 *  2. Keep only the last `pivotCount` pivot highs and pivot lows.
 *  3. For each newer anchor (newest first) and each older anchor (oldest first):
 *     a SUPPORT line needs low[newer] > low[older] (it rises), a RESISTANCE line
 *     needs high[newer] < high[older] (it falls); the line is valid only if NO
 *     close has crossed it since the older pivot (between the anchors too). The
 *     first valid older anchor wins (longest span), at most `maxLines` per side.
 *  4. Lines are recomputed every bar, so a line vanishes on the bar a close
 *     crosses it. The script has no alert — the break event here is exactly
 *     "a line drawn on bar t−1 was crossed by close[t]".
 *
 * Implemented as an incremental O(n) walk (validity is monotone: once a pair is
 * crossed it stays invalid), using only pivots confirmed by each bar, so the
 * break stream has no lookahead by construction.
 *
 * Pure + worker-safe (no React / DOM).
 */

export interface TvTrendlineConfig {
  /** Pine `prd` (default 20, 10–50). */
  pivotPeriod: number;
  /** Pine `PPnum` — pivots to check per side (default 3, 2–6). */
  pivotCount: number;
  /** Pine `maxline` — lines per side (3). */
  maxLines: number;
  /** 0 = the script (any crossing close invalidates / breaks). >0 = a close must
   *  be this fraction beyond the line; validity and the break use the same band. */
  tolPct: number;
}

export const TV_TRENDLINE_DEFAULTS: TvTrendlineConfig = {
  pivotPeriod: 20,
  pivotCount: 3,
  maxLines: 3,
  tolPct: 0,
};

export interface TvLine {
  kind: "support" | "resistance";
  /** Older pivot bar. */
  i1: number;
  /** Newer pivot bar. */
  i2: number;
  price1: number;
  price2: number;
  /** Price units per bar. */
  slope: number;
  /** First bar the indicator drew this line (the newer pivot's confirmation bar or later). */
  drawnAt: number;
  /** Bar of the first crossing close, when the line broke. */
  brokenAt: number | null;
  /** Support breaks "down", resistance breaks "up". */
  breakDir: "up" | "down" | null;
}

export interface TvBreak {
  idx: number;
  direction: "up" | "down";
  line: TvLine;
}

export interface TvTrendlines {
  /** Lines the indicator draws on the last bar. */
  lines: TvLine[];
  /** Every break, oldest first. */
  breaks: TvBreak[];
  /** Every confirmed pivot (bar index), oldest first. */
  pivotHighs: number[];
  pivotLows: number[];
  config: TvTrendlineConfig;
}

export interface TvBars {
  closes: number[];
  highs?: number[];
  lows?: number[];
}

export function tvLineValueAt(l: Pick<TvLine, "i1" | "price1" | "slope">, idx: number): number {
  return l.price1 + l.slope * (idx - l.i1);
}

export function normalizeTvConfig(cfg?: Partial<TvTrendlineConfig> | null): TvTrendlineConfig {
  const c = { ...TV_TRENDLINE_DEFAULTS, ...(cfg ?? {}) };
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    pivotPeriod: Math.max(1, Math.round(num(c.pivotPeriod, 20))),
    pivotCount: Math.max(2, Math.min(6, Math.round(num(c.pivotCount, 3)))),
    maxLines: Math.max(1, Math.round(num(c.maxLines, 3))),
    tolPct: Math.max(0, num(c.tolPct, 0)),
  };
}

const keyOf = (kind: TvLine["kind"], i1: number, i2: number) => `${kind === "support" ? "s" : "r"}:${i1}:${i2}`;

export function computeTvTrendlines(bars: TvBars, cfg?: Partial<TvTrendlineConfig> | null): TvTrendlines {
  return walkTv(bars, cfg);
}

/** What the indicator reads on each bar, as it stands on that bar (indicator-gaps-plan.md step 6): whether a close
 *  broke a line drawn on the bar before (up through a resistance line, down through a support line: 1, else 0), and
 *  the nearest line it draws on the bar, at that bar: the highest support line and the lowest resistance line (NaN:
 *  none). All the lines it draws count, not only those Main lines shows. One pass; each bar reads what
 *  computeTvTrendlines gives on the bars up to it. The alert engine's trendlines_v2_* give these numbers. */
export interface TvReadings {
  breakUp: number[];
  breakDown: number[];
  support: number[];
  resistance: number[];
}

export function tvTrendlineReadings(bars: TvBars, cfg?: Partial<TvTrendlineConfig> | null): TvReadings {
  const n = bars.closes.length;
  const r: TvReadings = { breakUp: new Array(n).fill(0), breakDown: new Array(n).fill(0), support: new Array(n).fill(NaN), resistance: new Array(n).fill(NaN) };
  walkTv(bars, cfg, (t, drawn, brokeUp, brokeDown) => {
    r.breakUp[t] = brokeUp ? 1 : 0;
    r.breakDown[t] = brokeDown ? 1 : 0;
    for (const l of drawn) {
      const v = tvLineValueAt(l, t);
      if (l.kind === "support") { if (!(v <= r.support[t])) r.support[t] = v; }
      else if (!(v >= r.resistance[t])) r.resistance[t] = v;
    }
  });
  return r;
}

function walkTv(
  bars: TvBars,
  cfg: Partial<TvTrendlineConfig> | null | undefined,
  onBar?: (t: number, drawn: Iterable<TvLine>, brokeUp: boolean, brokeDown: boolean) => void,
): TvTrendlines {
  const config = normalizeTvConfig(cfg);
  const { pivotPeriod: prd, pivotCount: PP, maxLines, tolPct: tol } = config;
  const closes = bars.closes;
  const n = closes.length;
  const highs = bars.highs && bars.highs.length === n ? bars.highs : closes;
  const lows = bars.lows && bars.lows.length === n ? bars.lows : closes;
  const out: TvTrendlines = { lines: [], breaks: [], pivotHighs: [], pivotLows: [], config };
  if (n < 2 * prd + 1) return out;

  // Pine: a pivot needs every other bar in [c−prd, c+prd] strictly below (above) it.
  const isPivotHigh = (c: number): boolean => {
    const h = highs[c];
    if (!Number.isFinite(h)) return false;
    for (let j = c - prd; j <= c + prd; j++) if (j !== c && !(highs[j] < h)) return false;
    return true;
  };
  const isPivotLow = (c: number): boolean => {
    const l = lows[c];
    if (!Number.isFinite(l)) return false;
    for (let j = c - prd; j <= c + prd; j++) if (j !== c && !(lows[j] > l)) return false;
    return true;
  };

  // Crossing test shared by validity and the break event.
  const crossed = (kind: TvLine["kind"], close: number, v: number): boolean => {
    if (!Number.isFinite(close) || !Number.isFinite(v)) return false;
    const band = Math.abs(v) * tol;
    return kind === "support" ? close < v - band : close > v + band;
  };

  // Validity cache per candidate pair: -1 = crossed (permanent), else the last
  // bar it was verified through (the walk resumes from there).
  const validThrough = new Map<string, number>();
  const isValid = (kind: TvLine["kind"], i1: number, i2: number, p1: number, p2: number, t: number): boolean => {
    const key = keyOf(kind, i1, i2);
    const cached = validThrough.get(key);
    if (cached === -1) return false;
    const slope = (p2 - p1) / (i2 - i1);
    // Pine walks from the older pivot + 1 through the current bar, inclusive.
    for (let x = cached != null ? cached + 1 : i1 + 1; x <= t; x++) {
      if (crossed(kind, closes[x], p1 + slope * (x - i1))) { validThrough.set(key, -1); return false; }
    }
    validThrough.set(key, t);
    return true;
  };

  const recentH: number[] = []; // newest first, ≤ PP
  const recentL: number[] = [];
  let drawn = new Map<string, TvLine>();

  const rebuild = (t: number) => {
    const next = new Map<string, TvLine>();
    for (const kind of ["support", "resistance"] as const) {
      const arr = kind === "support" ? recentL : recentH;
      const vals = kind === "support" ? lows : highs;
      let count = 0;
      for (let p1 = 0; p1 <= PP - 2 && p1 < arr.length; p1++) {
        if (count >= maxLines) break;
        for (let p2 = PP - 1; p2 >= p1 + 1; p2--) {
          if (p2 >= arr.length) continue;
          const iNew = arr[p1], iOld = arr[p2];
          const vNew = vals[iNew], vOld = vals[iOld];
          if (!Number.isFinite(vNew) || !Number.isFinite(vOld)) continue;
          if (kind === "support" ? !(vNew > vOld) : !(vNew < vOld)) continue;
          if (!isValid(kind, iOld, iNew, vOld, vNew, t)) continue;
          const key = keyOf(kind, iOld, iNew);
          next.set(key, drawn.get(key) ?? { kind, i1: iOld, i2: iNew, price1: vOld, price2: vNew, slope: (vNew - vOld) / (iNew - iOld), drawnAt: t, brokenAt: null, breakDir: null });
          count++;
          break; // first valid older anchor wins (longest span)
        }
      }
    }
    drawn = next;
  };

  for (let t = 0; t < n; t++) {
    // 1. Lines drawn on the previous bar vs this bar's close → break events.
    let changed = false, brokeUp = false, brokeDown = false;
    if (drawn.size) {
      for (const line of drawn.values()) {
        if (!crossed(line.kind, closes[t], tvLineValueAt(line, t))) continue;
        const broken: TvLine = { ...line, brokenAt: t, breakDir: line.kind === "support" ? "down" : "up" };
        out.breaks.push({ idx: t, direction: broken.breakDir!, line: broken });
        validThrough.set(keyOf(line.kind, line.i1, line.i2), -1);
        changed = true;
        if (line.kind === "support") brokeDown = true; else brokeUp = true;
      }
    }
    // 2. The pivot at t − prd is confirmed on this bar.
    const c = t - prd;
    if (c >= prd) {
      if (isPivotHigh(c)) { out.pivotHighs.push(c); recentH.unshift(c); if (recentH.length > PP) recentH.pop(); changed = true; }
      if (isPivotLow(c)) { out.pivotLows.push(c); recentL.unshift(c); if (recentL.length > PP) recentL.pop(); changed = true; }
    }
    // 3. Recompute the drawn set exactly as the script does (only when it can change).
    if (changed) rebuild(t);
    onBar?.(t, drawn.values(), brokeUp, brokeDown);
  }

  out.lines = [...drawn.values()].sort((a, b) => a.i1 - b.i1);
  return out;
}
