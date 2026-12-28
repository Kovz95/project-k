// TVA optimizer — per-name working series + "Screen this config" firing,
// moved verbatim out of pages/TVAOptimizer.tsx (handleRun's runItem) so the
// page and its nightly alert (server/alerts/adapters.ts) run the same code.
// The page records firing only when its sweep (the config's signal type)
// returns a result, so the alert runs that sweep too.
import { filterByDateRange, pairInRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, type PriceVariant } from "@/lib/priceVariant";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { getDates } from "@/lib/dataService";
import { MIN_HISTORY_DAILY, MIN_HISTORY_WEEKLY, detectTvaSignals, type TvaParams } from "@/lib/tvaSweep";
import { buildFiringInfo, type FiringInfo } from "@/lib/screenFiring";

export /** Yahoo daily volumes keyed by date — the workbook has no daily Volume
 *  series, so this is the only source that lets TVA run on plain tickers. */
async function fetchYahooVolumesByDate(ticker: string): Promise<Map<string, number>> {
  try {
    const resp = await fetch(`/api/yahoo-prices/${encodeURIComponent(ticker)}`);
    if (!resp.ok || !(resp.headers.get("content-type") ?? "").includes("json")) return new Map();
    const j = await resp.json();
    const m = new Map<string, number>();
    if (Array.isArray(j?.dates) && Array.isArray(j?.volumes)) {
      for (let i = 0; i < j.dates.length; i++) {
        const v = j.volumes[i];
        if (Number.isFinite(v) && v > 0) m.set(String(j.dates[i]).slice(0, 10), v);
      }
    }
    return m;
  } catch {
    return new Map();
  }
}

export interface TvaRunSettings {
  runMode: string; resampleMode: string; frequency: string; dateRange: any; pairTickerA: string; pairTickerB: string; variant: PriceVariant | null;
}

export interface TvaWork {
  freq: string;
  workPrices: number[]; workVolumes: number[]; dailyPrices: number[]; rawVolumes2: number[] | null;
  workDates: string[]; workGlobalIndices: number[]; weeklyResult: any; weeklyResampled: any;
}

