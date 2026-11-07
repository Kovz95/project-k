// The All | Market | Fundamentals (| Other) segmented control above a metric
// list. Presentational: the host owns scope + counts (see
// lib/useMetricFamilyScope). Test ids: `${testIdPrefix}-tabs` on the row and
// `${testIdPrefix}-${key}` per tab (the Charts sidebar keeps "metric-family").
import type { MetricFamily } from "@/lib/metricCategories";
import { FAMILY_TITLES, type FamilyCounts, type FamilyScope } from "@/lib/useMetricFamilyScope";

export default function MetricFamilyTabs({
  scope,
  onChange,
  counts,
  tabs,
  testIdPrefix = "metric-family",
  className = "",
}: {
  scope: FamilyScope;
  onChange: (s: FamilyScope) => void;
  counts: FamilyCounts;
  tabs: Array<{ key: MetricFamily; label: string }>;
  testIdPrefix?: string;
  className?: string;
}) {
  // Nothing to scope (one family only) and not parked on a family → no row.
  if (tabs.length <= 1 && scope === "all") return null;
  const all = [{ key: "all" as const, label: "All" }, ...tabs];
  return (
    <div className={`flex flex-wrap items-center gap-0.5 rounded-md border border-border bg-muted/40 p-0.5 ${className}`} data-testid={`${testIdPrefix}-tabs`}>
      {all.map((f) => {
        const active = scope === f.key;
        return (
          <button
            key={f.key}
            type="button"
            className={`flex-auto flex items-center justify-center gap-1 h-6 whitespace-nowrap px-1.5 rounded text-[10px] font-semibold uppercase tracking-wide transition-colors ${
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => onChange(f.key)}
            title={FAMILY_TITLES[f.key]}
            data-testid={`${testIdPrefix}-${f.key}`}
            data-active={active ? "1" : undefined}
          >
            {/* Full label: the row wraps onto a second line rather than cutting it to "FUNDA…". */}
            <span>{f.label}</span>
            <span className={`font-mono text-[9px] ${active ? "opacity-70" : "opacity-50"}`}>{counts[f.key]}</span>
          </button>
        );
      })}
    </div>
  );
}
