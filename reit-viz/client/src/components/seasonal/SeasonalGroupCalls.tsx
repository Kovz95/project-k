// Seasonal Patterns › "Group calls" panel (docs/seasonal-group-calls-plan.md G1/G2): the page's live
// and upcoming windows rolled up by classification level into "these groups tend to outperform /
// underperform over this period" — only where the pattern is broad and more one-sided than the
// whole pool in the same period. Engine: lib/seasonalGroupCalls (worker, main-thread fallback).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Download, FlaskConical, Loader2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getTickers } from "@/lib/dataService";
import { getClassTaxonomy } from "@/lib/classTaxonomy";
import type { SeasonalPatternRow } from "@/lib/seasonalWindows";
import { buildGroupWindows, type GroupWindowOpts } from "@/lib/seasonalGroupInputs";
import { spreadLegs, withinGroupLeaders, type SGGroupRow, type SGResult, type SGSection, type SGStream, type SGWithinGroup } from "@/lib/seasonalGroupCalls";
import { runGroupCalls, runGroupValidationJob } from "@/lib/seasonalGroupRun";
import type { SGValidateResult, SGOutcomeStat } from "@/lib/seasonalGroupValidate";
import type { SeasonalScanOpts } from "@shared/seasonalScan";
import type { SeasonalView } from "@/lib/seasonalWindows";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import "@/lib/hints/seasonalGroupCalls";
import { groupPeriodRange, widenRangeBear, widenRangeBull, type GroupRange } from "@/lib/seasonalGroupRange";
import { ColHead } from "@/components/ColHead";
import { gcHeader, gcHint, type GcKey, type GcCtx } from "@/lib/groupCallsColumns";
import { PRICE_VIEW, groupWords, type MetricView } from "@/lib/metricView";

// Column headers + hovers from lib/groupCallsColumns (shared with PerfGroupCalls).
const GC: GcCtx = { kind: "seasonal" };
const gcTh = (k: GcKey, align: "left" | "right" = "left", label?: string) => (
  <th className={`px-1.5 align-bottom ${align === "right" ? "text-right" : ""}`}><ColHead col={k} hintId={`sgc-col-${k}`} label={label ?? gcHeader(k, GC)} hint={gcHint(k, GC)} align={align} /></th>
);

/** Bear widening for the group ranges. Short-period group means from ~10–15 past years give
 *  narrow ranges: the prod walk-forward (684 group-periods, 2026-11-13) had 33.2% below / 39.2%
 *  inside / 27.6% above a raw 20/80 range and fitted the bear widening at ×2.27 — hence ×2.25 by
 *  default (wider options than Bull / Bear's ×1.5). */
const SGC_BEAR_WIDENS = [{ k: 1, label: "Off" }, { k: 1.5, label: "×1.5" }, { k: 1.75, label: "×1.75" }, { k: 2, label: "×2" }, { k: 2.25, label: "×2.25" }] as const;
const SGC_BEAR_WIDEN_DEFAULT = 2.25;
/** Bull widening (same options): the raw bull end had 27.6% of outcomes above it on prod; the fit was
 *  ×1.73 (684 group-periods, 2026-11-13), so ×1.75 is the default. */
const SGC_BULL_WIDEN_DEFAULT = 1.75;
const pcOf = (x: number, n: number) => `${((x / n) * 100).toFixed(1)}%`;

