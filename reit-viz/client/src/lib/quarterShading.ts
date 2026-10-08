/**
 * Quarter Shading Plugin for TradingView Lightweight Charts v5
 *
 * Draws one color band per calendar quarter using the ISeriesPrimitive canvas
 * API — directly on the chart canvas, behind series data.
 *
 * Colors: Q1 = Red, Q2 = Yellow, Q3 = Green, Q4 = Blue.
 *
 * Band edges snap to the chart's own trading-day axis (the times the pane's
 * invisible spacer series is built from): a quarter runs from the half-bar before its first trading
 * day to the half-bar after its last, so adjacent quarters tile exactly — no
 * overlap, no gaps. (Edges used to be looked up with timeToCoordinate on the
 * calendar dates YYYY-01-01 / YYYY-03-31 …; those are often weekends or
 * holidays, the lookup returned null, and the band was stretched to the pane
 * edge — every quarter washed over the whole chart.)
 */
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";

/* ── Quarter color config ───────────────────────────────────────── */

const QUARTER_COLORS: Record<number, { bg: string; border: string; label: string }> = {
  1: { bg: "rgba(239, 68, 68, 0.13)", border: "rgba(239, 68, 68, 0.45)", label: "rgba(248, 113, 113, 0.85)" },  // Q1 — Red
  2: { bg: "rgba(234, 179, 8, 0.13)", border: "rgba(234, 179, 8, 0.45)", label: "rgba(250, 204, 21, 0.85)" },   // Q2 — Yellow
  3: { bg: "rgba(34, 197, 94, 0.13)", border: "rgba(34, 197, 94, 0.45)", label: "rgba(74, 222, 128, 0.85)" },   // Q3 — Green
  4: { bg: "rgba(59, 130, 246, 0.13)", border: "rgba(59, 130, 246, 0.45)", label: "rgba(96, 165, 250, 0.85)" }, // Q4 — Blue
};

/* ── Axis helpers ────────────────────────────────────────────────── */

/** "YYYY-MM-DD" of a chart time (string, BusinessDay or epoch seconds). */
function timeKey(t: any): string | null {
  if (typeof t === "string") return t.slice(0, 10);
  if (typeof t === "number") return new Date(t * 1000).toISOString().slice(0, 10);
  if (t && typeof t === "object" && "year" in t) return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
  return null;
}

/** First index with keys[i] >= k. */
function lowerBound(keys: string[], k: string): number {
  let lo = 0, hi = keys.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < k) lo = mid + 1; else hi = mid; }
  return lo;
}

/** "YYYY-MM-01" of the first month of quarter index qi (= year·4 + quarter-1). */
function quarterStartKey(qi: number): string {
  return `${Math.floor(qi / 4)}-${String((qi % 4) * 3 + 1).padStart(2, "0")}-01`;
}

export type AxisTimes = readonly (string | number)[];

/** Sorted axis (raw times + date keys), rebuilt only when the source array changes. */
class AxisCache {
  private _src: AxisTimes | null = null;
  times: any[] = [];
  keys: string[] = [];
  read(src: AxisTimes): void {
    if (src === this._src) return;
    this._src = src;
    const times: any[] = [], keys: string[] = [];
    for (const t of src) { const k = timeKey(t); if (k) { times.push(t); keys.push(k); } }
    this.times = times;
    this.keys = keys;
  }
}

/* ── Renderer ─────────────────────────────────────────────────────── */

class QuarterShadingRenderer {
  constructor(private _chart: IChartApi, private _axis: AxisCache) {}

