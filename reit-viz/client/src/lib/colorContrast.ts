// Data-colour contrast guard (docs/light-mode-plan.md §6).
//
// The default series / indicator colours are bright 400/500 hues picked for the
// dark UI; on white several are close to invisible (ALMA #facc15 1.5:1, FRAMA
// #4ade80 1.7:1, series sky #0ea5e9 2.8:1 against the 3:1 non-text target).
// ensureContrast() keeps the hue and chroma and moves only OKLab lightness until
// the colour reaches the target against the chart background. It is display-only:
// stored colours (workspaces, Indicator Sets, Series Style) are never rewritten,
// so switching back to dark shows exactly what was picked.
//
// Not for fills: translucent colours (alpha < 0.9) pass through unchanged, and
// callers skip candles / histograms / bands.

import type { ResolvedTheme } from "./theme";

type RGBA = { r: number; g: number; b: number; a: number }; // r,g,b 0..255, a 0..1

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_FN = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;

export function parseColor(c: string): RGBA | null {
  const s = c.trim();
  const h = HEX.exec(s);
  if (h) {
    let x = h[1];
    if (x.length <= 4) x = x.split("").map((ch) => ch + ch).join("");
    const n = (i: number) => parseInt(x.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: x.length === 8 ? n(6) / 255 : 1 };
  }
  const m = RGB_FN.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  const hm = HSL_FN.exec(s);
  if (hm) {
    const h = ((+hm[1] % 360) + 360) % 360, sat = +hm[2] / 100, l = +hm[3] / 100;
    const a = hm[4] === undefined ? 1 : hm[4].endsWith("%") ? parseFloat(hm[4]) / 100 : parseFloat(hm[4]);
    const k = (n: number) => (n + h / 30) % 12;
    const f = (n: number) => l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return { r: 255 * f(0), g: 255 * f(8), b: 255 * f(4), a };
  }
  return null;
}
const HSL_FN = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;

const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const unlin = (x: number) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

export function luminance(c: RGBA): number {
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

export function contrastRatio(a: RGBA, b: RGBA): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// sRGB ↔ OKLab (Björn Ottosson)
function toOklab(c: RGBA): [number, number, number] {
  const r = lin(c.r), g = lin(c.g), b = lin(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromOklab(L: number, A: number, B: number): { rgb: [number, number, number]; inGamut: boolean } {
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const inGamut = [r, g, b].every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  return { rgb: [r, g, b].map((v) => unlin(Math.min(1, Math.max(0, v)))) as [number, number, number], inGamut };
}

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
const toCss = (r: number, g: number, b: number, a: number) =>
  a >= 1 ? `#${hex2(r)}${hex2(g)}${hex2(b)}` : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`;

const cache = new Map<string, string>();

/**
 * `color` adjusted (lightness only, hue kept) to at least `min`:1 contrast
 * against `bg`; unchanged when it already passes, can't be parsed, or is
 * translucent (alpha < 0.9).
 */
export function ensureContrast(color: string, bg: string, min = 3): string {
  if (typeof color !== "string" || !color) return color;
  const key = `${color}|${bg}|${min}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out = color;
  const c = parseColor(color), b = parseColor(bg);
  if (c && b && c.a >= 0.9 && contrastRatio(c, b) < min) {
    const [L0, A0, B0] = toOklab(c);
    const darken = luminance(b) > 0.4;
    // Binary-search the lightness; shrink chroma when the hue leaves the gamut.
    let lo = darken ? 0 : L0, hi = darken ? L0 : 1, best: [number, number, number] | null = null;
    for (let i = 0; i < 24; i++) {
      const L = (lo + hi) / 2;
      let k = 1, res = fromOklab(L, A0, B0);
      while (!res.inGamut && k > 0.05) { k *= 0.85; res = fromOklab(L, A0 * k, B0 * k); }
      // Judge the colour as it will be written (rounded to whole channels).
      const [r, g, bb] = res.rgb.map((v) => Math.round(Math.min(255, Math.max(0, v)))) as [number, number, number];
      const ok = contrastRatio({ r, g, b: bb, a: 1 }, b) >= min;
      if (ok) { best = [r, g, bb]; if (darken) lo = L; else hi = L; } // move back toward the original
      else if (darken) hi = L; else lo = L;
    }
    if (best) out = toCss(best[0], best[1], best[2], c.a);
  }
  if (cache.size > 4000) cache.clear();
  cache.set(key, out);
  return out;
}

/** Line-colour contrast target per theme. Light: WCAG's 3:1 for graphics. Dark:
 *  only rescue genuinely invisible picks (< 2:1), so dark mode looks as before. */
export const lineContrastMin = (t: ResolvedTheme): number => (t === "light" ? 3 : 2);
