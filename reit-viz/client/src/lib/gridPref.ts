// Global background-grid boldness preference for all NON-Charts-tab chart
// surfaces (Pairs, Attribution, Correlation, Macro, …). The Charts tab keeps its
// own per-workspace setting (chartConfig.gridProminence in ChartPane/Sidebar).
//
// One shared value, persisted in localStorage and broadcast via a window event,
// so flipping the toggle on any page restyles every mounted chart immediately.
// "normal" preserves each surface's original grid color; "bold" scales that
// color's alpha up; "off" hides the grid. Pages pass their own base color so
// hue differences between surfaces are preserved.

import { useSyncExternalStore } from "react";
import { chartTheme, themed } from "./chartTheme";
import { useResolvedTheme } from "./theme";

export type GridProminence = "off" | "normal" | "bold";

const STORAGE_KEY = "reit-viz:grid-prominence";
const CHANGE_EVENT = "reit-viz:grid-prominence-changed";

export const DEFAULT_GRID_BASE = "rgba(255,255,255,0.04)";

/** Grid colour for a prominence, scaled from `base`. Dark-first white bases
 *  (`rgba(255,255,255,a)`) are themed (light theme: dark ink at a similar
 *  weight), so the ~14 surfaces passing their own white base need no change. */
export function gridColorFor(p: GridProminence, base: string = DEFAULT_GRID_BASE): string {
  base = themed(base);
  const m = base.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
  const r = m ? +m[1] : 255, g = m ? +m[2] : 255, b = m ? +m[3] : 255;
  const a = m && m[4] !== undefined ? +m[4] : 0.04;
  if (p === "off") return `rgba(${r},${g},${b},0)`;
  if (p === "bold") return `rgba(${r},${g},${b},${Math.min(0.4, +(a * 3).toFixed(3))})`;
  return base;
}

/** Per-line grid settings (docs/wall-sync-plan.md W2). Major horizontal and
 *  vertical lines are lightweight-charts' own grid; minor horizontal lines are
 *  drawn halfway between the price-scale lines by lib/minorGridPrimitive.
 *  An unset field falls back to the single grid prominence (minor: off). */
export interface GridLines {
  horz?: GridProminence;
  horzMinor?: GridProminence;
  vert?: GridProminence;
}

export function resolveGridLines(lines: GridLines | undefined, fallback: GridProminence | undefined): Required<GridLines> {
  const f = fallback ?? "normal";
  return { horz: lines?.horz ?? f, vert: lines?.vert ?? f, horzMinor: lines?.horzMinor ?? "off" };
}

/** Minor-line colour: about half as strong as the major line of the same level. */
export function minorGridColorFor(p: GridProminence | undefined): string | null {
  if (!p || p === "off") return null;
  return chartTheme().ink(p === "bold" ? 0.07 : 0.03);
}

function read(): GridProminence {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === "off" || v === "normal" || v === "bold") return v;
  } catch { /* ignore */ }
  return "normal";
}

