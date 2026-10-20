// Multi-select metric picker shared by the Valuation Re-Rating and Valuation
// Residence pages. Offers EVERY available metric — the percentile/z/residence
// machinery is metric-agnostic — through the app-wide MetricPicker (search,
// All | Market | Fundamentals scope, category groups) with Default / Valuation
// / Yields listed first (these pages are valuation-centric). Curated valuation
// entries keep their nice labels + orientation; everything else gets inferred
// orientation (see buildRerateMetrics). Includes the SI Δ and "(Default)"
// pseudo-metrics, which dataService resolves per ticker.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTickers, getTickersCacheSync, SI_DELTA_METRIC_NAMES } from "@/lib/dataService";
import { buildRerateMetrics } from "@/lib/valuationRerate";
import { DEFAULT_METRIC_SLOTS, DEFAULT_SLOT_KEYS } from "@/lib/defaultEarningsMetric";
import MetricPicker from "@/components/MetricPicker";

const FRONT = ["Default", "Valuation", "Valuation (Bloomberg adj. EPS / EV)", "Yields"];

export default function RerateMetricPicker({
  selected,
  onChange,
  className = "w-52",
}: {
  selected: string[];
  onChange: (keys: string[]) => void;
  className?: string;
}) {
  const { data } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers, staleTime: 5 * 60_000 });
  const tickers = data ?? getTickersCacheSync();
  const { keys, labelByKey } = useMemo(() => {
    const dataMetrics = [...new Set((tickers ?? []).flatMap((t) => t.metrics || []))];
    // Workbook metrics + client-derived pseudo-metrics the data layer resolves.
    const pool = [...new Set([
      ...dataMetrics,
      ...SI_DELTA_METRIC_NAMES,
      ...DEFAULT_SLOT_KEYS.map((k) => DEFAULT_METRIC_SLOTS[k].pseudo),
    ])];
    const all = buildRerateMetrics(pool);
    return { keys: all.map((m) => m.key), labelByKey: new Map(all.map((m) => [m.key, m.label])) };
  }, [tickers]);
  const labelOf = (k: string) => labelByKey.get(k) ?? k;

  return (
    <MetricPicker
      mode="multi"
      selected={selected}
      onChangeMany={onChange}
      metrics={keys}
      labelOf={labelOf}
      frontCategories={FRONT}
      testId="rerate-metric-picker"
      placeholder="Select metrics"
      triggerClassName={`h-7 ${className} text-xs`}
    />
  );
}
