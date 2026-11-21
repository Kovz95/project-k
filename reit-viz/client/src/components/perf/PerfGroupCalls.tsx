// Group calls panel for the Performance views (docs/perf-group-calls-plan.md): one relative score
// per name (supplied by the view) rolled up by classification level — which groups stand out,
// with the breadth / permutation / FDR / leave-one-out rules of lib/groupScoreCalls — plus a
// walk-forward Validate (lib/perfGroupScores, worker). Seasonal Patterns keeps its own
// window-vote panel (components/seasonal/SeasonalGroupCalls).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Download, FlaskConical, Loader2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getTickers } from "@/lib/dataService";
import { getClassTaxonomy } from "@/lib/classTaxonomy";
import { groupScoreCalls, type GSResult, type GSRow } from "@/lib/groupScoreCalls";
import type { PGOutcome, PGValidateResult } from "@/lib/perfGroupScores";
import { runPerfGroupValidation } from "@/lib/perfGroupRun";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import "@/lib/hints/perfGroupCalls";
import { widenRangeBear, widenRangeBull, type GroupRange } from "@/lib/seasonalGroupRange";
import { ColHead } from "@/components/ColHead";
import { gcHeader, gcHint, type GcKey, type GcCtx } from "@/lib/groupCallsColumns";

// Column headers + hovers from lib/groupCallsColumns (shared with SeasonalGroupCalls).
const GC: GcCtx = { kind: "perf" };
const gcTh = (k: GcKey, align: "left" | "right" = "left", label?: string) => (
  <th className={`px-1.5 align-bottom ${align === "right" ? "text-right" : ""}`}><ColHead col={k} hintId={`pgc-col-${k}`} label={label ?? gcHeader(k, GC)} hint={gcHint(k, GC)} align={align} /></th>
);

/** Bear / bull widening options for the ranges (same as the Seasonal Patterns panel). */
export const PGC_WIDENS = [{ k: 1, label: "Off" }, { k: 1.25, label: "×1.25" }, { k: 1.5, label: "×1.5" }, { k: 1.75, label: "×1.75" }, { k: 2, label: "×2" }, { k: 2.25, label: "×2.25" }] as const;
/** Change unit of the outcomes: "%" (price, % change) or a metric's level unit ("bp", "pp", "" = own units). */
type PgcUnit = "%" | "bp" | "pp" | "";
const fpR = (x: number, un: PgcUnit = "%") => `${x >= 0 ? "+" : ""}${x.toFixed(un === "bp" ? 0 : 1)}${un}`;
function rangeTxt(rg: GroupRange | null | undefined, kb: number, ku: number, un: PgcUnit = "%"): string {
  if (!rg) return "";
  // A level unit widens linearly (the log-space widening is for % changes).
  const lvl = un !== "%";
  const b = widenRangeBear(rg.bear, kb, lvl), u = widenRangeBull(rg.bull, ku, lvl);
  return `bear ${fpR(b, un)}${kb !== 1 && b !== rg.bear ? ` (raw ${fpR(rg.bear, un)})` : ""} · mid ${fpR(rg.mid, un)} · bull ${fpR(u, un)}${ku !== 1 && u !== rg.bull ? ` (raw ${fpR(rg.bull, un)})` : ""} · n ${rg.n}`;
}
const pcR = (x: number, n: number) => `${((x / n) * 100).toFixed(1)}%`;

const fmtOutcome = (st: PGOutcome, un: PgcUnit = "%") => (st.n ? `${st.n} · hit ${st.hit.toFixed(0)}% · ${st.mean >= 0 ? "+" : ""}${st.mean.toFixed(un === "bp" ? 1 : 2)}${un}${st.t != null ? ` (t ${st.t.toFixed(1)})` : ""}` : "—");

