// Analogs › Rank the group. The page's conditions, matched around each name's
// OWN readings today, on every name in a group; names ranked by what followed
// their own past matches. Kernel: lib/analogRank (runAnalogs per name), worker:
// workers/analogs.worker.ts ("rank" / "rankValidate").
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, LayoutGrid as WallIcon, ListOrdered, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { Hinted } from "@/components/Hinted";
import { HintTh, RankCorrTable } from "@/components/ValidateTable";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DirectionBadge, DirectionPairBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";
import { useGroupScope } from "@/lib/useGroupScope";
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { createSweepPool, untilAborted } from "@/lib/sweepPool";
import { THIN_N, type AnalogCondition } from "@/lib/analogEngine";
import { MEASURE_BY_ID, measureName } from "@/lib/analogMeasures";
import { rankableConditions, scoreOf, RANK_BY, type AnalogRankRow, type AnalogRankValidateResult, type RankBy, type RankName } from "@/lib/analogRank";
import { loadRankLegs, loadRankNames } from "@/lib/analogRankLoad";
import { MAX_PAIR_RUN, MAX_PAIR_VALIDATE } from "@/lib/analogRankBuild";
import { PAIR_SET_MODES, legSpecs, normalizePairSet, pairSetLabel, pairSetOf, splitPair, type PairSetMode } from "@/lib/analogPairSet";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { createWallFromTickers } from "@/lib/walls";
import { stashWeeklyRanksImport } from "@/lib/pairRankHandoff";
import type { TickerMeta } from "@/lib/fetchWorkbookTickers";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const fmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`analogs-rank-col-${col}`} />;


const pairDirectionHint = (): Hint => { const h = directionHint(); return { ...h, read: `${h.read ?? ""} Pair rows: each leg's own chart, first (long) leg / second (short) leg; hover a leg for its checks.` }; };

function runTask<T>(task: object, onProgress: (p: { done: number; total: number }) => void, signal: AbortSignal): Promise<T> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }), 1);
  return untilAborted(pool.run<T>(task, async () => { throw new Error("Workers are unavailable here."); }, onProgress) as Promise<T>, signal).finally(() => pool.terminate());
}

