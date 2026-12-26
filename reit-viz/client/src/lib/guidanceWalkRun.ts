// Event Lab's Guidance walk (/guidance-walk): the page's load, its company and metric pickers and its per-year table,
// moved from pages/eventlab/GuidanceFamily.tsx as they stood, so the page and the connector's run
// (server/alerts/pageRuns.ts, `guidance_walk`) read one code. The walk itself is shared/guidanceWalk.
import { getMetricSeries, type TickerMeta } from "@/lib/dataService";
import { conceptRowFor, type MetricCatalog } from "@/lib/metricCatalog";
import { loadFundamentalPeriods, periodOfPrint, type AllPeriods } from "@/lib/fundamentalPeriods";
import { fetchMetricSeries, type MetricSeriesPoint } from "@/lib/fetchMetricSeries";
import { buildGuidanceWalk, guidancePrintsFrom, type FyWalk } from "@shared/guidanceWalk";
import { FAMILIES, type Family } from "@/lib/guidanceDefaults";

export const guided = (t: string, f: Family) => !!conceptRowFor(t, f.mid) || (!!conceptRowFor(t, f.low) && !!conceptRowFor(t, f.high));

const yyyymmdd = (iso: string): number => Number(iso.slice(0, 10).replace(/-/g, ""));
export const fyLabel = (fyEnd: number): string => `FY${String(Math.floor(fyEnd / 10000)).slice(2)}`;
const shiftDays = (d: string, days: number): string => new Date(Date.parse(d) + days * 86400000).toISOString().slice(0, 10);

export interface Loaded {
  ticker: string; family: Family; periods: AllPeriods | null;
  /** the series name of the mapped rows (for formatting) */
  valueMetric: string;
  rows: Array<{ date: string; label: string; low: number | null; high: number | null; mid: number | null; band: [number, number] | null; street: number | null; actual: number | null; actualLabel?: string }>;
  walk: FyWalk[];
  /** Street FY1 ~30 calendar days after a date (after the fiscal-year roll that follows a Q4 print) */
  streetAfter: (date: string) => number | null;
  fyeMonth: number;
  /** guidance print dates by print idx (GuidancePrint.idx indexes this) */
  dates: string[];
}