function ValidateBlock({ v, what, un = "%" }: { v: PGValidateResult; what: string; un?: PgcUnit }) {
  const c = v.byStatus.call.real, p1 = v.byStatus.call.p1, p2 = v.byStatus.call.p2;
  const verdict = !c.n ? "No past calls to score." :
    c.t != null && c.t >= 2 && c.mean > Math.max(p1.mean || 0, p2.mean || 0) ? "Past calls came true and beat both placebos." :
    c.t != null && c.t >= 2 ? "Past calls made money, but a placebo did about as well: the edge is not specific to the call." :
    "Past calls did not reliably come true (|t| < 2): read the panel as where the evidence clusters, not a forecast.";
  return (
    <div className="mt-2 border-t border-border/50 pt-1 text-[10px]" data-testid="pgc-validate">
      <div className="font-semibold text-[11px]">Walk-forward check <span className="font-normal text-muted-foreground">· {v.checks} checks, {v.first} → {v.last} · each check sees only earlier data · outcome = {what}, signed by the call's direction</span></div>
      <table className="mt-1" data-testid="pgc-validate-table">
        <thead><tr className="text-muted-foreground text-left">{gcTh("vRow")}{gcTh("vReal")}{gcTh("vPlacebo", "left", v.placebos[0])}{gcTh("vPlacebo", "left", v.placebos[1])}</tr></thead>
        <tbody>{(["call", "lean"] as const).map((k) => (
          <tr key={k}><td className="px-1.5 font-semibold">{k === "call" ? "Calls" : "Leans"}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].real, un)}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].p1, un)}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].p2, un)}</td></tr>
        ))}</tbody>
      </table>
      <div className="text-muted-foreground mt-1" data-testid="pgc-validate-verdict">{verdict} t-stats over check dates.</div>
      {v.range && v.range.raw.n > 0 && (
        <div className="text-muted-foreground mt-1" data-testid="pgc-validate-range">
          Ranges (20 / 80 of each group's own past outcomes) vs what happened, {v.range.raw.n} group-checks: raw {pcR(v.range.raw.below, v.range.raw.n)} below · {pcR(v.range.raw.inside, v.range.raw.n)} inside · {pcR(v.range.raw.above, v.range.raw.n)} above (target 20 / 60 / 20)
          {(v.range.kBear !== 1 || v.range.kBull !== 1) && <> · widened (bear ×{v.range.kBear}, bull ×{v.range.kBull}): {pcR(v.range.widened.below, v.range.widened.n)} below · {pcR(v.range.widened.inside, v.range.widened.n)} inside · {pcR(v.range.widened.above, v.range.widened.n)} above</>}
          {v.range.fittedBear != null && <> · fitted bear <b className="text-foreground">×{v.range.fittedBear.toFixed(2)}</b></>}
          {v.range.fittedBull != null && <> · fitted bull <b className="text-foreground">×{v.range.fittedBull.toFixed(2)}</b></>}
        </div>
      )}
      {v.examples.length > 0 && <div className="text-muted-foreground mt-1">Recent calls: {v.examples.slice(-6).map((e) => `${e.date} ${e.group} ${e.direction === "out" ? "▲" : "▼"} ${fpR(e.outcome, un)}`).join(" · ")}</div>}
    </div>
  );
}

/** Direction words + colour of an "out" call (a metric run: e.g. "richen vs rest" in red on P/FFO). */
export interface PgcWords { out: string; under: string; outGreen: boolean }
const PRICE_WORDS: PgcWords = { out: "outperform", under: "underperform", outGreen: true };

