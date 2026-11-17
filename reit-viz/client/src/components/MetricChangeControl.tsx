// Metric + change-mode control for the analyses that run on any metric
// (docs/metric-expansion-plan.md §1.6). Price is the default; for any other metric
// a "Change: % / level" toggle appears (default from shared/metricChange) and an
// optional chip shows how often the series updates (shared/metricDensity).
// Not mounted on any page yet (M1+). The host saves `metric` + `changeMode` in its
// workspace / preset state; absent fields mean price and the metric's default mode.
//
// Test ids (from `testIdPrefix`): `${p}-metric` (the MetricPicker trigger, its rows
// `${p}-metric-opt-…`), `${p}-change-pct`, `${p}-change-level`, `${p}-density`.
import { useMemo } from "react";
import MetricPicker, { type MetricPickerListProps } from "@/components/MetricPicker";
import { Hinted } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";
import { isPriceMetric, type ChangeMode } from "@shared/metricChange";
import { densityGate, FREQ_LABEL, type GateKind, type GateResult } from "@shared/metricDensity";
import { clientChangeUnit, clientDefaultChangeMode } from "@/lib/metricChangeClient";
import { cn } from "@/lib/utils";

export interface MetricChangeValue {
  /** "close" = price. */
  metric: string;
  /** undefined = the metric's default (clientDefaultChangeMode). */
  changeMode?: ChangeMode;
}

export interface MetricChangeControlProps {
  metric: string | null | undefined;
  changeMode?: ChangeMode;
  onChange: (next: MetricChangeValue) => void;
  testIdPrefix: string;
  /** Density chip: the selected series (+ which analysis gates on it), or a precomputed gate. */
  density?: { kind: GateKind; series: ReadonlyArray<{ time: string; value: number }> } | GateResult | null;
  /** Narrow the metric list (page subsets), passed to the MetricPicker. */
  pickerProps?: Omit<MetricPickerListProps, "includePrice">;
  disabled?: boolean;
  /** Hide the "Change: % / level" toggle — for analyses whose signal reads the metric LEVEL
   *  (Scanner z / RSI / percentile, MA Slope), where the change mode has no effect. */
  hideChange?: boolean;
  className?: string;
}

const VERDICT_CLS: Record<GateResult["verdict"], string> = {
  allow: "border-border text-muted-foreground",
  warn: "border-amber-500/60 text-amber-600 dark:text-amber-400",
  block: "border-red-500/60 text-red-600 dark:text-red-400",
};

export default function MetricChangeControl({ metric, changeMode, onChange, testIdPrefix: p, density, pickerProps, disabled, hideChange, className }: MetricChangeControlProps) {
  const m = isPriceMetric(metric) ? "close" : String(metric);
  const isPrice = m === "close";
  const mode: ChangeMode = isPrice ? "pct" : changeMode ?? clientDefaultChangeMode(m);
  const levelUnit = isPrice ? "" : clientChangeUnit(m, "level");
  const gate = useMemo<GateResult | null>(() => {
    if (!density || isPrice) return null;
    return "verdict" in density ? density : densityGate(density.kind, density.series);
  }, [density, isPrice]);

  const modeBtn = (md: ChangeMode, label: string) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange({ metric: m, changeMode: md })}
      data-testid={`${p}-change-${md}`}
      data-active={mode === md ? "1" : undefined}
      className={cn("h-7 px-2 text-xs border-input first:rounded-l-md last:rounded-r-md border -ml-px first:ml-0", mode === md ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted/40")}
    >
      {label}
    </button>
  );

  return (
    <div className={cn("inline-flex items-center gap-1.5 min-w-0", className)}>
      <MetricPicker
        {...pickerProps}
        includePrice
        value={m}
        onChange={(next) => onChange({ metric: next || "close", changeMode: undefined })}
        testId={`${p}-metric`}
        disabled={disabled}
        triggerClassName="max-w-[220px]"
      />
      {!isPrice && !hideChange && (
        <Hinted id="shared-metric-change-mode" hint={{ ...SHARED_PICKER_HINTS["shared-metric-change-mode"], read: `Default for ${m}: ${clientDefaultChangeMode(m) === "pct" ? "% change" : `level change${levelUnit ? ` (${levelUnit})` : ""}`}.` }}>
          <div className="inline-flex" role="group" aria-label="Change measured as">
            {modeBtn("pct", "Change %")}
            {modeBtn("level", levelUnit ? `Level (${levelUnit})` : "Level")}
          </div>
        </Hinted>
      )}
      {gate && (
        <Hinted id="shared-metric-density" hint={{ ...SHARED_PICKER_HINTS["shared-metric-density"], read: gate.reason || undefined }}>
          <span
            data-testid={`${p}-density`}
            data-verdict={gate.verdict}
            className={cn("inline-flex items-center h-5 px-1.5 rounded border text-[10px] whitespace-nowrap", VERDICT_CLS[gate.verdict])}
          >
            {FREQ_LABEL[gate.info.freq]}
            {gate.verdict === "block" ? " · blocked" : gate.verdict === "warn" ? " · sparse" : ""}
          </span>
        </Hinted>
      )}
    </div>
  );
}
