// Shared chart-interaction helpers so every lightweight-charts pane behaves like
// the Charts tab (ChartPane): drag to pan, wheel/pinch to zoom (no sideways
// wheel-scroll), and — crucially — the user's pan/zoom SURVIVES a rebuild.
//
// Many panes recreate the whole chart (chart.remove() + createChart) inside an
// effect whose deps include theme (gridColor) or UI toggles (indicator set, chart
// type, overlay metric, shading mode). Each rebuild then calls fitContent(), which
// snaps the view back to full range — the "scroll bounce-back" that makes pan/zoom
// feel broken. ChartPane guards against this with a data fingerprint; these helpers
// package the same guard for reuse.
import type { IChartApi } from "lightweight-charts";

// Charts-tab interaction model. Spread into createChart() options.
export const PANE_HANDLERS = {
  handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
  handleScale: { mouseWheel: true, pinch: true },
} as const;

// Time-scale feel to match ChartPane (a little right padding, sane default/min bar
// spacing so wheel-zoom has a floor). Merge into a pane's own timeScale block.
// minBarSpacing 0.05 (not 1): 1 px/bar capped every zoom-out / "Max" at ~chart-width
// bars — a few years of daily data — so long histories could never be shown whole.
export const PANE_TIME_SCALE = { rightOffset: 5, barSpacing: 3, minBarSpacing: 0.05 } as const;

type LogicalRange = ReturnType<ReturnType<IChartApi["timeScale"]>["getVisibleLogicalRange"]>;

// Debug registry of currently-live view-preserved charts (same idea as the Charts
// tab's window.__chartsPanes) — used by e2e range assertions. A chart is added when
// its view is applied and removed just before it is disposed, so the set only ever
// holds live charts.
function regChart(chart: IChartApi) {
  try {
    const w = window as any;
    (w.__viewCharts || (w.__viewCharts = new Set())).add(chart);
  } catch {}
}
function unregChart(chart: IChartApi) {
  try { (window as any).__viewCharts?.delete(chart); } catch {}
}

export interface ChartViewPreserver {
  /** Call in the effect CLEANUP, before chart.remove(), to remember the view. */
  capture(chart: IChartApi): void;
  /**
   * Call after building the chart + setData. Reframes (fitContent) only when the
   * data fingerprint changed since last time; otherwise restores the captured view
   * so theme/indicator/UI toggles don't reset pan/zoom.
   */
  applyView(chart: IChartApi, dataFingerprint: string): void;
}

/**
 * One preserver per chart. Store it across renders with a ref:
 *   const vp = useRef(makeViewPreserver()).current;
 */
export function makeViewPreserver(): ChartViewPreserver {
  let savedRange: LogicalRange = null;
  let fp: string | null = null;
  return {
    capture(chart) {
      unregChart(chart);
      try {
        const r = chart.timeScale().getVisibleLogicalRange();
        if (r) savedRange = r;
      } catch {}
    },
    applyView(chart, dataFingerprint) {
      regChart(chart);
      const reframe = dataFingerprint !== fp || !savedRange;
      fp = dataFingerprint;
      if (reframe) {
        chart.timeScale().fitContent();
        return;
      }
      try {
        chart.timeScale().setVisibleLogicalRange(savedRange!);
      } catch {
        chart.timeScale().fitContent();
      }
    },
  };
}

export interface SplitViewPreserver {
  /** Call right after createChart() in the create-effect. */
  markRecreated(): void;
  /** Call in the create-effect CLEANUP, before chart.remove(). */
  capture(chart: IChartApi): void;
  /** Call at the end of the SEPARATE data-effect (after setData). */
  applyView(chart: IChartApi, dataFingerprint: string): void;
}

/**
 * View preserver for panes split across two effects: a create-effect (keyed on
 * theme) that recreates the chart, and a data-effect that setData()s + fits. On a
 * theme recreate the saved view is restored; on a genuine data change it reframes;
 * a data-effect re-run that changes neither (chart intact, same data) leaves the
 * view untouched. One per chart, stored in a ref.
 */
