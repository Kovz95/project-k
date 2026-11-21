// createThemedChart — drop-in for lightweight-charts' createChart that keeps a
// chart's chrome and line colours right for the current theme
// (docs/light-mode-plan.md §5–§6). Every surface was written dark-first (grey
// axis text, white-alpha grid/borders, sky crosshair); instead of editing each
// one, this:
//
//  1. remembers the chrome colours the surface AUTHORED (createChart options +
//     every later applyOptions) and applies them mapped to the current theme by
//     ROLE — text, scale border, grid, crosshair, crosshair label — at creation
//     and again on every theme switch;
//  2. guards LINE series colours (Line `color`, Area `lineColor`, Baseline
//     line colours) with ensureContrast against the chart background, also
//     re-applied on a switch. Candles, bars, histograms and translucent fills
//     are left alone (filled shapes read fine; alpha < 0.9 passes through).
//
// Surfaces that already re-apply themed colours themselves (grid colours via
// useGridColor) keep working: React effects run after this switch handler, so
// their value lands last.

import { createChart, type IChartApi } from "lightweight-charts";
import { chartTheme, themed } from "./chartTheme";
import { currentTheme, onThemeChange, type ResolvedTheme } from "./theme";
import { ensureContrast, lineContrastMin, luminance, parseColor } from "./colorContrast";

type Role = "text" | "border" | "grid" | "crosshair" | "crosshairLabel" | "background";

/** One chrome colour as authored (dark-first) → the colour for theme `t`. */
export function chromeColor(authored: string, role: Role, t: ResolvedTheme): string {
  const th = chartTheme(t);
  const c = typeof authored === "string" ? parseColor(authored) : null;
  if (!c) return authored; // "transparent", hsl(), named colours: keep
  if (c.a === 0) return authored; // deliberately invisible
  const lum = luminance(c);
  if (t === "light") {
    switch (role) {
      case "text": return th.text;
      case "border": return th.border;
      case "grid": return lum > 0.35 ? th.ink(c.a < 1 ? c.a : 0.06) : authored;
      case "crosshair": return lum > 0.35 ? th.crosshair : authored;
      case "crosshairLabel": return th.crosshairLabelBg;
      case "background": return lum < 0.2 ? "transparent" : authored;
    }
  }
  // Dark: authored values are the dark design — except light-theme values a
  // surface computed itself while light was on (handed back here on a switch).
  const light = chartTheme("light");
  const isLightInk = c.r === 15 && c.g === 23 && c.b === 42 && c.a < 1;
  if (role === "text" && authored === light.text) return th.text;
  // Axis / label text authored too dim for the dark page: lift it to 4.5:1.
  if (role === "text") return ensureContrast(authored, th.bg, 4.5);
  if ((role === "grid" || role === "border") && isLightInk) return th.ink(+(c.a / 1.4).toFixed(3));
  if (role === "crosshair" && authored === light.crosshair) return th.crosshair;
  if (role === "crosshairLabel" && authored === light.crosshairLabelBg) return th.crosshairLabelBg;
  return authored;
}

// Option paths that carry chrome colours, with their role.
const CHROME_PATHS: { path: string[]; role: Role }[] = [
  { path: ["layout", "textColor"], role: "text" },
  { path: ["layout", "background", "color"], role: "background" },
  { path: ["grid", "vertLines", "color"], role: "grid" },
  { path: ["grid", "horzLines", "color"], role: "grid" },
  { path: ["crosshair", "vertLine", "color"], role: "crosshair" },
  { path: ["crosshair", "horzLine", "color"], role: "crosshair" },
  { path: ["crosshair", "vertLine", "labelBackgroundColor"], role: "crosshairLabel" },
  { path: ["crosshair", "horzLine", "labelBackgroundColor"], role: "crosshairLabel" },
  { path: ["rightPriceScale", "borderColor"], role: "border" },
  { path: ["leftPriceScale", "borderColor"], role: "border" },
  { path: ["timeScale", "borderColor"], role: "border" },
];

const getPath = (o: any, p: string[]) => p.reduce((x, k) => (x == null ? undefined : x[k]), o);
function setPath(o: any, p: string[], v: unknown) {
  let x = o;
  for (let i = 0; i < p.length - 1; i++) x = x[p[i]] ??= {};
  x[p[p.length - 1]] = v;
}

/** Copy of `opts` with its chrome colours mapped to theme `t`. */
function themeOptions(opts: any, authored: Map<string, string>, t: ResolvedTheme): any {
  if (!opts || typeof opts !== "object") return opts;
  const out = structuredCloneSafe(opts);
  for (const { path, role } of CHROME_PATHS) {
    const v = getPath(opts, path);
    if (typeof v === "string") {
      authored.set(path.join("."), v);
      setPath(out, path, chromeColor(v, role, t));
    }
  }
  return out;
}

function structuredCloneSafe<T>(o: T): T {
  // Options are plain data plus the odd function (localization formatters,
  // autoscaleInfoProvider) — shallow-copy the nested chrome objects only.
  const out: any = Array.isArray(o) ? [...(o as any)] : { ...(o as any) };
  for (const k of ["layout", "grid", "crosshair", "rightPriceScale", "leftPriceScale", "timeScale"]) {
    const v = (o as any)?.[k];
    if (v && typeof v === "object") {
      out[k] = { ...v };
      for (const kk of ["background", "vertLines", "horzLines", "vertLine", "horzLine"]) {
        if (out[k][kk] && typeof out[k][kk] === "object") out[k][kk] = { ...out[k][kk] };
      }
    }
  }
  return out;
}

