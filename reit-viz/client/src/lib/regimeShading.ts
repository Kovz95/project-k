// Macro regime shading for Charts panes (docs/macro-regimes-plan.md R5): colored
// background bands for each spell of a regime state, drawn behind the series with
// the same ISeriesPrimitive approach as lib/quarterShading (edges snap to the
// pane's trading-day axis). `useRegimeBands(presetKey)` turns a Regimes preset
// into bands; ChartArea's toolbar picks the preset, ChartPane attaches them.
import { useQuery } from "@tanstack/react-query";
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";
import { REGIME_PRESETS, regimeTimeline, spells, type KnownPoint } from "@shared/macroRegimes";

export interface RegimeBand {
  from: string; to: string; state: number; label: string;
  /** On an hourly axis (epoch-second times): the band's first and last bar, so it covers those
   *  hours and not their whole days (the scan view's shading). from/to still name the days. */
  fromSec?: number; toSec?: number;
  /** Explicit colours (seasonal period bands); default = the regime state's palette. */
  fill?: string; edge?: string; text?: string;
}

const FILL = ["rgba(245, 158, 11, 0.12)", "rgba(56, 189, 248, 0.12)", "rgba(113, 113, 122, 0)"];
const EDGE = ["rgba(245, 158, 11, 0.5)", "rgba(56, 189, 248, 0.5)", "rgba(113, 113, 122, 0)"];
const TEXT = ["rgba(251, 191, 36, 0.9)", "rgba(125, 211, 252, 0.9)", "rgba(161, 161, 170, 0.8)"];

type AxisTimes = readonly (string | number)[];
const timeKey = (t: any): string | null => {
  if (typeof t === "string") return t.slice(0, 10);
  if (typeof t === "number") return new Date(t * 1000).toISOString().slice(0, 10);
  if (t && typeof t === "object" && "year" in t) return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
  return null;
};
const lowerBound = <T,>(keys: T[], k: T) => { let lo = 0, hi = keys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (keys[m] < k) lo = m + 1; else hi = m; } return lo; };

/** The axis indices a band covers [a, z], by its hours when it has them and the axis is hourly. */
export function bandSpan(b: Pick<RegimeBand, "from" | "to" | "fromSec" | "toSec">, keys: string[], secs: number[]): [number, number] {
  if (b.fromSec != null && b.toSec != null && secs.length === keys.length && secs.every(Number.isFinite)) {
    return [lowerBound(secs, b.fromSec), lowerBound(secs, b.toSec + 1) - 1];
  }
  return [lowerBound(keys, b.from), lowerBound(keys, nextDay(b.to)) - 1];
}
const nextDay = (iso: string) => new Date(Date.parse(iso + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);

class BandPrimitive {
  private chart: IChartApi | null = null;
  private request: (() => void) | null = null;
  private unsub: (() => void)[] = [];
  private src: AxisTimes | null = null;
  private times: any[] = [];
  private keys: string[] = [];
  private secs: number[] = [];
  constructor(private bands: RegimeBand[], private axis: () => AxisTimes) {}
  attached(p: { chart: IChartApi; requestUpdate: () => void }) {
    this.chart = p.chart;
    this.request = p.requestUpdate;
    const ts = p.chart.timeScale();
    const h = () => this.request?.();
    ts.subscribeVisibleLogicalRangeChange(h);
    this.unsub.push(() => { try { ts.unsubscribeVisibleLogicalRangeChange(h); } catch { /* gone */ } });
  }
  detached() { this.unsub.forEach((u) => u()); this.unsub = []; this.chart = null; this.request = null; }
  private readAxis() {
    const src = this.axis();
    if (src === this.src) return;
    this.src = src;
    this.times = []; this.keys = []; this.secs = [];
    for (const t of src) { const k = timeKey(t); if (k) { this.times.push(t); this.keys.push(k); this.secs.push(typeof t === "number" ? t : NaN); } }
  }
  paneViews() {
    if (!this.chart) return [];
    this.readAxis();
    const chart = this.chart, times = this.times, keys = this.keys, secs = this.secs, bands = this.bands;
    return [{
      zOrder: () => "bottom",
      renderer: () => ({
        draw: (target: any) => target.useMediaCoordinateSpace((scope: any) => {
          const ctx: CanvasRenderingContext2D = scope.context;
          const w = scope.mediaSize.width, h = scope.mediaSize.height;
          const ts = chart.timeScale();
          const n = keys.length;
          if (n < 2) return;
          const half = Math.max(0.5, (ts.options().barSpacing ?? 6) / 2);
          for (const b of bands) {
            const [a, z] = bandSpan(b, keys, secs);
            if (a >= n || z < a) continue;
            const xa = ts.timeToCoordinate(times[a] as Time), xz = ts.timeToCoordinate(times[z] as Time);
            if (xa === null || xz === null) continue;
            const left = Math.max(0, xa - half), right = Math.min(w, xz + half);
            if (right <= left + 0.5) continue;
            ctx.fillStyle = b.fill ?? FILL[b.state] ?? FILL[2];
            ctx.fillRect(left, 0, right - left, h);
            if (b.state < 2 && xa - half >= 0) {
              ctx.strokeStyle = b.edge ?? EDGE[b.state];
              ctx.lineWidth = 1;
              ctx.beginPath(); ctx.moveTo(Math.round(xa - half) + 0.5, 0); ctx.lineTo(Math.round(xa - half) + 0.5, h); ctx.stroke();
            }
            if (b.state < 2 && right - left > 60) {
              ctx.font = "600 9px 'JetBrains Mono', 'SF Mono', monospace";
              ctx.fillStyle = b.text ?? TEXT[b.state];
              ctx.textAlign = "left"; ctx.textBaseline = "top";
              ctx.fillText(b.label, left + 4, 4);
            }
          }
        }),
      }),
    }];
  }
}

/** Attach regime bands to a pane; returns a cleanup function. */
export function attachRegimeShading(firstSeries: ISeriesApi<any> | undefined, bands: RegimeBand[], axisTimes: () => AxisTimes): () => void {
  if (!firstSeries || !bands.length) return () => {};
  const prim = new BandPrimitive(bands, axisTimes);
  try { firstSeries.attachPrimitive(prim as any); } catch { return () => {}; }
  return () => { try { firstSeries.detachPrimitive(prim as any); } catch { /* gone */ } };
}

/** Bands for a Regimes preset (null = off). The flat / middle state gets no fill. */
export function useRegimeBands(presetKey: string | null): { bands: RegimeBand[]; names: string[]; label: string } | null {
  const preset = presetKey ? REGIME_PRESETS.find((p) => p.key === presetKey) ?? null : null;
  const q = useQuery({
    queryKey: ["/regime-shading", preset?.key ?? ""],
    enabled: !!preset,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/performance/regimes/known?spec=${encodeURIComponent(JSON.stringify(preset!.spec))}`);
      const txt = await res.text();
      if (!res.ok || txt.trimStart().startsWith("<")) return null;
      const known = JSON.parse(txt).known as KnownPoint[];
      const tl = regimeTimeline(known, preset!.spec, new Date().toISOString().slice(0, 10));
      return { bands: spells(tl).map((s) => ({ from: s.from, to: s.to, state: s.state, label: tl.names[s.state] })), names: tl.names, label: preset!.label };
    },
  });
  return preset ? q.data ?? null : null;
}
