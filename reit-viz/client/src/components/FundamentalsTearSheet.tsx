/**
 * Data Explorer › company fundamentals TEAR SHEET (docs/fundamentals-
 * integration-plan.md, Phase A / P6): the parsed fundamentals of one company
 * read the way an analyst reads a print — per row the latest value and its
 * period, QoQ / YoY / 2Y changes (percent for levels, Δpts for percent rows),
 * an 8-period step sparkline and the history range, grouped by the sheet's
 * categories; above it a consensus strip for the concepts that have a market-
 * workbook estimate (FY actual vs FY0 / FY1 / FY2 consensus); every row plots
 * in Charts with one click. Values come straight from the period table
 * (GET /api/fundamentals/:ticker), the same source as FundamentalsTable, so
 * the sheet never disagrees with the grid below it.
 */
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, LineChart, Gauge } from "lucide-react";
import { API_BASE } from "@/lib/queryClient";
import { formatMetricValue, getTickerSlim, type RawTickerData } from "@/lib/dataService";
import { useMetricCatalog, conceptRowFor } from "@/lib/metricCatalog";
import { hasFundamentals, useFundamentalPeriods } from "@/lib/fundamentalPeriods";
import { AlertMeButton } from "@/components/AlertMeButton";
import { ColHead } from "@/components/ColHead";
import type { Cadence } from "@shared/fundamentalTransforms";

