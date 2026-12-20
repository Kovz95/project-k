// Analogs › Across peers. The anchor stock's bands, tested on every name in a
// group. Group scope picks the names; lib/analogPool does the statistics.
import type { ChangeUnitLabel } from "@shared/metricChange";
import { fmtOutcome, outUnit, diffUnit, type AnalogOutcome } from "@/lib/analogOutcome";
import { getMetricSeriesForTickers } from "@/lib/dataService";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { Hinted } from "@/components/Hinted";
import { HintTh } from "@/components/ValidateTable";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { useGroupScope } from "@/lib/useGroupScope";
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { createSweepPool, untilAborted } from "@/lib/sweepPool";
import { THIN_N, type AnalogCondition, type Reading } from "@/lib/analogEngine";
import { bandsFrom, type PoolResult } from "@/lib/analogPool";
import { AnalogPeerRegimeTable, loadRegime, type RegimeConfig } from "@/components/AnalogRegime";
import type { TickerMeta } from "@/lib/fetchWorkbookTickers";
import { loadRankLegs } from "@/lib/analogRankLoad";
import { MAX_PAIR_RUN } from "@/lib/analogRankBuild";
import { PAIR_SET_MODES, legSpecs, normalizePairSet, pairSetLabel, pairSetOf, splitPair, type PairSetMode } from "@/lib/analogPairSet";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
/** Plain-English header with a hover definition (docs/plain-english-headers-plan.md §E14). */
const pth = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} className="py-1" hintId={`analogs-peers-col-${col}`} />;

function peerRead(r: PoolResult["rows"][number], label: string, u: ChangeUnitLabel = "%", word = "name"): string {
  const pct = (v: number | null | undefined) => fmtOutcome(v, u);
  if (!r.n) return `No finished episodes at ${label}.`;
  const start = `${r.n} episodes across ${r.names} ${word}s and ${r.months} months: ${pct(r.vsNormal)} vs each ${word}'s normal over ${label}.`;
  if (r.months < THIN_N) return `${start} Too few separate months to lean on.`;
  if (r.q != null && r.q < 0.1) return `${start} Unlikely to be luck, even with these names moving together.`;
  if (r.luck != null && r.luck < 0.05) return `${start} Better than chance alone, but not after allowing for each horizon tested.`;
  return `${start} Shifted dates did about as well, so this isn't evidence of an edge.`;
}

