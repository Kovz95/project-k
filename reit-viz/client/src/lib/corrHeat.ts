// Correlation colours shared by Correlation's heatmap and the Long/Short Book's
// matrix: green for positive ρ, red for negative, saturation growing with |ρ|.
// CSS-variable colours (theme-aware), for HTML style props only — not canvas/SVG.
const TW_SLATE_400 = "rgb(var(--c-slate-400))"; // #94a3b8 on dark
const TW_GREEN_300 = "rgb(var(--c-green-300))"; // #86efac on dark
const TW_RED_300 = "rgb(var(--c-red-300))"; // #fca5a5 on dark

/** Text colour for a ρ value. */
export function corrColor(val: number): string {
  if (val >= 0.7) return "#22c55e";
  if (val >= 0.3) return TW_GREEN_300;
  if (val >= -0.3) return TW_SLATE_400;
  if (val >= -0.7) return TW_RED_300;
  return "#ef4444";
}

/** Heatmap cell style: a real diverging gradient — saturation ramps hard with
 *  |ρ| (power curve so mid correlations already read), text flips to white on
 *  strong cells so nothing washes out. */
export function heatCellStyle(val: number): { backgroundColor: string; color: string; fontWeight?: number } {
  const a = Math.min(1, 0.06 + Math.pow(Math.abs(val), 1.35) * 0.92);
  const backgroundColor = val >= 0
    ? `rgba(22, 163, 74, ${a})`
    : `rgba(220, 38, 38, ${a})`;
  // --ink: exactly white on dark; slate-900 on light, where a tinted cell over white
  // stays light enough that white text would wash out.
  if (a > 0.45) return { backgroundColor, color: "rgb(var(--ink))", fontWeight: 700 };
  return { backgroundColor, color: corrColor(val) };
}