export function AnalogRank({
  ticker, tickers, conditions, freq, asOf, horizons, hPick, savedScope, onScopeChange, onStudy, pairB, pairMode, onPairMode,
}: {
  ticker: string;
  tickers: TickerMeta[];
  conditions: AnalogCondition[];
  freq: string;
  asOf: string;
  horizons: { bars: number; label: string }[];
  hPick: number;
  savedScope?: any;
  onScopeChange: (s: any) => void;
  /** Open the full study for a name (or, on a pair, for that pair). */
  onStudy: (ticker: string, pairB?: string) => void;
  /** The page's second leg: rank pairs instead of names. */
  pairB?: string;
  pairMode?: PairSetMode;
  onPairMode?: (m: PairSetMode) => void;
}) {
  const group = useGroupScope(tickers as ScopeRow[], "analogs-rank");
  const restored = useRef(false);
  useEffect(() => {
    if (!restored.current) { restored.current = true; if (savedScope) group.hydrate(savedScope); return; }
    onScopeChange(group.serialize());
  }, [group.serialize]); // eslint-disable-line react-hooks/exhaustive-deps

  const conds = useMemo(() => rankableConditions(conditions), [conditions]);
  const left = conditions.length - conds.length;
  const names = group.members;
  const filtered = Object.values(group.filters).some((s) => s && s.size > 0) || group.manual.size > 0;
  const anchor = useMemo(() => tickers.find((t) => t.ticker === ticker), [tickers, ticker]);
  const ids = useMemo(() => names.map((m) => ({ id: m.inWorkbook ? String(m.ticker) : scopeLabel(m), label: scopeLabel(m), inWorkbook: !!m.inWorkbook })), [names]);
  // On a pair: the pairs to rank (lib/analogPairSet), each leg loaded once.
  const pairLeg = (pairB ?? "").trim().toUpperCase();
  const mode = normalizePairSet(pairMode);
  const pairs = useMemo(() => (pairLeg ? pairSetOf(mode, ticker, pairLeg, ids.map((x) => x.label), false) : []), [pairLeg, mode, ticker, ids]);
  const workbook = useMemo(() => new Set(tickers.map((t) => String(t.ticker).toUpperCase())), [tickers]);
  const units = pairLeg ? pairs.length : names.length;
  const unitWord = pairLeg ? "pairs" : "names";
  const key = JSON.stringify([conds.map((c) => [c.measure, c.params, c.mode, c.width, c.lo, c.hi, c.direction]), freq, asOf, pairLeg ? pairs.map((p) => p.label) : ids.map((x) => x.id)]);

  const [by, setBy] = useState<RankBy>("vsNormal");
  const [minN, setMinN] = useState(THIN_N);
  usePublishRankSettings("analogs", { by, minN }, "Analogs › Rank the group");
  const [res, setRes] = useState<{ rows: AnalogRankRow[]; short: string[] } | null>(null);
  const [ranKey, setRanKey] = useState("");
  const [running, setRunning] = useState<"rank" | "validate" | null>(null);
  const [loading, setLoading] = useState(false);
  /** Loaded prices (names, or a pair set's leg prices), reused by Validate while the scope / frequency / as-of are unchanged. */
  const loadedRef = useRef<{ key: string; payload: Record<string, unknown> } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [val, setVal] = useState<AnalogRankValidateResult | null>(null);
  const [valKey, setValKey] = useState("");
  const [years, setYears] = useState(5);
  const abortRef = useRef<AbortController | null>(null);

  const go = useCallback(async (kind: "rank" | "validate") => {
    const ctl = new AbortController(); abortRef.current = ctl;
    setRunning(kind); setError(""); setProgress(null);
    try {
      const dataKey = JSON.stringify([pairLeg ? pairs.map((p) => p.label) : ids.map((x) => x.id), freq, asOf]);
      if (loadedRef.current?.key !== dataKey) {
        setLoading(true);
        const f = freq as "daily" | "weekly" | "monthly", onP = (done: number, total: number) => setProgress({ done, total }), stop = () => ctl.signal.aborted;
        // Pairs: each leg's prices once; the worker builds the ratios one at a time (lib/analogRankBuild).
        const payload: Record<string, unknown> = pairLeg
          ? await loadRankLegs(legSpecs(pairs, ids, workbook), onP, stop).then(({ raw }) => ({ pairs, raw, freq: f, asOf, missing: [] }))
          : await loadRankNames(ids, f, asOf, onP, stop);
        setLoading(false);
        if (ctl.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        loadedRef.current = { key: dataKey, payload };
      }
      setProgress(null);
      const base = { ...loadedRef.current.payload, conditions: conds };
      if (kind === "rank") {
        const out = await runTask<{ rows: AnalogRankRow[]; short: string[] }>({ type: "rank", ...base, horizons: horizons.map((h) => h.bars), gap: 3 }, setProgress, ctl.signal);
        setRes(out); setRanKey(key);
      } else {
        const h = horizons[hPick]?.bars ?? 21;
        const out = await runTask<AnalogRankValidateResult>({ type: "rankValidate", ...base, cfg: { h, years, every: 1, by, minN } }, setProgress, ctl.signal);
        setVal(out); setValKey(`${key}|${h}|${years}|${by}|${minN}`);
      }
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(`This run couldn't finish: ${e?.message ?? "unknown error"}. Narrow the group.`);
    } finally { setRunning(null); setLoading(false); abortRef.current = null; }
  }, [ids, conds, freq, asOf, horizons, hPick, years, by, minN, key, pairLeg, pairs, workbook]);

  const current = res && ranKey === key ? res : null;
  const hLabel = horizons[hPick]?.label ?? "";
  const ranked = useMemo(() => {
    if (!current) return [];
    const withScore = current.rows.map((r) => ({ r, s: scoreOf(r, hPick, by, minN) }));
    return withScore.sort((a, b) => (b.s ?? -Infinity) - (a.s ?? -Infinity) || (b.r.horizons[hPick]?.n ?? 0) - (a.r.horizons[hPick]?.n ?? 0));
  }, [current, hPick, by, minN]);
  const scored = ranked.filter((x) => x.s !== null);
  // Chart says: each name's (or each pair leg's) own-chart up/down — absolute, the rank is relative. lib/useAbsDirection.
  const dirSyms = useMemo(() => (current ? current.rows.flatMap((r) => { const pr = pairLeg ? splitPair(r.label) : null; return pr ?? [r.label, r.id]; }) : []), [current, pairLeg]);
  const { get: dirOf } = useAbsDirection(dirSyms);
  const dirName = (r: AnalogRankRow) => dirOf(r.label) ?? dirOf(r.id);
  const condNames = conds.map((c) => { const m = MEASURE_BY_ID.get(c.measure); return m ? measureName(m, c.params) : c.measure; });
  const label = `Analogs · ${condNames.join(" + ")} · ${hLabel}`;

  const toWeekly = () => { const order = scored.map((x) => x.r.label); stashWeeklyRanksImport({ name: label, legs: order, order, pins: [], note: `Analogs › Rank the group (${RANK_BY.find((b) => b.v === by)?.label}, ≥ ${minN} matches)` }); };
  const toWall = () => { createWallFromTickers(`${label} · top`, scored.slice(0, 12).map((x) => x.r.label)); window.location.hash = "#/walls"; };
  const csv = () => {
    const head = ["rank", pairLeg ? "pair" : "ticker", ...condNames.map((n) => `today_${n}`), "matches", "n", "median_pct", "mean_pct", "normal_pct", "edge_vs_normal_pct", "hit_pct", "t", "chart_says"];
    const lines = ranked.map((x, i) => { const h = x.r.horizons[hPick]; return [x.s === null ? "" : i + 1, x.r.label, ...x.r.readings.map((v) => (v == null ? "" : v)), x.r.episodes, h?.n ?? "", h?.median ?? "", h?.mean ?? "", h?.normal ?? "", h?.vsNormal ?? "", h?.hit ?? "", h?.t ?? "", `"${(() => { const pr = pairLeg ? splitPair(x.r.label) : null; return pr ? `${directionCsv(dirOf(pr[0]))} / ${directionCsv(dirOf(pr[1]))}` : directionCsv(dirName(x.r)); })()}"`].join(","); });
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `analogs_rank_${hLabel}.csv`; a.click();
  };

  const valCurrent = val && valKey === `${key}|${horizons[hPick]?.bars ?? 21}|${years}|${by}|${minN}` ? val : null;
  const vr = valCurrent?.real.summaries[0], vd = valCurrent?.drift.summaries[0];
  const verdict = !vr || vr.icT == null ? "Not enough rebalance dates to judge."
    : Math.abs(vr.icT) >= 2 && (vd?.icT == null || Math.abs(vr.icT) > Math.abs(vd.icT)) ? `The analog ranking held up: IC t ${vr.icT.toFixed(2)} at ${hLabel}, ahead of the drift control (t ${fmt(vd?.icT)}).`
    : Math.abs(vr.icT) >= 2 ? `IC t ${vr.icT.toFixed(2)}, but ranking by plain drift did as well (t ${fmt(vd?.icT)}): the analogs add little beyond momentum.`
    : `No usable edge: IC t ${vr.icT.toFixed(2)} at ${hLabel} (|t| < 2). These analogs don't rank this group on this test.`;

  return (
    <div className="border border-border/30 rounded p-2 bg-card/20 space-y-2" data-testid="analogs-rank">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Rank the group</div>
        <div className="text-[10px] text-muted-foreground">The same conditions on every {pairLeg ? "pair" : "name"}, each matched around <b>its own</b> readings today; {unitWord} ranked by what followed their own past matches.</div>
      </div>
      <GroupScopeControl scope={group} pairs={false} saveBasket={false} />
      {pairLeg && (
        <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground" data-testid="analogs-rank-pairs-wrap">
          <Hinted id="analogs-rank-pairs"><label className="flex items-center gap-1">rank
            <select value={mode} onChange={(e) => onPairMode?.(e.target.value as PairSetMode)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="analogs-rank-pairs">
              {PAIR_SET_MODES.map((m) => <option key={m} value={m}>{pairSetLabel(m, ticker, pairLeg)}</option>)}
            </select></label></Hinted>
          <span>{pairs.length.toLocaleString()} pairs from the group{mode === "all" ? " (one way up each: the bottom of the list is the other way up's top)" : ""}.</span>
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        {anchor?.subindustry && <Hinted id="analogs-rank-own"><Button variant="outline" size="sm" className="h-6 text-[10px]" onClick={() => group.setLevel("subindustry", new Set([anchor.subindustry as string]))} data-testid="analogs-rank-own">Use {ticker}'s group: {anchor.subindustry}</Button></Hinted>}
        <Hinted id="analogs-rank-by"><label className="flex items-center gap-1 text-[10px] text-muted-foreground">rank by
          <select value={by} onChange={(e) => setBy(e.target.value as RankBy)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="analogs-rank-by">
            {RANK_BY.map((b) => <option key={b.v} value={b.v} title={b.hint}>{b.label}</option>)}
          </select> at {hLabel}</label></Hinted>
        <Hinted id="analogs-rank-min"><label className="flex items-center gap-1 text-[10px] text-muted-foreground">min matches
          <Input type="number" min={1} value={minN} onChange={(e) => setMinN(Math.max(1, Math.round(+e.target.value || THIN_N)))} className="h-6 w-14 shrink-0 px-1.5 text-[11px]" data-testid="analogs-rank-min" /></label></Hinted>
        {running ? (
          <Hinted id="analogs-rank-cancel"><Button variant="outline" size="sm" className="h-6 text-[10px] gap-1" onClick={() => abortRef.current?.abort()} data-testid="analogs-rank-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="analogs-rank-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!filtered || units < 3 || !conds.length || (!!pairLeg && units > MAX_PAIR_RUN)} onClick={() => go("rank")} data-testid="analogs-rank-run"><Play className="w-3 h-3" /> Rank {units.toLocaleString()} {unitWord}</Button></Hinted>
        )}
        {!filtered && <span className="text-[10px] text-muted-foreground">Pick a group first.</span>}
        {filtered && !!pairLeg && units > MAX_PAIR_RUN && <span className="text-[10px] text-yellow-400" data-testid="analogs-rank-too-many">{units.toLocaleString()} pairs is more than one run takes ({MAX_PAIR_RUN.toLocaleString()}). Narrow the group or pick a one-leg pair set.</span>}
        {left > 0 && <span className="text-[10px] text-yellow-400" data-testid="analogs-rank-left-out">{left} macro / workbook condition{left === 1 ? " isn't" : "s aren't"} used here: each name would need its own feed.</span>}
        {running && <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1" data-testid="analogs-rank-running"><Loader2 className="w-3 h-3 animate-spin" />{loading ? `loading prices ${progress ? `${progress.done} of ${progress.total}` : "…"}` : running === "validate" ? (progress ? `walking forward: ${progress.done} of ${progress.total} month-ends` : "starting…") : progress ? `${progress.done} of ${progress.total} ${unitWord}` : "starting…"}</span>}
        {current && (
          <div className="ml-auto flex items-center gap-1">
            {!pairLeg && <Hinted id="analogs-rank-weekly"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" disabled={!scored.length} onClick={toWeekly} data-testid="analogs-rank-weekly"><ListOrdered className="w-3 h-3 mr-1" />Weekly Ranks</Button></Hinted>}
            {!pairLeg && <Hinted id="analogs-rank-wall"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" disabled={!scored.length} onClick={toWall} data-testid="analogs-rank-wall"><WallIcon className="w-3 h-3 mr-1" />Wall</Button></Hinted>}
            <Hinted id="analogs-rank-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={csv} data-testid="analogs-rank-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
          </div>
        )}
      </div>
      {error && <div className="text-[11px] text-rose-400" data-testid="analogs-rank-error">{error}</div>}
      {res && !current && !running && <div className="text-[11px] text-muted-foreground">Settings changed. Rank again for new results.</div>}

      {current && (
        <div className="space-y-1" data-testid="analogs-rank-results">
          <div className="text-[11px] text-muted-foreground" data-testid="analogs-rank-read">
            {scored.length} of {current.rows.length} {unitWord} have ≥ {minN} past matches at {hLabel}. The top of the list had the best follow-through after looking like it does today{current.short.length ? ` · ${current.short.length} skipped (too little history): ${current.short.slice(0, 6).join(", ")}${current.short.length > 6 ? "…" : ""}` : ""}.
          </div>
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="text-[11px] w-full" data-testid="analogs-rank-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground"><tr>
                {th("rank", "Rank", { does: "Position by the rank-by stat.", read: "— = not scored (fewer usable matches than the minimum)." })}
                {th("ticker", pairLeg ? "Pair" : "Ticker", pairLeg ? "The pair (first ÷ second); click to open its full analog study above." : "The name; click to open its full analog study above.", "left")}
                {condNames.map((n, i) => <Fragment key={i}>{th(`cond-${i}`, `${n} today`, "Today's reading of this condition — past matches are found around it per the condition's settings.")}</Fragment>)}
                {th("matches", "Matches (all)", GH.sampleSize("matching episodes in this name's history"))}
                {th("n", `Usable matches ${hLabel}`, { does: `Finished, non-overlapping episodes at ${hLabel} — the sample behind the return columns.`, read: "Smaller than Matches (all): recent and overlapping matches drop out." })}
                {th("median", `Median fwd ${hLabel} %`, `Median ${hLabel} forward return after this name's past matches.`)}
                {th("mean", `Avg fwd ${hLabel} %`, `Mean ${hLabel} forward return after this name's past matches.`)}
                {th("normal", `Avg any day ${hLabel} %`, `The name's every-day mean ${hLabel} return over the same history: the baseline.`)}
                {th("edge", "After match − normal (pp)", GH.vsNormal("any day", hLabel))}
                {th("hit", `% up after match ${hLabel}`, GH.pctUp(hLabel))}
                {th("t", G.tStat, GH.tStat("post-match returns"))}
                {th("chart-says", DIRECTION_HEADER, pairLeg ? pairDirectionHint() : directionHint(), "left")}<th />
              </tr></thead>
              <tbody>
                {ranked.map((x, i) => {
                  const h = x.r.horizons[hPick];
                  return (
                    <Fragment key={x.r.id}>
                      <tr className={`border-t border-border/30 hover:bg-accent/30 ${x.s === null ? "opacity-50" : ""}`} data-testid={`analogs-rank-row-${x.r.label}`}>
                        <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{x.s === null ? "—" : i + 1}</td>
                        <td className="px-1.5 font-mono font-medium">
                          <button className="hover:underline" onClick={() => { const pr = pairLeg ? splitPair(x.r.label) : null; if (pr) onStudy(pr[0], pr[1]); else onStudy(x.r.label); }} title={`Open ${x.r.label}'s full analog study above`} data-testid={`analogs-rank-study-${x.r.label}`}>{x.r.label}</button>
                        </td>
                        {x.r.readings.map((v, k) => <td key={k} className="text-right px-1.5 font-mono text-muted-foreground">{fmt(v, 1)}</td>)}
                        <td className="text-right px-1.5 font-mono">{x.r.episodes}</td>
                        <td className="text-right px-1.5 font-mono">{h?.n ?? "—"}</td>
                        <td className={`text-right px-1.5 font-mono ${tone(h?.median)}`}>{pct(h?.median)}</td>
                        <td className={`text-right px-1.5 font-mono ${tone(h?.mean)}`}>{pct(h?.mean)}</td>
                        <td className="text-right px-1.5 font-mono text-muted-foreground">{pct(h?.normal)}</td>
                        <td className={`text-right px-1.5 font-mono font-semibold ${tone(h?.vsNormal)}`}>{pct(h?.vsNormal)}</td>
                        <td className="text-right px-1.5 font-mono">{h?.hit == null ? "—" : `${h.hit.toFixed(0)}%`}</td>
                        <td className={`text-right px-1.5 font-mono ${h?.t != null && Math.abs(h.t) >= 2 ? "font-semibold" : ""}`}>{fmt(h?.t)}</td>
                        <td className="px-1.5">{(() => {
                          const pr = pairLeg ? splitPair(x.r.label) : null;
                          return pr ? <DirectionPairBadge a={pr[0]} b={pr[1]} ca={dirOf(pr[0])} cb={dirOf(pr[1])} testId={`analogs-rank-chart-says-${x.r.label}`} />
                            : <DirectionBadge cell={dirName(x.r)} testId={`analogs-rank-chart-says-${x.r.label}`} />;
                        })()}</td>
                        <td className="px-1">{(() => { const pr = pairLeg ? splitPair(x.r.label) : null; return <OpenInChartsButton ticker={pr ? pr[0] : x.r.label} pairB={pr?.[1]} source="Analogs · Rank" testId={`analogs-rank-chart-${x.r.label}`} />; })()}</td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-border/40 pt-1.5 space-y-1" data-testid="analogs-rank-validate">
            <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
              <span className="font-semibold text-foreground text-[11px]">Validate</span>
              <span>rebuild this ranking at each past month-end from the prices up to that date, then test it against the next {hLabel}; next to a drift control (ranking by each name's ordinary-day return)</span>
              <Hinted id="analogs-rank-val-years"><label className="flex items-center gap-1">years<Input type="number" min={2} max={15} value={years} onChange={(e) => setYears(Math.max(2, Math.min(15, Math.round(+e.target.value || 5))))} className="h-6 w-12 text-[11px]" data-testid="analogs-rank-val-years" /></label></Hinted>
              <Hinted id="analogs-rank-val-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!!running || !scored.length || (!!pairLeg && units > MAX_PAIR_VALIDATE)} onClick={() => go("validate")} data-testid="analogs-rank-val-run"><Play className="w-3 h-3" /> Run</Button></Hinted>
              {!!pairLeg && units > MAX_PAIR_VALIDATE && <span className="text-yellow-400" data-testid="analogs-rank-val-too-many">Validate takes up to {MAX_PAIR_VALIDATE} pairs; this set has {units.toLocaleString()}.</span>}
            </div>
            {valCurrent && (
              <div className="space-y-1" data-testid="analogs-rank-val-result">
                <div className="text-[11px]" data-testid="analogs-rank-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">{valCurrent.names} {unitWord} · {valCurrent.real.rows.length} month-ends · {(valCurrent.ms / 1000).toFixed(0)}s</span></div>
                <RankCorrTable testId="analogs-rank-val-table" rowHeader={{ label: "Ranking", hint: "The analog ranking, and a drift (momentum) control ranked the same way." }}
                  horizons={[hLabel]} horizonInHeader stats={["ic", "icT", "icPos", "spread"]} bucket="fifth" periods="months" noteLabel="What it is"
                  rows={([["real", "Analog score", valCurrent.real, `${RANK_BY.find((b) => b.v === by)?.label}, ≥ ${minN} matches, rebuilt each month-end`], ["drift", "Drift control", valCurrent.drift, "each name's ordinary-day mean return up to the date (momentum)"]] as const).map(([k, l, r, note]) => {
                    const s = r.summaries[0];
                    return {
                      testId: `analogs-rank-val-${k}`, label: l, note,
                      cells: [{ ic: s?.icMean, icT: s?.icT, icPos: s?.icHit == null ? null : s.icHit * 100, spread: s?.lsMean == null ? null : s.lsMean * 100 }],
                    };
                  })} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
