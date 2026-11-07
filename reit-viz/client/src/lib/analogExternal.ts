// Macro and metric readings for Analogs, carried onto a stock's bars. The page and
// the nightly alert both use this, so they can't disagree. Each value counts only
// from the date it would have been public.
import { getMetricSeries } from "@/lib/dataService";
import { fetchMacroSeries } from "@/lib/macroStatic";
import { MEASURE_BY_ID, carryOnto, changeOver, publicationLagDays, type ParamValue } from "@/lib/analogMeasures";

export async function loadExternal(
  measure: string,
  params: Record<string, ParamValue>,
  ticker: string,
  times: string[],
): Promise<{ time: string; value: number }[] | undefined> {
  const kind = MEASURE_BY_ID.get(measure)?.external;
  if (kind === "macro") {
    const id = String(params.series);
    const got = (await fetchMacroSeries([id]))[id];
    return got ? changeOver(carryOnto(times, got.data, publicationLagDays(got.meta?.freq), 120), Number(params.change) || 0) : undefined;
  }
  if (kind === "metric") return carryOnto(times, await getMetricSeries(ticker, String(params.metric)), 0, 400);
  return undefined;
}
