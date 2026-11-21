/**
 * MeasurePrimitive — TradingView-style "measure" overlay. Draws a translucent
 * shaded rectangle between a start and end (time, price) point, plus the
 * diagonal connecting line and endpoint dots. Green when the move is up, red
 * when down. Uses the LWC v5 ISeriesPrimitive API (same pattern as
 * VerticalLinePrimitive) so it renders on the series' pane.
 *
 * Points past the last bar (docs/measure-future-plan.md): the blank space right
 * of the data has no axis dates, so such a point carries `…Ahead` = bars past
 * `anchorTime` (the last real bar when it was drawn) and is placed by logical
 * index. The projected part of the line is dashed, a faint divider marks the
 * last bar, and the projected date is labelled on the time axis.
 */
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";
import { currentTheme } from "./theme";

/* ── Types ────────────────────────────────────────────────────────── */

export interface MeasureSpec {
  startTime: string; // "YYYY-MM-DD" (projected date when startAhead > 0)
  startPrice: number;
  endTime: string;
  endPrice: number;
  up: boolean;
  /** Fill the shaded rectangle behind the line (default true). */
  showRect?: boolean;
  /** Bars past `anchorTime` for a start point in the blank space (0/undefined = on the axis). */
  startAhead?: number;
  /** Bars past `anchorTime` for an end point in the blank space. */
  endAhead?: number;
  /** The last real bar's time when the measurement was drawn — the origin for `…Ahead`. */
  anchorTime?: string;
  /** Skip the line/rect/dots (an all-panes follower whose whole span is in the future). */
  hideLine?: boolean;
  /** All-panes follower: shaded time band over bars [fromAhead, toAhead] past `anchorTime`
   *  — the future span with no price claim. */
  band?: { fromAhead: number; toAhead: number; toTime: string; label?: string };
}

interface AttachedParams {
  chart: IChartApi;
  series: ISeriesApi<any>;
  requestUpdate: () => void;
}

const UP_FILL = "rgba(8, 153, 129, 0.18)";
const UP_LINE = "rgba(8, 153, 129, 0.95)";
const DOWN_FILL = "rgba(242, 54, 69, 0.18)";
const DOWN_LINE = "rgba(242, 54, 69, 0.95)";
// Projected-span band (all-panes followers): sky on dark, deeper sky on light.
const bandFill = () => (currentTheme() === "light" ? "rgba(2, 132, 199, 0.08)" : "rgba(125, 211, 252, 0.08)");
const bandLine = () => (currentTheme() === "light" ? "rgba(2, 132, 199, 0.6)" : "rgba(125, 211, 252, 0.55)");
const bandText = () => (currentTheme() === "light" ? "rgba(3, 105, 161, 0.95)" : "rgba(186, 230, 253, 0.95)");

const isAhead = (n: number | undefined): n is number => typeof n === "number" && n > 0;
export const specHasFuture = (s: MeasureSpec) => isAhead(s.startAhead) || isAhead(s.endAhead) || !!s.band;

/* ── Coordinate helpers ───────────────────────────────────────────── */

/** Logical index of the anchor bar, or null when it isn't on this chart's axis. */
function anchorIndex(chart: IChartApi, spec: MeasureSpec): number | null {
  if (!spec.anchorTime) return null;
  try {
    const idx = chart.timeScale().timeToIndex(spec.anchorTime as unknown as Time, false);
    return idx == null ? null : (idx as unknown as number);
  } catch {
    return null;
  }
}

/** X of a point: by date when it's on the axis, by logical index when it's `ahead` bars past the anchor. */
function xOf(chart: IChartApi, spec: MeasureSpec, time: string, ahead: number | undefined): number | null {
  const ts = chart.timeScale();
  if (isAhead(ahead)) {
    const a = anchorIndex(chart, spec);
    if (a == null) return null;
    return ts.logicalToCoordinate((a + ahead) as any);
  }
  return ts.timeToCoordinate(time as unknown as Time);
}

/* ── Renderer ─────────────────────────────────────────────────────── */

class MeasureRenderer {
  constructor(
    private _spec: MeasureSpec,
    private _chart: IChartApi,
    private _series: ISeriesApi<any>,
  ) {}

