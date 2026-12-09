// "Metric features" row for Similar Setups / Setups Screener (docs/metric-expansion-partial-plan.md
// P13): up to two workbook-metric features (z-score or 63-bar change) added to the price feature
// vector. They live in the host's enabled-feature set as "m:<kind>:<metric>" keys.
//
// Test ids (from `testIdPrefix` p): `${p}-add`, per slot i: `${p}-${i}-metric` (MetricPicker, rows
// `${p}-${i}-metric-opt-…`), `${p}-${i}-kind`, `${p}-${i}-remove`.
import MetricPicker, { VALUATION_CATEGORIES } from "@/components/MetricPicker";
import { Hinted } from "@/components/Hinted";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import {
  MAX_METRIC_FEATURES, METRIC_FEATURE_KINDS, metricFeatureKey, metricFeatureKeys, parseMetricFeatureKey,
  type MetricFeatureKind,
} from "@/lib/similarMetricFeatures";

export interface MetricFeatureSlotsProps {
  enabled: Set<string>;
  onChange: (next: Set<string>) => void;
  testIdPrefix: string;
  disabled?: boolean;
  /** Why metric features don't apply to the current target (pairs, composites), if so. */
  unavailable?: string | null;
  /** Single-name runs: offer only metrics this name has (metricCoverageSymbols). */
  symbols?: string[];
}

const HINT = {
  does: "Adds up to two workbook-metric features to the feature vector, next to the price features: a metric's z-score vs its last 252 bars (e.g. how rich P/FFO FY2 is) or its 63-bar change (e.g. FFO FY2 revision momentum).",
  read: "Each is z-normalised and weighted like any other feature, so matches are past days that looked like today on price AND on the metric. Forward returns are still measured on price. The 63-bar change is % for multiples and estimates, bp for yields, and level for series that can reach zero.",
  note: "Single names only (a pair ratio or a composite has no workbook metric). A quarterly / monthly metric, or a name without the metric, leaves the feature out for that name. Days before the metric has 252 bars of history can't be matched.",
};

export default function MetricFeatureSlots({ enabled, onChange, testIdPrefix: p, disabled, unavailable, symbols }: MetricFeatureSlotsProps) {
  const keys = metricFeatureKeys(enabled);
  const replace = (oldKey: string | null, newKey: string | null) => {
    const next = new Set(enabled);
    if (oldKey) next.delete(oldKey);
    if (newKey) next.add(newKey);
    onChange(next);
  };
  const off = disabled || !!unavailable;
  return (
    <div className="flex items-center gap-1.5 flex-wrap" data-testid={`${p}-row`}>
      <Hinted id={`${p}-hint`} span hint={HINT}>
        <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider w-24 shrink-0">Metric</span>
      </Hinted>
      {keys.map((key, i) => {
        const f = parseMetricFeatureKey(key)!;
        return (
          <span key={key} className={`inline-flex items-center gap-1 border rounded px-1 py-0.5 ${unavailable ? "border-border/40 opacity-50" : "border-amber-500 bg-amber-500/10"}`} data-testid={`${p}-${i}`}>
            <MetricPicker
              value={f.metric}
              onChange={(m) => { if (m && m !== "close" && m !== f.metric) replace(key, metricFeatureKey(f.kind, m)); }}
              frontCategories={VALUATION_CATEGORIES}
              dense
              symbols={symbols}
              disabled={off}
              testId={`${p}-${i}-metric`}
              triggerClassName="h-5 text-[10px] font-mono min-w-[120px]"
            />
            <ValuationAsOfChip metrics={[f.metric]} compact testId={`${p}-${i}-asof-chip`} />
            <select
              value={f.kind}
              disabled={off}
              onChange={(e) => replace(key, metricFeatureKey(e.target.value as MetricFeatureKind, f.metric))}
              className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0"
              data-testid={`${p}-${i}-kind`}
            >
              {(Object.keys(METRIC_FEATURE_KINDS) as MetricFeatureKind[]).map((k) => (
                <option key={k} value={k}>{METRIC_FEATURE_KINDS[k].label}</option>
              ))}
            </select>
            <button type="button" disabled={disabled} onClick={() => replace(key, null)}
              className="text-[10px] text-muted-foreground hover:text-foreground px-0.5" title="Remove this metric feature" data-testid={`${p}-${i}-remove`}>×</button>
          </span>
        );
      })}
      {keys.length < MAX_METRIC_FEATURES && (
        <button type="button" disabled={off}
          onClick={() => {
            // A new slot defaults to a pairing the first one doesn't already cover.
            const first = keys[0] ? parseMetricFeatureKey(keys[0]) : null;
            const nk = !first ? metricFeatureKey("z252", "P/FFO FY2") : first.kind === "z252" ? metricFeatureKey("chg63", "FFO FY2") : metricFeatureKey("z252", "P/FFO FY2");
            replace(null, enabled.has(nk) ? metricFeatureKey(first?.kind === "z252" ? "z252" : "chg63", "Dividend Yield") : nk);
          }}
          className="text-[10px] font-mono px-2 py-0.5 border border-dashed border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed"
          data-testid={`${p}-add`}>
          + metric feature
        </button>
      )}
      {unavailable && keys.length > 0 && <span className="text-[10px] font-mono text-amber-300 dark:text-amber-300/80" data-testid={`${p}-unavailable`}>{unavailable}</span>}
    </div>
  );
}
