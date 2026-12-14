// Correlation › Disloc › Reversion rank: the scan's dislocated pairs ranked by
// their OWN track record — when this spread was stretched this way before, did
// fading it pay? Validate tests that ranking month by month across every pair
// in scope. Kernel lib/dislocRank, worker workers/dislocRank.worker.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Pin, Play, Square } from "lucide-react";
import { pairCountOf } from "@/lib/boundedRun";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { HintTh, ValidateTable } from "@/components/ValidateTable";
import { GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DR_DEFAULTS, DR_RANK_BY, drScore, type DRCfg, type DRPairNow, type DRRankBy, type DRValidateResult, type TickerSeries } from "@/lib/dislocRank";
import { loadDislocSeries } from "@/lib/dislocRankLoad";
import type { DislocationRow } from "@/lib/correlationDislocationScan";
import { onDataCleared } from "@/lib/dataCaches";

const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const fmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const MAX_VALIDATE_PAIRS = 6000;
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`disloc-rank-col-${col}`} />;

function run<T>(msg: object, onProgress: (d: number, t: number) => void, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const w = new Worker(new URL("../workers/dislocRank.worker.ts", import.meta.url), { type: "module" });
    const stop = () => { w.terminate(); reject(Object.assign(new Error("aborted"), { name: "AbortError" })); };
    signal.addEventListener("abort", stop, { once: true });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") onProgress(m.done, m.total);
      else if (m.type === "result") { w.terminate(); resolve(m.result as T); }
      else if (m.type === "error") { w.terminate(); reject(new Error(m.error)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage(msg);
  });
}