  draw(target: any): void {
    target.useMediaCoordinateSpace((scope: any) => {
      const ctx: CanvasRenderingContext2D = scope.context;
      const s = this._spec;
      const chart = this._chart;
      const paneH: number = scope.mediaSize?.height ?? 0;

      ctx.save();
      try {
        if (s.band) this._drawBand(ctx, paneH);
        if (s.hideLine) return;

        const x1 = xOf(chart, s, s.startTime, s.startAhead);
        const x2 = xOf(chart, s, s.endTime, s.endAhead);
        const y1 = this._series.priceToCoordinate(s.startPrice);
        const y2 = this._series.priceToCoordinate(s.endPrice);
        if (x1 === null || x2 === null || y1 === null || y2 === null) return;

        const fill = s.up ? UP_FILL : DOWN_FILL;
        const line = s.up ? UP_LINE : DOWN_LINE;

        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const w = Math.abs(x2 - x1);
        const h = Math.abs(y2 - y1);

        if (s.showRect !== false) {
          // Shaded rectangle spanning the measured region
          ctx.fillStyle = fill;
          ctx.fillRect(left, top, Math.max(w, 1), Math.max(h, 1));

          // Subtle border on the rectangle
          ctx.strokeStyle = line;
          ctx.globalAlpha = 0.35;
          ctx.lineWidth = 1;
          ctx.strokeRect(left, top, Math.max(w, 1), Math.max(h, 1));
        }

        ctx.globalAlpha = 1;
        ctx.strokeStyle = line;
        ctx.lineWidth = 2;
        const startFuture = isAhead(s.startAhead), endFuture = isAhead(s.endAhead);
        const anchorIdx = startFuture || endFuture ? anchorIndex(chart, s) : null;
        const xa = anchorIdx != null ? chart.timeScale().logicalToCoordinate(anchorIdx as any) : null;

        if (startFuture && endFuture) {
          // Whole measurement is in the blank space: all projected.
          this._segment(ctx, x1, y1, x2, y2, true);
        } else if ((startFuture || endFuture) && xa != null) {
          // Solid up to the last bar, dashed past it.
          const [rx, ry, fx, fy] = startFuture ? [x2, y2, x1, y1] : [x1, y1, x2, y2];
          const span = fx - rx;
          const t = span !== 0 ? Math.max(0, Math.min(1, (xa - rx) / span)) : 0;
          const ya = ry + (fy - ry) * t;
          const xs = rx + span * t;
          this._segment(ctx, rx, ry, xs, ya, false);
          this._segment(ctx, xs, ya, fx, fy, true);
          // Faint divider at the last bar across the measured height.
          if (xa >= left && xa <= left + w) {
            ctx.save();
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            const pad = Math.max(8, h * 0.1);
            ctx.moveTo(xa, Math.max(0, top - pad));
            ctx.lineTo(xa, top + Math.max(h, 1) + pad);
            ctx.stroke();
            ctx.restore();
          }
        } else {
          this._segment(ctx, x1, y1, x2, y2, false);
        }

        // Endpoint dots (hollow for a projected endpoint)
        ctx.fillStyle = line;
        const dots: [number, number, boolean][] = [[x1, y1, startFuture], [x2, y2, endFuture]];
        for (const [px, py, future] of dots) {
          ctx.beginPath();
          ctx.arc(px, py, 3, 0, Math.PI * 2);
          if (future) {
            ctx.lineWidth = 1.5;
            ctx.stroke();
          } else {
            ctx.fill();
          }
        }
      } finally {
        ctx.restore();
      }
    });
  }

