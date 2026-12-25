// Charts' moving-average lines: the 12 types, a line's shape, and how a pane's indicator state holds them. Moved out
// of components/ChartPane.tsx as they stood (2026-12-25) so code without React reads the same functions: the
// hand-off's apply (lib/handoffApply.ts) and a saved chart built for the connector (lib/savedChart.ts). ChartPane
// re-exports every name, so its importers are unchanged.
import type { ActiveIndicators } from "@/components/ChartPane";

/** Period-style indicator fields accept one period OR a list — multiple
 *  instances of the same indicator (SMA 50 + SMA 200, RSI 14 + RSI 21) render
 *  as one line per period. This normalizes either shape to a clean list. */
export function indicatorPeriods(v: number | number[] | undefined): number[] {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return [v];
  if (Array.isArray(v)) return v.filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
  return [];
}

/** Per-MA compute frequency. Absent/"chart" = the pane's own bars. */
export type MaFreqOpt = "chart" | "weekly" | "monthly";
/** One moving-average line instance: a period at a compute frequency. Storing a
 *  LIST of these per MA type is what lets the SAME period exist at more than one
 *  frequency at once (e.g. SMA 200 daily AND SMA 200 weekly on one chart).
 *  labelsOff/priceLineOff hide just this line's axis badge / current-value
 *  line (override-off vs the toolbar toggles — see chromeOverrides);
 *  lookbackOff hides its hover lookback-window line (see buildLookbackEntries). */
export type MaLine = { p: number; f?: MaFreqOpt; labelsOff?: boolean; priceLineOff?: boolean; lookbackOff?: boolean };
/** The 12 moving-average overlay types (keys into ActiveIndicators). */
export const MA_KEYS = ["sma", "ema", "hma", "wma", "dema", "tema", "kama", "frama", "t3", "alma", "lsma", "slsma"] as const;
export type MaKey = typeof MA_KEYS[number];

/** Resolve the MA line instances (period + frequency) for one MA type.
 *  Prefers the per-instance `maLines`; otherwise derives them from the legacy
 *  period list + single `maFreq[type]` so saved workspaces render unchanged.
 *  Chart-frequency is normalized to `f: "chart"`. */
export function getMaLines(ind: ActiveIndicators, key: MaKey): MaLine[] {
  const explicit = ind.maLines?.[key];
  if (explicit && explicit.length) {
    return explicit
      .filter((l) => l && typeof l.p === "number" && Number.isFinite(l.p) && l.p > 0)
      .map((l) => ({
        p: l.p,
        f: l.f === "weekly" || l.f === "monthly" ? l.f : "chart",
        ...(l.labelsOff ? { labelsOff: true } : {}),
        ...(l.priceLineOff ? { priceLineOff: true } : {}),
        ...(l.lookbackOff ? { lookbackOff: true } : {}),
      }));
  }
  const f: MaFreqOpt = ind.maFreq?.[key] ?? "chart";
  return indicatorPeriods(ind[key] as number | number[] | undefined).map((p) => ({ p, f }));
}

/** Write the MA line instances for one type. Stores them in `maLines` (the
 *  per-instance source of truth), keeps the legacy period field (`sma`/…) in
 *  sync with the periods for the on/off switch + legacy readers, and drops the
 *  now-superseded single `maFreq[key]`. Returns a new ActiveIndicators. */
export function setMaLines(ind: ActiveIndicators, key: MaKey, lines: MaLine[]): ActiveIndicators {
  const clean = lines
    .filter((l) => l && typeof l.p === "number" && Number.isFinite(l.p) && l.p > 0)
    .map((l) => ({
      p: l.p,
      ...(l.f && l.f !== "chart" ? { f: l.f } : {}),
      ...(l.labelsOff ? { labelsOff: true } : {}),
      ...(l.priceLineOff ? { priceLineOff: true } : {}),
      ...(l.lookbackOff ? { lookbackOff: true } : {}),
    }));
  const next: ActiveIndicators = { ...ind };
  const periods = clean.map((l) => l.p);
  (next as Record<string, unknown>)[key] = periods.length ? (periods.length === 1 ? periods[0] : periods) : undefined;
  const ml = { ...(ind.maLines ?? {}) };
  if (clean.length) ml[key] = clean; else delete ml[key];
  next.maLines = Object.keys(ml).length ? ml : undefined;
  if (ind.maFreq?.[key]) {
    const mf = { ...ind.maFreq };
    delete mf[key];
    next.maFreq = Object.keys(mf).length ? mf : undefined;
  }
  return next;
}