const STREAM_LABEL: Record<SGStream, string> = { ex: "vs rest of scope", rel: "pair windows", abs: "price windows" };
/** On a metric run the plain windows are the metric's ("P/FFO FY2 windows"). */
const streamLabel = (s: SGStream, mv: MetricView) => (s === "abs" && !mv.isPrice ? `${mv.metric} windows` : STREAM_LABEL[s]);
const STREAM_TITLE: Record<SGStream, string> = {
  ex: "Windows on each name ÷ the equal-weight rest of the scope: bullish = beats everything else",
  rel: "Pair windows (A ÷ B): bullish = A beats B",
  abs: "Plain price windows: bullish = goes up (often just the market's own seasonality)",
};
const LOOKAHEADS = [7, 14, 30];
const fmtDay = (days: number) => {
  const d = new Date(); d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
const periodText = (p: SGGroupRow["period"]) => (p ? `${p.start <= 0 ? "now" : fmtDay(p.start)} → ${fmtDay(p.end)}${p.n > 1 ? ` (${p.depth} of ${p.n} windows overlap)` : ""}` : "—");
const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");

/** Change unit of a metric run ("%" = price, % change) — docs/metric-expansion-plan.md §3.5. */
type SgcUnit = "%" | "bp" | "pp" | "";
const fpctR = (x: number, un: SgcUnit = "%") => `${x >= 0 ? "+" : ""}${x.toFixed(un === "bp" ? 0 : 1)}${un}`;
/** "bear -3.1% (raw -2.1%) · mid +0.4% · bull +3.0% · 12 yrs" (level units widen linearly). */
function rangeText(rg: GroupRange | null | undefined, k: number, kb = 1, un: SgcUnit = "%"): string {
  if (!rg) return "";
  const lvl = un !== "%";
  const wb = widenRangeBear(rg.bear, k, lvl), wu = widenRangeBull(rg.bull, kb, lvl);
  return `bear ${fpctR(wb, un)}${k !== 1 && wb !== rg.bear ? ` (raw ${fpctR(rg.bear, un)})` : ""} · mid ${fpctR(rg.mid, un)} · bull ${fpctR(wu, un)}${kb !== 1 && wu !== rg.bull ? ` (raw ${fpctR(rg.bull, un)})` : ""} · ${rg.n} yrs`;
}

function Card({ r, levelLabel, open, onToggle, range, k, kb, mv = PRICE_VIEW }: { r: SGGroupRow; levelLabel: string; open: boolean; onToggle: () => void; range?: GroupRange | null; k: number; kb: number; mv?: MetricView }) {
  const out = r.direction === "out";
  const lean = r.status === "lean";
  const gw = groupWords(mv);
  const green = out === gw.outGreen;
  return (
    <div className={`border rounded px-2 py-1.5 text-[10px] cursor-pointer ${lean ? "border-border opacity-70" : green ? "border-emerald-500/50 bg-emerald-500/[0.06]" : "border-rose-500/50 bg-rose-500/[0.06]"}`}
      onClick={onToggle} data-testid={`sgc-card-${r.section}-${r.direction}-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}>
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className={`font-semibold text-[11px] ${green ? "text-emerald-300" : "text-rose-300"}`}>{r.group}</span>
        <span className="text-muted-foreground">({levelLabel})</span>
        <span className="font-semibold">{out ? gw.out : gw.under}</span>
        <span className="text-muted-foreground">· {periodText(r.period)}</span>
        {lean && <span className="text-amber-400">lean — could be chance</span>}
      </div>
      <div className="text-muted-foreground mt-0.5" title={STREAM_TITLE[r.stream]}>
        {pct(r.share)} of {streamLabel(r.stream, mv)} favour it (pool {pct(r.poolShare)}) · {r.names.length} of {r.members} names
        {r.stream === "rel" ? ` · vs ${r.counters.length} different names` : ""} · q {Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}
        {r.basketVotes.bull + r.basketVotes.bear > 0 && ` · group basket: ${r.basketVotes.bull} bull / ${r.basketVotes.bear} bear`}
      </div>
      {range && <div className="text-muted-foreground mt-0.5" data-testid="sgc-card-range" title="The group's equal-weight excess return vs the rest of scope over this period in past years: 20th / median / 80th percentile (bear widened per the Widen bear setting)">Range over the period: {rangeText(range, k, kb, mv.unit)}</div>}
      {open && (
        <div className="mt-1 border-t border-border/50 pt-1 space-y-0.5" data-testid="sgc-card-detail">
          {r.votes.slice(0, 40).map((v, i) => (
            <div key={i} className={v.against ? "text-yellow-300 dark:text-yellow-300/80" : ""}>
              <span className={v.sign > 0 ? "text-emerald-300" : "text-rose-300"}>{v.sign > 0 ? "▲" : "▼"}</span> {v.name}{v.counter ? ` vs ${v.counter}` : ""} · {v.subject} · {v.label} · w {v.weight.toFixed(2)}{v.against ? " · live, moving against" : ""}
            </div>
          ))}
          {r.votes.length > 40 && <div className="text-muted-foreground">… {r.votes.length - 40} more</div>}
        </div>
      )}
    </div>
  );
}

export interface SeasonalGroupCallsProps {
  /** The rows the tables show (singles, pairs, baskets) — already through the page's window filters. */
  rows: SeasonalPatternRow[];
  /** Name ÷ rest-of-scope rows (isEx / exOf), through the same filters; null while off. */
  exRows: SeasonalPatternRow[] | null;
  exBusy: boolean;
  exProgress?: [number, number] | null;
  exEnabled: boolean;
  onExEnabled: (on: boolean) => void;
  /** The names the page is looking at (group sizes + permutation universe). */
  scope: string[];
  opts: GroupWindowOpts;
  /** Name ÷ its own sub-industry's other members (isIn / inOf / inGroup), through the same filters. */
  inRows?: SeasonalPatternRow[] | null;
  /** Replace the page's pair-set legs (explicit pairs stay) — "Pairs from scope". */
  onPairsFromScope?: (legs: string[]) => void;
  pairCount?: number;
  /** Every name in the page's pair set (pair breadth is judged against these legs). */
  pairLegs?: string[];
  pairsBusy?: boolean;
  pairProgress?: [number, number] | null;
  /** G3: the vs-scope bars (name → bars) + the page's scan settings and view, for the walk-forward check. */
  exBars?: Record<string, { date: string; close: number }[]> | null;
  scan?: SeasonalScanOpts;
  view?: SeasonalView;
  /** The page's metric + change mode (docs/metric-expansion-plan.md §3.5): the rows / bars are
   *  already on it; this sets the wording, colours, units and the walk-forward's change rule. */
  mv?: MetricView;
}

const fmtStat = (st: SGOutcomeStat, un: SgcUnit = "%") => (st.n ? `${st.n} · hit ${st.hit.toFixed(0)}% · ${st.mean >= 0 ? "+" : ""}${st.mean.toFixed(un === "bp" ? 1 : 2)}${un}${st.t != null ? ` (t ${st.t.toFixed(1)})` : ""}` : "—");

function ValidateBlock({ v, un = "%" }: { v: SGValidateResult; un?: SgcUnit }) {
  const rows: ["call" | "lean", string][] = [["call", "Calls"], ["lean", "Leans"]];
  const c = v.byStatus.call.real, cs = v.byStatus.call.shifted, cr = v.byStatus.call.randomGroup;
  const verdict = !c.n ? "No past calls to score." :
    c.t != null && c.t >= 2 && c.mean > Math.max(cs.mean || 0, cr.mean || 0) ? "Past calls beat both placebos: the group-and-period combination carried information." :
    c.t != null && c.t >= 2 ? "Past calls made money, but a placebo did about as well: the edge is not specific to the call." :
    "Past calls did not reliably come true (|t| < 2): read the panel as where seasonal evidence clusters, not a forecast.";
  return (
    <div className="mt-2 border-t border-border/50 pt-1 text-[10px]" data-testid="sgc-validate">
      <div className="font-semibold text-[11px]">Walk-forward check <span className="font-normal text-muted-foreground">· {v.checks} check dates, {v.firstYear}–{v.lastYear} · windows mined from years ≤ Y−2 only · outcome = the group's mean excess return vs the rest of scope over the call's period, signed by its direction</span></div>
      <table className="mt-1" data-testid="sgc-validate-table">
        <thead><tr className="text-muted-foreground text-left">{gcTh("vRow")}{gcTh("vReal")}{gcTh("vPlacebo", "left", "Same call 6 months later")}{gcTh("vPlacebo", "left", "Random group, same period")}</tr></thead>
        <tbody>{rows.map(([k, label]) => (
          <tr key={k}><td className="px-1.5 font-semibold">{label}</td><td className="px-1.5">{fmtStat(v.byStatus[k].real, un)}</td><td className="px-1.5">{fmtStat(v.byStatus[k].shifted, un)}</td><td className="px-1.5">{fmtStat(v.byStatus[k].randomGroup, un)}</td></tr>
        ))}</tbody>
      </table>
      <div className="text-muted-foreground mt-1" data-testid="sgc-validate-verdict">{verdict} t-stats over check dates (calls on one date share a market).</div>
      {v.range && v.range.raw.n > 0 && (
        <div className="text-muted-foreground mt-1" data-testid="sgc-validate-range">
          Ranges (20 / 80, from earlier years with the same span) vs what the group did, {v.range.raw.n} group-periods (every listed group, non-overlapping): raw {pcOf(v.range.raw.below, v.range.raw.n)} below · {pcOf(v.range.raw.inside, v.range.raw.n)} inside · {pcOf(v.range.raw.above, v.range.raw.n)} above (target 20 / 60 / 20)
          {(v.range.k !== 1 || (v.range.kBull ?? 1) !== 1) && <> · widened (bear ×{v.range.k}, bull ×{v.range.kBull ?? 1}): {pcOf(v.range.widened.below, v.range.widened.n)} below · {pcOf(v.range.widened.inside, v.range.widened.n)} inside · {pcOf(v.range.widened.above, v.range.widened.n)} above</>}
          {v.range.fitted != null && <> · fitted bear widening <b className="text-foreground">×{v.range.fitted.toFixed(2)}</b></>}
          {v.range.fittedBull != null && <> · fitted bull widening <b className="text-foreground" data-testid="sgc-validate-fitted-bull">×{v.range.fittedBull.toFixed(2)}</b></>}
        </div>
      )}
      {v.examples.length > 0 && <div className="text-muted-foreground mt-1">Recent calls: {v.examples.slice(-6).map((e) => `${e.date} ${e.group} ${e.direction === "out" ? "▲" : "▼"} ${fpctR(e.excess, un)}`).join(" · ")}</div>}
    </div>
  );
}

const LEG_CAP = 32;

function WithinBlock({ groups, title, testId }: { groups: SGWithinGroup[]; title: string; testId: string }) {
  const fmt = (e: SGWithinGroup["leaders"][number]) => `${e.name} (t ${Math.abs(e.tStat).toFixed(1)}, ${e.start <= 0 ? "now" : fmtDay(e.start)} → ${fmtDay(e.end)}${e.against ? ", moving against" : ""})`;
  return (
    <div className="flex-1 min-w-[320px]" data-testid={testId}>
      <div className="text-[11px] font-semibold mb-0.5">{title}</div>
      {!groups.length ? <div className="text-[10px] text-muted-foreground">No name stands out against its own peers.</div> : (
        <div className="space-y-0.5 text-[10px]">
          {groups.slice(0, 12).map((g) => (
            <div key={g.group} data-testid={`sgc-in-${g.group.replace(/[^A-Za-z0-9]+/g, "_")}`}>
              <span className="font-semibold">{g.group}</span>
              {g.leaders.length > 0 && <span className="text-emerald-300"> · ▲ {g.leaders.slice(0, 4).map(fmt).join(", ")}</span>}
              {g.laggards.length > 0 && <span className="text-rose-300"> · ▼ {g.laggards.slice(0, 4).map(fmt).join(", ")}</span>}
            </div>
          ))}
          {groups.length > 12 && <div className="text-muted-foreground">… {groups.length - 12} more groups</div>}
        </div>
      )}
    </div>
  );
}

export function SeasonalGroupCalls({ rows, exRows, exBusy, exProgress, exEnabled, onExEnabled, scope, opts, exBars, scan, view, inRows, onPairsFromScope, pairCount = 0, pairLegs, pairsBusy = false, pairProgress = null, mv = PRICE_VIEW }: SeasonalGroupCallsProps) {
  const gw = groupWords(mv);
  const gcCtx: GcCtx = mv.isPrice ? GC : { kind: "seasonal", up: mv.words.up, unit: mv.unit };
  // The walk-forward and the ranges price the vs-scope bars with the same change rule (omitted on price).
  const change = mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale };
  const [showIn, setShowIn] = useState(true);
  const [bearWiden, setBearWiden] = useState<number>(SGC_BEAR_WIDEN_DEFAULT);
  const [bullWiden, setBullWiden] = useState<number>(SGC_BULL_WIDEN_DEFAULT);
  const [val, setVal] = useState<SGValidateResult | null>(null);
  const [valBusy, setValBusy] = useState<[number, number] | null>(null);
  const [valErr, setValErr] = useState("");
  const [valCancel, setValCancel] = useState<(() => void) | null>(null);
  const tax = getClassTaxonomy();
  const [open, setOpen] = useState(true);
  useExpandedSync("seasonal-group-calls", open, setOpen);
  const [lookahead, setLookahead] = useState(14);
  const [level, setLevel] = useState<string>("");
  const [section, setSection] = useState<SGSection>("live");
  const [openCard, setOpenCard] = useState<string | null>(null);
  useExpandedSync("seasonal-group-calls-card", openCard, setOpenCard);
  const { data: tickers } = useQuery({ queryKey: ["sgc-tickers"], queryFn: getTickers, staleTime: 10 * 60_000 });
  const metas = useMemo(() => (tickers ?? []).map((t: any) => ({ ticker: t.ticker, ...Object.fromEntries(tax.keys.map((k) => [k, t[k]])) })), [tickers, tax]);

  const windows = useMemo(() => {
    // Midnight: the relevance helper rounds day differences from `today`, and a mid-afternoon
    // "now" turned tomorrow's end into "0 days" (shown as today).
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return [...buildGroupWindows(rows, today, lookahead, opts), ...(exEnabled && exRows ? buildGroupWindows(exRows, today, lookahead, opts) : [])];
  }, [rows, exRows, exEnabled, lookahead, opts]);

  const [res, setRes] = useState<SGResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!metas.length || !scope.length) return;
    setBusy(true);
    const job = runGroupCalls(windows, metas, scope, { levels: [...tax.keys].reverse(), pairLegs });
    let live = true;
    job.promise.then((r) => { if (live) setRes(r); }).catch(() => {}).finally(() => { if (live) setBusy(false); });
    return () => { live = false; job.cancel(); };
  }, [windows, metas, scope, tax, pairLegs]);

  function startValidate() {
    if (!exBars || !scan || !view) return;
    setValErr(""); setValBusy([0, 1]);
    const job = runGroupValidationJob({ bars: exBars, metas, scope, levels: [...tax.keys].reverse(), scan, view, lookahead, bearWiden, bullWiden, ...(change ? { change } : {}), ...(mv.bar && mv.bar !== "daily" ? { bar: mv.bar } : {}) }, (d, t) => setValBusy([d, t]));
    setValCancel(() => job.cancel);
    job.promise.then((r) => setVal(r)).catch((e) => setValErr(String(e?.message ?? e))).finally(() => { setValBusy(null); setValCancel(null); });
  }

  const within = useMemo(() => {
    if (!inRows) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return withinGroupLeaders(buildGroupWindows(inRows, today, lookahead, opts));
  }, [inRows, lookahead, opts]);
  const finest = tax.keys[tax.keys.length - 1] ?? "subindustry";
  const scopeLegs = useMemo(() => (metas.length ? spreadLegs(scope, metas, finest, LEG_CAP) : []), [scope, metas, finest]);
  const pairsFromScope = () => {
    if (!onPairsFromScope || !scopeLegs.length) return;
    if (pairCount > 0 && !window.confirm(`Replace the page's pair legs with ${scopeLegs.length} names from the scope (${(scopeLegs.length * (scopeLegs.length - 1)) / 2} pairs)? Pairs you added one by one stay.`)) return;
    onPairsFromScope(scopeLegs);
  };

  // Each row's range over its period from past years (vs-scope bars; needs "vs-scope windows on").
  const rangeOf = useMemo(() => {
    const cache = new Map<string, GroupRange | null>();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const iso = (d: number) => { const x = new Date(today); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
    const todayIso = iso(0);
    const metaBy = new Map(metas.map((m: any) => [m.ticker, m]));
    return (r: SGGroupRow): GroupRange | null => {
      if (!exBars || !r.period) return null;
      const key = `${r.level}|${r.group}|${r.period.start}|${r.period.end}`;
      if (cache.has(key)) return cache.get(key)!;
      const members = scope.filter((t) => (metaBy.get(t) as any)?.[r.level] === r.group);
      const rg = groupPeriodRange(exBars, members, iso(Math.max(0, r.period.start)), iso(r.period.end), todayIso, 0.2, 5, 20, change, mv.bar);
      cache.set(key, rg);
      return rg;
    };
  }, [exBars, scope, metas, change?.mode, change?.scale, mv.bar]); // eslint-disable-line react-hooks/exhaustive-deps

  const contrastLevels = res?.levels.filter((l) => l.contrast).map((l) => l.level) ?? [];
  const lv = level && contrastLevels.includes(level) ? level : contrastLevels[0] ?? "";
  const cards = (sec: SGSection, dir: "out" | "under") => {
    if (!res) return [];
    const calls = res.rows.filter((r) => r.section === sec && r.direction === dir && r.status === "call");
    const pick = calls.length ? calls : res.rows.filter((r) => r.section === sec && r.direction === dir && r.status === "lean");
    // One card per group (best level / stream first — rows are pre-sorted).
    const seen = new Set<string>();
    return pick.filter((r) => { const k = r.group; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
  };
  const table = useMemo(() => (res ? res.rows.filter((r) => r.level === lv && r.section === section) : []), [res, lv, section]);
  const pool = (sec: SGSection) => {
    if (!res) return "";
    const c = res.counts[sec];
    const n = c.ex + c.rel + c.abs;
    return n ? `${c.ex} vs-scope · ${c.rel} pair · ${c.abs} price votes` : "no windows";
  };
  const exportCsv = () => {
    if (!res) return;
    const head = "section,level,group,stream,direction,status,share,pool_share,bull_weight,bear_weight,votes,voting_names,members,counterparties,period_start_days,period_end_days,p,q,thin_why";
    const lines = res.rows.map((r) => [r.section, r.level, `"${r.group}"`, r.stream, r.direction, r.status, r.share.toFixed(3), r.poolShare.toFixed(3), r.wBull.toFixed(2), r.wBear.toFixed(2), r.nVotes, r.names.length, r.members, r.counters.length, r.period?.start ?? "", r.period?.end ?? "", r.p.toFixed(4), Number.isFinite(r.q) ? r.q.toFixed(4) : "", `"${r.thinWhy ?? ""}"`].join(","));
    downloadCsv([`# seasonal group calls · lookahead ${lookahead}d · ${tax.isBics ? "BICS" : "FactSet"} levels`, head, ...lines].join("\n"), "seasonal_group_calls.csv");
  };

  const Section = ({ sec, title }: { sec: SGSection; title: string }) => {
    const outs = cards(sec, "out"), unders = cards(sec, "under");
    const label = (r: SGGroupRow) => tax.label(r.level);
    return (
      <div className="flex-1 min-w-[320px]" data-testid={`sgc-section-${sec}`}>
        <div className="text-[11px] font-semibold mb-1">{title} <span className="font-normal text-muted-foreground">· {pool(sec)}</span></div>
        {!outs.length && !unders.length ? (
          <div className="text-[10px] text-muted-foreground" data-testid={`sgc-none-${sec}`}>
            No group stands out{res && res.counts[sec].abs > 0 && res.counts[sec].ex + res.counts[sec].rel === 0 ? " — price windows alone mostly move together (the market's own seasonality); turn on vs-scope windows for relative calls" : ""}.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-1.5">{outs.map((r) => { const k = `${sec}|${r.level}|${r.group}|${r.stream}`; return <Card key={k} r={r} levelLabel={label(r)} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} range={rangeOf(r)} k={bearWiden} kb={bullWiden} mv={mv} />; })}</div>
            <div className="space-y-1.5">{unders.map((r) => { const k = `${sec}|${r.level}|${r.group}|${r.stream}`; return <Card key={k} r={r} levelLabel={label(r)} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} range={rangeOf(r)} k={bearWiden} kb={bullWiden} mv={mv} />; })}</div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="border border-border rounded mb-2 bg-card/30" data-testid="sgc-panel">
      <div className="flex items-center gap-2 px-2 py-1 flex-wrap text-[10px]">
        <Hinted id="sgc-toggle"><button onClick={() => setOpen((v) => !v)} className="font-semibold text-[11px] inline-flex items-center gap-1" data-testid="sgc-toggle">{open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}Group calls</button></Hinted>
        <HintExplainer id="sgc-explain" />
        <span className="text-muted-foreground" data-testid="sgc-mode">{tax.isBics ? "BICS" : "FactSet"} levels: {tax.keys.map((k) => tax.label(k)).join(" › ")}</span>
        <span className="text-muted-foreground">Look ahead:</span>
        <div className="flex border border-border rounded">
          {LOOKAHEADS.map((d) => <Hinted key={d} id="sgc-lookahead"><button onClick={() => setLookahead(d)} data-testid={`sgc-lookahead-${d}`} className={`px-1.5 py-0.5 ${lookahead === d ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{d}d</button></Hinted>)}
        </div>
        <span className="text-muted-foreground">Widen bear:</span>
        <div className="flex border border-border rounded">
          {SGC_BEAR_WIDENS.map((o) => <Hinted key={o.k} id="sgc-bear-widen"><button onClick={() => setBearWiden(o.k)} data-testid={`sgc-bear-widen-${o.k}`} data-active={bearWiden === o.k ? "true" : undefined}
            className={`px-1.5 py-0.5 ${bearWiden === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button></Hinted>)}
        </div>
        <span className="text-muted-foreground">Widen bull:</span>
        <div className="flex border border-border rounded">
          {SGC_BEAR_WIDENS.map((o) => <Hinted key={o.k} id="sgc-bull-widen"><button onClick={() => setBullWiden(o.k)} data-testid={`sgc-bull-widen-${o.k}`} data-active={bullWiden === o.k ? "true" : undefined}
            className={`px-1.5 py-0.5 ${bullWiden === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button></Hinted>)}
        </div>
        <Hinted id="sgc-ex"><button onClick={() => onExEnabled(!exEnabled)} data-testid="sgc-ex"
          className={`px-1.5 py-0.5 border rounded ${exEnabled ? "border-primary/60 bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}>vs-scope windows {exEnabled ? "on" : "off"}</button></Hinted>
        {onPairsFromScope && <Hinted id="sgc-pairs-scope"><button onClick={pairsFromScope} disabled={!scopeLegs.length || pairsBusy} data-testid="sgc-pairs-scope"
          title={scope.length > LEG_CAP ? `${scope.length} names in scope: takes ${LEG_CAP}, spread across ${tax.label(finest)} groups` : `All ${scope.length} names in scope`}
          className="px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40">Pairs from scope ({scopeLegs.length} legs → {(scopeLegs.length * (scopeLegs.length - 1)) / 2})</button></Hinted>}
        {pairCount > 0 && <span className="text-muted-foreground" data-testid="sgc-pair-count">{pairCount} pairs{pairsBusy ? ` · scanning${pairProgress ? ` ${pairProgress[0]}/${pairProgress[1]}` : ""}…` : ""}</span>}
        {inRows && <Hinted id="sgc-in-toggle"><button onClick={() => setShowIn((v) => !v)} data-testid="sgc-in-toggle"
          className={`px-1.5 py-0.5 border rounded ${showIn ? "border-primary/60 bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}>inside each {tax.label(finest).toLowerCase()} {showIn ? "on" : "off"}</button></Hinted>}
        {(busy || exBusy) && <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="sgc-busy"><Loader2 className="w-3 h-3 animate-spin" />{exBusy ? `Scanning names vs the rest of scope${exProgress ? ` ${exProgress[0]}/${exProgress[1]}` : ""}…` : "Testing groups…"}</span>}
        <div className="flex-1" />
        {valBusy ? (
          <Hinted id="sgc-validate-cancel"><button onClick={() => { valCancel?.(); setValBusy(null); }} data-testid="sgc-validate-cancel" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-rose-500/50 rounded text-rose-300"><X className="w-3 h-3" />Stop ({valBusy[0]}/{valBusy[1]})</button></Hinted>
        ) : (
          <Hinted id="sgc-validate-run"><button onClick={startValidate} disabled={!exBars || !scan || !view || !metas.length} data-testid="sgc-validate-run" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><FlaskConical className="w-3 h-3" />Validate</button></Hinted>
        )}
        <Hinted id="sgc-export"><button onClick={exportCsv} disabled={!res} data-testid="sgc-export" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><Download className="w-3 h-3" />CSV</button></Hinted>
      </div>
      {open && res && (
        <div className="px-2 pb-2">
          <div className="flex gap-4 flex-wrap">
            <Section sec="live" title="Live now" />
            <Section sec="upcoming" title={`Starting in the next ${lookahead} days`} />
          </div>
          {showIn && within && (
            <div className="mt-2 border-t border-border/50 pt-1" data-testid="sgc-within">
              <div className="text-[10px] text-muted-foreground mb-1">Inside each {tax.label(finest).toLowerCase()}: windows on each name ÷ the other members of its own group — who tends to lead (▲) or lag (▼) its peers in this period. Descriptive: it says nothing about the group vs the rest.</div>
              <div className="flex gap-4 flex-wrap">
                <WithinBlock groups={within.live} title="Live now" testId="sgc-within-live" />
                <WithinBlock groups={within.upcoming} title={`Starting in the next ${lookahead} days`} testId="sgc-within-upcoming" />
              </div>
            </div>
          )}
          <div className="mt-2 flex items-center gap-2 text-[10px] flex-wrap">
            <span className="font-semibold text-[11px]">Every group at</span>
            <div className="flex border border-border rounded">
              {res.levels.map((l) => (
                <Hinted key={l.level} id="sgc-level"><button disabled={!l.contrast} onClick={() => setLevel(l.level)} data-testid={`sgc-level-${l.level}`}
                  title={l.contrast ? `${l.groups} groups` : "Every name in scope is in one group at this level — no contrast"}
                  className={`px-1.5 py-0.5 ${lv === l.level ? "bg-primary text-primary-foreground" : l.contrast ? "hover:bg-muted" : "text-muted-foreground dark:text-muted-foreground/40"}`}>{tax.label(l.level)}</button></Hinted>
              ))}
            </div>
            <div className="flex border border-border rounded">
              {(["live", "upcoming"] as SGSection[]).map((s) => <Hinted key={s} id="sgc-section"><button onClick={() => setSection(s)} data-testid={`sgc-section-${s}-btn`} className={`px-1.5 py-0.5 ${section === s ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{s === "live" ? "Live" : "Upcoming"}</button></Hinted>)}
            </div>
            <span className="text-muted-foreground">{res.tests} tests run · calls need ≥ 3 voting names, ≥ 40% of the group and q ≤ 0.10 (FDR); relative calls must not rest on one other group</span>
          </div>
          <div data-scroll-table="" className="overflow-auto max-h-[70vh] mt-1">
            <table className="text-[10px] w-full" data-testid="sgc-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-muted-foreground text-left">
                {gcTh("group")}{gcTh("stream")}{gcTh("direction")}{gcTh("status")}
                {gcTh("favour", "right", gcHeader("favour", gcCtx))}{gcTh("poolShare", "right", gcHeader("poolShare", gcCtx))}{gcTh("names", "right")}{gcTh("counter", "right")}
                {gcTh("period")}{gcTh("range", "left", gcHeader("range", gcCtx))}{gcTh("p", "right")}{gcTh("q", "right")}{gcTh("note")}
              </tr></thead>
              <tbody>
                {table.map((r, i) => (
                  <tr key={i} className={`border-t border-border/40 ${r.status === "thin" || r.status === "none" ? "text-muted-foreground" : ""}`} data-testid={`sgc-row-${r.stream}-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}>
                    <td className="px-1.5 font-semibold">{r.group}</td>
                    <td className="px-1.5" title={STREAM_TITLE[r.stream]}>{streamLabel(r.stream, mv)}</td>
                    <td className={`px-1.5 ${r.direction === "out" ? (gw.outGreen ? "text-emerald-300" : "text-rose-300") : r.direction === "under" ? (gw.outGreen ? "text-rose-300" : "text-emerald-300") : ""}`}>{r.direction === "out" ? gw.out : r.direction === "under" ? gw.under : "flat"}</td>
                    <td className={`px-1.5 ${r.status === "call" ? "font-semibold" : ""}`}>{r.status}</td>
                    <td className="px-1.5 text-right">{pct(r.share)}</td>
                    <td className="px-1.5 text-right">{pct(r.poolShare)}</td>
                    <td className="px-1.5 text-right">{r.names.length}/{r.members}</td>
                    <td className="px-1.5 text-right">{r.stream === "rel" ? r.counters.length : "—"}</td>
                    <td className="px-1.5 whitespace-nowrap">{periodText(r.period)}</td>
                    <td className="px-1.5 whitespace-nowrap">{rangeText(rangeOf(r), bearWiden, bullWiden, mv.unit) || "—"}</td>
                    <td className="px-1.5 text-right">{r.p.toFixed(3)}</td>
                    <td className="px-1.5 text-right">{Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}</td>
                    <td className="px-1.5">{r.thinWhy ?? ""}</td>
                  </tr>
                ))}
                {!table.length && <tr><td className="px-1.5 text-muted-foreground" colSpan={12}>No windows for this level / section.</td></tr>}
              </tbody>
            </table>
          </div>
          {!mv.isPrice && <div className="text-[10px] text-muted-foreground mt-1" data-testid="sgc-metric-note">On {mv.label}: "{gw.out}" = the group's {mv.metric} rises more than the rest of scope's over the period, "{gw.under}" = it falls more.</div>}
          {val ? <ValidateBlock v={val} un={mv.unit} /> : <div className="text-[10px] text-muted-foreground mt-1" data-testid="sgc-honesty">Run Validate to check whether past calls came true (walk-forward, two placebos). Until then read calls as "where the seasonal evidence clusters", not a forecast.</div>}
          {valErr && <div className="text-[10px] text-rose-400" data-testid="sgc-validate-error">{valErr}</div>}
        </div>
      )}
      {open && !res && <div className="px-2 pb-2 text-[10px] text-muted-foreground">Preparing…</div>}
    </div>
  );
}