/** One name's working series as runItem builds them, or why it was skipped. */
export async function loadTvaWork(
  entry: { ticker: string; name: string; pairA?: string; pairB?: string },
  st: TvaRunSettings,
  ctx: { globalDates: string[]; combinedBasketDef: any },
): Promise<TvaWork | { skip: string }> {
  const { runMode, resampleMode, frequency, dateRange, pairTickerA, pairTickerB, variant } = st;
  const { globalDates, combinedBasketDef } = ctx;
  const inputVariant = variant;
  const freq = (runMode === "pair" || runMode === "pairCombo") ? "daily" : resampleMode;
  const legA = runMode === "pairCombo" ? entry.pairA! : pairTickerA;
  const legB = runMode === "pairCombo" ? entry.pairB! : pairTickerB;

  let workPrices: number[], workVolumes: number[], dailyPrices: number[];
  let rawVolumes2: number[] | null = null;
  let workDates: string[], workGlobalIndices: number[];
  let weeklyResult: any = null;
  let weeklyResampled: any = null;

  if (runMode === "pair" || runMode === "pairCombo") {
    const ratio = await getYahooPairsRatio(legA, legB, globalDates);
    if (!ratio || ratio.indices.length < MIN_HISTORY_DAILY) {
      return { skip: "insufficient pair history" };
    }
    const rawA = withPriceVariant(await (fetchTickerOHLCV as any)(legA), inputVariant);
    if (!rawA) {
      return { skip: `no leg A data (${legA})` };
    }
    const filteredA = (filterByDateRange as any)(rawA, dateRange);
    const volMap = new Map<string, number>();
    for (let i = 0; i < filteredA.dates.length; i++) {
      const v = filteredA.volumes[i];
      if (Number.isFinite(v) && v > 0) volMap.set(filteredA.dates[i], v);
    }
    // The ratio inside the date range, as a name's bars are (and as leg A's volume above is): it used to run on
    // every day both legs have, whatever range was picked, with no volume on the days before the range.
    const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);
    if (inRange.closes.length < MIN_HISTORY_DAILY) {
      return { skip: "insufficient pair history" };
    }
    workDates = inRange.priceDates;
    let volArr = workDates.map((d: string) => volMap.get(d) ?? 0);
    if (volArr.reduce((a: number, v: number) => a + v, 0) <= 0) {
      // As a name's bars do below: the workbook carries no daily Volume series for most names, so the first leg's
      // volume falls back to the alert price store's, by date. (Without it nearly every pair was skipped here.)
      const ym = await fetchYahooVolumesByDate(legA);
      volArr = workDates.map((d: string) => ym.get(d) ?? 0);
    }
    if (volArr.reduce((a: number, v: number) => a + v, 0) <= 0) {
      return { skip: `no leg A volume (${legA})` };
    }
    workPrices = inRange.closes; workVolumes = volArr;
    dailyPrices = workPrices; workGlobalIndices = inRange.globalIndexMap;
  } else if (combinedBasketDef) {
    const data = await (getBasketOhlc as any)(combinedBasketDef, dateRange);
    if (!data || data.closes.length < MIN_HISTORY_DAILY) {
      return { skip: "insufficient basket history" };
    }
    dailyPrices = data.closes; rawVolumes2 = data.volumes; workGlobalIndices = [];
    if (freq === "weekly" || freq === "monthly") {
      // A combined basket honours the frequency too (it used to run daily whatever the picker said).
      weeklyResampled = (weeklyDownsample as any)({ dates: data.priceDates, closes: data.closes, adjCloses: data.closes, highs: data.highs, lows: data.lows, volumes: data.volumes }, freq);
      if (weeklyResampled.adjCloses.length < (freq === "monthly" ? 24 : MIN_HISTORY_WEEKLY)) return { skip: "insufficient weekly history" };
      workPrices = weeklyResampled.adjCloses; workVolumes = weeklyResampled.volumes; workDates = weeklyResampled.dates;
    } else {
      workPrices = data.closes; workVolumes = data.volumes; workDates = data.priceDates;
    }
  } else {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(entry.ticker), inputVariant);
    if (!raw) {
      return { skip: "insufficient history" };
    }
    const filtered = (filterByDateRange as any)(raw, dateRange);
    if (filtered.adjCloses.length < MIN_HISTORY_DAILY) {
      return { skip: "insufficient history" };
    }
    if (filtered.volumes.reduce((a: number, v: number) => a + (Number.isFinite(v) ? v : 0), 0) <= 0) {
      // The workbook carries NO daily Volume series (only avg-volume
      // aggregates), so a volume-driven indicator can never run off it —
      // fall back to Yahoo daily volumes mapped by date.
      const ym = await fetchYahooVolumesByDate(entry.ticker);
      const yv = filtered.dates.map((d: string) => ym.get(d) ?? 0);
      if (yv.reduce((a: number, v: number) => a + v, 0) > 0) {
        filtered.volumes = yv;
      } else {
        return { skip: "no volume (workbook or alert price store)" };
      }
    }
    rawVolumes2 = filtered.volumes;

    if ((frequency as string).endsWith("_on_daily")) {
      weeklyResult = (weeklyDownsamplePrices as any)(filtered.adjCloses, filtered.dates, (frequency as string) === "monthly_on_daily" ? "monthly" : undefined);
      if (weeklyResult.prices.length < ((frequency as string) === "monthly_on_daily" ? 24 : MIN_HISTORY_WEEKLY)) {
        return { skip: "insufficient weekly history" };
      }
      const weeklyVols = weeklyResult.weekIndex.map((wi: number) => filtered.volumes[wi] ?? 0);
      workPrices = weeklyResult.prices; workVolumes = weeklyVols;
      dailyPrices = filtered.adjCloses; workDates = filtered.dates; workGlobalIndices = [];
    } else {
      weeklyResampled = (weeklyDownsample as any)(filtered, freq);
      if ((freq === "weekly" || freq === "monthly") && weeklyResampled.adjCloses.length < (freq === "monthly" ? 24 : MIN_HISTORY_WEEKLY)) {
        return { skip: "insufficient weekly history" };
      }
      workPrices = weeklyResampled.adjCloses; workVolumes = weeklyResampled.volumes;
      dailyPrices = filtered.adjCloses;
      workDates = freq === "weekly" || freq === "monthly" ? weeklyResampled.dates : filtered.dates;
      workGlobalIndices = [];
    }
  }

  // Build global index map
  if (runMode !== "pair" && runMode !== "pairCombo" && workGlobalIndices.length === 0) {
    try {
      const gDates = globalDates.length > 0 ? globalDates : await (getDates as any)();
      if (globalDates.length === 0) globalDates.push(...gDates);
      const gMap = new Map<string, number>();
      for (let i = 0; i < gDates.length; i++) gMap.set(gDates[i], i);
      workGlobalIndices = workDates.map((d: string) => gMap.get(d) ?? -1);
    } catch {
      workGlobalIndices = workDates.map(() => -1);
    }
  }
  return { freq, workPrices, workVolumes, dailyPrices, rawVolumes2, workDates, workGlobalIndices, weeklyResult, weeklyResampled };
}

/** Exact-config detection on the same working series the kernel used →
 *  last-fired bar (in compute bars) + dated entries for Plot. */
export function tvaScreenFiring(w: TvaWork, params: TvaParams): FiringInfo {
  const det = detectTvaSignals(w.workPrices, w.workVolumes, params);
  const barDates: string[] = w.weeklyResult
    ? (w.weeklyResult.weekIndex as number[]).map((wi) => w.workDates[wi] ?? "")
    : w.workDates;
  const sigs = [
    ...(det.longIdx as number[]).map((i) => ({ index: i, direction: "long" })),
    ...(det.shortIdx as number[]).map((i) => ({ index: i, direction: "short" })),
  ];
  return buildFiringInfo(sigs, barDates);
}
