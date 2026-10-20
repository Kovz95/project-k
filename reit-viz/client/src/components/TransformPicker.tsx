/**
 * Transform picker for a parsed fundamental (docs/fundamentals-parser-plan.md,
 * Phase 4): comparator (QoQ / YoY / 2Y) × output (% / Δpts / Δbps) → the
 * derived series name "<base> YoY %". Used by Charts → Pick Series (ƒ
 * trailer) and the pane menu's "Transform…". The name is the whole API: the
 * series resolves by name everywhere (shared/fundamentalTransforms.ts).
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { fundamentalInfo } from "@/lib/metricCatalog";
import {
  COMPARATORS, TRANSFORM_OUTPUTS, parseFundamentalName, parseTransformName, transformName,
  type Comparator, type TransformOutput,
} from "@shared/fundamentalTransforms";

const COMP_LABEL: Record<Comparator, string> = { QoQ: "QoQ", YoY: "YoY", "2Y": "2Y cumulative" };
const OUT_LABEL: Record<TransformOutput, string> = { "%": "% change", "Δpts": "Δ pts", "Δbps": "Δ bps" };

export interface TransformPickerProps {
  /** stored base series ("Revenue (Q)") or a transform of it (pre-selects its choices) */
  metric: string;
  onApply: (name: string) => void;
  /** shown when `metric` is already a transform: swap back to the base */
  onRemove?: (base: string) => void;
  applyLabel?: string;
  testPrefix?: string;
}

export default function TransformPicker({ metric, onApply, onRemove, applyLabel = "Add series", testPrefix = "transform" }: TransformPickerProps) {
  const current = parseTransformName(metric);
  const base = current ? current.base : metric;
  const parsed = parseFundamentalName(base);
  const info = fundamentalInfo(base);
  // Ratio / percent bases read best as point or bps changes; level bases as %.
  const defaultOut: TransformOutput = info && ["pct", "bps", "mult"].includes(info.entry.unit) ? "Δpts" : "%";
  const [comp, setComp] = useState<Comparator>(current?.comparator ?? "YoY");
  const [out, setOut] = useState<TransformOutput>(current?.output ?? defaultOut);
  const comps = useMemo(() => (parsed?.cadence === "FY" ? COMPARATORS.filter((c) => c !== "QoQ") : COMPARATORS), [parsed?.cadence]);
  if (!parsed) return null;
  const name = transformName(base, comp, out);
  const chip = (active: boolean) =>
    `px-2 py-0.5 rounded border text-[11px] ${active ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"}`;
  return (
    <div className="space-y-1.5 p-2 text-xs" data-testid={`${testPrefix}-picker`}>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Transform {base}</div>
      <div className="flex gap-1">
        {comps.map((c) => (
          <button key={c} type="button" className={chip(comp === c)} onClick={() => setComp(c)} data-testid={`${testPrefix}-comp-${c}`}
            title={c === "QoQ" ? "vs the previous quarter" : c === "YoY" ? "vs the same period a year earlier" : "vs two years earlier (cumulative)"}>
            {COMP_LABEL[c]}
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        {TRANSFORM_OUTPUTS.map((o) => (
          <button key={o} type="button" className={chip(out === o)} onClick={() => setOut(o)} data-testid={`${testPrefix}-out-${o}`}
            title={o === "%" ? "(now ÷ then − 1) in percent" : o === "Δpts" ? (info?.entry.unit === "pct" ? "difference in percentage points" : "difference in the series' own units") : "difference × 100 (basis points for a % series)"}>
            {OUT_LABEL[o]}
          </button>
        ))}
      </div>
      <div className="font-mono text-[11px] text-foreground truncate" title={name} data-testid={`${testPrefix}-name`}>{name}</div>
      <div className="flex items-center gap-1">
        <Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => onApply(name)} data-testid={`${testPrefix}-apply`}>{applyLabel}</Button>
        {current && onRemove && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => onRemove(base)} data-testid={`${testPrefix}-remove`}>Remove transform</Button>
        )}
      </div>
    </div>
  );
}
