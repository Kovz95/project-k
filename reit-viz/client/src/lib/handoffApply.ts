// A hand-off's indicators → a pane's indicator state (lib/chartIndicatorHandoff). This is the loop Charts runs when a
// research page or an alert opens a name with its indicators (components/ChartArea.tsx), moved out as it stood
// (2026-12-25) so a chart saved for the connector (lib/savedChart.ts) is built by the same code: each indicator goes
// through the per-instance API (getMaLines / setMaLines, getInstances / setInstances), so it is stored exactly as one
// added by hand, and one already there isn't added twice.
import type { ActiveIndicators } from "@/components/ChartPane";
import { flagSetting, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { getInstances, nextIid, setInstances, textOf } from "@/lib/indicatorInstances";
import { ALERT_EXPR_ID, ALERT_EXPR_PRICE_ID } from "@/lib/indicatorRegistry";
import { getMaLines, MA_KEYS, setMaLines, type MaKey } from "@/lib/maLines";

export interface AppliedHandoff {
  /** The pane's indicators with the hand-off's added. */
  ind: ActiveIndicators;
  /** How many of the hand-off's indicators were applied (one that isn't a known type or has no period is left out). */
  applied: number;
  /** A short name for each one applied, in order ("SMA 200", "rsi 14", "Heikin-Ashi"). */
  labels: string[];
}

/** `start` with each of `indicators` added. `onSkip` hears of one that threw. */
export function applyHandoffIndicators(
  start: ActiveIndicators, indicators: readonly HandoffIndicator[], onSkip?: (d: HandoffIndicator, e: unknown) => void,
): AppliedHandoff {
  let ind: ActiveIndicators = { ...start };
  let applied = 0;
  const labels: string[] = [];
  for (const d of indicators) {
    try {
      if (d.kind === "ma") {
        if (!(MA_KEYS as readonly string[]).includes(d.maType) || !(d.period > 0)) continue;
        const key = d.maType as MaKey;
        const f = d.freq === "weekly" || d.freq === "monthly" ? d.freq : "chart";
        const lines = getMaLines(ind, key);
        if (!lines.some((l) => l.p === d.period && (l.f ?? "chart") === f)) lines.push({ p: d.period, f });
        ind = setMaLines(ind, key, lines);
        labels.push(`${key.toUpperCase()} ${d.period}${f === "chart" ? "" : f === "weekly" ? "W" : "M"}`);
        applied++;
      } else if (d.kind === "fractalLines") {
        // Fractal Trendline Backtest row → the pane's Fractal Trendlines, optionally as of the row's cross date.
        const n = Number.isFinite(d.n) && d.n >= 2 && d.n <= 100 ? Math.round(d.n) : 10;
        const timeframe = d.timeframe === "weekly" || d.timeframe === "monthly" ? d.timeframe : "daily";
        ind = { ...ind, fractalLines: { n, timeframe, ...(d.anchorDate ? { anchorDate: d.anchorDate } : {}) } };
        labels.push(`Fractal TL n${n}${timeframe === "daily" ? "" : timeframe === "weekly" ? " W" : " M"}${d.anchorDate ? ` @ ${d.anchorDate}` : ""}`);
        applied++;
      } else if (d.kind === "autoTrendlines") {
        const cfg = { ...(ind.autoTrendlineCfg ?? {}) };
        if (d.pivotPeriod && d.pivotPeriod !== 20) cfg.pivotPeriod = d.pivotPeriod;
        if (d.pivotCount && d.pivotCount !== 3) cfg.pivotCount = d.pivotCount;
        if (d.anchorDate) cfg.anchorDate = d.anchorDate; else delete cfg.anchorDate;
        ind = { ...ind, autoTrendlines: true, autoTrendlineCfg: Object.keys(cfg).length ? cfg : undefined };
        labels.push(`Trendlines v2${d.anchorDate ? ` @ ${d.anchorDate}` : ""}`);
        applied++;
      } else if (d.kind === "flag") {
        // A switch (VWAP 20, Fibonacci 252, Heikin-Ashi) draws on the pane's own bars: it has no weekly or monthly form.
        if (d.freq === "weekly" || d.freq === "monthly") continue;
        const { value, label, also } = flagSetting(d.field, d.params);
        ind = { ...ind, ...also, [d.field]: value };
        labels.push(label);
        applied++;
      } else {
        const key = d.kind === "builtin" ? d.key : d.id;
        const params: Record<string, number> = {};
        for (const [k, v] of Object.entries(d.params ?? {})) if (typeof v === "number" && Number.isFinite(v)) params[k] = v;
        const freq = d.freq === "weekly" || d.freq === "monthly" ? d.freq : undefined;
        // A registry def's text settings (the Alert indicator's expression) come as they are, like its numbers.
        const text = d.kind === "registry" ? textOf(d.text) : undefined;
        const list = getInstances(ind, key);
        const same = (i: { params: Record<string, number | number[]>; text?: Record<string, string>; freq?: string }) =>
          (i.freq ?? undefined) === freq && Object.entries(params).every(([k, v]) => { const pv = i.params[k]; return (Array.isArray(pv) ? pv[0] : pv) === v; })
          && Object.entries(text ?? {}).every(([k, v]) => i.text?.[k]?.trim() === v.trim());
        if (!list.some(same)) list.push({ iid: nextIid(list), params, ...(text ? { text } : {}), ...(freq ? { freq } : {}) });
        ind = setInstances(ind, key, list);
        const named = key === ALERT_EXPR_ID || key === ALERT_EXPR_PRICE_ID ? "Alert" : key;
        labels.push(`${named} ${[...Object.values(text ?? {}), ...Object.values(params)].join("/")}${freq ? ` ${freq[0].toUpperCase()}` : ""}`);
        applied++;
      }
    } catch (e) {
      onSkip?.(d, e);
    }
  }
  return { ind, applied, labels };
}
