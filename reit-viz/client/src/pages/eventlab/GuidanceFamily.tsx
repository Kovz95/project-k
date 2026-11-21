// Event Lab — "Guidance" family (/guidance-walk; docs/fundamentals-integration-plan.md
// Phase D / P5): one company's guidance WALK for a metric family — the low–high
// band and midpoint at every issuance, the Street's FY1 consensus at those
// prints and the eventual fiscal-year actual, plus a per-year table: initial
// guide → latest guide, raises / cuts, actual vs initial, actual vs the Street
// at issuance. Everything comes from the uploaded fundamentals through the
// concept map (shared/fundamentalConcepts) and shared/guidanceWalk, so any
// company whose sheet carries "guidance, low / high / midpoint" rows shows here.
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ComposedChart, Area, Line, Scatter, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import { useChartTheme, guardLine, legendText } from "@/lib/chartTheme";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Target } from "lucide-react";
import { getTickers, getMetricSeries, formatMetricDisplay, type TickerMeta } from "@/lib/dataService";
import { useMetricCatalog, conceptRowFor } from "@/lib/metricCatalog";
import { loadFundamentalPeriods, periodOfPrint, type AllPeriods } from "@/lib/fundamentalPeriods";
import { fetchMetricSeries, type MetricSeriesPoint } from "@/lib/fetchMetricSeries";
import { buildGuidanceWalk, guidancePrintsFrom, type FyWalk } from "@shared/guidanceWalk";
import { REPORTED_GUIDANCE } from "@shared/derivedMetrics";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";

interface Family { key: string; label: string; actual: string; mid: string; low: string; high: string; fy1: string }
/** The guidance families (same ids as shared/derivedMetrics REPORTED_GUIDANCE) + the workbook's FY1 consensus series. */
const FAMILIES: Family[] = [
  { key: "FFO/share", label: "FFO / share", actual: "ffo_ps", mid: "guidance_ffo_ps_mid", low: "guidance_ffo_ps_low", high: "guidance_ffo_ps_high", fy1: "FFO FY1" },
  { key: "AFFO/share", label: "AFFO / share", actual: "affo_ps", mid: "guidance_affo_ps_mid", low: "guidance_affo_ps_low", high: "guidance_affo_ps_high", fy1: "AFFO FY1" },
  { key: "EPS", label: "EPS", actual: "eps", mid: "guidance_eps_mid", low: "guidance_eps_low", high: "guidance_eps_high", fy1: "EPS FY1" },
  { key: "Revenue", label: "Revenue", actual: "revenue", mid: "guidance_revenue_mid", low: "guidance_revenue_low", high: "guidance_revenue_high", fy1: "Sales FY1" },
  { key: "EBITDA", label: "EBITDA", actual: "ebitda", mid: "guidance_ebitda_mid", low: "guidance_ebitda_low", high: "guidance_ebitda_high", fy1: "EBITDA FY1" },
];
const guided = (t: string, f: Family) => !!conceptRowFor(t, f.mid) || (!!conceptRowFor(t, f.low) && !!conceptRowFor(t, f.high));

const yyyymmdd = (iso: string): number => Number(iso.slice(0, 10).replace(/-/g, ""));
const fyLabel = (fyEnd: number): string => `FY${String(Math.floor(fyEnd / 10000)).slice(2)}`;
const shiftDays = (d: string, days: number): string => new Date(Date.parse(d) + days * 86400000).toISOString().slice(0, 10);
// Per-year table headers (docs/plain-english-headers-plan.md §D10 "Mid vs initial").
// All "%" columns are a / |b| − 1 (shared/guidanceWalk pct); mids are the midpoints.
const GUIDANCE_HEADS: { col: string; label: string; hint: Hint }[] = [
  { col: "fy", label: "Fiscal year", hint: { does: "The fiscal year the guidance is for." } },
  { col: "initial", label: "Initial guide", hint: { does: "The year's first guidance range and midpoint, and the print it came with (normally the prior Q4 print).", read: "\"first in-data print\" = the sheet starts mid-year, so this is only the first print on file." } },
  { col: "latest", label: "Latest guide", hint: { does: "The most recent guidance range and midpoint for the year, and the print it came with. — when there has been no update yet." } },
  { col: "midVsInitial", label: "Latest mid vs initial mid %", hint: { does: "Latest guidance midpoint ÷ initial midpoint − 1, in %.", read: "Positive = guidance has been raised on net since issuance; 0 when there has been no update." } },
  { col: "raisesCuts", label: "Mid raises / cuts", hint: { does: "Number of updates that raised (green) / cut (red) the midpoint vs the previous print's midpoint." } },
  { col: "street", label: "Street FY1 at issuance", hint: { does: "The Street's FY1 consensus about 30 calendar days after the initial guide was issued (after the fiscal-year roll that follows a Q4 print)." } },
  { col: "actual", label: "FY actual", hint: { does: "The reported fiscal-year actual; \"pending\" until the year is reported." } },
  { col: "actualVsInitial", label: "Actual vs initial mid %", hint: { does: "FY actual ÷ initial guidance midpoint − 1, in %.", read: "† = the initial is only the first print on file, so this is not part of the \"actual vs initial guidance\" metric." } },
  { col: "actualVsLatest", label: "Actual vs latest mid %", hint: { does: "FY actual ÷ latest guidance midpoint − 1, in %." } },
  { col: "actualVsStreet", label: "Actual vs Street at issuance %", hint: { does: "FY actual ÷ the Street's FY1 consensus at issuance − 1, in %." } },
];