interface Period { label: string; end: string; reported: string | null; stamp: string | null }
interface Table {
  ticker: string; sheet: string; fiscalYearEndMonth: number; fyeSource: string;
  periods: { Q: Period[]; FY: Period[] };
  values: Record<string, { Q: (number | null)[]; FY: (number | null)[] }>;
  metricMeta: Record<string, { unit: string; unitLabel: string; source: string; category: string; subcategory: string; concept?: string | null }>;
  order: string[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Consensus names in the market workbook for the concepts that have one. */
const CONSENSUS: { concept: string; label: string; fy0?: string; fy1: string; fy2: string }[] = [
  { concept: "ffo_ps", label: "FFO / share", fy0: "FFO FY0", fy1: "FFO FY1", fy2: "FFO FY2" },
  { concept: "affo_ps", label: "AFFO / share", fy0: "AFFO FY0", fy1: "AFFO FY1", fy2: "AFFO FY2" },
  { concept: "eps", label: "EPS", fy0: "EPS FY0", fy1: "EPS FY1", fy2: "EPS FY2" },
  { concept: "revenue", label: "Revenue", fy0: "Sales (FY0)", fy1: "Sales FY1", fy2: "Sales FY2" },
  { concept: "ebitda", label: "EBITDA", fy0: "EBITDA (FY0)", fy1: "EBITDA FY1", fy2: "EBITDA FY2" },
  { concept: "dps", label: "Dividend / share", fy1: "Dividend per share (consensus FY1)", fy2: "Dividend per share (consensus FY2)" },
];

/** Index of the period whose end is exactly `months` before periods[i].end (same day-of-month rule as the transforms). */
function compareIdx(periods: Period[], i: number, months: number): number {
  const end = periods[i].end;
  const y = +end.slice(0, 4), m = +end.slice(5, 7);
  let ty = y, tm = m - months;
  while (tm <= 0) { tm += 12; ty -= 1; }
  const target = `${ty}-${String(tm).padStart(2, "0")}`;
  for (let k = i - 1; k >= 0; k--) if (periods[k].end.slice(0, 7) === target) return k;
  return -1;
}

function lastValueOf(raw: RawTickerData, metric: string): number | null {
  const tuples = raw[metric];
  if (!tuples || !tuples.length) return null;
  for (let i = tuples.length - 1; i >= 0; i--) {
    const v = (tuples[i] as any)[1];
    if (v != null && Number.isFinite(v)) return v as number;
  }
  return null;
}

function Spark({ vals, pct }: { vals: (number | null)[]; pct: boolean }) {
  const pts = vals.map((v, i) => [i, v] as const).filter((p) => p[1] != null) as (readonly [number, number])[];
  if (pts.length < 2) return <span className="text-muted-foreground dark:text-muted-foreground/85">·</span>;
  const w = 72, h = 16, n = vals.length;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  const span = hi - lo || Math.abs(hi) || 1;
  const x = (i: number) => (i / Math.max(1, n - 1)) * (w - 2) + 1;
  const y = (v: number) => h - 1 - ((v - lo) / span) * (h - 2);
  // step line: hold each print until the next
  let d = "";
  pts.forEach(([i, v], k) => {
    const px = x(i), py = y(v);
    if (k === 0) d += `M${px.toFixed(1)},${py.toFixed(1)}`;
    else { const prevY = y(pts[k - 1][1]); d += ` H${px.toFixed(1)} V${py.toFixed(1)}`; void prevY; }
  });
  const up = pts[pts.length - 1][1] >= pts[0][1];
  return (
    <svg width={w} height={h} className="inline-block align-middle" aria-label={pct ? "percent history" : "history"}>
      <path d={d} fill="none" stroke={up ? "rgb(52 211 153)" : "rgb(248 113 113)"} strokeWidth={1.25} />
    </svg>
  );
}

export default function FundamentalsTearSheet({ ticker, onPlot }: { ticker: string; onPlot?: (metric: string) => void }) {
  const [table, setTable] = useState<Table | null>(null);
  const [open, setOpen] = useState(true);
  useExpandedSync("fundamentals-tearsheet", open, setOpen);
  const [cadence, setCadence] = useState<Cadence>("Q");
  const [consensus, setConsensus] = useState<RawTickerData | null>(null);
  const catalog = useMetricCatalog();
  const coveredCount = Object.keys(useFundamentalPeriods() ?? {}).length;

  useEffect(() => {
    let cancelled = false;
    setTable(null); setConsensus(null);
    if (!ticker || ticker.includes("/") || ticker.includes("BASKET:")) return;
    hasFundamentals(ticker)
      .then((has) => (has && !cancelled ? fetch(`${API_BASE || ""}/api/fundamentals/${encodeURIComponent(ticker)}`) : null))
      .then(async (r) => (r && r.ok ? r.text() : ""))
      .then((text) => {
        if (cancelled || !text || /^\s*</.test(text)) return;
        const j = JSON.parse(text);
        if (j && j.periods && j.values) setTable(j as Table);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ticker]);

  // Consensus strip inputs: only the estimate series the concept map makes comparable.
  const strip = useMemo(() => {
    if (!table) return [] as { def: typeof CONSENSUS[number]; row: string }[];
    return CONSENSUS.map((def) => ({ def, row: conceptRowFor(table.ticker, def.concept) ?? "" })).filter((x) => x.row);
  }, [table, catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!table || !strip.length) return;
    let cancelled = false;
    const names = strip.flatMap((s) => [s.def.fy0, s.def.fy1, s.def.fy2].filter(Boolean) as string[]);
    getTickerSlim(table.ticker, names).then((raw) => { if (!cancelled) setConsensus(raw); }).catch(() => {});
    return () => { cancelled = true; };
  }, [table, strip]);

  const rows = useMemo(() => {
    if (!table) return [];
    const periods = table.periods[cadence];
    const out: ({ kind: "cat" | "sub"; label: string } | {
      kind: "metric"; name: string; latest: number | null; period: Period | null; d1: number | null; d4: number | null; d8: number | null;
      pct: boolean; spark: (number | null)[]; lo: number | null; hi: number | null;
    })[] = [];
    let cat = "\u0000", sub = "\u0000";
    const months1 = cadence === "Q" ? 3 : 12, months4 = 12, months8 = 24;
    for (const name of table.order) {
      const m = table.metricMeta[name];
      const v = table.values[name]?.[cadence];
      if (!m || !v || !v.some((x) => x != null)) continue;
      if (m.category !== cat) { cat = m.category; sub = "\u0000"; if (cat) out.push({ kind: "cat", label: cat }); }
      if (m.subcategory !== sub) { sub = m.subcategory; if (sub) out.push({ kind: "sub", label: sub }); }
      let li = -1;
      for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) { li = i; break; }
      const pct = m.unit === "pct";
      const delta = (months: number): number | null => {
        if (li < 0) return null;
        const k = compareIdx(periods, li, months);
        if (k < 0 || v[k] == null) return null;
        const a = v[li]!, b = v[k]!;
        if (pct) return (a - b) * 100; // Δpts
        if (b === 0) return null;
        return (a / Math.abs(b) - 1) * 100;
      };
      const nums = v.filter((x): x is number => x != null);
      out.push({
        kind: "metric", name, latest: li >= 0 ? v[li] : null, period: li >= 0 ? periods[li] : null,
        d1: cadence === "Q" ? delta(months1) : null, d4: delta(months4), d8: delta(months8), pct,
        spark: v.slice(Math.max(0, li - 7), li + 1), lo: nums.length ? Math.min(...nums) : null, hi: nums.length ? Math.max(...nums) : null,
      });
    }
    return out;
  }, [table, cadence]);

  if (!table) return null;
  const q = table.periods.Q, fy = table.periods.FY;
  const latestQ = q.length ? q[q.length - 1] : null, latestFY = fy.length ? fy[fy.length - 1] : null;
  const fmt = (x: number | null, name: string, cad: Cadence) => (x == null ? "—" : formatMetricValue(x, `${table.ticker} · ${name} (${cad})`));
  const fmtDelta = (d: number | null, pct: boolean) => {
    if (d == null || !Number.isFinite(d)) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
    const cls = d > 0 ? "text-emerald-400" : d < 0 ? "text-red-400" : "text-muted-foreground";
    const s = Math.abs(d) >= 100 ? d.toFixed(0) : d.toFixed(1);
    return <span className={cls}>{d > 0 ? "+" : ""}{s}{pct ? " pts" : "%"}</span>;
  };
  const conceptMetric = (row: string) => Object.values(catalog?.metrics ?? {}).find((e) => e.ticker === table.ticker && e.row === row && e.cadence === cadence)?.concept;

  // consensus strip values
  const fyRowValue = (row: string): { v: number | null; label: string } => {
    const vals = table.values[row]?.FY ?? [];
    for (let i = vals.length - 1; i >= 0; i--) if (vals[i] != null) return { v: vals[i], label: fy[i]?.label ?? "" };
    return { v: null, label: "" };
  };

  return (
    <div className="rounded-md border border-border mb-2" data-testid="fund-sheet">
      <div className="flex items-center gap-2 px-2 py-1 text-[11px]">
        <button className="flex items-center gap-1 font-medium" onClick={() => setOpen((o) => !o)} data-testid="fund-sheet-toggle">
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Tear sheet
        </button>
        <span className="text-muted-foreground" data-testid="fund-sheet-head">
          {table.ticker} · latest {latestQ ? `${latestQ.label}${latestQ.reported ? ` (reported ${latestQ.reported})` : ""}` : "—"}
          {latestFY ? ` · ${latestFY.label}` : ""} · FYE {MONTHS[table.fiscalYearEndMonth - 1]} · {table.order.length} rows
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent"
            title="Which reported KPIs explain this name's print reactions (Event Lab › Drivers)"
            onClick={() => { try { sessionStorage.setItem("reit-viz:drivers-ticker", table.ticker); } catch {} window.location.hash = "#/fundamental-drivers"; }}
            data-testid="fund-sheet-drivers"
          >
            <Gauge className="w-3 h-3" /> Drivers
          </button>
          <AlertMeButton
            screenId="fundamentals-print"
            route="/data"
            defaultName="Fundamental prints"
            testIdPrefix="fund-print-alert"
            getSpec={() => ({
              spec: { scope: "all", windowDays: 7 },
              summary: `Every company with uploaded fundamentals (${coveredCount} today, new uploads included): a hit the night a new quarter or fiscal year prints, with the headline reported numbers and their YoY.`,
            })}
          />
          {(["Q", "FY"] as Cadence[]).map((c) => (
            <button key={c} type="button" onClick={() => setCadence(c)} data-testid={`fund-sheet-cadence-${c}`} data-active={cadence === c ? "true" : undefined}
              className={`px-1.5 py-0.5 rounded border ${cadence === c ? "bg-primary/15 text-primary border-primary/40" : "text-muted-foreground border-border hover:text-foreground"}`}>
              {c === "Q" ? "Quarterly" : "Annual"}
            </button>
          ))}
        </div>
      </div>
      {open && (
        <div className="border-t border-border">
          {strip.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-2 py-1.5 border-b border-border/60" data-testid="fund-sheet-consensus">
              {strip.map(({ def, row }) => {
                const act = fyRowValue(row);
                const fy0 = def.fy0 && consensus ? lastValueOf(consensus, def.fy0) : null;
                const fy1 = consensus ? lastValueOf(consensus, def.fy1) : null;
                const fy2 = consensus ? lastValueOf(consensus, def.fy2) : null;
                // no estimate series for this name in the market workbook → nothing to compare
                if (consensus && fy0 == null && fy1 == null && fy2 == null) return null;
                const f = (x: number | null) => (x == null ? "—" : formatMetricValue(x, `${table.ticker} · ${row} (FY)`));
                const g = (a: number | null, b: number | null) => (a != null && b != null && b !== 0 ? `${((a / Math.abs(b) - 1) * 100) >= 0 ? "+" : ""}${((a / Math.abs(b) - 1) * 100).toFixed(1)}%` : "—");
                return (
                  <div key={def.concept} className="rounded border border-border/60 px-2 py-1 text-[11px] min-w-[180px]" data-testid={`fund-sheet-cons-${def.concept}`} title={`Reported row: ${row}`}>
                    <div className="font-medium">{def.label} <span className="text-muted-foreground font-normal">· {row}</span></div>
                    <div className="font-mono tabular-nums text-muted-foreground">
                      {act.label || "FY"} actual <span className="text-foreground">{f(act.v)}</span>
                      {def.fy0 ? <> · FY0 cons <span className="text-foreground">{f(fy0)}</span></> : null}
                      {" · FY1 cons "}<span className="text-foreground">{f(fy1)}</span>
                      {" · FY2 cons "}<span className="text-foreground">{f(fy2)}</span>
                    </div>
                    <div className="font-mono tabular-nums text-muted-foreground">
                      implied FY1 vs actual <span className="text-foreground">{g(fy1, act.v)}</span> · FY2 vs FY1 <span className="text-foreground">{g(fy2, fy1)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="max-h-[420px] overflow-auto">
            <table className="text-[11px] whitespace-nowrap w-full">
              <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
                <tr>
                  <th className="px-2 py-1 text-left font-medium align-bottom"><ColHead label="Line item" col="row" hintId="fund-sheet-col-row"
                    hint={{ does: "Metric row from the company's fundamentals sheet, grouped by the sheet's category and sub-category." }} /></th>
                  <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="Latest" col="latest" align="right" hintId="fund-sheet-col-latest"
                    hint={{ does: `Most recent reported value at the ${cadence === "Q" ? "quarterly" : "fiscal-year"} cadence.` }} /></th>
                  <th className="px-1.5 py-1 text-left font-medium align-bottom"><ColHead label="Period" col="period" hintId="fund-sheet-col-period"
                    hint={{ does: "Fiscal period of the latest value (e.g. 2Q26, FY25).", read: "Hover a cell for the period end and report date." }} /></th>
                  {cadence === "Q" && <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="Q/Q chg" col="qoq" align="right" hintId="fund-sheet-col-qoq"
                    hint={{ does: "Change vs the prior quarter: % for levels, percentage points (pts) for rows that are already percentages." }} /></th>}
                  <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="Y/Y chg" col="yoy" align="right" hintId="fund-sheet-col-yoy"
                    hint={{ does: "Change vs the same period a year earlier: % for levels, percentage points (pts) for rows that are already percentages." }} /></th>
                  <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="vs 2Y ago" col="d2y" align="right" hintId="fund-sheet-col-d2y"
                    hint={{ does: "Change vs the same period two years earlier: % for levels, percentage points (pts) for rows that are already percentages.", note: "Not the 2-year Treasury." }} /></th>
                  <th className="px-1.5 py-1 text-left font-medium align-bottom"><ColHead label={cadence === "Q" ? "Last 8 quarters" : "Last 8 years"} col="history" hintId="fund-sheet-col-history"
                    hint={{ does: `Step sparkline of the last 8 ${cadence === "Q" ? "quarters" : "fiscal years"}, ending at the latest value.` }} /></th>
                  <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="Low (all periods)" col="lo" align="right" hintId="fund-sheet-col-lo"
                    hint={{ does: `Lowest value across every ${cadence === "Q" ? "quarter" : "fiscal year"} in the sheet.` }} /></th>
                  <th className="px-1.5 py-1 text-right font-medium align-bottom"><ColHead label="High (all periods)" col="hi" align="right" hintId="fund-sheet-col-hi"
                    hint={{ does: `Highest value across every ${cadence === "Q" ? "quarter" : "fiscal year"} in the sheet.` }} /></th>
                  <th className="px-1.5 py-1 text-left font-medium align-bottom"><ColHead label="Maps to" col="concept" hintId="fund-sheet-col-concept"
                    hint={{ does: "Cross-company concept this row stands for (set in Data Management › Fundamentals), so peers can be compared on the same line." }} /></th>
                  <th className="px-1 py-1" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  if (r.kind !== "metric") {
                    return r.kind === "cat"
                      ? <tr key={i} className="border-t border-border bg-muted/40"><td colSpan={11} className="px-2 py-0.5 font-medium">{r.label}</td></tr>
                      : <tr key={i} className="border-t border-border/50"><td colSpan={11} className="px-2 pl-4 py-0.5 italic text-muted-foreground">{r.label}</td></tr>;
                  }
                  const metric = `${table.ticker} · ${r.name} (${cadence})`;
                  // the RESOLVED concept (catalog), not the sheet's raw tag — an unknown tag maps nothing
                  const concept = conceptMetric(r.name);
                  return (
                    <tr key={i} className="border-t border-border/40 hover:bg-accent/40" data-testid={`fund-sheet-row-${r.name}`}>
                      <td className="px-2 pl-6 py-0.5">{r.name}</td>
                      <td className="px-1.5 py-0.5 text-right font-mono tabular-nums" data-testid={`fund-sheet-latest-${r.name}`}>{fmt(r.latest, r.name, cadence)}</td>
                      <td className="px-1.5 py-0.5 text-muted-foreground" title={r.period ? `ends ${r.period.end}${r.period.reported ? ` · reported ${r.period.reported}` : ""}` : ""}>{r.period?.label ?? "—"}</td>
                      {cadence === "Q" && <td className="px-1.5 py-0.5 text-right font-mono tabular-nums" data-testid={`fund-sheet-qoq-${r.name}`}>{fmtDelta(r.d1, r.pct)}</td>}
                      <td className="px-1.5 py-0.5 text-right font-mono tabular-nums" data-testid={`fund-sheet-yoy-${r.name}`}>{fmtDelta(r.d4, r.pct)}</td>
                      <td className="px-1.5 py-0.5 text-right font-mono tabular-nums">{fmtDelta(r.d8, r.pct)}</td>
                      <td className="px-1.5 py-0.5"><Spark vals={r.spark} pct={r.pct} /></td>
                      <td className="px-1.5 py-0.5 text-right font-mono tabular-nums text-muted-foreground">{fmt(r.lo, r.name, cadence)}</td>
                      <td className="px-1.5 py-0.5 text-right font-mono tabular-nums text-muted-foreground">{fmt(r.hi, r.name, cadence)}</td>
                      <td className="px-1.5 py-0.5 text-muted-foreground">{concept ? <span className="px-1 rounded bg-sky-500/10 text-sky-300" data-testid={`fund-sheet-concept-${r.name}`}>{concept}</span> : ""}</td>
                      <td className="px-1 py-0.5">
                        {onPlot && (
                          <button type="button" className="text-muted-foreground hover:text-foreground" title={`Plot ${metric} in Charts`} onClick={() => onPlot(metric)} data-testid={`fund-sheet-plot-${r.name}`}>
                            <LineChart className="w-3 h-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