export function setGridProminence(p: GridProminence): void {
  try { window.localStorage.setItem(STORAGE_KEY, p); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb);
  window.addEventListener("storage", cb); // cross-tab
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useGridProminence(): [GridProminence, (p: GridProminence) => void] {
  const p = useSyncExternalStore(subscribe, read, () => "normal" as GridProminence);
  return [p, setGridProminence];
}

/** Grid color for the current global prominence, scaled from the page's base color.
 *  Re-renders on a theme change too, so every chart that rebuilds/re-applies on
 *  `gridColor` also picks up the new theme. */
export function useGridColor(base?: string): string {
  const [p] = useGridProminence();
  useResolvedTheme();
  return gridColorFor(p, base);
}

// ── Chart chrome (axis labels + current-value price lines) ────────────────
// Same idea as grid prominence: one global preference for every non-Charts
// chart surface (Correlation, Pairs, …). The Charts tab keeps its own
// per-workspace setting (chartConfig.axisLabels / priceLines).

/** Chart-chrome visibility (right-axis labels, current-value price lines):
 *  always / never / only while the pointer is over that chart ("hover" — the
 *  chrome appears as you mouse over a pane and goes away when you leave, so
 *  long titles and dashed lines never crowd the chart at rest). */
export type ChromeMode = boolean | "hover";
export type LabelsMode = ChromeMode;
export const normalizeLabelsMode = (v: unknown): ChromeMode => (v === "hover" ? "hover" : v !== false);
export const normalizeChromeMode = normalizeLabelsMode;
/** Whether the chrome shows right now for a mode, given the chart's hover state. */
export const labelsOnFor = (mode: ChromeMode | undefined, hovered: boolean): boolean => (mode === "hover" ? hovered : mode !== false);
export const chromeOnFor = labelsOnFor;
/** Toolbar cycle: on → hover → off → on. */
export const cycleLabelsMode = (mode: ChromeMode | undefined): ChromeMode => (mode === false ? true : mode === "hover" ? false : "hover");
export const cycleChromeMode = cycleLabelsMode;
export const chromeModeName = (mode: ChromeMode | undefined): "on" | "hover" | "off" => (mode === false ? "off" : mode === "hover" ? "hover" : "on");
export const labelsModeLabel = (mode: ChromeMode | undefined): string => (mode === false ? "Labels: off" : mode === "hover" ? "Labels: hover" : "Labels");
export const labelsModeTitle = (mode: ChromeMode | undefined): string =>
  mode === false
    ? "Right-axis series labels are hidden — click to show them always"
    : mode === "hover"
      ? "Right-axis series labels show only while the pointer is over a chart — click to hide them"
      : "Right-axis series labels always shown — click to show them only on hover (long titles stop covering the scale; the hover readout keeps every value)";
export const priceLinesModeLabel = (mode: ChromeMode | undefined): string => (mode === false ? "Px line: off" : mode === "hover" ? "Px line: hover" : "Px line");
export const priceLinesModeTitle = (mode: ChromeMode | undefined): string =>
  mode === false
    ? "Dashed current-value lines are hidden — click to show them always"
    : mode === "hover"
      ? "Dashed current-value lines show only while the pointer is over a chart — click to hide them"
      : "Dashed current-value line (the one extending all the way left) always shown — click to show it only on hover";

export interface ChartChrome {
  /** Right-axis last-value badges (series title + value): always / never / on hover. */
  axisLabels: ChromeMode;
  /** Dashed full-width line at each series' current value: always / never / on hover. */
  priceLines: ChromeMode;
}

const CHROME_KEY = "reit-viz:chart-chrome";
const CHROME_EVENT = "reit-viz:chart-chrome-changed";
const CHROME_DEFAULT: ChartChrome = { axisLabels: true, priceLines: true };

// useSyncExternalStore requires a referentially stable snapshot between
// changes — cache the parsed object and refresh it on writes/storage events.
let chromeCache: ChartChrome = CHROME_DEFAULT;
let chromeCacheRaw: string | null = "__uninit__";
function readChrome(): ChartChrome {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(CHROME_KEY); } catch { /* ignore */ }
  if (raw !== chromeCacheRaw) {
    chromeCacheRaw = raw;
    try {
      const j = raw ? JSON.parse(raw) : null;
      chromeCache = {
        axisLabels: normalizeLabelsMode(j?.axisLabels),
        priceLines: normalizeChromeMode(j?.priceLines),
      };
    } catch {
      chromeCache = CHROME_DEFAULT;
    }
  }
  return chromeCache;
}

export function setChartChrome(patch: Partial<ChartChrome>): void {
  const next = { ...readChrome(), ...patch };
  try { window.localStorage.setItem(CHROME_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(CHROME_EVENT));
}

function subscribeChrome(cb: () => void): () => void {
  window.addEventListener(CHROME_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CHROME_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useChartChrome(): [ChartChrome, (patch: Partial<ChartChrome>) => void] {
  const c = useSyncExternalStore(subscribeChrome, readChrome, () => CHROME_DEFAULT);
  return [c, setChartChrome];
}