function Card({ r, levelLabel, fmt, open, onToggle, range, words = PRICE_WORDS }: { r: GSRow; levelLabel: string; fmt: (x: number) => string; open: boolean; onToggle: () => void; range?: string; words?: PgcWords }) {
  const out = r.direction === "out", lean = r.status === "lean";
  const green = out === words.outGreen;
  return (
    <div onClick={onToggle} data-testid={`pgc-card-${r.direction}-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}
      className={`border rounded px-2 py-1.5 text-[10px] cursor-pointer ${lean ? "border-border opacity-70" : green ? "border-emerald-500/50 bg-emerald-500/[0.06]" : "border-rose-500/50 bg-rose-500/[0.06]"}`}>
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className={`font-semibold text-[11px] ${green ? "text-emerald-300" : "text-rose-300"}`}>{r.group}</span>
        <span className="text-muted-foreground">({levelLabel})</span>
        <span className="font-semibold">{out ? words.out : words.under}</span>
        {lean && <span className="text-amber-400">lean — could be chance</span>}
      </div>
      <div className="text-muted-foreground mt-0.5">mean {fmt(r.mean)} vs pool {fmt(r.poolMean)} · {r.n} of {r.members} names · {Math.round(r.onSide * 100)}% on its side · q {Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}</div>
      {range && <div className="text-muted-foreground mt-0.5" data-testid="pgc-card-range" title="The group's equal-weight excess outcome over this view's horizon in its past instances: 20th / median / 80th percentile (ends widened per the Widen settings)">Range: {range}</div>}
      {open && <div className="mt-1 border-t border-border/50 pt-1" data-testid="pgc-card-detail">{r.names.map((n) => `${n.name} ${fmt(n.score)}`).join(" · ")}</div>}
    </div>
  );
}

export interface PerfGroupCallsProps {
  /** e.g. "in December" — completes "These groups have beaten the rest of scope …". */
  title: string;
  /** One relative score per name (null while loading). */
  scores: Map<string, number> | null;
  busy?: boolean;
  busyText?: string;
  scope: string[];
  fmtScore: (x: number) => string;
  /** What the score is, one line (shown under the header). */
  scoreNote: string;
  /** View-specific controls (e.g. this month / next month). */
  controls?: ReactNode;
  /** Worker message for the walk-forward check (null = not available yet), and the outcome's description. */
  validateMsg?: (Record<string, unknown> & { view: string }) | null;
  outcomeLabel?: string;
  /** Latest validation finding (with its date) for the honesty line. */
  finding?: string;
  /** The group's range from its own past instances (the view's history rule), or null. */
  rangeFor?: (members: string[]) => GroupRange | null;
  /** Default widening for this view (from its walk-forward fit). */
  widenDefaults?: { bear: number; bull: number };
  /** Metric runs (docs/metric-expansion-plan.md §3.5): the outcome unit ("%" = price) and the
   *  direction words / colour of the calls. Omitted = price (outperform / underperform). */
  unit?: PgcUnit;
  words?: PgcWords;
}

export function PerfGroupCalls({ title, scores, busy, busyText, scope, fmtScore, scoreNote, controls, validateMsg, outcomeLabel = "the group's excess return", finding, rangeFor, widenDefaults, unit = "%", words = PRICE_WORDS }: PerfGroupCallsProps) {
  const [kBear, setKBear] = useState<number>(widenDefaults?.bear ?? 1);
  const [kBull, setKBull] = useState<number>(widenDefaults?.bull ?? 1);
  useEffect(() => { if (widenDefaults) { setKBear(widenDefaults.bear); setKBull(widenDefaults.bull); } }, [widenDefaults?.bear, widenDefaults?.bull]);
  const tax = getClassTaxonomy();
  const [open, setOpen] = useState(true);
  useExpandedSync("perf-group-calls", open, setOpen);
  const [level, setLevel] = useState("");
  const [openCard, setOpenCard] = useState<string | null>(null);
  useExpandedSync("perf-group-calls-card", openCard, setOpenCard);
  const { data: tickers } = useQuery({ queryKey: ["pgc-tickers"], queryFn: getTickers, staleTime: 10 * 60_000 });
  const metas = useMemo(() => (tickers ?? []).map((t: any) => ({ ticker: t.ticker, ...Object.fromEntries(tax.keys.map((k) => [k, t[k]])) })), [tickers, tax]);
  const [res, setRes] = useState<GSResult | null>(null);
  useEffect(() => {
    if (!scores || !metas.length || !scope.length) { setRes(null); return; }
    const id = window.setTimeout(() => setRes(groupScoreCalls(scores, metas, scope, { levels: [...tax.keys].reverse() })), 0);
    return () => window.clearTimeout(id);
  }, [scores, metas, scope, tax]);
  const [val, setVal] = useState<PGValidateResult | null>(null);
  const [valBusy, setValBusy] = useState<[number, number] | null>(null);
  const [valErr, setValErr] = useState("");
  const [valCancel, setValCancel] = useState<(() => void) | null>(null);
  useEffect(() => { setVal(null); }, [validateMsg?.view]);
  const startValidate = () => {
    if (!validateMsg || !metas.length) return;
    setValErr(""); setValBusy([0, 1]);
    const job = runPerfGroupValidation({ ...validateMsg, metas, scope, levels: [...tax.keys].reverse(), kBear, kBull }, (d, t) => setValBusy([d, t]));
    setValCancel(() => job.cancel);
    job.promise.then(setVal).catch((e) => setValErr(String(e?.message ?? e))).finally(() => { setValBusy(null); setValCancel(null); });
  };

  const rangeOfRow = useMemo(() => {
    const cache = new Map<string, GroupRange | null>();
    const metaBy = new Map(metas.map((m: any) => [m.ticker, m]));
    return (r: GSRow): GroupRange | null => {
      if (!rangeFor) return null;
      const key = `${r.level}|${r.group}`;
      if (!cache.has(key)) cache.set(key, rangeFor(scope.filter((t) => (metaBy.get(t) as any)?.[r.level] === r.group)));
      return cache.get(key)!;
    };
  }, [rangeFor, metas, scope]);

  const contrast = res?.levels.filter((l) => l.contrast).map((l) => l.level) ?? [];
  const lv = level && contrast.includes(level) ? level : contrast[0] ?? "";
  const cards = (dir: "out" | "under") => {
    if (!res) return [];
    const calls = res.rows.filter((r) => r.direction === dir && r.status === "call");
    const pick = calls.length ? calls : res.rows.filter((r) => r.direction === dir && r.status === "lean");
    const seen = new Set<string>();
    return pick.filter((r) => (seen.has(r.group) ? false : (seen.add(r.group), true))).slice(0, 3);
  };
  const table = res ? res.rows.filter((r) => r.level === lv) : [];
  const exportCsv = () => {
    if (!res) return;
    const head = "level,group,direction,status,mean,pool_mean,scored_names,members,on_side,p,q,note";
    const lines = res.rows.map((r) => [r.level, `"${r.group}"`, r.direction, r.status, r.mean.toFixed(4), r.poolMean.toFixed(4), r.n, r.members, r.onSide.toFixed(2), r.p.toFixed(4), Number.isFinite(r.q) ? r.q.toFixed(4) : "", `"${r.thinWhy ?? ""}"`].join(","));
    downloadCsv([`# performance group calls · ${title}`, head, ...lines].join("\n"), "performance_group_calls.csv");
  };
  const outs = cards("out"), unders = cards("under");

  return (
    <div className="border border-border rounded mx-3 my-2 bg-card/30" data-testid="pgc-panel">
      <div className="flex items-center gap-2 px-2 py-1 flex-wrap text-[10px]">
        <Hinted id="pgc-toggle"><button onClick={() => setOpen((v) => !v)} className="font-semibold text-[11px] inline-flex items-center gap-1" data-testid="pgc-toggle">{open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}Group calls {title}</button></Hinted>
        <HintExplainer id="pgc-explain" />
        <span className="text-muted-foreground" data-testid="pgc-mode">{tax.isBics ? "BICS" : "FactSet"} levels</span>
        {controls}
        {busy && <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="pgc-busy"><Loader2 className="w-3 h-3 animate-spin" />{busyText ?? "Loading…"}</span>}
        {rangeFor && <>
          <span className="text-muted-foreground">Widen bear:</span>
          <div className="flex border border-border rounded">
            {PGC_WIDENS.map((o) => <Hinted key={o.k} id="pgc-bear-widen"><button onClick={() => setKBear(o.k)} data-testid={`pgc-bear-widen-${o.k}`} data-active={kBear === o.k ? "true" : undefined} className={`px-1.5 py-0.5 ${kBear === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button></Hinted>)}
          </div>
          <span className="text-muted-foreground">bull:</span>
          <div className="flex border border-border rounded">
            {PGC_WIDENS.map((o) => <Hinted key={o.k} id="pgc-bull-widen"><button onClick={() => setKBull(o.k)} data-testid={`pgc-bull-widen-${o.k}`} data-active={kBull === o.k ? "true" : undefined} className={`px-1.5 py-0.5 ${kBull === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button></Hinted>)}
          </div>
        </>}
        <div className="flex-1" />
        {valBusy ? (
          <Hinted id="pgc-validate-cancel"><button onClick={() => { valCancel?.(); setValBusy(null); }} data-testid="pgc-validate-cancel" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-rose-500/50 rounded text-rose-300"><X className="w-3 h-3" />Stop ({valBusy[0]}/{valBusy[1]})</button></Hinted>
        ) : (
          <Hinted id="pgc-validate-run"><button onClick={startValidate} disabled={!validateMsg || !metas.length} data-testid="pgc-validate-run" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><FlaskConical className="w-3 h-3" />Validate</button></Hinted>
        )}
        <Hinted id="pgc-export"><button onClick={exportCsv} disabled={!res} data-testid="pgc-export" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><Download className="w-3 h-3" />CSV</button></Hinted>
      </div>
      {open && (
        <div className="px-2 pb-2">
          <div className="text-[10px] text-muted-foreground mb-1" data-testid="pgc-note">{scoreNote}{res ? ` · ${res.scored} names scored, ${res.tests} tests` : ""}</div>
          {res && (!outs.length && !unders.length ? (
            <div className="text-[10px] text-muted-foreground" data-testid="pgc-none">No group stands out {title}.</div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 max-w-[1100px]">
              <div className="space-y-1.5">{outs.map((r) => { const k = `${r.level}|${r.group}`; return <Card key={k} r={r} levelLabel={tax.label(r.level)} fmt={fmtScore} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} range={rangeTxt(rangeOfRow(r), kBear, kBull, unit) || undefined} words={words} />; })}</div>
              <div className="space-y-1.5">{unders.map((r) => { const k = `${r.level}|${r.group}`; return <Card key={k} r={r} levelLabel={tax.label(r.level)} fmt={fmtScore} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} range={rangeTxt(rangeOfRow(r), kBear, kBull, unit) || undefined} words={words} />; })}</div>
            </div>
          ))}
          {res && (
            <>
              <div className="mt-2 flex items-center gap-2 text-[10px] flex-wrap">
                <span className="font-semibold text-[11px]">Every group at</span>
                <div className="flex border border-border rounded">
                  {res.levels.map((l) => (
                    <Hinted key={l.level} id="pgc-level"><button disabled={!l.contrast} onClick={() => setLevel(l.level)} data-testid={`pgc-level-${l.level}`}
                      title={l.contrast ? `${l.groups} groups` : "Every scored name is in one group at this level — no contrast"}
                      className={`px-1.5 py-0.5 ${lv === l.level ? "bg-primary text-primary-foreground" : l.contrast ? "hover:bg-muted" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{tax.label(l.level)}</button></Hinted>
                  ))}
                </div>
                <span className="text-muted-foreground">calls need ≥ 3 scored names, ≥ 60% on their side, q ≤ 0.10 (FDR), and must not rest on one name or one other group</span>
              </div>
              <div data-scroll-table="" className="overflow-auto max-h-[70vh] mt-1">
                <table className="text-[10px] w-full" data-testid="pgc-table">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-muted-foreground text-left">
                    {gcTh("group")}{gcTh("direction")}{gcTh("status")}{gcTh("mean", "right")}{gcTh("poolMean", "right")}
                    {gcTh("names", "right")}{gcTh("onSide", "right")}{rangeFor && gcTh("range", "left", gcHeader("range", { kind: "perf", unit }))}{gcTh("p", "right")}{gcTh("q", "right")}{gcTh("note")}
                  </tr></thead>
                  <tbody>{table.map((r, i) => (
                    <tr key={i} className={`border-t border-border/40 ${r.status === "thin" || r.status === "none" ? "text-muted-foreground" : ""}`} data-testid={`pgc-row-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}>
                      <td className="px-1.5 font-semibold">{r.group}</td>
                      <td className={`px-1.5 ${r.direction === "out" ? (words.outGreen ? "text-emerald-300" : "text-rose-300") : r.direction === "under" ? (words.outGreen ? "text-rose-300" : "text-emerald-300") : ""}`}>{r.direction === "out" ? words.out : r.direction === "under" ? words.under : "flat"}</td>
                      <td className={`px-1.5 ${r.status === "call" ? "font-semibold" : ""}`}>{r.status}</td>
                      <td className="px-1.5 text-right">{fmtScore(r.mean)}</td><td className="px-1.5 text-right">{fmtScore(r.poolMean)}</td>
                      <td className="px-1.5 text-right">{r.n}/{r.members}</td><td className="px-1.5 text-right">{Math.round(r.onSide * 100)}%</td>{rangeFor && <td className="px-1.5 whitespace-nowrap">{rangeTxt(rangeOfRow(r), kBear, kBull, unit) || "—"}</td>}
                      <td className="px-1.5 text-right">{r.p.toFixed(3)}</td><td className="px-1.5 text-right">{Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}</td>
                      <td className="px-1.5">{r.thinWhy ?? ""}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          {val ? <ValidateBlock v={val} what={outcomeLabel} un={unit} /> : <div className="text-[10px] text-muted-foreground mt-1" data-testid="pgc-honesty">{finding ?? "Run Validate to check whether past calls came true (walk-forward, two placebos)."}</div>}
          {valErr && <div className="text-[10px] text-rose-400" data-testid="pgc-validate-error">{valErr}</div>}
        </div>
      )}
    </div>
  );
}