export function makeSplitViewPreserver(): SplitViewPreserver {
  let saved: LogicalRange = null;
  let fp: string | null = null;
  let recreated = false;
  return {
    markRecreated() { recreated = true; },
    capture(chart) {
      unregChart(chart);
      try { const r = chart.timeScale().getVisibleLogicalRange(); if (r) saved = r; } catch {}
    },
    applyView(chart, dataFingerprint) {
      regChart(chart);
      const changed = dataFingerprint !== fp;
      fp = dataFingerprint;
      const ts = chart.timeScale();
      if (recreated) {
        recreated = false;
        if (!changed && saved) {
          try { ts.setVisibleLogicalRange(saved); } catch { ts.fitContent(); }
        } else {
          ts.fitContent();
        }
      } else if (changed) {
        ts.fitContent();
      }
    },
  };
}

/** Fingerprint one or more series (length + last time + last value). A change here
 *  is a genuine data change that should reframe; anything else preserves the view. */
export function seriesFingerprint(
  ...series: Array<ReadonlyArray<{ time: unknown; value?: number | null }> | null | undefined>
): string {
  return series
    .map((s) => {
      if (!s || s.length === 0) return "0";
      const last = s[s.length - 1] as { time: unknown; value?: number | null };
      return `${s.length}:${String(last.time)}:${last.value ?? ""}`;
    })
    .join("|");
}

/** Keep several charts on the same DATE window as the user pans / zooms any of
 *  them. Charts can hold different bars (a premium series from 2012 next to a
 *  return series from 2009), so a source chart's visible logical range is mapped
 *  to each follower THROUGH THE DATES: each edge's bar → its date → the follower's
 *  bar on that date, extrapolated bar-for-bar past either end of the follower's
 *  data. Followers get a logical range (blank space allowed), so a chart whose
 *  data starts later shows empty space instead of clamping and dragging the
 *  others back. Only a follower's echo of the exact range it was given is
 *  ignored — every move of the chart being dragged propagates (a one-frame lock
 *  used to drop the last pan / zoom events, leaving the charts misaligned).
 *  Returns the unsubscribe. */
export function syncChartsByTime(charts: any[]): () => void {
  const subs: { chart: any; fn: (r: any) => void }[] = [];
  const expected = new Map<any, { from: number; to: number }>();
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  const apply = (source: any, range: { from: number; to: number }) => {
    const src = barTimesOf(source);
    for (const ch of charts) {
      if (ch === source) continue;
      try {
        const fol = src ? barTimesOf(ch) : null;
        if (src && fol) {
          const next = { from: mapLogical(src, fol, range.from), to: mapLogical(src, fol, range.to) };
          const cur = ch.timeScale().getVisibleLogicalRange();
          if (cur && near(cur.from, next.from) && near(cur.to, next.to)) continue;
          expected.set(ch, next);
          ch.timeScale().setVisibleLogicalRange(next);
        } else {
          // No readable series data: fall back to the date range.
          const tr = source.timeScale().getVisibleRange();
          if (tr) ch.timeScale().setVisibleRange(tr);
        }
      } catch { /* disposed / not ready */ }
    }
  };
  // Who may drive the group: the chart the user is dragging / wheel-zooming, and the first
  // chart (the leader) for its own data refits. A follower that moves by itself — e.g. a
  // just-mounted chart's first fit at zero width, which zoomed every chart out to nothing —
  // is snapped back to the leader instead of dragging the group along.
  const leader = charts[0];
  let active: any = null;
  let activeAt = 0;
  const userDriven = (c: any) => c === active && performance.now() - activeAt < 1200;
  const listeners: { el: HTMLElement; type: string; fn: (e: Event) => void }[] = [];
  for (const c of charts) {
    let el: HTMLElement | null = null;
    try { el = c.chartElement?.() ?? null; } catch { el = null; }
    if (!el) continue;
    const mark = (e: Event) => {
      if (e.type === "pointermove" && !((e as PointerEvent).buttons & 1)) return;
      active = c; activeAt = performance.now();
    };
    for (const type of ["pointerdown", "pointermove", "wheel", "touchstart", "touchmove"]) {
      el.addEventListener(type, mark, { passive: true, capture: true });
      listeners.push({ el, type, fn: mark });
    }
  }
  for (const source of charts) {
    const fn = (range: any) => {
      if (!range || range.from == null || range.to == null) return;
      const exp = expected.get(source);
      if (exp) {
        expected.delete(source);
        if (near(exp.from, range.from) && near(exp.to, range.to)) return; // our own echo
      }
      if (userDriven(source) || source === leader) { apply(source, range); return; }
      // A follower moved on its own: put it back on the leader's window.
      try {
        const lr = leader.timeScale().getVisibleLogicalRange();
        const src = barTimesOf(leader), fol = barTimesOf(source);
        if (lr && src && fol) {
          const next = { from: mapLogical(src, fol, lr.from), to: mapLogical(src, fol, lr.to) };
          if (near(next.from, range.from) && near(next.to, range.to)) return;
          expected.set(source, next);
          source.timeScale().setVisibleLogicalRange(next);
        }
      } catch { /* disposed */ }
    };
    try { source.timeScale().subscribeVisibleLogicalRangeChange(fn); subs.push({ chart: source, fn }); } catch { /* disposed */ }
  }
  // Start aligned: every chart on the first chart's window (each had fitted its own data).
  try {
    const r = charts[0]?.timeScale().getVisibleLogicalRange();
    if (r) apply(charts[0], r);
  } catch { /* not ready */ }
  // Probe handle (the latest synced group), like Charts' __chartsPanes; cleared with it.
  (window as any).__syncedCharts = charts;
  return () => {
    for (const { chart, fn } of subs) { try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(fn); } catch { /* disposed */ } }
    for (const { el, type, fn } of listeners) el.removeEventListener(type, fn, { capture: true } as any);
    if ((window as any).__syncedCharts === charts) (window as any).__syncedCharts = undefined;
  };
}

