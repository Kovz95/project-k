// Client side of shared/metricChange (docs/metric-expansion-plan.md §1.2): the same
// change definition, with the metric catalog deciding the percent unit of parsed
// fundamentals (the shared name rules cover everything else, incl. macro series).
import { changeSpec, changeUnit, defaultChangeMode, percentStorageByName, type ChangeMode, type ChangeOpts, type ChangeSpec, type ChangeUnitLabel, type PercentStorage } from "@shared/metricChange";
import { fundamentalInfo } from "@/lib/metricCatalog";

/** Catalog-aware percent storage; undefined = let the shared name rules decide. */
export function clientPercentStorage(metric: string): PercentStorage | undefined {
  const f = fundamentalInfo(metric);
  if (!f) return undefined;
  if (f.suffix === " bps") return "bps";
  if (f.isPercent) return f.multiplier === 100 ? "decimal" : "points";
  if (f.suffix === " pts") return "points";
  return null;
}

export const CLIENT_CHANGE_OPTS: ChangeOpts = { percentStorage: clientPercentStorage };

export const clientDefaultChangeMode = (metric: string | null | undefined): ChangeMode => defaultChangeMode(metric, CLIENT_CHANGE_OPTS);
export const clientChangeSpec = (metric: string | null | undefined, mode?: ChangeMode): ChangeSpec => changeSpec(metric, mode, CLIENT_CHANGE_OPTS);
/** The change spec for series AS THE CLIENT LOADS THEM (getMetricSeries / loadLegCloses /
 *  basket metric series): decimal-percent metrics (Dividend Yield 0.045) arrive ×100 (4.5,
 *  dataService metricMultiplier), so their bp scale is 100, not 10000. Use this for every
 *  client-side computation; the server applies its own spec to the raw stored values. */
export function clientSeriesChangeSpec(metric: string | null | undefined, mode?: ChangeMode): ChangeSpec {
  return changeSpec(metric, mode, {
    percentStorage: (m) => {
      const st = clientPercentStorage(m);
      const s = st !== undefined ? st : percentStorageByName(m);
      return s === "decimal" ? "points" : s;
    },
  });
}
export const clientChangeUnit =(metric: string | null | undefined, mode?: ChangeMode): ChangeUnitLabel => changeUnit(metric, mode, CLIENT_CHANGE_OPTS);
