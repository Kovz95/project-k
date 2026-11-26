// The estimate behind a revision signal (Momentum Optimizer's sweep and Evaluate, its
// Screen and the nightly "momentum-signal" alert), laid onto a price path's dates.
//
// With the app-wide Roll adjust on (default), an FY1/FY2 estimate is chain-linked across
// each fiscal-year roll (shared/revisionMomentum rollAdjustValues, the same factors as
// Ranking and the attribution pages), so the % change between any two bars is the genuine
// revision. Raw, the roll's step to the next year's estimate (mostly February) read as a
// revision for a whole lookback afterwards: on the FactSet data about 60% of the default
// "63-day revision crosses +5%" signals on FFO FY2 fired inside that window.
//
// The same chain-linked estimate is a chart series too ("FFO FY2 (roll-adjusted)",
// rollAdjustedSeries, served by getMetricSeries), so a research Plot of a revision
// config shows the series the signal read and its ROC equals the signal.
import { getTickerRaw, getTickers, getTickerEvents, getDates, type TimeValue } from "@/lib/dataService";
import { isDefaultMetricName, resolveDefaultMetricFor } from "@/lib/defaultEarningsMetric";
import { fyFamilyOf, rollAdjustValues, rollAdjustedBase, rollAdjustedName, type RevisionRollInput } from "@shared/revisionMomentum";

/** "EPS (Default)" etc. → this ticker's concrete estimate (Universe-tab rules); other names unchanged. */
async function concreteMetric(ticker: string, metric: string): Promise<string> {
  if (!isDefaultMetricName(metric)) return metric;
  const metas = await getTickers();
  return resolveDefaultMetricFor(metric, metas.find((t) => t.ticker.toUpperCase() === ticker.toUpperCase()));
}

async function rollInput(ticker: string, raw: Record<string, [number, number][]>, fam: NonNullable<ReturnType<typeof fyFamilyOf>>): Promise<RevisionRollInput> {
  const known = (await getTickerEvents(ticker).catch(() => ({} as Record<string, any>)))?.fy_roll;
  return {
    period: fam.period,
    fy1: raw[fam.fy1] ?? [],
    fy2: raw[fam.fy2] ?? [],
    knownRolls: Array.isArray(known) ? known.filter((d: unknown): d is string => typeof d === "string") : undefined,
  };
}

/** The series a research Plot should show for a revision config: the chain-linked
 *  "<estimate> (roll-adjusted)" when Roll adjust is on and the estimate rolls, else the metric as given. */
export async function revisionChartMetric(ticker: string, metric: string, rollAdjust: boolean): Promise<string> {
  if (!rollAdjust) return metric;
  const concrete = await concreteMetric(ticker, metric).catch(() => metric);
  return fyFamilyOf(concrete) ? rollAdjustedName(concrete) : metric;
}

/** getMetricSeries for "<estimate> (roll-adjusted)": the estimate on its own dates, chain-linked
 *  across fiscal-year rolls (latest values unchanged, history rescaled). */
export async function rollAdjustedSeries(symbol: string, name: string): Promise<TimeValue[]> {
  const base = rollAdjustedBase(name);
  const fam = base ? fyFamilyOf(base) : null;
  if (!base || !fam) return [];
  const [raw, allDates] = await Promise.all([(getTickerRaw as any)(symbol) as Promise<Record<string, [number, number][]>>, getDates()]);
  const pairs = (raw?.[base] ?? []).filter(([i, v]) => i >= 0 && i < allDates.length && Number.isFinite(v)).sort((a, b) => a[0] - b[0]);
  if (!pairs.length) return [];
  const dates = pairs.map(([i]) => allDates[i]);
  const { values } = rollAdjustValues(pairs.map(([, v]) => v), dates, await rollInput(symbol, raw, fam), allDates);
  return dates.map((time, k) => ({ time, value: values[k] }));
}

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
  const fam = fyFamilyOf(await concreteMetric(ticker, metric));
  if (!fam) return { revValues, hasRevisions };
  const { values } = rollAdjustValues(revValues, globalIndices.map((idx) => globalDates[idx] ?? ""), await rollInput(ticker, raw, fam), globalDates);
  return { revValues: values, hasRevisions };
}
