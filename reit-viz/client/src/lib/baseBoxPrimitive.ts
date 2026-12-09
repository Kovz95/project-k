/**
 * BaseBoxPrimitive — the "Bases" indicator's boxes (lib/bases): a translucent
 * rectangle per base, outlined in its colour, with a one-line label above its
 * top-left corner (stacked upwards where boxes share a corner). LWC v5 ISeriesPrimitive, drawn behind the price line like
 * IchimokuCloudPrimitive; `from` / `to` are bar times on the chart's own axis.
 */
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";
import { guardText } from "./chartTheme";

export interface BaseBox {
  from: Time;
  to: Time;
  top: number;
  bottom: number;
  color: string;
  /** "" = no label. */
  label: string;
}

class BaseBoxRenderer {
  constructor(private boxes: BaseBox[], private chart: IChartApi, private series: ISeriesApi<any>) {}

  draw(target: any): void {
    target.useMediaCoordinateSpace((scope: any) => {
      const ctx: CanvasRenderingContext2D = scope.context;
      const ts = this.chart.timeScale();
      ctx.save();
      ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 1;
      const placed: { x1: number; x2: number; y: number }[] = [];
      const LINE = 12;
      for (const b of this.boxes) {
        const x1 = ts.timeToCoordinate(b.from), x2 = ts.timeToCoordinate(b.to);
        const y1 = this.series.priceToCoordinate(b.top), y2 = this.series.priceToCoordinate(b.bottom);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        const w = Math.max(1, x2 - x1), top = Math.min(y1, y2), h = Math.max(1, Math.abs(y2 - y1));
        ctx.fillStyle = b.color;
        ctx.strokeStyle = b.color;
        ctx.globalAlpha = 0.1;
        ctx.fillRect(x1, top, w, h);
        ctx.globalAlpha = 0.7;
        ctx.strokeRect(x1, top, w, h);
        ctx.globalAlpha = 1;
        // The label follows the box's visible left edge; none for a box scrolled out of view.
        if (!b.label || x2 < 0 || x1 > scope.mediaSize.width) continue;
        const lx = Math.max(x1, 0) + 2, lx2 = lx + ctx.measureText(b.label).width + 6;
        let ly = Math.max(top - 2, LINE);
        while (placed.some((q) => q.x1 < lx2 && lx < q.x2 && Math.abs(q.y - ly) < LINE)) ly -= LINE;
        placed.push({ x1: lx, x2: lx2, y: ly });
        ctx.fillStyle = guardText(b.color);
        ctx.fillText(b.label, lx, ly);
      }
      ctx.restore();
    });
  }
}

export class BaseBoxPrimitive {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<any> | null = null;

  constructor(private boxes: BaseBox[]) {}

  attached(p: { chart: IChartApi; series: ISeriesApi<any> }): void {
    this.chart = p.chart;
    this.series = p.series;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
  }

  paneViews(): any[] {
    const { chart, series, boxes } = this;
    if (!chart || !series) return [];
    return [{ zOrder: () => "bottom", renderer: () => new BaseBoxRenderer(boxes, chart, series) }];
  }
}