// Series line-colour keys by series type (LWC v5 definition.type).
const LINE_KEYS: Record<string, string[]> = {
  Line: ["color"],
  Area: ["lineColor"],
  Baseline: ["topLineColor", "bottomLineColor"],
};

/** One data colour for theme `t`: a dark-first white overlay (`rgba(255,255,255,a)`,
 *  e.g. a mid/reference line) becomes the theme's ink; an opaque line colour
 *  gets the contrast guard; anything else (translucent fills) is unchanged. */
function lineColorFor(v: string, t: ResolvedTheme): string {
  const ink = themed(v, t);
  if (ink !== v) return ink;
  return ensureContrast(v, chartTheme(t).bg, lineContrastMin(t));
}

function guardLine(opts: any, keys: string[], t: ResolvedTheme): any {
  if (!opts || !keys.length) return opts;
  let out = opts;
  for (const k of keys) {
    const v = opts[k];
    if (typeof v !== "string") continue;
    const g = lineColorFor(v, t);
    if (g !== v) { if (out === opts) out = { ...opts }; out[k] = g; }
  }
  return out;
}

/**
 * createChart + theme-following chrome + line-colour contrast guard. Same
 * signature and return value as createChart; the extra behaviour unsubscribes
 * itself when the chart is removed.
 */
export function createThemedChart(container: HTMLElement | string, options?: any): IChartApi {
  const authored = new Map<string, string>();
  const chart = createChart(container as any, themeOptions(options ?? {}, authored, currentTheme()));

  const rawApply = chart.applyOptions.bind(chart);
  (chart as any).applyOptions = (opts: any) => rawApply(themeOptions(opts, authored, currentTheme()));

  // Series: remember authored line colours; apply guarded ones.
  const series = new Map<any, { keys: string[]; colors: Record<string, string> }>();
  const rawAdd = chart.addSeries.bind(chart) as any;
  (chart as any).addSeries = (def: any, opts?: any, paneIndex?: number) => {
    const keys = LINE_KEYS[def?.type] ?? [];
    const s = rawAdd(def, guardLine(opts, keys, currentTheme()), paneIndex);
    wrapPriceLines(s);
    if (keys.length) {
      const rec = { keys, colors: {} as Record<string, string> };
      for (const k of keys) if (typeof opts?.[k] === "string") rec.colors[k] = opts[k];
      series.set(s, rec);
      const rawSeriesApply = s.applyOptions.bind(s);
      s.applyOptions = (o: any) => {
        for (const k of keys) if (typeof o?.[k] === "string") rec.colors[k] = o[k];
        return rawSeriesApply(guardLine(o, keys, currentTheme()));
      };
      (s as any).__rawApplyOptions = rawSeriesApply;
    }
    return s;
  };
  // Price lines (levels, mid/zero lines): same colour rule, re-applied on a switch.
  const priceLines = new Map<any, { s: any; color: string }>();
  function wrapPriceLines(s: any) {
    if (!s?.createPriceLine || s.__themedPriceLines) return;
    s.__themedPriceLines = true;
    const rawCreate = s.createPriceLine.bind(s);
    s.createPriceLine = (o: any) => {
      const color = typeof o?.color === "string" ? o.color : null;
      const pl = rawCreate(color ? { ...o, color: lineColorFor(color, currentTheme()) } : o);
      if (color) {
        priceLines.set(pl, { s, color });
        const rawPlApply = pl.applyOptions.bind(pl);
        pl.applyOptions = (po: any) => {
          if (typeof po?.color === "string") priceLines.get(pl)!.color = po.color;
          return rawPlApply(typeof po?.color === "string" ? { ...po, color: lineColorFor(po.color, currentTheme()) } : po);
        };
        (pl as any).__rawApply = rawPlApply;
      }
      return pl;
    };
    const rawRemovePl = s.removePriceLine.bind(s);
    s.removePriceLine = (pl: any) => { priceLines.delete(pl); return rawRemovePl(pl); };
  }
  const rawRemoveSeries = chart.removeSeries.bind(chart);
  (chart as any).removeSeries = (s: any) => {
    series.delete(s);
    for (const [pl, rec] of priceLines) if (rec.s === s) priceLines.delete(pl);
    return rawRemoveSeries(s);
  };

  const off = onThemeChange((t) => {
    try {
      // Chrome: re-apply every authored colour for the new theme.
      const patch: any = {};
      for (const { path, role } of CHROME_PATHS) {
        const v = authored.get(path.join("."));
        if (v !== undefined) setPath(patch, path, chromeColor(v, role, t));
      }
      rawApply(patch);
      for (const [s, rec] of series) {
        const o: Record<string, string> = {};
        for (const k of rec.keys) if (rec.colors[k] !== undefined) o[k] = rec.colors[k];
        if (Object.keys(o).length) (s as any).__rawApplyOptions(guardLine(o, rec.keys, t));
      }
      for (const [pl, rec] of priceLines) {
        try { (pl as any).__rawApply({ color: lineColorFor(rec.color, t) }); } catch { /* removed */ }
      }
    } catch { /* chart disposed mid-switch */ }
  });
  const rawRemove = chart.remove.bind(chart);
  (chart as any).remove = () => { off(); series.clear(); priceLines.clear(); return rawRemove(); };
  return chart;
}
