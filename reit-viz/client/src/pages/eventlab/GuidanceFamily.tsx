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
import { getTickers, formatMetricDisplay, type TickerMeta } from "@/lib/dataService";
import { useMetricCatalog } from "@/lib/metricCatalog";
import { guidedCompanies, guidedFamilies, loadWalk, walkCounts, walkYears, type Loaded } from "@/lib/guidanceWalkRun";
import { REPORTED_GUIDANCE } from "@shared/derivedMetrics";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";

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


export default function GuidanceFamily({ initialTicker }: { initialTicker?: string }) {
  const { data: allTickers = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const catalog = useMetricCatalog();
  const ct = useChartTheme();
  const companies = useMemo(() => guidedCompanies(catalog, allTickers as TickerMeta[]), [catalog, allTickers]);
  const [ticker, setTicker] = useState<string>(initialTicker?.toUpperCase() ?? "");
  const [familyKey, setFamilyKey] = useState<string>("");
  useEffect(() => { if (!ticker && companies.length) setTicker(companies[0].ticker); }, [companies, ticker]);
  const families = useMemo(() => guidedFamilies(ticker), [ticker, catalog]);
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
  const years = loaded ? walkYears(loaded) : [];
  const counts = loaded ? walkCounts(loaded) : null;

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
            {loaded && counts && <span className="text-[10px] text-muted-foreground" data-testid="guidance-source">{counts.prints} guidance prints · {counts.yearsWithActual} fiscal years with an actual · FYE month {loaded.fyeMonth} · Street = {loaded.family.fy1}</span>}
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
          {loaded && years.length > 0 && (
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
                  {years.map(({ w, fy, street, initialAt, latestAt, actualVsStreet }) => {
                    const range = (p: typeof w.initial) => (p.low != null && p.high != null ? `${fmt(p.low)} – ${fmt(p.high)} (mid ${fmt(p.mid)})` : fmt(p.mid));
                    return (
                      <tr key={w.fyEnd} className="border-b border-border/40" data-testid={`guidance-fy-${fy}`}>
                        <td className="py-1 pr-2 font-semibold">{fy}</td>
                        <td className="py-1 pr-2">{range(w.initial)} <span className="text-muted-foreground">@ {initialAt}{w.initialIsTrue ? "" : " (first in-data print)"}</span></td>
                        <td className="py-1 pr-2">{w.prints.length > 1 ? <>{range(w.latest)} <span className="text-muted-foreground">@ {latestAt}</span></> : <span className="text-muted-foreground">—</span>}</td>
                        <td className={`py-1 pr-2 ${signCls(w.midVsInitial)}`} data-testid={`guidance-fy-${fy}-midvsinitial`}>{pctText(w.midVsInitial)}</td>
                        <td className="py-1 pr-2"><span className="text-green-400">{w.raises}</span> / <span className="text-red-400">{w.cuts}</span></td>
                        <td className="py-1 pr-2">{fmt(street)}</td>
                        <td className="py-1 pr-2 font-semibold" data-testid={`guidance-fy-${fy}-actual`}>{w.actual ? fmt(w.actual.value) : <span className="text-muted-foreground">pending</span>}</td>
                        <td className={`py-1 pr-2 font-semibold ${signCls(w.actualVsInitial)}`} data-testid={`guidance-fy-${fy}-vsinitial`} title={w.initialIsTrue ? undefined : "vs the first print on file, not the year's issuance (the prior Q4 print is not in the sheet) — not part of the 'actual vs initial guidance' metric"}>{pctText(w.actualVsInitial)}{w.initialIsTrue || w.actualVsInitial == null ? "" : " †"}</td>
                        <td className={`py-1 pr-2 ${signCls(w.actualVsLatest)}`}>{pctText(w.actualVsLatest)}</td>
                        <td className={`py-1 pr-2 ${signCls(actualVsStreet)}`}>{actualVsStreet != null ? pctText(actualVsStreet) : "—"}</td>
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