export function DislocRankPanel({ rows, scopeMeta, onPin }: {
  /** The scan's pair rows (the pairs the current mode flagged). */
  rows: DislocationRow[];
  /** Every name in scope (Validate runs on all their pairs). */
  scopeMeta: Array<{ ticker: string; inWorkbook?: boolean }>;
  onPin: (a: string, b: string) => void;
}) {
  const [cfg, setCfg] = useState<DRCfg>(DR_DEFAULTS);
  const [by, setBy] = useState<DRRankBy>("expected");
  const [years, setYears] = useState(5);
  const [res, setRes] = useState<{ key: string; list: Array<{ row: DislocationRow; now: DRPairNow | null }> } | null>(null);
  const [val, setVal] = useState<{ key: string; v: DRValidateResult } | null>(null);
  const [busy, setBusy] = useState<null | "rank" | "validate">(null);
  const [phase, setPhase] = useState("");
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [err, setErr] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, TickerSeries | null>());
  useEffect(() => onDataCleared(() => cache.current.clear()), []);

  const cfgKey = JSON.stringify(cfg);
  const rowKey = rows.map((r) => `${r.a}/${r.b}`).join(",");

  const ensure = async (names: Array<{ ticker: string; inWorkbook?: boolean }>, signal: AbortSignal): Promise<TickerSeries[]> => {
    const need = names.filter((n) => !cache.current.has(n.ticker.toUpperCase()));
    if (need.length) {
      setPhase("loading prices");
      const got = await loadDislocSeries(need, (d, t) => setProgress([d, t]), () => signal.aborted);
      for (const s of got.series) cache.current.set(s.ticker.toUpperCase(), s);
      for (const m of got.missing) cache.current.set(m.toUpperCase(), null);
    }
    return names.map((n) => cache.current.get(n.ticker.toUpperCase())).filter((s): s is TickerSeries => !!s);
  };
  const metaOf = useMemo(() => new Map(scopeMeta.map((m) => [m.ticker.toUpperCase(), m])), [scopeMeta]);

  const go = useCallback(async (kind: "rank" | "validate") => {
    const ctl = new AbortController(); abortRef.current = ctl;
    setBusy(kind); setErr(""); setProgress(null);
    try {
      if (kind === "rank") {
        const legs = [...new Set(rows.flatMap((r) => [r.a, r.b]))].map((t) => metaOf.get(t.toUpperCase()) ?? { ticker: t });
        const series = await ensure(legs, ctl.signal);
        setPhase("ranking");
        const out = await run<Array<DRPairNow | null>>({ type: "rank", series, pairs: rows.map((r) => [r.a, r.b]), cfg }, (d, t) => setProgress([d, t]), ctl.signal);
        setRes({ key: `${rowKey}|${cfgKey}`, list: rows.map((row, i) => ({ row, now: out[i] })) });
      } else {
        const series = await ensure(scopeMeta, ctl.signal);
        setPhase("walking forward");
        const v = await run<DRValidateResult>({ type: "validate", series, cfg: { ...cfg, by, years, maxPairs: MAX_VALIDATE_PAIRS } }, (d, t) => setProgress([d, t]), ctl.signal);
        setVal({ key: `${cfgKey}|${by}|${years}|${scopeMeta.length}`, v });
      }
    } catch (e: any) {
      if (e?.name !== "AbortError") setErr(e?.message ?? "Run failed");
    } finally { setBusy(null); setPhase(""); setProgress(null); abortRef.current = null; }
  }, [rows, scopeMeta, cfg, by, years, rowKey, cfgKey, metaOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = res && res.key === `${rowKey}|${cfgKey}` ? res : null;
  const ranked = useMemo(() => {
    if (!current) return [];
    return current.list.map((x) => ({ ...x, s: x.now ? drScore(x.now, by, cfg.minEpisodes) : null }))
      .sort((a, b) => (b.s ?? -Infinity) - (a.s ?? -Infinity) || Math.abs(b.now?.z ?? 0) - Math.abs(a.now?.z ?? 0));
  }, [current, by, cfg.minEpisodes]);
  const scored = ranked.filter((x) => x.s !== null);
  const vCur = val && val.key === `${cfgKey}|${by}|${years}|${scopeMeta.length}` ? val.v : null;

  const csv = () => {
    const head = ["rank", "pair", "long", "short", "z_now", "stretched", "scan_kind", "hist_corr", "spread_mr", "half_life", "episodes", "mean_fade_pct", "expected_pct", "hit_pct", "reverted_pct", "median_days", "t"];
    const lines = ranked.map((x, i) => { const n = x.now, s = n?.stats; return [x.s === null ? "" : i + 1, `${x.row.a}/${x.row.b}`, n?.long ?? "", n?.short ?? "", n?.z ?? "", n?.stretched ?? "", x.row.kind, x.row.histCorr, x.row.spreadMR, x.row.spreadHalfLife ?? "", s?.n ?? "", s?.mean ?? "", s?.expected ?? "", s?.hit ?? "", s?.reverted ?? "", s?.medDays ?? "", s?.t ?? ""].join(","); });
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `disloc_reversion_rank.csv`; a.click();
  };
  const verdict = !vCur ? "" : vCur.ic.t == null ? "Not enough stretched pairs per month-end to judge."
    : (vCur.ic.t ?? 0) >= 2 ? `The track record ranks reversions: IC t ${vCur.ic.t.toFixed(2)}, top-minus-bottom ${pct(vCur.topMinusBottom.mean)} per trade (t ${fmt(vCur.topMinusBottom.t)}).`
    : `The track record doesn't rank which reversions pay (IC t ${vCur.ic.t.toFixed(2)}).${(vCur.fadeAll.t ?? 0) >= 2 ? ` Fading every stretched pair did pay (${pct(vCur.fadeAll.mean)}, t ${fmt(vCur.fadeAll.t)}).` : (vCur.fadeAll.t ?? 0) <= -2 ? ` Fading stretched pairs LOST money (${pct(vCur.fadeAll.mean)}, t ${fmt(vCur.fadeAll.t)}): stretched spreads kept going.` : ` Fading every stretched pair was about flat (${pct(vCur.fadeAll.mean)}, t ${fmt(vCur.fadeAll.t)}).`}`;
  const numIn = (k: keyof DRCfg, label: string, step: number, min: number, max: number, w = "w-14") => (
    <Hinted id={`disloc-rank-${k}`}><label className="flex items-center gap-1 text-[10px] text-muted-foreground">{label}
      <Input type="number" step={step} min={min} max={max} value={cfg[k]} onChange={(e) => { const v = +e.target.value; if (Number.isFinite(v)) setCfg((c) => ({ ...c, [k]: Math.max(min, Math.min(max, v)) })); }} className={`h-6 ${w} text-[11px]`} data-testid={`disloc-rank-${k}`} /></label></Hinted>
  );

  return (
    <div className="border border-border/40 rounded p-2 space-y-2 bg-card/20" data-testid="disloc-rank">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold">Reversion rank</span>
        <span className="text-[10px] text-muted-foreground">The {rows.length} pairs above, ranked by <b>their own</b> track record: when this spread was stretched this way before, did fading it pay over the next {cfg.h} days?</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {numIn("entry", "stretched at |z| ≥", 0.25, 1, 5)}
        {numIn("lookback", "z over", 21, 63, 1260, "w-16")}
        <Hinted id="disloc-rank-h"><label className="flex items-center gap-1 text-[10px] text-muted-foreground">horizon
          <select value={cfg.h} onChange={(e) => setCfg((c) => ({ ...c, h: +e.target.value }))} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="disloc-rank-h">
            {[5, 10, 21, 42, 63].map((h) => <option key={h} value={h}>{h}d</option>)}
          </select></label></Hinted>
        {numIn("revertZ", "reverted at |z| ≤", 0.25, 0, 2)}
        {numIn("minEpisodes", "min episodes", 1, 1, 50)}
        <Hinted id="disloc-rank-by"><label className="flex items-center gap-1 text-[10px] text-muted-foreground">rank by
          <select value={by} onChange={(e) => setBy(e.target.value as DRRankBy)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="disloc-rank-by">
            {DR_RANK_BY.map((b) => <option key={b.v} value={b.v} title={b.hint}>{b.label}</option>)}
          </select></label></Hinted>
        {busy ? (
          <Hinted id="disloc-rank-cancel"><Button variant="outline" size="sm" className="h-6 text-[10px] gap-1" onClick={() => abortRef.current?.abort()} data-testid="disloc-rank-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="disloc-rank-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!rows.length} onClick={() => go("rank")} data-testid="disloc-rank-run"><Play className="w-3 h-3" /> Rank {rows.length} pairs</Button></Hinted>
        )}
        {busy && <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1" data-testid="disloc-rank-busy"><Loader2 className="w-3 h-3 animate-spin" />{phase}{progress ? ` ${progress[0]}/${progress[1]}` : "…"}</span>}
        {current && <Hinted id="disloc-rank-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="disloc-rank-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Settings or scan changed — rank again.</div>}

      {current && (
        <>
          <div className="text-[10px] text-muted-foreground" data-testid="disloc-rank-read">{scored.length} of {ranked.length} pairs have ≥ {cfg.minEpisodes} past episodes on today's side. Fade = long the cheap leg, short the rich one; returns are the log spread change over {cfg.h} days.</div>
          <div className="overflow-auto max-h-[460px]">
            <table className="text-[11px] font-mono w-full" data-testid="disloc-rank-table">
              <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                {th("rank", "Rank", { does: "Position by the rank-by stat.", read: "— = not scored (too few past episodes)." })}
                {th("pair", "Pair", "The two names, A/B.", "left")}
                {th("fade", "Fade trade", "Long the cheap leg / short the rich leg on today's side.", "left")}
                {th("z", "Spread z", "Spread z vs its trailing window; + = A rich vs B.")}
                {th("scan", "Flagged as", "What the dislocation scan flagged.", "left")}
                {th("hist-corr", "Avg correlation", "Mean daily correlation of the two names over their history.")}
                {th("mr", "Mean-reverts? · half-life", { does: "Dickey–Fuller mean-reversion pass, plus the spread half-life in days (from the scan).", read: "no MR = the spread failed the test." })}
                {th("eps", "Past episodes", GH.sampleSize("past stretches on today's side"))}
                {th("mean", `Avg fade ${cfg.h}d %`, `Mean fade return over ${cfg.h} days after past stretches on today's side.`)}
                {th("expected", "Expected fade (shrunk) %", { does: "Avg fade × n ÷ (n + 3).", read: "Shrunk toward 0 when there are few episodes." })}
                {th("hit", "% fades won", `Share of past fades that made money over ${cfg.h} days.`)}
                {th("reverted", `% reverted in ${cfg.h}d`, `Share of past stretches where the spread came back to |z| ≤ ${cfg.revertZ} within ${cfg.h} days.`)}
                {th("days", "Days to revert (median)", "Median days to revert, among the stretches that did.")}
                {th("t", "Fade t", GH.tStat("past fade returns"))}<th />
              </tr></thead>
              <tbody>
                {ranked.map((x, i) => {
                  const n = x.now, s = n?.stats;
                  return (
                    <tr key={`${x.row.a}/${x.row.b}`} className={`border-t border-border/30 hover:bg-accent/20 ${x.s === null ? "opacity-50" : ""}`} data-testid={`disloc-rank-row-${x.row.a}-${x.row.b}`}>
                      <td className="px-1.5 text-right text-muted-foreground">{x.s === null ? "—" : i + 1}</td>
                      <td className="px-1.5 font-bold whitespace-nowrap">{x.row.a}/{x.row.b}<OpenInChartsButton ticker={`${x.row.a}/${x.row.b}`.toUpperCase()} source="Correlation · Reversion rank" testId={`disloc-rank-chart-${i}`} className="ml-1" /></td>
                      <td className="px-1.5 whitespace-nowrap">{n && n.side !== 0 ? <><span className="text-emerald-400">L {n.long}</span> / <span className="text-rose-400">S {n.short}</span></> : "—"}</td>
                      <td className={`px-1.5 text-right ${n?.stretched ? "font-bold" : "text-muted-foreground"}`}>{fmt(n?.z)}</td>
                      <td className="px-1.5 text-muted-foreground text-[10px]">{x.row.kind}</td>
                      <td className="px-1.5 text-right">{fmt(x.row.histCorr)}</td>
                      <td className="px-1.5 text-right text-[10px]">{x.row.spreadMR ? <span className="text-emerald-400">MR · {x.row.spreadHalfLife}d</span> : <span className="text-muted-foreground">no MR</span>}</td>
                      <td className="px-1.5 text-right">{s?.n ?? "—"}</td>
                      <td className={`px-1.5 text-right ${tone(s?.mean)}`}>{pct(s?.mean)}</td>
                      <td className={`px-1.5 text-right font-semibold ${tone(s?.expected)}`}>{pct(s?.expected)}</td>
                      <td className="px-1.5 text-right">{s?.hit == null ? "—" : `${s.hit.toFixed(0)}%`}</td>
                      <td className="px-1.5 text-right">{s?.reverted == null ? "—" : `${s.reverted.toFixed(0)}%`}</td>
                      <td className="px-1.5 text-right text-muted-foreground">{s?.medDays ?? "—"}</td>
                      <td className={`px-1.5 text-right ${s?.t != null && Math.abs(s.t) >= 2 ? "font-bold" : ""}`}>{fmt(s?.t)}</td>
                      <td className="px-1"><Hinted id="disloc-rank-pin"><button className="text-muted-foreground hover:text-foreground" onClick={() => onPin(x.row.a, x.row.b)} title="Open the pair in the Pairwise tab" data-testid={`disloc-rank-pin-${i}`}><Pin className="w-3 h-3" /></button></Hinted></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="border-t border-border/40 pt-1.5 space-y-1" data-testid="disloc-rank-validate">
        <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
          <span className="font-semibold text-foreground text-[11px]">Validate</span>
          <span>at each month-end, every pair in scope stretched past |z| {cfg.entry} gets this score from its episodes finished by then; the outcome is the next {cfg.h}-day fade return ({Math.min(MAX_VALIDATE_PAIRS, pairCountOf(scopeMeta.length)).toLocaleString()} pairs)</span>
          <Hinted id="disloc-rank-val-years"><label className="flex items-center gap-1">years<Input type="number" min={2} max={15} value={years} onChange={(e) => setYears(Math.max(2, Math.min(15, Math.round(+e.target.value || 5))))} className="h-6 w-12 text-[11px]" data-testid="disloc-rank-val-years" /></label></Hinted>
          <Hinted id="disloc-rank-val-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!!busy || scopeMeta.length < 3} onClick={() => go("validate")} data-testid="disloc-rank-val-run"><Play className="w-3 h-3" /> Run</Button></Hinted>
        </div>
        {vCur && (
          <div className="space-y-1" data-testid="disloc-rank-val-result">
            <div className="text-[11px]" data-testid="disloc-rank-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">{vCur.pairs.toLocaleString()} pairs · {vCur.candidates.toLocaleString()} stretched pair-dates · {vCur.rows.length} month-ends · {(vCur.ms / 1000).toFixed(0)}s</span></div>
            <ValidateTable testId="disloc-rank-val-table" whatLabel="What it is" rows={[
              { testId: "disloc-rank-val-ic", test: "Track-record rank corr.", unit: "corr", mean: vCur.ic.mean, t: vCur.ic.t, what: "rank correlation of the score with the realised fade return, among that day's stretched pairs" },
              { testId: "disloc-rank-val-tmb", test: "Top − bottom half", unit: "%", unitNote: "per trade", mean: vCur.topMinusBottom.mean, t: vCur.topMinusBottom.t, what: "fade return of the better-scored half minus the worse half, per trade" },
              { testId: "disloc-rank-val-fade", test: "Fade every stretched pair", unit: "%", unitNote: "per trade", mean: vCur.fadeAll.mean, t: vCur.fadeAll.t, what: `control: does fading pay at all here? (positive in ${fmt(vCur.fadeAll.hit, 0)}% of months)` },
              { testId: "disloc-rank-val-z", test: "|z| alone rank corr.", unit: "corr", mean: vCur.icZ.mean, t: vCur.icZ.t, what: "control: do bigger stretches revert more?" },
            ]} />
          </div>
        )}
      </div>
    </div>
  );
}
