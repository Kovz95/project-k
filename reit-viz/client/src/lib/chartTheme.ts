// Chart chrome colours per theme (docs/light-mode-plan.md §5) — one source for
// every chart surface: lightweight-charts panes, primitives, recharts, raw canvas.
//
// Data colours (series, indicators, candles) are NOT here — they go through
// lib/colorContrast.ensureContrast at their choke points instead.
//
// Canvas/LWC need concrete colour strings, so they read `chartTheme()` when they
// draw and re-apply on theme change (useChartTheme() in React, onThemeChange()
// outside it). DOM inline styles should prefer the CSS variable form
// `rgb(var(--ink) / a)`, which needs no re-render at all.

import { currentTheme, useResolvedTheme, type ResolvedTheme } from "./theme";
import { ensureContrast, lineContrastMin } from "./colorContrast";
import { createElement, type ReactNode } from "react";

export interface ChartTheme {
  theme: ResolvedTheme;
  /** Opaque colour the charts sit on (page/card) — the contrast reference. */
  bg: string;
  /** Axis labels and other chart text. */
  text: string;
  /** Secondary chart text (sub-captions, faint labels). */
  textMuted: string;
  /** Emphasised chart text (values, titles drawn on canvas). */
  textStrong: string;
  /** Price/time scale borders, pane separators. */
  border: string;
  /** Default ("normal") grid line colour. */
  grid: string;
  /** Crosshair line + its axis-label background. */
  crosshair: string;
  crosshairLabelBg: string;
  /** Zero / reference lines. */
  zeroLine: string;
  /** Tooltip box (recharts, canvas hover boxes). */
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  /** Contrast colour against the background at `alpha` (white on dark, slate-900 on light). */
  ink: (alpha: number) => string;
}

const DARK_INK = "255,255,255";
const LIGHT_INK = "15,23,42";
// The same alpha reads fainter as a dark line on white than as a white line on
// near-black, so light-theme ink alphas are boosted a little.
const LIGHT_ALPHA_BOOST = 1.4;

const inkFor = (t: ResolvedTheme) => (alpha: number) =>
  t === "dark"
    ? `rgba(${DARK_INK},${alpha})`
    : `rgba(${LIGHT_INK},${+Math.min(1, alpha * LIGHT_ALPHA_BOOST).toFixed(3)})`;

const THEMES: Record<ResolvedTheme, ChartTheme> = {
  dark: {
    theme: "dark",
    bg: "#0e1115",
    text: "#7a8a9e",
    textMuted: "rgba(255,255,255,0.45)",
    textStrong: "#e2e8f0",
    border: "rgba(255,255,255,0.08)",
    grid: "rgba(255,255,255,0.04)",
    crosshair: "rgba(125, 211, 252, 0.9)",
    crosshairLabelBg: "#0ea5e9",
    zeroLine: "rgba(255,255,255,0.25)",
    tooltipBg: "#0f172a",
    tooltipBorder: "#334155",
    tooltipText: "#e2e8f0",
    ink: inkFor("dark"),
  },
  light: {
    theme: "light",
    bg: "#f6f7f9",
    text: "#566173",
    textMuted: "rgba(15,23,42,0.55)",
    textStrong: "#0f172a",
    border: "rgba(15,23,42,0.14)",
    grid: "rgba(15,23,42,0.06)",
    crosshair: "rgba(2, 132, 199, 0.85)",
    crosshairLabelBg: "#04669a",
    zeroLine: "rgba(15,23,42,0.35)",
    tooltipBg: "#ffffff",
    tooltipBorder: "#cbd5e1",
    tooltipText: "#0f172a",
    ink: inkFor("light"),
  },
};

/** Chart chrome for a theme (default: the one on screen now). */
export function chartTheme(t: ResolvedTheme = currentTheme()): ChartTheme {
  return THEMES[t];
}

/** React: chart chrome for the current theme; re-renders on every theme change. */
export function useChartTheme(): ChartTheme {
  return THEMES[useResolvedTheme()];
}

const WHITE_ALPHA = /^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)$/i;

/**
 * Theme a dark-first literal: `rgba(255,255,255,a)` (a white overlay meant for the
 * dark UI) becomes the current theme's ink at the same alpha; anything else is
 * returned unchanged. Lets chart code keep its original literals:
 *   grid: { vertLines: { color: themed("rgba(255,255,255,0.04)") } }
 */
export function themed(color: string, t: ResolvedTheme = currentTheme()): string {
  const m = WHITE_ALPHA.exec(color.trim());
  return m ? THEMES[t].ink(+m[1]) : color;
}

/**
 * A data LINE colour made readable on the current chart background (light:
 * 3:1, dark: only near-invisible picks). Display-only — callers keep storing the
 * original. For canvas/primitive draws; LWC series get it via createThemedChart.
 */
export function guardLine(color: string, t: ResolvedTheme = currentTheme()): string {
  return ensureContrast(color, THEMES[t].bg, lineContrastMin(t));
}

/**
 * Data-coloured TEXT (a value printed in its series / signal colour) made
 * readable on the current theme: light → 5:1 against the page (AA + tint headroom);
 * dark → unchanged. Read at render — the App root re-renders on a theme switch.
 */
export function guardText(color: string, t?: ResolvedTheme): string;
export function guardText(color: string | undefined, t?: ResolvedTheme): string | undefined;
export function guardText(color: string | undefined, t: ResolvedTheme = currentTheme()): string | undefined {
  if (!color) return color;
  // 5:1 against the page leaves AA (4.5) headroom when the text sits on a pale tint.
  return t === "light" ? ensureContrast(color, THEMES[t].bg, 5) : color;
}

/**
 * Recharts `<Legend formatter={legendText}>`: legend labels are TEXT, but Recharts
 * paints them in the series colour (a line colour, guarded only to 3:1). Light →
 * the label gets the 5:1 text guard while the icon keeps the series colour;
 * dark → the label is returned untouched.
 */
export function legendText(value: unknown, entry?: { color?: string }): ReactNode {
  const label = value as ReactNode;
  if (currentTheme() === "dark" || !entry?.color) return label;
  return createElement("span", { style: { color: guardText(entry.color, "light") } }, label);
}