export async function loadWalk(ticker: string, f: Family): Promise<Loaded | null> {
  const t = ticker.toUpperCase();
  const row = (id: string, cad: "Q" | "FY") => { const r = conceptRowFor(t, id); return r ? `${t} · ${r} (${cad})` : null; };
  const midN = row(f.mid, "Q"), lowN = row(f.low, "Q"), highN = row(f.high, "Q"), actN = row(f.actual, "FY");
  if (!midN && !(lowN && highN)) return null;
  // Slim: a few concept series, not the whole ~5 MB record (slim == full, checked on prod).
  const get = (n: string | null) => (n ? getMetricSeries(t, n, { slim: true }).catch(() => [] as MetricSeriesPoint[]) : Promise.resolve([] as MetricSeriesPoint[]));
  const [mid, low, high, act, street, periods] = await Promise.all([get(midN), get(lowN), get(highN), get(actN), fetchMetricSeries(t, f.fy1).catch(() => [] as MetricSeriesPoint[]), loadFundamentalPeriods().catch(() => null)]);
  const dates = [...new Set([...mid, ...low, ...high].map((p) => p.time.slice(0, 10)))].sort();
  const idxOf = new Map(dates.map((d, i) => [d, i]));
  const asPairs = (pts: MetricSeriesPoint[]): [number, number][] => pts.map((p) => [idxOf.get(p.time.slice(0, 10))!, p.value] as [number, number]).filter(([i]) => i !== undefined).sort((a, b) => a[0] - b[0]);
  const endAt = (i: number) => { const d = dates[i]; const p = d ? periodOfPrint(periods, t, "Q", d) : null; const end = p ? periods?.[t]?.Q.find((q) => q.label === p.label)?.end : null; return end ? yyyymmdd(end) : undefined; };
  const prints = guidancePrintsFrom(endAt, asPairs(mid), asPairs(low), asPairs(high));
  const fyeMonth = periods?.[t]?.fiscalYearEndMonth ?? 12;
  // FY actuals: index them past the guidance dates (identity only), period end from the periods feed
  const actuals = act.map((p, k) => { const d = p.time.slice(0, 10); const lab = periodOfPrint(periods, t, "FY", d)?.label; const end = lab ? periods?.[t]?.FY.find((x) => x.label === lab)?.end : null; return end ? { idx: dates.length + k, periodEnd: yyyymmdd(end), value: p.value, date: d, label: lab! } : null; }).filter((x): x is NonNullable<typeof x> => !!x);
  const walk = buildGuidanceWalk(prints, actuals, fyeMonth);
  const streetSorted = [...street].sort((a, b) => (a.time < b.time ? -1 : 1));
  const streetAt = (d: string): number | null => { let v: number | null = null; for (const p of streetSorted) { if (p.time.slice(0, 10) <= d) v = p.value; else break; } return v; };
  const rows: Loaded["rows"] = prints.map((p) => {
    const d = dates[p.idx];
    return { date: d, label: periodOfPrint(periods, t, "Q", d)?.label ?? d, low: p.low, high: p.high, mid: p.mid, band: p.low != null && p.high != null ? [p.low, p.high] : null, street: streetAt(d), actual: null };
  });
  for (const a of actuals) {
    const hit = rows.find((r) => r.date === a.date);
    if (hit) { hit.actual = a.value; hit.actualLabel = a.label; }
    else rows.push({ date: a.date, label: a.label, low: null, high: null, mid: null, band: null, street: streetAt(a.date), actual: a.value, actualLabel: a.label });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  return { ticker: t, family: f, periods, valueMetric: actN ?? midN ?? lowN!, rows, walk, streetAfter: (d) => streetAt(shiftDays(d, 30)), fyeMonth, dates };
}

/** The Company picker: every name whose sheet maps a guided family, A→Z, with its workbook name. */
export function guidedCompanies(catalog: MetricCatalog | null, allTickers: TickerMeta[]): { ticker: string; name: string }[] {
  const covered = Object.keys(catalog?.concepts ?? {}).filter((t) => FAMILIES.some((f) => guided(t, f)));
  const nameOf = new Map(allTickers.map((t) => [t.ticker, t.name]));
  return covered.sort().map((t) => ({ ticker: t, name: nameOf.get(t) ?? "" }));
}

/** The Guided metric picker: the families the name's sheet maps, in the page's order. */
export const guidedFamilies = (ticker: string): Family[] => (ticker ? FAMILIES.filter((f) => guided(ticker, f)) : []);

/** The line above the chart: guidance prints, and fiscal years with an actual. */
export const walkCounts = (loaded: Loaded): { prints: number; yearsWithActual: number } => ({
  prints: loaded.rows.filter((r) => r.mid != null).length,
  yearsWithActual: loaded.walk.filter((w) => w.actual).length,
});

/** One row of the per-year table, as the table reads it. */
export interface WalkYear {
  w: FyWalk;
  fy: string;
  initialDate: string | null;
  /** the Street's FY1 about 30 calendar days after the initial guide */
  street: number | null;
  /** the quarter each print came with */
  initialAt: string;
  latestAt: string;
  actualVsStreet: number | null;
}

/** The per-year table, newest year first. */
export function walkYears(loaded: Loaded): WalkYear[] {
  return [...loaded.walk].sort((a, b) => b.fyEnd - a.fyEnd).map((w) => {
    const initialDate = loaded.dates[w.initial.idx] ?? null;
    const street = initialDate ? loaded.streetAfter(initialDate) : null;
    const rowLabel = (p: typeof w.initial) => loaded.rows.find((r) => r.date === loaded.dates[p.idx])?.label ?? "";
    return { w, fy: fyLabel(w.fyEnd), initialDate, street, initialAt: rowLabel(w.initial), latestAt: rowLabel(w.latest), actualVsStreet: w.actual && street ? w.actual.value / Math.abs(street) - 1 : null };
  });
}
