// Event Lab › Earnings › Relative Earnings Pair Rank: pairs ranked by how differently the
// two legs reacted to the same earnings season (A beat, B missed), with a month-end
// walk-forward test of "long the better reactor, short the worse".
// Kernel lib/pairEarnings; prints from lib/earningsReaction.loadPrintEvents.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { HintTh, ValidateTable } from "@/components/ValidateTable";
import type { Hint } from "@/lib/hints/types";
import { loadPrintEvents, type SurpriseConfig } from "@/lib/earningsReaction";
import type { EMInputs } from "@/lib/earningsMomentum";
import { PE_DEFAULTS, computePairEarnings, scopePairs, validatePairEarnings, type PEPair } from "@/lib/pairEarnings";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
type Peers = "subindustry" | "industry" | "any";
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`pe-col-${col}`} />;

export function PairEarningsPanel({ scope, pairSet, surprise, surpriseLabel }: {
  /** The scope's names with their groups (used when there's no pair set). */
  scope: Array<{ ticker: string; subindustry?: string; industry?: string }>;
  /** The page's pair set as [A, B]; when non-empty it replaces the scope pairs. */
  pairSet: Array<[string, string]>;
  surprise: SurpriseConfig; surpriseLabel: string;
}) {
  const [open, setOpen] = useState(false);
  useExpandedSync("pair-earnings", open, setOpen);
  const [peers, setPeers] = useState<Peers>("subindustry");
  const [h, setH] = useState(PE_DEFAULTS.h);
  const [years, setYears] = useState(PE_DEFAULTS.years);
  const [maxGapDays, setMaxGapDays] = useState(PE_DEFAULTS.maxGapDays);
  const [onlyBM, setOnlyBM] = useState(false);
  const [res, setRes] = useState<{ key: string; xs: EMInputs[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const cancel = useRef(false);

  const fromSet = pairSet.length > 0;
  const pairs = useMemo<Array<[string, string]>>(() => {
    if (fromSet) return pairSet;
    const g = new Map(scope.map((t) => [t.ticker, String((peers === "subindustry" ? t.subindustry : t.industry) ?? "")]));
    return scopePairs(scope.map((t) => t.ticker), peers === "any" ? undefined : (t) => g.get(t) ?? "");
  }, [fromSet, pairSet, scope, peers]);
  const legs = useMemo(() => [...new Set(pairs.flat())].sort(), [pairs]);
  // Loading depends on the legs and the surprise basis only; the pair math re-runs on the rest.
  const loadKey = `${legs.join(",")}|${JSON.stringify(surprise)}`;
  const loaded = res && res.key === loadKey ? res : null;

  const run = async () => {
    cancel.current = false; setBusy(true); setErr(""); setProgress([0, legs.length]);
    const t0 = performance.now();
    const xs: EMInputs[] = [], missing: string[] = []; const queue = [...legs]; let done = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
        while (queue.length && !cancel.current) {
          const t = queue.shift()!;
          try {
            const lp = await loadPrintEvents(t, { surprise });
            if (lp && lp.events.length) xs.push({
              ticker: t, dates: lp.dates, closes: lp.closes, guidance: [],
              prints: lp.events.map((e) => ({ reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reactionRet: e.reactionRet, surprisePct: e.surprisePct, surpriseBars: e.surpriseBars })),
            }); else missing.push(t);
          } catch { missing.push(t); }
          setProgress([++done, legs.length]);
          await new Promise((r) => setTimeout(r, 0));
        }
      }));
    } catch (e: any) { setErr(e?.message ?? "Run failed"); }
    finally { setBusy(false); }
    if (!cancel.current) setRes({ key: loadKey, xs, missing, ms: performance.now() - t0 });
  };

  const cfg = useMemo(() => ({ ...PE_DEFAULTS, h, years, maxGapDays, surpriseBars: surprise.bars ?? PE_DEFAULTS.surpriseBars }), [h, years, maxGapDays, surprise.bars]);
  const out = useMemo(() => (loaded ? computePairEarnings(loaded.xs, pairs, cfg) : null), [loaded, pairs, cfg]);
  const val = useMemo(() => (out ? validatePairEarnings(out.months, h) : null), [out, h]);
  const shown = useMemo(() => (out ? out.now.filter((p) => !onlyBM || p.tag === "beat/miss") : []), [out, onlyBM]);
  const main = val?.tests.find((x) => x.k === "spread"), ic = val?.tests.find((x) => x.k === "react");
  const verdict = !main || main.t == null ? "Not enough month-ends with both legs freshly printed to judge."
    : main.t >= 2 ? `The better reactor kept beating the worse one: long lead / short lag ${pct(main.mean, 2)} per ${h} bars (t ${f2(main.t)}), relative-reaction IC t ${f2(ic?.t)} — relative post-earnings drift.`
    : main.t <= -2 ? `Relative reactions REVERSED: long lead / short lag ${pct(main.mean, 2)} per ${h} bars (t ${f2(main.t)}) — fade the gap on this scope.`
    : `The reaction gap didn't predict the pair's next ${h} bars (long lead / short lag t ${f2(main.t)}, IC t ${f2(ic?.t)}).`;
  const csv = () => {
    const head = ["rank", "lead", "lag", "lead_print", "lag_print", "lead_reaction_pct", "lag_reaction_pct", "gap_pp", "lead_surprise_pct", "lag_surprise_pct", "tag", "drift_since_pct", "days_since"];
    const lines = shown.map((p, i) => [i + 1, p.lead, p.lag, p.leadPrint, p.lagPrint, p.leadReaction.toFixed(2), p.lagReaction.toFixed(2), p.gap.toFixed(2), p.leadSurprise?.toFixed(2) ?? "", p.lagSurprise?.toFixed(2) ?? "", p.tag, p.drift?.toFixed(2) ?? "", p.barsSince].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "relative_earnings_pair_rank.csv"; a.click();
  };
  const tooMany = legs.length > 150;

  return (
    <div className="border border-border rounded" data-testid="pe-section">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-left hover:bg-muted/40" data-testid="pe-toggle" title="Rank pairs by how differently the two legs reacted to the same earnings season">
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Relative Earnings Pair Rank
        <span className="font-normal text-[10px] text-muted-foreground">— pairs whose legs both just printed, ranked by the reaction gap (A beat, B missed)</span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-2" data-testid="pe-panel">
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            {fromSet ? (
              <span data-testid="pe-source" title="The Screen's pair set (+ Pairs) — clear it to rank pairs across the scope instead">pairs: the page's pair set ({pairs.length})</span>
            ) : (
              <label className="flex items-center gap-1" title="Which pairs of the scope's names to rank — peers react to the same news, so same sub-industry (property type) is the cleanest comparison">pairs
                <select value={peers} onChange={(e) => setPeers(e.target.value as Peers)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="pe-peers">
                  <option value="subindustry">same sub-industry</option><option value="industry">same industry</option><option value="any">any two names</option>
                </select>
                <span data-testid="pe-count">{pairs.length.toLocaleString()} pairs · {legs.length} names</span></label>
            )}
            <label className="flex items-center gap-1" title="The two reaction bars must be within this many calendar days — the same earnings season">season gap ≤
              <select value={maxGapDays} onChange={(e) => setMaxGapDays(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="pe-gap">
                {[14, 30, 45, 60].map((x) => <option key={x} value={x}>{x} days</option>)}
              </select></label>
            <span className="opacity-70">· surprise basis: {surpriseLabel} · the later print must be ≤ {PE_DEFAULTS.maxAgeBars} bars old</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            <label className="flex items-center gap-1" title="Forward horizon Validate tests against">validate horizon
              <select value={h} onChange={(e) => setH(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="pe-h">
                {[5, 10, 21, 42, 63].map((x) => <option key={x} value={x}>{x} bars</option>)}
              </select></label>
            <label className="flex items-center gap-1" title="Years of month-ends Validate covers">years
              <select value={years} onChange={(e) => setYears(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="pe-years">
                {[3, 5, 8, 10].map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            {busy ? (
              <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => { cancel.current = true; }} data-testid="pe-cancel"><Square className="w-3 h-3" /> Cancel</Button>
            ) : (
              <Button size="sm" className="h-6 text-[10px] gap-1" disabled={!pairs.length || tooMany} title={tooMany ? "More than 150 names — narrow the scope or the pair rule" : undefined} onClick={() => void run()} data-testid="pe-run"><Play className="w-3 h-3" /> Rank {pairs.length.toLocaleString()} pairs</Button>
            )}
            {busy && <span className="inline-flex items-center gap-1" data-testid="pe-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]} names</span>}
            {out && loaded && <span data-testid="pe-read">{out.now.length} pairs live as of {out.asOf} · {loaded.xs.length} names with prints{loaded.missing.length ? ` · ${loaded.missing.length} without` : ""} · {(loaded.ms / 1000).toFixed(0)}s</span>}
            {out && (
              <label className="flex items-center gap-1 cursor-pointer" title="Only pairs where the better reactor beat and the worse one missed (surprise sign)">
                <input type="checkbox" checked={onlyBM} onChange={(e) => setOnlyBM(e.target.checked)} data-testid="pe-only-bm" />beat/miss only</label>
            )}
            {out && <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="pe-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>}
          </div>
          {err && <div className="text-[11px] text-rose-400">{err}</div>}
          {res && !loaded && !busy && <div className="text-[11px] text-muted-foreground">Pairs or surprise basis changed — rank again.</div>}
          {out && (
            <>
              <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
                <table className="text-[11px] font-mono w-full" data-testid="pe-table">
                  <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                    {th("rank", "Rank", "Position by reaction gap.")}
                    {th("lead", "Lead", "The leg that reacted better to its latest print.", "left")}
                    {th("lag", "Lag", "The leg that reacted worse.", "left")}
                    {th("gap", "Reaction gap (pp)", "Lead earnings-day move − lag earnings-day move, in percentage points.")}
                    {th("lead-react", "Lead earnings move %", "The lead's reaction: prior close → reaction-bar close on its latest print.")}
                    {th("lag-react", "Lag earnings move %", "The lag's reaction: prior close → reaction-bar close on its latest print.")}
                    {th("lead-surp", "Lead surprise %", `The lead's surprise on the chosen basis (${surpriseLabel}).`)}
                    {th("lag-surp", "Lag surprise %", `The lag's surprise on the chosen basis (${surpriseLabel}).`)}
                    {th("tag", "Beat/miss split", "beat/miss = the lead beat and the lag missed (surprise sign); against = the reverse; blank = no split.", "left")}
                    {th("drift", "Lead ÷ lag since later print %", "The lead ÷ lag log move since the later of the two reaction closes: how the gap has run since.")}
                    {th("days", "Trading days since print", "Trading days since the later reaction bar.")}
                    {th("prints", "Report dates (lead · lag)", "Report date of each leg's latest print.")}<th />
                  </tr></thead>
                  <tbody>
                    {shown.map((p: PEPair, i) => (
                      <tr key={`${p.lead}/${p.lag}`} className="border-t border-border/30 hover:bg-accent/20" data-testid={`pe-row-${p.lead}-${p.lag}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                        <td className="px-1.5 font-bold text-emerald-400">{p.lead}</td><td className="px-1.5 font-bold text-rose-400">{p.lag}</td>
                        <td className="px-1.5 text-right font-semibold">{p.gap.toFixed(1)}</td>
                        <td className={`px-1.5 text-right ${tone(p.leadReaction)}`}>{pct(p.leadReaction)}</td><td className={`px-1.5 text-right ${tone(p.lagReaction)}`}>{pct(p.lagReaction)}</td>
                        <td className={`px-1.5 text-right ${tone(p.leadSurprise)}`}>{pct(p.leadSurprise, 2)}</td><td className={`px-1.5 text-right ${tone(p.lagSurprise)}`}>{pct(p.lagSurprise, 2)}</td>
                        <td className={`px-1.5 ${p.tag === "beat/miss" ? "text-emerald-400" : p.tag === "against" ? "text-amber-400" : "text-muted-foreground"}`}>{p.tag || "—"}</td>
                        <td className={`px-1.5 text-right ${tone(p.drift)}`}>{pct(p.drift)}</td>
                        <td className="px-1.5 text-right text-muted-foreground">{p.barsSince}</td>
                        <td className="px-1.5 text-right text-muted-foreground whitespace-nowrap">{p.leadPrint} · {p.lagPrint}</td>
                        <td className="px-1"><OpenInChartsButton ticker={`${p.lead}/${p.lag}`} source="Event Lab · Relative Earnings" testId={`pe-chart-${i}`} /></td>
                      </tr>
                    ))}
                    {!shown.length && <tr><td colSpan={13} className="py-3 text-center text-muted-foreground" data-testid="pe-empty">No pair has both legs printed within the season gap and the later print ≤ {PE_DEFAULTS.maxAgeBars} bars old{onlyBM ? " with a beat/miss split" : ""}.</td></tr>}
                  </tbody>
                </table>
              </div>
              {val && (
                <div className="border border-border/40 rounded p-2 space-y-1" data-testid="pe-validate">
                  <div className="text-[10px] text-muted-foreground"><span className="font-semibold text-foreground text-[11px]">Validate</span> — at each month-end over {years}y, every pair whose legs had both printed (reaction bars ≤ that date, within {maxGapDays} days of each other, the later ≤ {PE_DEFAULTS.maxAgeBars} bars old; surprise only once its window closed); outcome = the lead's next {h}-bar log return minus the lag's. {val.decisions.toLocaleString()} pair-months · {val.months} month-ends. Pairs share legs, so a month's pairs are not independent — t is on the monthly series (Newey-West).</div>
                  <div className="text-[11px]" data-testid="pe-val-verdict"><b>{verdict}</b></div>
                  <ValidateTable testId="pe-val-table" showPctPos periods="months" tNote="Newey–West on the monthly series"
                    perPeriod={{ label: "Pairs per month", hint: "Average number of pairs behind each month's value." }}
                    rows={val.tests.map((x) => ({
                      testId: `pe-val-${x.k}`, bold: x.k === "spread", test: x.label.replace(/ \(IC\)$/, ""),
                      unit: x.kind === "ic" ? "corr" as const : "log %" as const, unitNote: x.kind === "ic" ? undefined : `per ${h} bars`,
                      mean: x.mean, t: x.t, pctPos: x.hit, perPeriod: x.perMonth, what: x.hint,
                    }))} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