const pctText =(v: number | null | undefined, d = 1): string => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)}%`);
const signCls = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-green-400" : v < 0 ? "text-red-400" : "");

interface Loaded {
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

async function loadWalk(ticker: string, f: Family): Promise<Loaded | null> {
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

export default function GuidanceFamily({ initialTicker }: { initialTicker?: string }) {
  const { data: allTickers = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const catalog = useMetricCatalog();
  const ct = useChartTheme();
  const companies = useMemo(() => {
    const covered = Object.keys(catalog?.concepts ?? {}).filter((t) => FAMILIES.some((f) => guided(t, f)));
    const nameOf = new Map((allTickers as TickerMeta[]).map((t) => [t.ticker, t.name]));
    return covered.sort().map((t) => ({ ticker: t, name: nameOf.get(t) ?? "" }));
  }, [catalog, allTickers]);
  const [ticker, setTicker] = useState<string>(initialTicker?.toUpperCase() ?? "");
  const [familyKey, setFamilyKey] = useState<string>("");
  useEffect(() => { if (!ticker && companies.length) setTicker(companies[0].ticker); }, [companies, ticker]);
  const families = useMemo(() => (ticker ? FAMILIES.filter((f) => guided(ticker, f)) : []), [ticker, catalog]);
  useEffect(() => { if (families.length && !families.some((f) => f.key === familyKey)) setFamilyKey(families[0].key); }, [families, familyKey]);
  const family = families.find((f) => f.key === familyKey) ?? null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    if (!ticker || !family) return;
    setBusy(true);
    loadWalk(ticker, family).then((l) => { if (!cancelled) setLoaded(l); }).catch(() => { if (!cancelled) setLoaded(null); }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [ticker, family?.key, catalog]);

  const fmt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : loaded ? formatMetricDisplay(v, loaded.valueMetric) : String(v));
  const selectCls = "h-7 rounded border border-border bg-background px-1.5 text-[11px]";
  const walkRows = loaded ? [...loaded.walk].sort((a, b) => b.fyEnd - a.fyEnd) : [];

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="guidance-walk-page">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Target className="w-4 h-4 text-primary" /> Guidance walk
            <span className="text-[10px] text-muted-foreground font-normal">Guidance as issued (low–high band, midpoint) print by print, the Street's FY1 at those prints, and where the fiscal year actually landed — from the uploaded fundamentals (Data Management → Fundamentals).</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-3 text-[11px]">
            <label className="flex flex-col gap-0.5"><span className="text-[10px] uppercase tracking-wider text-muted-foreground">Company</span>
              <select className={selectCls} value={ticker} onChange={(e) => setTicker(e.target.value)} data-testid="guidance-company">
                {companies.map((c) => <option key={c.ticker} value={c.ticker}>{c.ticker}{c.name ? ` — ${c.name}` : ""}</option>)}
              </select></label>
            <label className="flex flex-col gap-0.5"><span className="text-[10px] uppercase tracking-wider text-muted-foreground">Guided metric</span>
              <select className={selectCls} value={familyKey} onChange={(e) => setFamilyKey(e.target.value)} data-testid="guidance-family" disabled={!families.length}>
                {families.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select></label>
            {loaded && <span className="text-[10px] text-muted-foreground" data-testid="guidance-source">{loaded.rows.filter((r) => r.mid != null).length} guidance prints · {loaded.walk.filter((w) => w.actual).length} fiscal years with an actual · FYE month {loaded.fyeMonth} · Street = {loaded.family.fy1}</span>}
          </div>
          {!companies.length && <div className="text-xs text-muted-foreground" data-testid="guidance-empty">No uploaded fundamentals carry guidance rows yet. Upload a workbook with "… guidance, low / high (/ midpoint)" rows (Data Management → Fundamentals) and map them under Guidance in the concept editor.</div>}
          {busy && <div className="text-xs text-muted-foreground">Loading…</div>}
          {loaded && loaded.rows.length > 0 && (
            <div className="h-[300px]" data-testid="guidance-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={loaded.rows} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: ct.text }} />
                  <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: ct.text }} width={56} tickFormatter={(v) => fmt(Number(v))} />
                  <Tooltip contentStyle={{ fontSize: 11 }} formatter={(v: any, name: any) => [Array.isArray(v) ? `${fmt(v[0])} – ${fmt(v[1])}` : fmt(Number(v)), name]} labelFormatter={(l, payload) => { const r = (payload?.[0]?.payload ?? {}) as Loaded["rows"][number]; return `${l} · ${r.date ?? ""}`; }} />
                  <Legend wrapperStyle={{ fontSize: 10 }} formatter={legendText} />
                  <Area type="stepAfter" dataKey="band" name="Guidance range" stroke="none" fill="hsl(var(--primary))" fillOpacity={0.18} connectNulls isAnimationActive={false} />
                  <Line type="stepAfter" dataKey="mid" name="Guidance midpoint" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 2 }} connectNulls isAnimationActive={false} />
                  <Line type="monotone" dataKey="street" name={`Street ${loaded.family.fy1}`} stroke={guardLine("#f59e0b", ct.theme)} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
                  <Scatter dataKey="actual" name="FY actual" fill="#22c55e" shape="diamond" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
          {loaded && walkRows.length > 0 && (
            <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
              <table className="w-full text-[11px] border-collapse" data-testid="guidance-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-left text-muted-foreground border-b border-border">
                  {GUIDANCE_HEADS.map((h) => (
                    <th key={h.col} data-col={h.col} className="py-1 pr-2 font-medium align-bottom">
                      <Hinted id={`col-guidance-${h.col}`} hint={h.hint} span><span className="leading-tight">{h.label}</span></Hinted>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {walkRows.map((w) => {
                    const initialDate = loaded.dates[w.initial.idx] ?? null;
                    const street = initialDate ? loaded.streetAfter(initialDate) : null;
                    const range = (p: typeof w.initial) => (p.low != null && p.high != null ? `${fmt(p.low)} – ${fmt(p.high)} (mid ${fmt(p.mid)})` : fmt(p.mid));
                    const rowLabel = (p: typeof w.initial) => loaded.rows.find((r) => r.date === loaded.dates[p.idx])?.label ?? "";
                    return (
                      <tr key={w.fyEnd} className="border-b border-border/40" data-testid={`guidance-fy-${fyLabel(w.fyEnd)}`}>
                        <td className="py-1 pr-2 font-semibold">{fyLabel(w.fyEnd)}</td>
                        <td className="py-1 pr-2">{range(w.initial)} <span className="text-muted-foreground">@ {rowLabel(w.initial)}{w.initialIsTrue ? "" : " (first in-data print)"}</span></td>
                        <td className="py-1 pr-2">{w.prints.length > 1 ? <>{range(w.latest)} <span className="text-muted-foreground">@ {rowLabel(w.latest)}</span></> : <span className="text-muted-foreground">—</span>}</td>
                        <td className={`py-1 pr-2 ${signCls(w.midVsInitial)}`} data-testid={`guidance-fy-${fyLabel(w.fyEnd)}-midvsinitial`}>{pctText(w.midVsInitial)}</td>
                        <td className="py-1 pr-2"><span className="text-green-400">{w.raises}</span> / <span className="text-red-400">{w.cuts}</span></td>
                        <td className="py-1 pr-2">{fmt(street)}</td>
                        <td className="py-1 pr-2 font-semibold" data-testid={`guidance-fy-${fyLabel(w.fyEnd)}-actual`}>{w.actual ? fmt(w.actual.value) : <span className="text-muted-foreground">pending</span>}</td>
                        <td className={`py-1 pr-2 font-semibold ${signCls(w.actualVsInitial)}`} data-testid={`guidance-fy-${fyLabel(w.fyEnd)}-vsinitial`} title={w.initialIsTrue ? undefined : "vs the first print on file, not the year's issuance (the prior Q4 print is not in the sheet) — not part of the 'actual vs initial guidance' metric"}>{pctText(w.actualVsInitial)}{w.initialIsTrue || w.actualVsInitial == null ? "" : " †"}</td>
                        <td className={`py-1 pr-2 ${signCls(w.actualVsLatest)}`}>{pctText(w.actualVsLatest)}</td>
                        <td className={`py-1 pr-2 ${signCls(w.actual && street ? w.actual.value / Math.abs(street) - 1 : null)}`}>{w.actual && street ? pctText(w.actual.value / Math.abs(street) - 1) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mt-1 text-[10px] text-muted-foreground">A year's initial guide is the print issued with the prior fourth quarter; later prints are its updates († = the sheet starts mid-year, so the "initial" is only the first print on file). The same numbers feed the metrics "Reported {loaded.family.key} guidance vs initial %", "… actual vs initial guidance %"{REPORTED_GUIDANCE[`Reported ${loaded.family.key} guidance raises YTD`] ? ', "… guidance raises YTD"' : ""} in every picker, and the Universal signal "FY actual vs initial guidance midpoint".</div>
            </div>
          )}
          {loaded && !loaded.rows.length && <div className="text-xs text-muted-foreground" data-testid="guidance-none">No guidance prints for {loaded.ticker} on this metric.</div>}
        </CardContent>
      </Card>
    </div>
  );
}