export function AnalogPeers({
  ticker, tickers, conditions, readings, extra, freq, asOf, horizons, hPick, savedScope, onScopeChange, regime, regimeName, barTimes, outcome, pairB, pairMode, onPairMode,
}: {
  ticker: string;
  tickers: TickerMeta[];
  conditions: AnalogCondition[];
  readings: Reading[];
  extra?: Record<string, { time: string; value: number }[]>;
  freq: string;
  asOf: string;
  horizons: { bars: number; label: string }[];
  hPick: number;
  savedScope?: any;
  onScopeChange: (s: any) => void;
  regime: RegimeConfig;
  regimeName: string;
  /** The anchor stock's bar dates; regime dates come from these. */
  barTimes: string[];
  /** Forward stats on a metric's change (P10): peers without that metric are left out. */
  outcome?: AnalogOutcome | null;
  /** The page's second leg: the peers are other pairs (lib/analogPairSet). */
  pairB?: string;
  pairMode?: PairSetMode;
  onPairMode?: (m: PairSetMode) => void;
}) {
  const pct = (v: number | null | undefined, d = 1) => fmtOutcome(v, outcome?.unit, d);
  const U = outUnit(outcome?.unit), D = diffUnit(outcome?.unit);
  const group = useGroupScope(tickers as ScopeRow[], "analogs-peers");
  const [result, setResult] = useState<PoolResult | null>(null);
  const [ranKey, setRanKey] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [regimeMissing, setRegimeMissing] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const restored = useRef(false);

  useEffect(() => {
    if (!restored.current) { restored.current = true; if (savedScope) group.hydrate(savedScope); return; }
    onScopeChange(group.serialize());
  }, [group.serialize]); // eslint-disable-line react-hooks/exhaustive-deps

  const anchor = useMemo(() => tickers.find((t) => t.ticker === ticker), [tickers, ticker]);
  const peers = useMemo(() => group.members.filter((m) => scopeLabel(m).toUpperCase() !== ticker.toUpperCase() && String(m.ticker).toUpperCase() !== ticker.toUpperCase()), [group.members, ticker]);
  const filtered = Object.values(group.filters).some((s) => s && s.size > 0) || group.manual.size > 0;
  // On a pair the peers are other pairs: every pair the mode makes from the group, the page's own left out.
  const pairLeg = (pairB ?? "").trim().toUpperCase();
  const anchorName = pairLeg ? `${ticker}/${pairLeg}` : ticker;
  const mode = normalizePairSet(pairMode);
  const memberIds = useMemo(() => group.members.map((m) => ({ id: m.inWorkbook ? String(m.ticker) : scopeLabel(m), label: scopeLabel(m), inWorkbook: !!m.inWorkbook })), [group.members]);
  const peerPairs = useMemo(() => (pairLeg ? pairSetOf(mode, ticker, pairLeg, memberIds.map((x) => x.label), true) : []), [pairLeg, mode, ticker, memberIds]);
  const workbook = useMemo(() => new Set(tickers.map((t) => String(t.ticker).toUpperCase())), [tickers]);
  const units = pairLeg ? peerPairs.length : peers.length;
  const unitWord = pairLeg ? "pairs" : "peers";
  const bands = useMemo(() => bandsFrom(conditions, readings, extra), [conditions, readings, extra]);
  const left = conditions.length - bands.length;
  const key = JSON.stringify([bands.map(({ extra: _e, ...b }) => b), freq, asOf, pairLeg ? peerPairs.map((p) => p.label) : peers.map((p) => p.ticker), regime, ...(outcome ? [outcome.metric, outcome.change] : [])]);
  const ready = readings.length === conditions.length && conditions.length > 0 && readings.every((r) => r.today != null);

  const useOwnGroup = () => {
    if (anchor?.subindustry) group.setLevel("subindustry", new Set([anchor.subindustry]));
  };
  const run = useCallback(async () => {
    const ctl = new AbortController();
    abortRef.current = ctl;
    setRunning(true);
    setError("");
    setProgress(null);
    const pool = createSweepPool(() => new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }), 1);
    try {
      // Pairs: each leg's prices load here, the study's way (lib/analogRankLoad); the worker builds the ratios one at a time.
      const legs = pairLeg ? await loadRankLegs(legSpecs(peerPairs, memberIds, workbook), (done, total) => setProgress({ done, total }), () => ctl.signal.aborted) : null;
      if (ctl.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      setProgress(null);
      const ids = peers.map((m) => ({ id: m.inWorkbook ? m.ticker : scopeLabel(m), label: scopeLabel(m) }));
      const split = await loadRegime(regime, ticker, barTimes, freq);
      setRegimeMissing(regime.series && !split ? regime.series : "");
      // A metric outcome: workbook peers' metric, batch-loaded (never name by name); the rest have none.
      let outcomeMsg: { metric: string; change: AnalogOutcome["change"]; series: Record<string, { time: string; value: number }[]> } | undefined;
      if (outcome) {
        const book = peers.filter((m) => m.inWorkbook).map((m) => m.ticker);
        const got = book.length ? await getMetricSeriesForTickers(book, [outcome.metric]) : {};
        const series: Record<string, { time: string; value: number }[]> = {};
        for (const t of book) { const pts = Object.values(got[t] ?? {})[0]; if (pts?.length) series[t.toUpperCase()] = pts; }
        outcomeMsg = { metric: outcome.metric, change: outcome.change, series };
      }
      const task = { type: "pool", ids, bands, horizons: horizons.map((h) => h.bars), gap: 3, trials: 500, freq, asOf, origin: self.location.origin, regime: split ? { ...split, times: barTimes } : null, ...(outcomeMsg ? { outcome: outcomeMsg } : {}), ...(legs ? { pairs: peerPairs, raw: legs.raw, missing: [] } : {}) };
      const out = await untilAborted(pool.run<PoolResult>(task, async () => { throw new Error("Workers are unavailable here."); }, (m) => setProgress(m)) as Promise<PoolResult>, ctl.signal);
      setResult(out);
      setRanKey(key);
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(`This run couldn't finish: ${e?.message ?? "unknown error"}. Narrow the group.`);
    } finally {
      pool.terminate();
      setRunning(false);
      abortRef.current = null;
    }
  }, [peers, bands, horizons, freq, asOf, key, regime, ticker, barTimes, outcome, pairLeg, peerPairs, memberIds, workbook]);

  const current = result && ranKey === key ? result : null;
  const inNow = current?.byName.filter((n) => n.inNow) ?? [];
  const hLabel = horizons[hPick]?.label ?? "";

  return (
    <div className="border border-border/30 rounded p-2 bg-card/20 space-y-2" data-testid="analogs-peers">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Across peers</div>
        <div className="text-[10px] text-muted-foreground">{anchorName}'s match ranges, tested on every {pairLeg ? "pair" : "name"} {pairLeg ? "made from" : "in"} a group. More episodes, and a check on whether this is more than a {anchorName} quirk.</div>
      </div>
      <GroupScopeControl scope={group} pairs={false} saveBasket={false} />
      {pairLeg && (
        <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground" data-testid="analogs-peers-pairs-wrap">
          <Hinted id="analogs-peers-pairs"><label className="flex items-center gap-1">peer pairs
            <select value={mode} onChange={(e) => onPairMode?.(e.target.value as PairSetMode)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="analogs-peers-pairs">
              {PAIR_SET_MODES.map((m) => <option key={m} value={m}>{pairSetLabel(m, ticker, pairLeg)}</option>)}
            </select></label></Hinted>
          <span>{peerPairs.length.toLocaleString()} pairs, {anchorName} itself left out.</span>
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        {anchor?.subindustry && (
          <Hinted id="analogs-peers-own"><Button variant="outline" size="sm" className="h-6 text-[10px]" onClick={useOwnGroup} data-testid="analogs-peers-own">Use {ticker}'s group: {anchor.subindustry}</Button></Hinted>
        )}
        {running ? (
          <Hinted id="analogs-peers-cancel"><Button variant="outline" size="sm" className="h-6 text-[10px] gap-1" onClick={() => abortRef.current?.abort()} data-testid="analogs-peers-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="analogs-peers-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!filtered || units < 2 || !ready || !bands.length || (!!pairLeg && units > MAX_PAIR_RUN)} onClick={run} data-testid="analogs-peers-run"><Play className="w-3 h-3" /> Run {units.toLocaleString()} {unitWord}</Button></Hinted>
        )}
        {!filtered && <span className="text-[10px] text-muted-foreground">Pick a group first.</span>}
        {filtered && !!pairLeg && units > MAX_PAIR_RUN && <span className="text-[10px] text-yellow-400" data-testid="analogs-peers-too-many">{units.toLocaleString()} pairs is more than one run takes ({MAX_PAIR_RUN.toLocaleString()}). Narrow the group or pick a one-leg pair set.</span>}
        {left > 0 && <span className="text-[10px] text-yellow-400" data-testid="analogs-peers-left-out">{left} workbook metric{left === 1 ? " isn't" : "s aren't"} part of a peer run, because peers may not have {left === 1 ? "it" : "them"}.</span>}
        {running && <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1" data-testid="analogs-peers-running"><Loader2 className="w-3 h-3 animate-spin" />{progress ? `${progress.done} of ${progress.total} ${pairLeg ? "legs, then pairs" : "names"}` : "Starting…"}</span>}
      </div>
      {error && <div className="text-[11px] text-rose-400" data-testid="analogs-peers-error">{error}</div>}
      {result && !current && !running && <div className="text-[11px] text-muted-foreground">Settings changed. Run peers again for new results.</div>}

      {current && !running && (
        <div className="space-y-2" data-testid="analogs-peers-results">
          <div className="text-[11px]" data-testid="analogs-peers-read"><span className="font-medium">At {hLabel}.</span> {peerRead(current.rows[hPick], hLabel, outcome?.unit, pairLeg ? "pair" : "name")}</div>
          <div className="overflow-x-auto">
            <table className="text-[11px] w-full" data-testid="analogs-peers-table">
              <thead>
                <tr className="text-muted-foreground text-left border-b border-border/40">
                  {pth("h", "Fwd horizon", "Forward window measured on this row. The bold row is the horizon picked above.", "left")}
                  {pth("n", "Episodes counted", "Finished, non-overlapping episodes at this horizon, summed over every peer.")}
                  {pth("names", "Names with episodes", "Peers that had at least one counted episode at this horizon.")}
                  {pth("months", "Separate months", { does: "Distinct calendar months the episodes fall in.", read: "Peers move together, so this, not the episode count, is the real sample size." })}
                  {pth("median", `Median fwd ${U}`, "Median forward return across every peer episode at this horizon.")}
                  {pth("hit", G.pctUp(), GH.pctUp())}
                  {pth("vsNormal", `${G.vsNormal()} (${D})`, { does: "Average return after the episodes minus each name's own every-day average return at this horizon.", read: "Positive = the setup beat an ordinary day for these names." })}
                  {pth("t", `${G.tStat} (by month)`, { does: "t-statistic of the vs-normal return, with episodes grouped by calendar month first.", read: "Grouping by month stops a day when every peer matched from counting many times. |t| ≥ 2 is the usual bar." })}
                  {pth("luck", "Luck odds (shifted dates)", { does: "Slides every name's episode dates by the same amount, which keeps the clustering, and asks how often the result was this strong.", read: "Lower is better: below 5% is unlikely to be luck." })}
                  {pth("q", "Luck odds (adj. for horizons)", { does: "The shifted-date luck odds adjusted for testing every horizon in this table.", read: "Below 10% is the stronger evidence." })}
                </tr>
              </thead>
              <tbody>
                {current.rows.map((r, i) => (
                  <tr key={r.h} className={`border-b border-border/10 font-mono ${i === hPick ? "font-semibold" : ""}`}>
                    <td className="py-1 pr-3 font-sans">{horizons[i]?.label}</td>
                    <td className="py-1 px-2 text-right">{r.n.toLocaleString()}</td>
                    <td className="py-1 px-2 text-right">{r.names}</td>
                    <td className="py-1 px-2 text-right">{r.months}</td>
                    <td className={`py-1 px-2 text-right ${tone(r.median)}`}>{pct(r.median)}</td>
                    <td className="py-1 px-2 text-right">{r.hit == null ? "—" : `${r.hit.toFixed(0)}%`}</td>
                    <td className={`py-1 px-2 text-right ${tone(r.vsNormal)}`}>{pct(r.vsNormal)}</td>
                    <td className="py-1 px-2 text-right">{r.tMonths == null ? "—" : r.tMonths.toFixed(1)}</td>
                    <td className="py-1 px-2 text-right">{r.luck == null ? "—" : `${(r.luck * 100).toFixed(1)}%`}</td>
                    <td className="py-1 px-2 text-right">{r.q == null ? "—" : `${(r.q * 100).toFixed(1)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-[10px] text-muted-foreground mt-1">
              Peers move together, so these count months, not just episodes. "Luck odds (shifted dates)" slides every name's dates by the same amount, which keeps that clustering, and asks how often the result was this strong. {pairLeg ? "Pair ratios are built like the study's: workbook legs from the workbook, others from the alert price store." : "Peer prices come from the alert price store, in local currency, with dividends."}
            </div>
          </div>
          {current.regime && <AnalogPeerRegimeTable regime={current.regime} seriesName={regimeName} horizons={horizons} hPick={hPick} u={outcome?.unit} />}
          {regimeMissing && <div className="text-[11px] text-yellow-400" data-testid="analogs-peers-regime-missing">Couldn't load {regimeMissing}, so the peers aren't split.</div>}
          {inNow.length > 0 && (
            <div className="text-[11px]" data-testid="analogs-peers-now"><span className="font-medium">In this setup today:</span> {inNow.map((n) => n.label).join(", ")}</div>
          )}
          {current.skipped.length > 0 && <div className="text-[10px] text-yellow-400" data-testid="analogs-peers-skipped">Left out, no prices or too little history ({current.skipped.length}): {current.skipped.slice(0, 12).join(", ")}{current.skipped.length > 12 ? "…" : ""}</div>}
          <TableWindow count={current.byName.length} rowHeight={22} testId="analogs-peers-names">
            {(w) => (
              <table className="text-[11px] w-full">
                <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                  <tr className="text-muted-foreground text-left border-b border-border/40">
                    {pth("name", pairLeg ? "Pair" : "Name", pairLeg ? "Peer pair (first ÷ second); the chart button opens the ratio on Charts." : "Peer ticker; the chart button opens it on Charts.", "left")}
                    {pth("now", "In setup today", { does: `"In" = this peer's readings today sit inside ${anchorName}'s match ranges.` })}
                    {pth("episodes", "Episodes (all)", "This peer's separate matching runs, each counted once at its first day.")}
                    {horizons.map((h) => <Fragment key={h.bars}>{pth(`median-${h.label}`, `Median fwd ${h.label} ${U}`, `Median ${h.label} forward return after this peer's episodes.`)}</Fragment>)}
                  </tr>
                </thead>
                <tbody>
                  {w.on && <SpacerRow height={w.padTop} colSpan={3 + horizons.length} />}
                  {current.byName.slice(w.on ? w.start : 0, w.on ? w.end : undefined).map((n) => (
                    <tr key={n.label} className="border-b border-border/10 font-mono" style={{ height: 22 }}>
                      <td className="py-0.5 pr-3 whitespace-nowrap">{n.label}{(() => { const pr = pairLeg ? splitPair(n.label) : null; return <OpenInChartsButton ticker={pr ? pr[0] : n.label} pairB={pr?.[1]} source="Analogs" testId={`analogs-peers-open-charts-${n.label}`} className="ml-1.5" />; })()}</td>
                      <td className="py-0.5 px-2 text-right">{n.inNow ? "In" : ""}</td>
                      <td className="py-0.5 px-2 text-right">{n.episodes}</td>
                      {n.horizons.map((h, i) => <td key={i} className={`py-0.5 px-2 text-right ${tone(h.median)}`}>{pct(h.median)}</td>)}
                    </tr>
                  ))}
                  {w.on && <SpacerRow height={w.padBottom} colSpan={3 + horizons.length} />}
                </tbody>
              </table>
            )}
          </TableWindow>
        </div>
      )}
    </div>
  );
}
