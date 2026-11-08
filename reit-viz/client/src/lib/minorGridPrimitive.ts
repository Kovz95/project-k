/**
 * MinorGridPrimitive: minor horizontal grid lines, one halfway between each
 * pair of lightweight-charts' own price-scale lines (docs/wall-sync-plan.md W2).
 *
 * lightweight-charts only draws grid lines at its price-scale tick marks and
 * exposes no API for them, so this re-derives those marks with the library's
 * own algorithm (PriceTickMarkBuilder / PriceTickSpanCalculator in v5.1:
 * TICK_DENSITY 2.5 × font size, 1-2-5 spans from three divider orders, span
 * recomputed per mark on a log scale) and draws the midpoints. Pane primitive,
 * drawn under the series. Coordinates come from the first series on the right
 * price scale that has data.
 */
import type { IChartApi, ISeriesApi, PriceScaleMode } from "lightweight-charts";

interface AttachedParams {
  chart: IChartApi;
  requestUpdate: () => void;
}

const EPS = 1e-14;
const gte = (a: number, b: number) => b - a <= EPS;

function spanFor(high: number, low: number, maxTickSpan: number, dividers: number[], minMove: number): number {
  const frac = [2, 2.5, 2];
  let r = Math.pow(10, Math.max(0, Math.ceil(Math.log10(high - low))));
  let i = 0;
  let c = dividers[0];
  while (gte(r, minMove) && r > minMove + EPS && gte(r, maxTickSpan * c) && gte(r, 1)) {
    r /= c;
    c = dividers[++i % dividers.length];
  }
  if (r <= minMove + EPS) r = minMove;
  r = Math.max(1, r);
  if (Math.abs(r - 1) < EPS) {
    i = 0;
    c = frac[0];
    while (gte(r, maxTickSpan * c) && r > minMove + EPS) {
      r /= c;
      c = frac[++i % frac.length];
    }
  }
  return r;
}

/** Price-scale tick marks (y in media px) as lightweight-charts places them. */
export function priceScaleMarks(
  toPrice: (y: number) => number | null,
  toY: (p: number) => number | null,
  height: number,
  fontSize: number,
  isLog: boolean,
  minMove = 0.01,
): number[] {
  const a = toPrice(height - 1);
  const b = toPrice(0);
  if (a === null || b === null || !isFinite(a) || !isFinite(b)) return [];
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  if (high === low) return [];
  const markH = Math.ceil(fontSize * 2.5);
  const tickSpan = (hi: number, lo: number) => {
    const max = ((hi - lo) * markH) / height;
    return Math.min(
      spanFor(hi, lo, max, [2, 2.5, 2], minMove),
      spanFor(hi, lo, max, [2, 2, 2.5], minMove),
      spanFor(hi, lo, max, [2.5, 2, 2], minMove),
    );
  };
  let span = tickSpan(high, low);
  let mod = high % span;
  if (mod < 0) mod += span;
  const ys: number[] = [];
  let prev: number | null = null;
  for (let v = high - mod, guard = 0; v > low && guard < 500; v -= span, guard++) {
    const y = toY(v);
    if (y === null) continue;
    if (prev !== null && Math.abs(y - prev) < markH) continue;
    if (y < 0 || y > height - 1) continue;
    ys.push(y);
    prev = y;
    if (isLog) span = tickSpan(v, low);
  }
  return ys;
}

class MinorGridRenderer {
  constructor(private _chart: IChartApi, private _color: string) {}

  draw(target: any): void {
    target.useMediaCoordinateSpace((scope: any) => {
      const h: number = scope.mediaSize.height;
      const w: number = scope.mediaSize.width;
      let conv: ISeriesApi<any> | null = null;
      let minMove = 0.01;
      try {
        // An unset priceScaleId means the default (right) scale.
        const onRight = (s: ISeriesApi<any>) => ((s.options() as { priceScaleId?: string | null }).priceScaleId ?? "right") === "right";
        const series = this._chart.panes()[0]?.getSeries() ?? [];
        // The scale's formatter source (the first series on it) sets the min move.
        const first = series.find(onRight);
        const mm = (first?.options() as { priceFormat?: { minMove?: number } })?.priceFormat?.minMove;
        if (mm && mm > 0) minMove = mm;
        conv = series.find((s) => onRight(s) && s.coordinateToPrice(h / 2) !== null) ?? null;
      } catch { /* chart tearing down */ }
      if (!conv) return;
      const isLog = (this._chart.priceScale("right").options().mode as PriceScaleMode) === 1;
      const fontSize = this._chart.options().layout.fontSize ?? 12;
      const ys = priceScaleMarks(
        (y) => conv!.coordinateToPrice(y) as number | null,
        (p) => conv!.priceToCoordinate(p) as number | null,
        h, fontSize, isLog, minMove,
      ).sort((x, y) => x - y);
      if (ys.length < 2) return;
      const gap = ys[1] - ys[0];
      const mids: number[] = [];
      for (let i = 0; i + 1 < ys.length; i++) mids.push((ys[i] + ys[i + 1]) / 2);
      // One more beyond each end, so the pane edges aren't bare.
      if (ys[0] - gap / 2 > 0) mids.push(ys[0] - gap / 2);
      const lastGap = ys[ys.length - 1] - ys[ys.length - 2];
      if (ys[ys.length - 1] + lastGap / 2 < h - 1 && !isLog) mids.push(ys[ys.length - 1] + lastGap / 2);
      const ctx: CanvasRenderingContext2D = scope.context;
      ctx.save();
      ctx.strokeStyle = this._color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const m of mids) {
        const y = Math.round(m) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
      ctx.restore();
    });
  }
}

export class MinorGridPrimitive {
  private _params: AttachedParams | null = null;
  private _color: string | null;

  constructor(color: string | null) {
    this._color = color;
  }

  attached(params: AttachedParams): void {
    this._params = params;
  }
  detached(): void {
    this._params = null;
  }

  setColor(color: string | null): void {
    if (color === this._color) return;
    this._color = color;
    this._params?.requestUpdate();
  }

  updateAllViews(): void { /* stateless: marks are re-derived on every draw */ }

  paneViews() {
    const chart = this._params?.chart;
    if (!chart || !this._color) return [];
    const renderer = new MinorGridRenderer(chart, this._color);
    return [{ renderer: () => renderer, zOrder: () => "bottom" as const }];
  }
}
