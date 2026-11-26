// The estimate behind a revision signal (Momentum Optimizer's sweep and Evaluate, its
// Screen and the nightly "momentum-signal" alert), laid onto a price path's dates.
//
// With the app-wide Roll adjust on (default), an FY1/FY2 estimate is chain-linked across
// each fiscal-year roll (shared/revisionMomentum rollAdjustValues, the same factors as
// Ranking and the attribution pages), so the % change between any two bars is the genuine
// revision. Raw, the roll's step to the next year's estimate (mostly February) read as a
// revision for a whole lookback afterwards: on the FactSet data about 60% of the default
// "63-day revision crosses +5%" signals on FFO FY2 fired inside that window.
import { getTickerRaw, getTickers, getTickerEvents } from "@/lib/dataService";
import { isDefaultMetricName, resolveDefaultMetricFor } from "@/lib/defaultEarningsMetric";
import { fyFamilyOf, rollAdjustValues } from "@shared/revisionMomentum";

export async function loadRevisionValues(
  ticker: string,
  metric: string,
  globalIndices: number[],
  globalDates: string[],
  rollAdjust: boolean,
): Promise<{ revValues: number[]; hasRevisions: boolean }> {
  const raw = (await (getTickerRaw as any)(ticker)) as Record<string, [number, number][]> | null;
  const data = raw?.[metric];
  if (!raw || !data?.length) return { revValues: new Array(globalIndices.length).fill(NaN), hasRevisions: false };
  const byIdx = new Map<number, number>();
  for (const [idx, val] of data) byIdx.set(idx, val);
  const revValues = globalIndices.map((idx) => byIdx.get(idx) ?? NaN);
  const hasRevisions = revValues.some((v) => !Number.isNaN(v));
  if (!hasRevisions || !rollAdjust) return { revValues, hasRevisions };

  // "EPS (Default)" etc. resolve per ticker (Universe-tab rules) to the concrete estimate.
  let concrete = metric;
  if (isDefaultMetricName(metric)) {
    const metas = await getTickers();
    concrete = resolveDefaultMetricFor(metric, metas.find((t) => t.ticker.toUpperCase() === ticker.toUpperCase()));
  }
  const fam = fyFamilyOf(concrete);
  if (!fam) return { revValues, hasRevisions };
  const known = (await getTickerEvents(ticker).catch(() => ({} as Record<string, any>)))?.fy_roll;
  const { values } = rollAdjustValues(revValues, globalIndices.map((idx) => globalDates[idx] ?? ""), {
    period: fam.period,
    fy1: raw[fam.fy1] ?? [],
    fy2: raw[fam.fy2] ?? [],
    knownRolls: Array.isArray(known) ? known.filter((d: unknown): d is string => typeof d === "string") : undefined,
  }, globalDates);
  return { revValues: values, hasRevisions };
}
