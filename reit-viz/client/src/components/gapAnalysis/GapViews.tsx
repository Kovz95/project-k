// Gap Analysis result views (docs/gap-analysis-plan.md §4): Summary, Thresholds,
// Time to fill, Conditions, Gap log, By name. All pure over the filtered events;
// the page owns the run, the filters and the tab.
import { formatHourMark, formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useMemo, useState } from "react";
import {
  ResponsiveContainer, ComposedChart, LineChart, Line, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import {
  summarize, survivalCurve, makeBuckets, bucketTable, thresholdCurve, timeline, analyzeConditions, byName,
  BAR_UNIT, type GapEvent, type GapFreq, type GapSizeUnit, type NameMeta, type NameRow, type RateCell,
} from "@/lib/gapAnalysis";
import { useTableSort } from "@/lib/useTableSort";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { ColHead } from "@/components/ColHead";
import { GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { useChartTheme, guardLine, legendText } from "@/lib/chartTheme";

const UP = "#34d399", DOWN = "#fb7185", ALL = "#60a5fa", GRID = "rgba(148,163,184,0.15)", TICK = { fill: "#94a3b8", fontSize: 10 };
// Chart chrome per theme: dark keeps the original literals, light takes chartTheme's.
function useGapChrome() {
  const t = useChartTheme();
  const dark = t.theme === "dark";
  return {
    grid: dark ? GRID : t.grid,
    tick: dark ? TICK : { fill: t.text, fontSize: 10 },
    tip: { background: t.tooltipBg, border: `1px solid ${t.tooltipBorder}`, fontSize: 11 },
    line: (c: string) => guardLine(c, t.theme),
  };
}
const pctFmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(d)}%`);
const numFmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const signFmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
// Plain-English headers (docs/plain-english-headers-plan.md §E3). One catalog per
// table: the same entry feeds the <th>, its hover definition and the filter label;
// `csv` pins the Gap log export header to its pre-rename text (CSV policy §1.5).
const hz = (h: number, freq: GapFreq) => `${h}${BAR_UNIT[freq]}`;
const filledIn = (h: number, freq: GapFreq) => `Filled in ${hz(h, freq)} %`;
const filledInHint = (h: number, freq: GapFreq): Hint => ({
  does: `Share of decided gaps that filled within ${h} bars of the gap bar.`,
  read: "Only gaps with at least that many bars after them count, so recent gaps don't drag the rate down.",
});
const EVER_HINT: Hint = { does: "Share of gaps filled at any point before the data ends.", read: "Recent gaps haven't had time, so this understates the true fill rate; the Filled in … columns don't." };
const MED_BARS_HINT: Hint = { does: "Median number of bars from the gap bar to the fill, filled gaps only." };
type GapCol<T> = FilterColumn<T> & { hint: Hint; csv?: string };
const SMALL_N = 20;

function RateTd({ c }: { c: RateCell | undefined }) {
  if (!c) return <td className="px-2 py-1 text-right">—</td>;
  return (
    <td className={`px-2 py-1 text-right ${c.n < SMALL_N ? "text-muted-foreground" : ""}`} title={`${c.n} gaps old enough to decide`}>
      {pctFmt(c.rate)}
    </td>
  );
}

export interface ViewProps {
  events: GapEvent[];
  freq: GapFreq;
  horizons: number[];
  hIdx: number;
}

// ─── Summary ────────────────────────────────────────────────────────────────

export function SummaryView({ events, freq, horizons, hIdx, hourlySession }: ViewProps & { hourlySession: boolean }) {
  const h = horizons[hIdx];
  const ch = useGapChrome();
  const cols = useMemo(() => ([
    { key: "all", label: "All gaps", s: summarize(events, horizons), evs: events },
    { key: "up", label: "▲ Up", s: summarize(events.filter((e) => e.dir === "up"), horizons), evs: events.filter((e) => e.dir === "up") },
    { key: "down", label: "▼ Down", s: summarize(events.filter((e) => e.dir === "down"), horizons), evs: events.filter((e) => e.dir === "down") },
  ]), [events, horizons]);
  const tl = useMemo(() => timeline(events, h), [events, h]);
  const sameSession = (evs: GapEvent[]) => (evs.length ? (evs.filter((e) => e.sameSession).length / evs.length) * 100 : null);
  const rows: Array<{ label: string; title?: string; get: (c: (typeof cols)[number]) => React.ReactNode }> = [
    { label: "Gaps", get: (c) => c.s.n.toLocaleString() },
    { label: "Filled (ever, in the data)", title: "Share filled at any point before the data ends. Recent gaps haven't had time, so this understates; the Filled within … rows below don't.", get: (c) => `${pctFmt(c.s.everRate)} (${c.s.filledEver})` },
    { label: "Filled on the gap bar", title: "Open gaps that traded back to the prior close on the gap bar itself (always 0 for full gaps)", get: (c) => pctFmt(c.s.sameBarRate) },
    ...horizons.map((hh, k) => ({ label: `Filled within ${hh} ${BAR_UNIT[freq]}`, title: "Only gaps with at least this many bars after them count (censoring)", get: (c: (typeof cols)[number]) => <span title={`${c.s.rates[k].n} decided`}>{pctFmt(c.s.rates[k].rate)}</span> })),
    ...(freq === "hourly" && hourlySession ? [{ label: "Filled the same session", get: (c: (typeof cols)[number]) => pctFmt(sameSession(c.evs)) }] : []),
    { label: "Median bars to fill (filled gaps)", get: (c) => numFmt(c.s.medianBars, 1) },
    { label: "Still open now", get: (c) => c.s.open.toLocaleString() },
    { label: "Average gap size", get: (c) => pctFmt(c.s.avgSize, 2) },
  ];
  return (
    <div className="space-y-3" data-testid="gapan-summary">
      <table className="text-[11px] border border-border rounded">
        <thead className="bg-card/40">
          <tr>
            <th className="text-left px-2 py-1" />
            {cols.map((c) => <th key={c.key} className="text-right px-3 py-1">{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-border">
              <td className="px-2 py-1 text-muted-foreground" title={r.title}>{r.label}</td>
              {cols.map((c) => <td key={c.key} className="px-3 py-1 text-right font-bold" data-testid={`gapan-sum-${c.key}-${r.label.replace(/\W+/g, "-").toLowerCase()}`}>{r.get(c)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <div className="text-[11px] font-bold mb-1">Gaps over time · fill rate within {h} {BAR_UNIT[freq]}</div>
        <div className="h-60 border border-border rounded p-1" data-testid="gapan-timeline">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={tl} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={ch.grid} vertical={false} />
              <XAxis dataKey="period" tick={ch.tick} />
              <YAxis yAxisId="n" tick={ch.tick} width={36} allowDecimals={false} />
              <YAxis yAxisId="r" orientation="right" tick={ch.tick} width={36} domain={[0, 100]} unit="%" />
              <Tooltip contentStyle={ch.tip}
                formatter={(v: any, name: any) => (name === "Fill rate" ? [pctFmt(v), name] : [v, name])} />
              <Legend wrapperStyle={{ fontSize: 10 }} formatter={legendText} />
              <Bar yAxisId="n" dataKey="up" stackId="g" fill={UP} name="Up gaps" isAnimationActive={false} />
              <Bar yAxisId="n" dataKey="down" stackId="g" fill={DOWN} name="Down gaps" isAnimationActive={false} />
              <Line yAxisId="r" dataKey="rate" stroke={ch.line(ALL)} dot={false} strokeWidth={2} name="Fill rate" connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ─── Thresholds ─────────────────────────────────────────────────────────────

export function ThresholdsView({ events, freq, horizons, hIdx, unit, edges, splitDir }: ViewProps & { unit: GapSizeUnit; edges: number[]; splitDir: boolean }) {
  const h = horizons[hIdx];
  const ch = useGapChrome();
  const buckets = useMemo(() => makeBuckets(edges, unit), [edges, unit]);
  const rows = useMemo(() => bucketTable(events, buckets, unit, horizons, splitDir), [events, buckets, unit, horizons, splitDir]);
  const curve = useMemo(() => thresholdCurve(events, unit, h), [events, unit, h]);
  const u = unit === "pct" ? "%" : "×ATR";
  const noAtr = unit === "atr" && events.length > 0 && events.every((e) => e.sizeAtr == null);
  return (
    <div className="space-y-3" data-testid="gapan-thresholds">
      {noAtr && <div className="text-[10px] text-amber-400">No ATR sizes: the series is too short for ATR(14).</div>}
      <div className="overflow-x-auto border border-border rounded">
        <table className="w-full text-[11px]">
          <thead className="bg-card/40">
            <tr>
              <th className="text-left px-2 py-1 align-bottom"><ColHead col="bucket" label="Gap size" hint={{ does: `Gap size bucket (${u === "%" ? "% of the prior close" : "multiples of ATR(14) on the bar before"}).` }} /></th>
              {splitDir && <th className="text-left px-2 py-1 align-bottom"><ColHead col="dir" label="Direction" hint={{ does: "Up gap (opened above the prior bar) or down gap (opened below)." }} /></th>}
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="n" label="Gaps" align="right" hint={{ ...GH.sampleSize("gaps in this bucket"), read: "Amber below 20: small sample." }} /></th>
              {horizons.map((hh) => <th key={hh} className="text-right px-2 py-1 align-bottom"><ColHead col={`fill${hh}`} label={filledIn(hh, freq)} align="right" hint={filledInHint(hh, freq)} /></th>)}
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="ever" label="Filled ever %" align="right" hint={EVER_HINT} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="medBars" label="Median bars to fill" align="right" hint={MED_BARS_HINT} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="avgMaxFill" label="Avg deepest retrace %" align="right" hint={{ does: "Average deepest retracement into the gap, as % of the gap (100 = filled)." }} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="avgMae" label="Avg heat before fill %" align="right" hint={{ does: "Average furthest move AWAY from the fill, as % of the gap-bar open, before it filled (or to the end of the data).", read: "The heat a fade trade takes." }} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="avgFwd" label={`Follow-through ${hz(h, freq)} %`} align="right" hint={{ does: `Average return from the gap-bar close over ${h} bars, signed with the gap.`, read: "+ = the gap kept going, − = it faded." }} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead col="ladder" label="% retraced 25 / 50 / 75 / 100% of gap" align="right" hint={{ does: "Share of gaps whose deepest retracement reached at least 25%, 50%, 75% and 100% (filled) of the gap." }} /></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={20} className="px-2 py-2 text-muted-foreground">No gaps.</td></tr>}
            {rows.map((r, k) => (
              <tr key={`${r.dir}-${r.label}`} className="border-t border-border" data-testid={`gapan-bucket-${k}`}>
                <td className="px-2 py-1 font-bold">{r.label}</td>
                {splitDir && <td className={`px-2 py-1 ${r.dir === "up" ? "text-emerald-400" : "text-rose-400"}`}>{r.dir === "up" ? "▲ up" : "▼ down"}</td>}
                <td className={`px-2 py-1 text-right ${r.n < SMALL_N ? "text-amber-400" : ""}`} title={r.n < SMALL_N ? "Small sample" : undefined}>{r.n}</td>
                {r.rates.map((c) => <RateTd key={c.h} c={c} />)}
                <td className="px-2 py-1 text-right">{pctFmt(r.everRate)}</td>
                <td className="px-2 py-1 text-right">{numFmt(r.medianBars)}</td>
                <td className="px-2 py-1 text-right">{pctFmt(r.avgMaxFill, 0)}</td>
                <td className="px-2 py-1 text-right">{pctFmt(r.avgMae, 2)}</td>
                <td className={`px-2 py-1 text-right ${(r.avgFwd[hIdx] ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{signFmt(r.avgFwd[hIdx])}</td>
                <td className="px-2 py-1 text-right font-mono">{r.ladder ? r.ladder.map((x) => x.toFixed(0)).join(" / ") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="text-[11px] font-bold mb-1">Fill rate within {h} {BAR_UNIT[freq]} for gaps at least this big</div>
        <div className="h-56 border border-border rounded p-1" data-testid="gapan-threshold-curve">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={curve} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={ch.grid} />
              <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tick={ch.tick} tickFormatter={(v) => `${(+v).toFixed(unit === "pct" ? 1 : 2)}${u}`} />
              <YAxis tick={ch.tick} width={36} domain={[0, 100]} unit="%" />
              <Tooltip contentStyle={ch.tip}
                labelFormatter={(v: any) => `gaps ≥ ${(+v).toFixed(2)}${u}`}
                formatter={(v: any, _n: any, p: any) => [`${pctFmt(v)} (n=${p?.payload?.n ?? 0})`, "Fill rate"]} />
              <Line dataKey="rate" stroke={ch.line(ALL)} dot={false} strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ─── Time to fill ───────────────────────────────────────────────────────────

export function TimeToFillView({ events, freq, horizons, unit, edges, bySize, hourlySession }: ViewProps & { unit: GapSizeUnit; edges: number[]; bySize: boolean; hourlySession: boolean }) {
  const maxBars = Math.max(horizons[horizons.length - 1] * 2, 10);
  const ch = useGapChrome();
  const series = useMemo(() => {
    const groups: Array<{ key: string; label: string; color: string; evs: GapEvent[] }> = [];
    if (bySize) {
      const palette = ["#60a5fa", "#a78bfa", "#f59e0b", "#f472b6", "#34d399", "#f87171", "#22d3ee"];
      makeBuckets(edges, unit).forEach((b, k) => {
        const evs = events.filter((e) => { const s = unit === "pct" ? e.sizePct : e.sizeAtr; return s != null && s >= b.lo && s < b.hi; });
        if (evs.length) groups.push({ key: `b${k}`, label: `${b.label} (n=${evs.length})`, color: palette[k % palette.length], evs });
      });
    } else {
      groups.push({ key: "all", label: `All (n=${events.length})`, color: ALL, evs: events });
      const up = events.filter((e) => e.dir === "up"), dn = events.filter((e) => e.dir === "down");
      if (up.length) groups.push({ key: "up", label: `Up (n=${up.length})`, color: UP, evs: up });
      if (dn.length) groups.push({ key: "down", label: `Down (n=${dn.length})`, color: DOWN, evs: dn });
    }
    return groups.map((g) => ({ ...g, curve: survivalCurve(g.evs, maxBars) }));
  }, [events, bySize, unit, edges, maxBars]);
  const data = useMemo(() => {
    const out: any[] = [];
    for (let k = 0; k <= maxBars; k++) {
      const row: any = { k };
      for (const s of series) row[s.key] = s.curve[k];
      out.push(row);
    }
    return out;
  }, [series, maxBars]);
  // Hourly session-open gaps: which hour of the session they filled in.
  const byHour = useMemo(() => {
    if (freq !== "hourly" || !hourlySession) return null;
    const counts = new Map<number, number>();
    let n = 0;
    for (const e of events) {
      n++;
      if (!e.filled || !e.sameSession) continue;
      const k = (e.barsToFill as number) + 1;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let cum = 0;
    return [1, 2, 3, 4, 5, 6, 7].map((hour) => { cum += counts.get(hour) ?? 0; return { hour, rate: n ? (cum / n) * 100 : null }; });
  }, [events, freq, hourlySession]);
  return (
    <div className="space-y-3" data-testid="gapan-ttf">
      <div className="text-[11px] font-bold">Cumulative % filled vs {BAR_UNIT[freq] === "h" ? "hours" : "bars"} since the gap (Kaplan–Meier: open gaps count until their age)</div>
      <div className="h-64 border border-border rounded p-1" data-testid="gapan-ttf-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={ch.grid} />
            <XAxis dataKey="k" tick={ch.tick} />
            <YAxis tick={ch.tick} width={36} domain={[0, 100]} unit="%" />
            <Tooltip contentStyle={ch.tip}
              labelFormatter={(v: any) => `${v} ${BAR_UNIT[freq]} after the gap`} formatter={(v: any, name: any) => [pctFmt(v), name]} />
            <Legend wrapperStyle={{ fontSize: 10 }} formatter={legendText} />
            {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={ch.line(s.color)} dot={false} strokeWidth={2} type="stepAfter" isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table className="text-[11px] border border-border rounded">
        <thead className="bg-card/40">
          <tr><th className="text-left px-2 py-1 align-bottom">Group</th>{horizons.map((h) => <th key={h} className="text-right px-2 py-1 align-bottom"><ColHead col={`ttf${h}`} label={`Filled by ${hz(h, freq)} %`} align="right" hint={{ does: `Kaplan–Meier share of gaps filled by an age of ${h} bars.`, read: "Open gaps count until their age, so recent gaps don't bias it." }} /></th>)}<th className="text-right px-2 py-1 align-bottom"><ColHead col="ttfMax" label={`Filled by ${hz(maxBars, freq)} %`} align="right" hint={{ does: `Kaplan–Meier share of gaps filled by an age of ${maxBars} bars (the chart's right edge).` }} /></th></tr>
        </thead>
        <tbody>
          {series.map((s) => (
            <tr key={s.key} className="border-t border-border">
              <td className="px-2 py-1" style={{ color: ch.line(s.color) }}>{s.label}</td>
              {horizons.map((h) => <td key={h} className="px-2 py-1 text-right">{pctFmt(s.curve[h])}</td>)}
              <td className="px-2 py-1 text-right">{pctFmt(s.curve[maxBars])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {byHour && (
        <div data-testid="gapan-ttf-hours">
          <div className="text-[11px] font-bold mb-1">Session-open gaps filled by hour of the same session (cumulative)</div>
          <table className="text-[11px] border border-border rounded">
            <thead className="bg-card/40"><tr>{byHour.map((r) => <th key={r.hour} className="text-right px-2 py-1">Hour {r.hour}</th>)}</tr></thead>
            <tbody><tr>{byHour.map((r) => <td key={r.hour} className="px-2 py-1 text-right">{pctFmt(r.rate)}</td>)}</tr></tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Conditions ─────────────────────────────────────────────────────────────

export function ConditionsView({ events, freq, horizons, hIdx, active, onPick }: ViewProps & { active: { key: string; bucket: string } | null; onPick: (c: { key: string; bucket: string; label: string } | null) => void }) {
  const h = horizons[hIdx];
  const { clock } = useTimeView();
  // "Hour of day (ET)" buckets are New York session hours ("9" … "15"): shown in the chosen clock.
  const bucketText = (key: string, bucket: string) => (key === "hour" ? formatHourMark(`${bucket}:00`, clock) : bucket);
  const res = useMemo(() => analyzeConditions(events, h, freq), [events, h, freq]);
  const sorted = useMemo(() => {
    const spread = (r: (typeof res.results)[number]) => {
      const rates = r.rows.filter((x) => x.n >= SMALL_N && x.rate != null).map((x) => x.rate as number);
      return rates.length >= 2 ? Math.max(...rates) - Math.min(...rates) : -1;
    };
    return [...res.results].sort((a, b) => spread(b) - spread(a));
  }, [res]);
  return (
    <div className="space-y-2" data-testid="gapan-conditions">
      <div className="text-[11px]">
        Fill rate within <b>{h} {BAR_UNIT[freq]}</b> by the technical state on the bar <b>before</b> the gap (no lookahead; rows marked
        <span className="mx-1 px-1 rounded bg-muted text-[9px]">gap bar</span>use the gap bar itself). Baseline <b>{pctFmt(res.baseline)}</b> over {res.baseN} decided gaps.
        Conditions with the widest spread come first. Click a row to filter every tab to it.
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
        {sorted.map(({ def, rows }) => (
          <div key={def.key} className="border border-border rounded" data-testid={`gapan-cond-${def.key}`}>
            <div className="px-2 py-1 bg-card/40 text-[11px] font-bold flex items-center gap-1.5">
              {def.label}
              {def.gapBar && <span className="px-1 rounded bg-muted text-[9px] font-normal">gap bar</span>}
            </div>
            <table className="w-full text-[11px]">
              <thead><tr className="text-muted-foreground"><th className="text-left px-2 align-bottom font-normal">Bucket</th><th className="text-right px-2 align-bottom font-normal"><ColHead col="n" label="Gaps" align="right" hint={GH.sampleSize("decided gaps in this bucket")} /></th><th className="text-right px-2 align-bottom font-normal"><ColHead col="fill" label={filledIn(h, freq)} align="right" hint={filledInHint(h, freq)} /></th><th className="text-right px-2 align-bottom font-normal"><ColHead col="lift" label="vs all gaps (pp)" align="right" hint={{ does: `This bucket's fill rate within ${h} bars minus the all-gaps baseline.`, read: "Positive = gaps in this state filled more often than gaps overall." }} /></th><th className="text-right px-2 align-bottom font-normal"><ColHead col="med" label="Median bars to fill" align="right" hint={MED_BARS_HINT} /></th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const on = active?.key === def.key && active.bucket === r.bucket;
                  return (
                    <tr key={r.bucket}
                      className={`border-t border-border cursor-pointer ${on ? "bg-primary/20 hover:bg-primary/25" : "hover:bg-card/60"}`}
                      onClick={() => onPick(on ? null : { key: def.key, bucket: r.bucket, label: `${def.label}: ${bucketText(def.key, r.bucket)}` })}
                      data-testid={`gapan-cond-${def.key}-${r.bucket.replace(/\W+/g, "_")}`}>
                      <td className="px-2 py-0.5">{bucketText(def.key, r.bucket)}</td>
                      <td className={`px-2 py-0.5 text-right ${r.n < SMALL_N ? "text-amber-400" : ""}`} title={`${r.n} decided of ${r.total} gaps${r.n < SMALL_N ? " — small sample" : ""}`}>{r.n}</td>
                      <td className="px-2 py-0.5 text-right">{pctFmt(r.rate)}</td>
                      <td className={`px-2 py-0.5 text-right font-bold ${r.lift == null ? "" : r.lift >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{r.lift == null ? "—" : `${r.lift >= 0 ? "+" : ""}${r.lift.toFixed(1)}pp`}</td>
                      <td className="px-2 py-0.5 text-right">{numFmt(r.medianBars)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Gap log ────────────────────────────────────────────────────────────────

export function GapLogView({ events, freq, horizons, onChart }: ViewProps & { onChart: (rows: GapEvent[]) => void }) {
  const tv = useTimeView();
  const columns = useMemo<GapCol<GapEvent>[]>(() => [
    { key: "sym", type: "text", label: "Symbol", hint: { does: "Ticker (or A/B ratio) that gapped." }, get: (e) => e.sym },
    { key: "key", type: "text", label: "Gap date", csv: "Gap bar", hint: { does: "Date of the gap bar, or on hourly bars its time, in the app's time zone." }, get: (e) => formatResearchBar(e.key, tv) },
    { key: "dir", type: "cat", label: "Direction", csv: "Dir", hint: { does: "Up gap (opened above the prior bar) or down gap (opened below)." }, get: (e) => e.dir },
    { key: "sizePct", type: "num", label: "Size %", hint: { does: "Gap size as % of the fill level (the prior close, or the prior high/low for full gaps)." }, get: (e) => e.sizePct },
    { key: "sizeAtr", type: "num", label: "Size (ATRs)", csv: "Size ×ATR", hint: { does: "Gap size ÷ ATR(14) on the bar before the gap." }, get: (e) => e.sizeAtr },
    { key: "filled", type: "cat", label: "Filled", hint: { does: "Yes = price traded back to the fill level; open = not yet." }, get: (e) => (e.filled ? "Yes" : "No") },
    { key: "barsToFill", type: "num", label: "Bars to fill", hint: { does: "Bars from the gap bar to the fill (0 = filled on the gap bar itself)." }, get: (e) => e.barsToFill },
    { key: "maxFillPct", type: "num", label: "Deepest retrace %", csv: "Max fill %", hint: { does: "Deepest retracement into the gap, as % of the gap.", read: "100 = filled." }, get: (e) => e.maxFillPct },
    { key: "maePct", type: "num", label: "Heat before fill %", csv: "Adverse %", hint: { does: "Furthest move away from the fill, as % of the gap-bar open, before it filled (or to the end of the data)." }, get: (e) => e.maePct },
    ...horizons.map((h, k) => ({ key: `fwd${k}`, type: "num" as const, label: `Follow-through ${hz(h, freq)} %`, csv: `Fwd ${h}${BAR_UNIT[freq]} %`,
      hint: { does: `Return from the gap-bar close over ${h} bars, signed with the gap.`, read: "+ = the gap kept going, − = it faded." }, get: (e: GapEvent) => e.fwd[k] })),
    { key: "rsi", type: "num", label: "RSI", hint: { does: "RSI(14) on the bar before the gap." }, get: (e) => e.snap.rsi },
    { key: "d50", type: "num", label: "vs SMA50 %", hint: { does: "Close vs its 50-bar SMA on the bar before the gap, %." }, get: (e) => e.snap.d50 },
    { key: "d200", type: "num", label: "vs SMA200 %", hint: { does: "Close vs its 200-bar SMA on the bar before the gap, %." }, get: (e) => e.snap.d200 },
    { key: "atrRank", type: "num", label: "Volatility %ile (0–100)", csv: "ATR rank", hint: { does: "Percentile of ATR% (ATR(14) ÷ close) over the trailing year, on the bar before the gap.", read: "100 = the most volatile of the year." }, get: (e) => e.snap.atrRank },
    { key: "pctB", type: "num", label: "Bollinger %B", csv: "%B", hint: { does: "Bollinger(20, 2) %B on the bar before the gap.", read: "0 = lower band, 1 = upper band; outside 0–1 = beyond the bands." }, get: (e) => e.snap.pctB },
    { key: "ret20", type: "num", label: "Prior 20-bar return %", csv: "Ret 20 %", hint: { does: "Return over the 20 bars up to the bar before the gap." }, get: (e) => e.snap.ret20 },
    { key: "relVol", type: "num", label: "Gap-bar volume vs 20-bar avg (×)", csv: "Rel vol", hint: { does: "Volume on the gap bar ÷ the average of the prior 20 bars.", read: "Blank for pair ratios (no volume)." }, get: (e) => e.snap.relVol },
    { key: "earnings", type: "cat", label: "Earnings", hint: { does: "Yes = an earnings report date fell between the prior bar and the gap bar." }, get: (e) => (e.earnings ? "Yes" : "No") },
  ], [horizons, freq, tv]);
  const cf = useColumnFilters(columns, { persistKey: "gap-analysis-log" });
  const sort = useTableSort<GapEvent>("key", "desc", "desc", "gap-analysis-log");
  const rows = useMemo(() => {
    const filtered = cf.apply(events);
    return sort.apply(filtered, (e, key) => {
      if (key === "key") return e.key;
      const col = columns.find((c) => c.key === key);
      return col ? (col.get(e) as any) : null;
    });
  }, [events, cf.apply, sort, columns]);
  const exportCsv = () => {
    const heads = columns.map((c) => c.csv ?? c.label);
    const lines = rows.map((e) => columns.map((c) => { const v = c.get(e); return v == null ? "" : typeof v === "number" ? v.toFixed(4) : `"${String(v).replace(/"/g, '""')}"`; }).join(","));
    const blob = new Blob([[heads.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `gap-log-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const th = (c: GapCol<GapEvent>, right = true) => (
    <th key={c.key} className={`${right ? "text-right" : "text-left"} px-2 py-1 align-bottom`}>
      <ColHead label={c.label} col={c.key} hint={c.hint} sort={sort} align={right ? "right" : "left"} filter={<ColumnFilterButton cf={cf} columnKey={c.key} rows={events} />} />
    </th>
  );
  const COLS = columns.length + 1;
  return (
    <div className="border border-border rounded" data-testid="gapan-log">
      <div className="flex items-center bg-card/50 border-b border-border">
        <span className="flex-1 px-2 py-1 text-[11px] font-bold">{rows.length.toLocaleString()} gaps</span>
        <button onClick={exportCsv} disabled={!rows.length} className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground disabled:opacity-40" data-testid="gapan-log-csv">CSV</button>
      </div>
      <TableWindow count={rows.length} testId="gapan-log-window">{(w) => (<>
        <ColumnFilterBar cf={cf} shown={rows.length} total={events.length} className="px-2 py-1 border-b border-border" />
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
            <tr>{columns.map((c, k) => th(c, k > 2))}<th className="px-2 py-1" /></tr>
          </thead>
          <tbody>
            <SpacerRow height={w.padTop} colSpan={COLS} />
            {rows.slice(w.start, w.end).map((e, k) => {
              const idx = w.start + k;
              return (
                <tr key={`${e.sym}|${e.key}|${e.dir}`} className="border-t border-border hover:bg-card/40" data-testid={`gapan-log-row-${idx}`}>
                  <td className="px-2 py-0.5 font-bold whitespace-nowrap">{e.sym}<OpenInChartsButton ticker={e.sym} source="Gap Analysis" className="ml-1.5" testId={`gapan-log-open-charts-${idx}`} /></td>
                  <td className="px-2 py-0.5 whitespace-nowrap">{formatResearchBar(e.key, tv)}{e.exDiv && <span className="ml-1 text-[9px] text-amber-400" title="Ex-dividend between these bars">ex-div</span>}</td>
                  <td className={`px-2 py-0.5 ${e.dir === "up" ? "text-emerald-400" : "text-rose-400"}`}>{e.dir === "up" ? "▲" : "▼"}</td>
                  <td className="px-2 py-0.5 text-right">{e.sizePct.toFixed(2)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.sizeAtr, 2)}</td>
                  <td className="px-2 py-0.5 text-right" title={e.fillKey ? `Filled ${formatResearchBar(e.fillKey, tv)}` : "Not filled"}>{e.filled ? "Yes" : <span className="text-amber-400">open</span>}</td>
                  <td className="px-2 py-0.5 text-right">{e.barsToFill ?? "—"}</td>
                  <td className="px-2 py-0.5 text-right">{e.maxFillPct.toFixed(0)}</td>
                  <td className="px-2 py-0.5 text-right">{e.maePct.toFixed(2)}</td>
                  {e.fwd.map((v, j) => <td key={j} className={`px-2 py-0.5 text-right ${v == null ? "" : v >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{v == null ? "—" : v.toFixed(2)}</td>)}
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.rsi, 0)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.d50, 1)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.d200, 1)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.atrRank, 0)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.pctB, 2)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.ret20, 1)}</td>
                  <td className="px-2 py-0.5 text-right">{numFmt(e.snap.relVol, 1)}</td>
                  <td className="px-2 py-0.5 text-right">{e.earnings ? "Yes" : ""}</td>
                  <td className="px-2 py-0.5">
                    <button onClick={() => onChart([e])} className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30" data-testid={`gapan-log-chart-${idx}`} title="Open on Charts with this gap marked (single names also get the gap zone)">→ Charts</button>
                  </td>
                </tr>
              );
            })}
            <SpacerRow height={w.padBottom} colSpan={COLS} />
          </tbody>
        </table>
      </>)}</TableWindow>
    </div>
  );
}

// ─── By name ────────────────────────────────────────────────────────────────

export function ByNameView({ events, freq, horizons, metas, onPick }: ViewProps & { metas: NameMeta[]; onPick: (sym: string) => void }) {
  const rows0 = useMemo(() => byName(events, metas, horizons), [events, metas, horizons]);
  const columns = useMemo<GapCol<NameRow>[]>(() => [
    { key: "sym", type: "text", label: "Symbol", hint: { does: "Ticker (or A/B ratio). Click to focus every tab on it." }, get: (r) => r.sym },
    { key: "name", type: "text", label: "Name", hint: { does: "Company or ratio name." }, get: (r) => r.name },
    { key: "n", type: "num", label: "Gaps", hint: GH.sampleSize("gaps found for this name"), get: (r) => r.n },
    { key: "up", type: "num", label: "Up gaps", hint: { does: "Number of up gaps." }, get: (r) => r.up },
    { key: "down", type: "num", label: "Down gaps", hint: { does: "Number of down gaps." }, get: (r) => r.down },
    ...horizons.map((h, k) => ({ key: `r${k}`, type: "num" as const, label: filledIn(h, freq), hint: filledInHint(h, freq), get: (r: NameRow) => r.rates[k]?.rate ?? null })),
    { key: "everRate", type: "num", label: "Filled ever %", hint: EVER_HINT, get: (r) => r.everRate },
    { key: "medianBars", type: "num", label: "Median bars to fill", hint: MED_BARS_HINT, get: (r) => r.medianBars },
    { key: "openNow", type: "num", label: "Open gaps now", hint: { does: "Gaps not yet filled as of the last bar." }, get: (r) => r.openNow },
    { key: "nearestPct", type: "num", label: "To nearest open gap %", hint: { does: "Nearest still-open gap's fill level, as % from the last close.", read: "+ = the fill level is above the price." }, get: (r) => r.nearestPct },
    { key: "avgSize", type: "num", label: "Avg gap size %", hint: { does: "Average gap size, % of the fill level." }, get: (r) => r.avgSize },
  ], [horizons, freq]);
  const cf = useColumnFilters(columns, { persistKey: "gap-analysis-names" });
  const sort = useTableSort<NameRow>("n", "desc", "desc", "gap-analysis-names");
  const rows = useMemo(() => sort.apply(cf.apply(rows0), (r, key) => (columns.find((c) => c.key === key)?.get(r) as any) ?? null), [rows0, cf.apply, sort, columns]);
  const COLS = columns.length;
  return (
    <div className="border border-border rounded" data-testid="gapan-names">
      <div className="px-2 py-1 bg-card/50 border-b border-border text-[11px] font-bold">{rows.length} names · click a symbol to focus every tab on it</div>
      <TableWindow count={rows.length} testId="gapan-names-window">{(w) => (<>
        <ColumnFilterBar cf={cf} shown={rows.length} total={rows0.length} className="px-2 py-1 border-b border-border" />
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
            <tr>{columns.map((c, k) => (
              <th key={c.key} className={`${k < 2 ? "text-left" : "text-right"} px-2 py-1 align-bottom`}>
                <ColHead label={c.label} col={c.key} hint={c.hint} sort={sort} align={k < 2 ? "left" : "right"} filter={<ColumnFilterButton cf={cf} columnKey={c.key} rows={rows0} />} />
              </th>
            ))}</tr>
          </thead>
          <tbody>
            <SpacerRow height={w.padTop} colSpan={COLS} />
            {rows.slice(w.start, w.end).map((r, k) => (
              <tr key={r.sym} className="border-t border-border hover:bg-card/40" data-testid={`gapan-name-row-${w.start + k}`}>
                <td className="px-2 py-0.5 whitespace-nowrap"><button className="font-bold text-cyan-300 hover:underline" onClick={() => onPick(r.sym)} data-testid={`gapan-name-pick-${w.start + k}`}>{r.sym}</button><OpenInChartsButton ticker={r.sym} source="Gap Analysis" className="ml-1.5" testId={`gapan-name-open-charts-${w.start + k}`} /></td>
                <td className="px-2 py-0.5 truncate max-w-[180px]">{r.name}</td>
                <td className="px-2 py-0.5 text-right">{r.n}</td>
                <td className="px-2 py-0.5 text-right">{r.up}</td>
                <td className="px-2 py-0.5 text-right">{r.down}</td>
                {r.rates.map((c) => <RateTd key={c.h} c={c} />)}
                <td className="px-2 py-0.5 text-right">{pctFmt(r.everRate)}</td>
                <td className="px-2 py-0.5 text-right">{numFmt(r.medianBars)}</td>
                <td className="px-2 py-0.5 text-right">{r.openNow}</td>
                <td className={`px-2 py-0.5 text-right ${r.nearestPct == null ? "" : r.nearestPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{signFmt(r.nearestPct)}</td>
                <td className="px-2 py-0.5 text-right">{pctFmt(r.avgSize, 2)}</td>
              </tr>
            ))}
            <SpacerRow height={w.padBottom} colSpan={COLS} />
          </tbody>
        </table>
      </>)}</TableWindow>
    </div>
  );
}
