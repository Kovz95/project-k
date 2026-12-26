// Valuation context for Price Attribution (Single, Side by Side, Compare):
// where a symbol's multiple sits vs its own trailing history. Pure helpers +
// two small presentational components, shared by pages/Attribution.tsx and
// components/AttributionCompare.tsx.

import { fixedNoNegZero } from "@/lib/dataService";
// The pure helpers (the context, its formatters, rich / cheap): lib/attributionContext, which the connector's run reads.
import { CONTEXT_YEARS, barsPerYear, multipleName, multipleContext, fmtX, fmtSd, ordinal, richCheap, lookbackLabel, type AttrFreq, type MultipleContext } from "@/lib/attributionContext";
export { CONTEXT_YEARS, barsPerYear, multipleName, multipleContext, fmtX, fmtSd, ordinal, richCheap, lookbackLabel, type AttrFreq, type MultipleContext };

/** min–max range bar with the average (tick), ±1σ (shaded) and now (dot). */
export function MultipleRangeBar({ c, width = 150 }: { c: MultipleContext; width?: number }) {
  const span = c.max - c.min || 1;
  const x = (v: number) => Math.max(0, Math.min(width, ((v - c.min) / span) * width));
  const rc = richCheap(c.z);
  const dot = rc.cls.includes("rose") ? "#fb7185" : rc.cls.includes("emerald") ? "#34d399" : "#e5e7eb";
  return (
    <svg width={width} height={12} className="block overflow-visible" aria-label="multiple range">
      <rect x={0} y={4} width={width} height={4} rx={2} fill="hsl(var(--muted) / 0.5)" />
      <rect x={x(c.mean - c.sd)} y={3} width={Math.max(1, x(c.mean + c.sd) - x(c.mean - c.sd))} height={6} fill="rgba(56,189,248,0.25)" />
      <line x1={x(c.mean)} x2={x(c.mean)} y1={1} y2={11} stroke="#94a3b8" strokeWidth={1} />
      <circle cx={x(c.now)} cy={6} r={3.5} fill={dot} stroke="#0b0f14" strokeWidth={1} />
    </svg>
  );
}

/** Compact "where does the multiple sit" block (Single header, run columns). */
export function ValuationStrip({ c, compact = false, testId }: { c: MultipleContext; compact?: boolean; testId?: string }) {
  const rc = richCheap(c.z);
  const title = `${c.name} now ${fmtX(c, c.now)} vs ${lookbackLabel(c)} average ${fmtX(c, c.mean)} (σ ${fmtSd(c)}, range ${fmtX(c, c.min)}–${fmtX(c, c.max)}). z ${c.z >= 0 ? "+" : ""}${fixedNoNegZero(c.z, 2)}, ${ordinal(c.pct)} percentile. Window start ${fmtX(c, c.atStart)}.`;
  if (compact) {
    return (
      <div className="flex items-center gap-2 text-[10px] flex-wrap" title={title} data-testid={testId}>
        <span className="text-muted-foreground">{c.name}</span>
        <span className="font-bold text-foreground">{fmtX(c, c.now)}</span>
        <span className="text-muted-foreground">vs {lookbackLabel(c)} avg {fmtX(c, c.mean)}</span>
        <MultipleRangeBar c={c} width={90} />
        <span className={rc.cls}>{ordinal(c.pct)} pct · {rc.label}</span>
      </div>
    );
  }
  return (
    <div title={title} data-testid={testId}>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{c.name} vs {lookbackLabel(c)}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-bold">{fmtX(c, c.now)}</span>
        <span className={`text-[10px] ${rc.cls}`}>{rc.label}</span>
      </div>
      <MultipleRangeBar c={c} />
      <div className="text-[9px] text-muted-foreground">avg {fmtX(c, c.mean)} · z {c.z >= 0 ? "+" : ""}{fixedNoNegZero(c.z, 1)} · {ordinal(c.pct)} pct · window {fmtX(c, c.atStart)} → {fmtX(c, c.now)}</div>
    </div>
  );
}