/** A chart's bar dates (first series of its first pane), as sortable keys. */
export interface BarTimes { keys: string[]; index: Map<string, number> }
const barTimesCache = new WeakMap<object, { sig: string; times: BarTimes }>();
function timeKey(t: unknown): string {
  if (typeof t === "string") return t;
  if (typeof t === "number") return new Date(t * 1000).toISOString();
  if (t && typeof t === "object" && "year" in (t as any)) {
    const b = t as { year: number; month: number; day: number };
    return `${b.year}-${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`;
  }
  return String(t);
}
export function barTimesFromKeys(keys: string[]): BarTimes {
  const index = new Map<string, number>();
  keys.forEach((k, i) => index.set(k, i));
  return { keys, index };
}
function barTimesOf(chart: any): BarTimes | null {
  let data: any[] | undefined;
  try { data = chart.panes?.()[0]?.getSeries?.()[0]?.data?.(); } catch { data = undefined; }
  if (!data || data.length === 0) return null;
  const sig = `${data.length}|${timeKey(data[0].time)}|${timeKey(data[data.length - 1].time)}`;
  const hit = barTimesCache.get(chart);
  if (hit && hit.sig === sig) return hit.times;
  const times = barTimesFromKeys(data.map((d) => timeKey(d.time)));
  barTimesCache.set(chart, { sig, times });
  return times;
}
/** First index with keys[i] >= k (keys ascending). */
function lowerBound(keys: string[], k: string): number {
  let lo = 0, hi = keys.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < k) lo = mid + 1; else hi = mid; }
  return lo;
}
/** The follower's logical position for the source's logical position x (through the dates;
 *  bar-for-bar past either end of either chart's data). Exported for tests. */
export function mapLogical(src: BarTimes, fol: BarTimes, x: number): number {
  const n = src.keys.length;
  const k = Math.max(0, Math.min(n - 1, Math.round(x)));
  const frac = x - k;
  const t = src.keys[k];
  const exact = fol.index.get(t);
  if (exact !== undefined) return exact + frac;
  const fFirst = fol.keys[0], fLast = fol.keys[fol.keys.length - 1];
  if (t < fFirst) return -(lowerBound(src.keys, fFirst) - k) + frac; // before the follower's data
  if (t > fLast) {
    const j = lowerBound(src.keys, fLast);
    const srcLast = src.keys[j] === fLast ? j : j - 1;
    return fol.keys.length - 1 + (k - srcLast) + frac; // after it
  }
  // Inside its span on a date it lacks (a gap in its data): proportionally between the bars
  // either side of the gap, counted in the source's bars.
  const j = lowerBound(fol.keys, t), p = j - 1;
  const sp = lowerBound(src.keys, fol.keys[p]), sn = lowerBound(src.keys, fol.keys[j]);
  return sn > sp ? p + (k + frac - sp) / (sn - sp) : j + frac;
}