  draw(target: any): void {
    target.useMediaCoordinateSpace((scope: any) => {
      const ctx: CanvasRenderingContext2D = scope.context;
      const w = scope.mediaSize.width;
      const h = scope.mediaSize.height;
      const ts = this._chart.timeScale();
      const { times, keys } = this._axis;
      const n = keys.length;
      if (n < 2) return;
      const vr = ts.getVisibleRange();
      if (!vr) return;
      const fromK = timeKey(vr.from), toK = timeKey(vr.to);
      if (!fromK || !toK) return;
      const half = Math.max(0.5, (ts.options().barSpacing ?? 6) / 2);
      const x = (i: number): number | null => ts.timeToCoordinate(times[i] as Time);

      // Quarters overlapping the visible window (+1 each side for the clipped ends).
      const qFrom = +fromK.slice(0, 4) * 4 + Math.floor((+fromK.slice(5, 7) - 1) / 3) - 1;
      const qTo = +toK.slice(0, 4) * 4 + Math.floor((+toK.slice(5, 7) - 1) / 3) + 1;
      const placedLabels: { x: number; width: number }[] = [];
      for (let qi = qFrom; qi <= qTo; qi++) {
        const year = Math.floor(qi / 4), q = (qi % 4) + 1;
        const a = lowerBound(keys, quarterStartKey(qi));       // first bar of the quarter
        const b = lowerBound(keys, quarterStartKey(qi + 1)) - 1; // last bar of the quarter
        if (a >= n || b < a) continue;
        const xa = x(a), xb = x(b);
        if (xa === null || xb === null) continue;
        const left = Math.max(0, xa - half);
        const right = Math.min(w, xb + half);
        if (right <= left + 0.5) continue;
        const colors = QUARTER_COLORS[q];
        ctx.fillStyle = colors.bg;
        ctx.fillRect(left, 0, right - left, h);

        // Boundary line at the quarter's start (not at a clipped pane edge);
        // skipped when zoomed far out, where it would just stripe the pane.
        if (a > 0 && xb - xa >= 24 && xa - half >= 0 && xa - half <= w) {
          ctx.strokeStyle = colors.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(xa - half) + 0.5, 0);
          ctx.lineTo(Math.round(xa - half) + 0.5, h);
          ctx.stroke();
        }

        const bandWidth = right - left;
        if (bandWidth > 50) {
          const labelText = `Q${q} ${year}`;
          ctx.font = `600 ${bandWidth > 90 ? 10 : 9}px 'JetBrains Mono', 'SF Mono', monospace`;
          const textWidth = ctx.measureText(labelText).width;
          const labelX = left + bandWidth / 2;
          const overlap = placedLabels.some((prev) => Math.abs(labelX - prev.x) - (textWidth / 2 + prev.width / 2) < 12);
          if (!overlap && textWidth < bandWidth - 8) {
            ctx.fillStyle = colors.label;
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            ctx.fillText(labelText, labelX, h - 6);
            placedLabels.push({ x: labelX, width: textWidth });
          }
        }
      }
    });
  }
}

/* ── PaneView wrapper ─────────────────────────────────────────────── */

class QuarterShadingPaneView {
  constructor(private _chart: IChartApi, private _getAxis: () => AxisTimes, private _axis: AxisCache) {}

  zOrder(): string {
    return "bottom"; // draw behind series data
  }

  renderer(): QuarterShadingRenderer {
    this._axis.read(this._getAxis());
    return new QuarterShadingRenderer(this._chart, this._axis);
  }
}

/* ── Primitive (implements ISeriesPrimitive) ──────────────────────── */

interface AttachedParams {
  chart: IChartApi;
  series: ISeriesApi<any>;
  requestUpdate: () => void;
}

export class QuarterShadingPrimitive {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<any> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _unsubscribers: (() => void)[] = [];
  private _axis = new AxisCache();

  /** @param _axisTimes the trading-day axis (what the pane's spacer is built
   *  from); defaults to the bar times of the series it is attached to. A
   *  whitespace-only spacer can't be read back — series.data() skips
   *  value-less points — so the times are passed in. */
  constructor(private _axisTimes?: (() => AxisTimes) | null) {}

  attached(param: AttachedParams): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;

    // Subscribe to time scale changes to trigger redraws
    const ts = param.chart.timeScale();
    const handler = () => this._requestUpdate?.();
    ts.subscribeVisibleLogicalRangeChange(handler);
    ts.subscribeVisibleTimeRangeChange(handler);
    this._unsubscribers.push(
      () => { try { ts.unsubscribeVisibleLogicalRangeChange(handler); } catch {} },
      () => { try { ts.unsubscribeVisibleTimeRangeChange(handler); } catch {} },
    );
  }

  detached(): void {
    for (const unsub of this._unsubscribers) unsub();
    this._unsubscribers = [];
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  paneViews(): any[] {
    const series = this._series;
    if (!this._chart || !series) return [];
    const getAxis = this._axisTimes ?? (() => { try { return series.data().map((d: any) => d.time); } catch { return []; } });
    return [new QuarterShadingPaneView(this._chart, getAxis, this._axis)];
  }
}

/* ── Legacy wrapper (used by ChartPane) ──────────────────────────── */

/**
 * Attach quarter shading to a chart via a series primitive.
 * Returns a cleanup function.
 *
 * @param chart - The LWC chart instance
 * @param container - The chart container (unused in canvas approach, kept for API compat)
 * @param firstSeries - A series to attach the primitive to
 * @param axisTimes - Getter for the pane's full trading-day axis (spacer times)
 */
export function attachQuarterShading(
  chart: IChartApi,
  container: HTMLDivElement,
  firstSeries?: ISeriesApi<any>,
  axisTimes?: (() => AxisTimes) | null,
): () => void {
  if (!firstSeries) return () => {};

  const primitive = new QuarterShadingPrimitive(axisTimes);
  try {
    firstSeries.attachPrimitive(primitive);
  } catch (e) {
    console.warn("Failed to attach quarter shading primitive:", e);
    return () => {};
  }

  return () => {
    try {
      firstSeries.detachPrimitive(primitive);
    } catch {}
  };
}
