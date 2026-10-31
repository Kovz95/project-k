/**
 * Transform picker for a parsed fundamental (docs/fundamentals-parser-plan.md,
 * Phase 4): comparator (QoQ / YoY / 2Y) × output (% / Δpts / Δbps) → the
 * derived series name "<base> YoY %". Used by Charts → Pick Series (ƒ
 * trailer) and the pane menu's "Transform…". The name is the whole API: the
 * series resolves by name everywhere (shared/fundamentalTransforms.ts).
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { fundamentalInfo, ttmEligible } from "@/lib/metricCatalog";
import {
  COMPARATORS, TRANSFORM_OUTPUTS, SECOND_ORDER_OF, parseFundamentalName, parseTransformName, transformName, ttmName,
  type Comparator, type TransformOutput,
} from "@shared/fundamentalTransforms";

const COMP_LABEL: Record<Comparator, string> = { QoQ: "QoQ", YoY: "YoY", "2Y": "2Y cumulative" };
/** Basis of the comparison: the print itself, or its trailing-twelve-month sum (flow rows only). */
type Basis = "print" | "ttm";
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
  // "none" = the trailing-twelve-month sum itself (no comparison)
  const [comp, setComp] = useState<Comparator | "none">(current ? (current.comparator ?? "none") : "YoY");
  const [out, setOut] = useState<TransformOutput>(current?.output ?? defaultOut);
  const [basis, setBasis] = useState<Basis>(current?.ttm ? "ttm" : "print");
  // second order: the growth rate's change vs the prior period (acceleration)
  const [accel, setAccel] = useState<boolean>(!!current?.second);
  const comps = useMemo(() => (parsed?.cadence === "FY" ? COMPARATORS.filter((c) => c !== "QoQ") : COMPARATORS), [parsed?.cadence]);
  const ttmOk = useMemo(() => ttmEligible(base), [base]);
  if (!parsed) return null;
  const ttm = basis === "ttm" && ttmOk;
  const effComp: Comparator | "none" = comp === "none" && !ttm ? "YoY" : comp;
  const accelOk = effComp === "QoQ" || effComp === "YoY";
  const second = accel && accelOk ? SECOND_ORDER_OF[parsed.cadence] : null;
  const name = effComp === "none" ? ttmName(base) : transformName(base, effComp, out, ttm, second);
  const chip = (active: boolean, disabled = false) =>
    `px-2 py-0.5 rounded border text-[11px] ${disabled ? "opacity-40 cursor-not-allowed border-border text-muted-foreground" : active ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"}`;
  return (
    <div className="space-y-1.5 p-2 text-xs" data-testid={`${testPrefix}-picker`}>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Transform {base}</div>
      {parsed.cadence === "Q" && (
        <div className="flex gap-1 items-center">
          <button type="button" className={chip(basis === "print")} onClick={() => setBasis("print")} data-testid={`${testPrefix}-basis-print`} title="each quarterly print as reported">Print</button>
          <button type="button" className={chip(basis === "ttm", !ttmOk)} disabled={!ttmOk} onClick={() => setBasis("ttm")} data-testid={`${testPrefix}-basis-ttm`}
            title={ttmOk ? "trailing twelve months: the sum of the last four quarterly prints" : "TTM applies to flow rows (revenue, NOI, FFO, dividends…), not levels, margins or ratios"}>
            TTM
          </button>
        </div>
      )}
      <div className="flex gap-1">
        {ttm && (
          <button type="button" className={chip(effComp === "none")} onClick={() => setComp("none")} data-testid={`${testPrefix}-comp-none`} title="the TTM sum itself, no comparison">Sum</button>
        )}
        {comps.map((c) => (
          <button key={c} type="button" className={chip(effComp === c)} onClick={() => setComp(c)} data-testid={`${testPrefix}-comp-${c}`}
            title={c === "QoQ" ? "vs the previous quarter" : c === "YoY" ? "vs the same period a year earlier" : "vs two years earlier (cumulative)"}>
            {COMP_LABEL[c]}
          </button>
        ))}
      </div>
      {effComp !== "none" && (
        <div className="flex gap-1">
          {TRANSFORM_OUTPUTS.map((o) => (
            <button key={o} type="button" className={chip(out === o)} onClick={() => setOut(o)} data-testid={`${testPrefix}-out-${o}`}
              title={o === "%" ? "(now ÷ then − 1) in percent" : o === "Δpts" ? (info?.entry.unit === "pct" ? "difference in percentage points" : "difference in the series' own units") : "difference × 100 (basis points for a % series)"}>
              {OUT_LABEL[o]}
            </button>
          ))}
        </div>
      )}
      {effComp !== "none" && (
        <div className="flex gap-1 items-center">
          <button type="button" className={chip(!second)} onClick={() => setAccel(false)} data-testid={`${testPrefix}-order-1`} title="the growth rate itself">Rate</button>
          <button type="button" className={chip(!!second, !accelOk)} disabled={!accelOk} onClick={() => setAccel(true)} data-testid={`${testPrefix}-order-2`}
            title={accelOk ? `acceleration: this print's ${effComp} rate minus the prior ${parsed.cadence === "Q" ? "quarter" : "year"}'s, in points (positive = accelerating)` : "acceleration applies to QoQ / YoY rates, not the 2-year cumulative"}>
            {SECOND_ORDER_OF[parsed.cadence]} accel
          </button>
        </div>
      )}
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