  private _segment(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, dashed: boolean) {
    ctx.setLineDash(dashed ? [6, 4] : []);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private _drawBand(ctx: CanvasRenderingContext2D, paneH: number) {
    const s = this._spec;
    const b = s.band!;
    const a = anchorIndex(this._chart, s);
    if (a == null) return;
    const ts = this._chart.timeScale();
    const xa = ts.logicalToCoordinate((a + b.fromAhead) as any);
    const xb = ts.logicalToCoordinate((a + b.toAhead) as any);
    if (xa == null || xb == null) return;
    const left = Math.min(xa, xb), w = Math.max(Math.abs(xb - xa), 1);
    ctx.fillStyle = bandFill();
    ctx.fillRect(left, 0, w, paneH);
    ctx.strokeStyle = bandLine();
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(left, 0); ctx.lineTo(left, paneH);
    ctx.moveTo(left + w, 0); ctx.lineTo(left + w, paneH);
    ctx.stroke();
    ctx.setLineDash([]);
    if (b.label) {
      ctx.font = "11px 'JetBrains Mono', 'SF Mono', monospace";
      ctx.fillStyle = bandText();
      ctx.textAlign = "right";
      ctx.fillText(b.label, left + w - 4, 14);
    }
  }
}

/* ── PaneView wrapper ─────────────────────────────────────────────── */

class MeasurePaneView {
  constructor(
    private _spec: MeasureSpec | null,
    private _chart: IChartApi,
    private _series: ISeriesApi<any>,
  ) {}

  zOrder(): string {
    return "top"; // draw over the series (fill is translucent so candles show through)
  }

  renderer(): MeasureRenderer | null {
    if (!this._spec) return null;
    return new MeasureRenderer(this._spec, this._chart, this._series);
  }
}

/* ── Primitive (implements ISeriesPrimitive) ──────────────────────── */

export class MeasurePrimitive {
  // Committed measurements stay drawn (multiple allowed); `_current` is the one
  // being dragged right now (rendered live, then committed on release).
  private _committed: MeasureSpec[] = [];
  private _current: MeasureSpec | null = null;
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<any> | null = null;
  private _requestUpdate: (() => void) | null = null;

  attached(param: AttachedParams): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  paneViews(): any[] {
    if (!this._chart || !this._series) return [];
    const specs = this._current ? [...this._committed, this._current] : this._committed;
    return specs.map((sp) => new MeasurePaneView(sp, this._chart!, this._series!));
  }

  /**
   * Time-axis labels for projected dates — LWC prints no labels in the blank
   * space past the last bar. Labels the measurement being dragged, else the
   * most recent one, so committed measurements don't clutter the axis.
   */
  timeAxisViews(): any[] {
    const chart = this._chart;
    if (!chart) return [];
    const spec = this._current ?? this._committed[this._committed.length - 1] ?? null;
    if (!spec || !specHasFuture(spec)) return [];
    const back = spec.band ? bandLine() : spec.up ? UP_LINE : DOWN_LINE;
    const out: any[] = [];
    const label = (time: string, ahead: number | undefined) => {
      if (!isAhead(ahead)) return;
      const x = xOf(chart, spec, time, ahead);
      if (x == null) return;
      out.push({
        coordinate: () => x,
        text: () => time,
        textColor: () => "#ffffff",
        backColor: () => back,
        visible: () => true,
        tickVisible: () => true,
      });
    };
    if (!spec.hideLine) {
      label(spec.startTime, spec.startAhead);
      label(spec.endTime, spec.endAhead);
    }
    if (spec.band) label(spec.band.toTime, spec.band.toAhead);
    return out;
  }

  /** Set (or clear with null) the in-progress measurement and redraw. */
  updateCurrent(spec: MeasureSpec | null): void {
    this._current = spec;
    this._requestUpdate?.();
  }

  /** Finalize the in-progress measurement so it persists alongside the rest. */
  commitCurrent(): void {
    if (this._current) {
      this._committed.push(this._current);
      this._current = null;
      this._requestUpdate?.();
    }
  }

  /** Remove every measurement (committed + in-progress) and redraw. */
  clearAll(): void {
    if (this._committed.length === 0 && !this._current) return;
    this._committed = [];
    this._current = null;
    this._requestUpdate?.();
  }

  /** How many measurements are drawn (committed + any in-progress). */
  count(): number {
    return this._committed.length + (this._current ? 1 : 0);
  }

  /** Toggle the shaded rectangle on every measurement and redraw. */
  setShowRect(showRect: boolean): void {
    let changed = false;
    this._committed = this._committed.map((sp) => {
      changed = true;
      return { ...sp, showRect };
    });
    if (this._current) {
      this._current = { ...this._current, showRect };
      changed = true;
    }
    if (changed) this._requestUpdate?.();
  }
}
