// Page-first wheel for tall pages of full-width charts (Attribution): a plain
// wheel SCROLLS THE PAGE (the chart must be created with handleScale /
// handleScroll mouseWheel: false, so LWC leaves the event alone), and
// Ctrl/⌘ + wheel zooms the chart around the cursor. Without this, a page of
// edge-to-edge charts could only be scrolled from a thin strip at the side.
import type { IChartApi } from "lightweight-charts";

const bound = new WeakMap<HTMLElement, { chart: IChartApi | null }>();

/** Idempotent per element — call after every (re)create with the new chart. */
export function ctrlWheelZoom(el: HTMLElement, chart: IChartApi): void {
  const cur = bound.get(el);
  if (cur) { cur.chart = chart; return; }
  const st = { chart: chart as IChartApi | null };
  bound.set(el, st);
  el.addEventListener("wheel", (e) => {
    if (!(e.ctrlKey || e.metaKey) || !st.chart) return; // plain wheel → page scroll
    e.preventDefault(); // also blocks the browser's own Ctrl+wheel page zoom
    try {
      const ts = st.chart.timeScale();
      const r = ts.getVisibleLogicalRange();
      if (!r) return;
      const rect = el.getBoundingClientRect();
      const anchor = ts.coordinateToLogical(e.clientX - rect.left) ?? (r.from + r.to) / 2;
      const f = Math.exp(Math.max(-1, Math.min(1, e.deltaY / 300))); // >1 out, <1 in
      const from = anchor - (anchor - r.from) * f;
      const to = anchor + (r.to - anchor) * f;
      if (to - from < 5) return;
      ts.setVisibleLogicalRange({ from, to });
    } catch { /* chart was removed */ }
  }, { passive: false });
}
