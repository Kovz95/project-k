// Event Lab › Earnings › Earnings Momentum Rank: the names in scope ranked by
// their latest print — reaction, surprise, drift since and guidance vs consensus —
// with a month-end walk-forward test of the composite and each component.
// Kernel lib/earningsMomentum; prints from lib/earningsReaction.loadPrintEvents.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import { HintTh, RankCorrTable } from "@/components/ValidateTable";
import { GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { loadPrintEvents, type SurpriseConfig } from "@/lib/earningsReaction";
import { fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { EM_COMPONENTS, EM_DEFAULTS, computeEarningsMomentum, scoreEM, validateEM, type EMKey, type EMTicker } from "@/lib/earningsMomentum";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`em-col-${col}`} />;

export function EarningsMomentumPanel({ tickers, surprise, surpriseLabel }: { tickers: string[]; surprise: SurpriseConfig; surpriseLabel: string }) {
  const [open, setOpen] = useState(false);
  useExpandedSync("earnings-momentum", open, setOpen);
  const [h, setH] = useState(EM_DEFAULTS.h);
  const [years, setYears] = useState(EM_DEFAULTS.years);
  const [enabled, setEnabled] = useState<EMKey[]>(EM_COMPONENTS.map((c) => c.k));
  const [res, setRes] = useState<{ key: string; rows: EMTicker[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const cancel = useRef(false);
  usePublishRankSettings("earnings", { enabled, surprise }, "Event Lab › Earnings");
  const runKey = `${tickers.join(",")}|${h}|${years}|${JSON.stringify(surprise)}`;
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setBusy(true); setErr(""); setProgress([0, tickers.length]);
    const t0 = performance.now();
    const out: EMTicker[] = [], missing: string[] = []; const queue = [...tickers]; let done = 0;
    const cfg = { ...EM_DEFAULTS, h, years, surpriseBars: surprise.bars ?? EM_DEFAULTS.surpriseBars };
    try {
      await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
        while (queue.length && !cancel.current) {
          const t = queue.shift()!;
          try {
            const [lp, gd] = await Promise.all([loadPrintEvents(t, { surprise }), fetchGuidanceIssuePts(t).catch(() => null)]);
            const r = lp && lp.events.length ? computeEarningsMomentum({
              ticker: t, dates: lp.dates, closes: lp.closes,
              prints: lp.events.map((e) => ({ reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reactionRet: e.reactionRet, surprisePct: e.surprisePct, surpriseBars: e.surpriseBars })),
              guidance: gd ?? [],
            }, cfg) : null;
            if (r) out.push(r); else missing.push(t);
          } catch { missing.push(t); }
          setProgress([++done, tickers.length]);
          await new Promise((res) => setTimeout(res, 0));
        }
      }));
    } catch (e: any) { setErr(e?.message ?? "Run failed"); }
    finally { setBusy(false); }
    if (!cancel.current) setRes({ key: runKey, rows: out, missing, ms: performance.now() - t0 });
  };

  const ranked = useMemo(() => {
    if (!current) return [];
    const sc = scoreEM(current.rows.map((r) => r.now), enabled);
    return sc.map((s, i) => ({ ...s, ticker: current.rows[i].ticker })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  }, [current, enabled]);
  const val = useMemo(() => (current ? validateEM(current.rows, enabled, h) : null), [current, enabled, h]);
  // Chart says: each name's own-chart up/down (absolute; the score is a percentile in scope) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => current?.rows.map((r) => r.ticker) ?? [], [current]));
  const comp = val?.tests.find((x) => x.k === "score");
  const verdict = !comp || comp.t == null ? "Not enough month-ends with recent prints to judge."
    : comp.t >= 2 ? `Strong recent prints kept outperforming: composite IC t ${comp.t.toFixed(2)}, top-minus-bottom third ${pct(comp.tmb, 2)} over ${h} bars (t ${f2(comp.tmbT)}) — post-earnings drift.`
    : comp.t <= -2 ? `Strong recent prints went on to UNDERperform (composite IC t ${comp.t.toFixed(2)}): reactions reversed on this scope.`
    : `Earnings momentum didn't predict the next ${h} bars (composite IC t ${comp.t.toFixed(2)}).`;
  const csv = () => {
    const head = ["rank", "ticker", "score", "print", "bars_since", "reaction_pct", "surprise_pct", "drift_pct", "guidance_vs_cons_pct", "guidance_date", "chart_says"];
    const lines = ranked.map((r, i) => [r.score == null ? "" : i + 1, r.ticker, r.score?.toFixed(1) ?? "", r.p.printDate ?? "", r.p.barsSince ?? "", r.p.reaction?.toFixed(2) ?? "", r.p.surprise?.toFixed(2) ?? "", r.p.drift?.toFixed(2) ?? "", r.p.guidance?.toFixed(2) ?? "", r.p.guidanceDate ?? "", `"${directionCsv(dirOf(r.ticker))}"`].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "earnings_momentum_rank.csv"; a.click();
  };

  return (
    <div className="border border-border rounded" data-testid="em-section">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-left hover:bg-muted/40" data-testid="em-toggle" title="Rank every name in scope on its latest earnings print">
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Earnings Momentum Rank
        <span className="font-normal text-[10px] text-muted-foreground">— latest print's reaction, surprise, drift since and guidance vs consensus, as percentiles within the scope</span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-2" data-testid="em-panel">
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            <span>components</span>
            {EM_COMPONENTS.map((c) => (
              <label key={c.k} className="flex items-center gap-0.5 cursor-pointer" title={c.hint}>
                <input type="checkbox" checked={enabled.includes(c.k)} onChange={(e) => setEnabled((x) => (e.target.checked ? [...x, c.k] : x.filter((k) => k !== c.k)))} data-testid={`em-comp-${c.k}`} />{c.label}
              </label>
            ))}
            <span className="opacity-70">· surprise basis: {surpriseLabel} (the page's setting) · prints older than {EM_DEFAULTS.maxAgeBars} bars don't count</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            <label className="flex items-center gap-1" title="Forward horizon Validate tests against">validate horizon
              <select value={h} onChange={(e) => setH(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="em-h">
                {[5, 10, 21, 42, 63].map((x) => <option key={x} value={x}>{x} bars</option>)}
              </select></label>
            <label className="flex items-center gap-1" title="Years of month-ends Validate covers">years
              <select value={years} onChange={(e) => setYears(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="em-years">
                {[3, 5, 8, 10].map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            {busy ? (
              <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => { cancel.current = true; }} data-testid="em-cancel"><Square className="w-3 h-3" /> Cancel</Button>
            ) : (
              <Button size="sm" className="h-6 text-[10px] gap-1" disabled={!tickers.length || !enabled.length} onClick={() => void run()} data-testid="em-run"><Play className="w-3 h-3" /> Rank {tickers.length} names</Button>
            )}
            {busy && <span className="inline-flex items-center gap-1" data-testid="em-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]}</span>}
            {current && <span data-testid="em-read">{ranked.filter((r) => r.score != null).length} of {current.rows.length} with a recent print{current.missing.length ? ` · ${current.missing.length} without prints/prices` : ""} · {(current.ms / 1000).toFixed(0)}s</span>}
            {current && <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="em-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>}
          </div>
          {err && <div className="text-[11px] text-rose-400">{err}</div>}
          {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}
          {current && (
            <>
              <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
                <table className="text-[11px] font-mono w-full" data-testid="em-table">
                  <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                    {th("rank", "Rank", { does: "Position by momentum score.", read: "— = not scored." })}{th("ticker", "Ticker", "The stock.", "left")}
                    {th("score", "Momentum score (0–100)", { does: "Mean percentile (within this scope) of the enabled parts: reaction, surprise, drift since and guidance.", read: "Higher = a better latest print." })}
                    {th("chart-says", DIRECTION_HEADER, directionHint(), "left")}
                    {th("print", "Last report", "Report date of the latest print.")}
                    {th("days", "Trading days since", "Trading days since the reaction bar.")}
                    {th("reaction", "Reaction day %", "Prior close → reaction-bar close on the latest print (BMO: report day; AMC: the next bar).")}
                    {th("surprise", `${surpriseLabel} %`, `The surprise on the chosen basis (${surpriseLabel}); blank until its window has closed.`)}
                    {th("drift", "Since reaction %", "Reaction close → today: the post-earnings drift so far.")}
                    {th("guidance", "Guide vs consensus %", "Latest guidance issue vs consensus (issued in the past 12 months).")}<th />
                  </tr></thead>
                  <tbody>
                    {ranked.map((r, i) => (
                      <tr key={r.ticker} className={`border-t border-border/30 hover:bg-accent/20 ${r.score == null ? "opacity-50" : ""}`} data-testid={`em-row-${r.ticker}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{r.score == null ? "—" : i + 1}</td>
                        <td className="px-1.5 font-bold">{r.ticker}</td>
                        <td className={`px-1.5 text-right font-semibold ${r.score == null ? "" : r.score >= 70 ? "text-emerald-400" : r.score <= 30 ? "text-rose-400" : ""}`}>{r.score == null ? "—" : r.score.toFixed(0)}</td>
                        <td className="px-1.5"><DirectionBadge cell={dirOf(r.ticker)} testId={`em-chart-says-${r.ticker}`} /></td>
                        <td className="px-1.5 text-right text-muted-foreground">{r.p.printDate ?? "—"}</td>
                        <td className="px-1.5 text-right text-muted-foreground">{r.p.barsSince ?? "—"}</td>
                        <td className={`px-1.5 text-right ${tone(r.p.reaction)}`}>{pct(r.p.reaction)}</td>
                        <td className={`px-1.5 text-right ${tone(r.p.surprise)}`}>{pct(r.p.surprise, 2)}</td>
                        <td className={`px-1.5 text-right ${tone(r.p.drift)}`}>{pct(r.p.drift)}</td>
                        <td className={`px-1.5 text-right ${tone(r.p.guidance)}`} title={r.p.guidanceDate ? `issued ${r.p.guidanceDate}` : ""}>{pct(r.p.guidance, 2)}</td>
                        <td className="px-1"><OpenInChartsButton ticker={r.ticker} source="Event Lab · Earnings Momentum" testId={`em-chart-${i}`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {val && (
                <div className="border border-border/40 rounded p-2 space-y-1" data-testid="em-validate">
                  <div className="text-[10px] text-muted-foreground"><span className="font-semibold text-foreground text-[11px]">Validate</span> — at each month-end over {years}y, each name's latest print (reaction bar ≤ that date, surprise only once its window closed) and guidance issued by then; percentiles within the scope that day; outcome = the next {h}-bar return. {val.decisions.toLocaleString()} scored stock-months · {val.months} month-ends.</div>
                  <div className="text-[11px]" data-testid="em-val-verdict"><b>{verdict}</b></div>
                  <RankCorrTable testId="em-val-table" rowHeader={{ label: "Score", hint: "The composite, then each part alone, scored the same way." }}
                    horizons={[`${h} bars`]} horizonInHeader stats={["ic", "icT", "spread", "spreadT"]} bucket="third"
                    extra={[{ col: "months", label: "Month-ends", hint: GH.sampleSize("month-ends with enough scored names") }]}
                    rows={val.tests.map((x) => ({
                      testId: `em-val-${x.k}`, bold: x.k === "score",
                      label: x.k === "score" ? "Composite" : EM_COMPONENTS.find((c) => c.k === x.k)!.label + " alone",
                      cells: [{ ic: x.ic, icT: x.t, spread: x.tmb, spreadT: x.tmbT }], extra: [x.months],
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
