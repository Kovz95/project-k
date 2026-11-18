// Seasonal Rank › Windows › "Does it stay the course?" (docs/live-window-course-plan.md C4):
// out of sample, when a seasonal window starts badly, does it still finish the pattern's
// way more often than a random window that starts equally badly? Stocks run on the
// server, pairs / baskets in a worker (same engine: shared/seasonalCourse).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SeasonalScanOpts } from "@shared/seasonalScan";
import type { CourseCell, CourseStat } from "@shared/seasonalCourse";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";
import { PRICE_VIEW, fmtChange, type MetricView } from "@/lib/metricView";

type Result = { cells: CourseCell[]; names: number; windows: number; testYears: number[]; ms?: number };

const pct = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(d)}%`);
const sgnPctPrice = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);

function runPairs(bars: Record<string, { date: string; close: number }[]>, opts: SeasonalScanOpts, testYears: number, onProgress: (d: number, t: number) => void, bar?: string): Promise<Result> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../../workers/seasonalCourse.worker.ts", import.meta.url), { type: "module" }); }
    catch (e) { reject(e); return; }
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") onProgress(m.done, m.total);
      else { w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ bars, opts, testYears, bar });
  });
}

export function verdictFor(cell: CourseCell | undefined): { text: string; tone: string } | null {
  if (!cell || cell.against.n < 20 || cell.placeboAgainst.n < 20) return null;
  const d = (cell.against.finished ?? 0) - (cell.placeboAgainst.finished ?? 0);
  if (d >= 10) return { text: `still finished the pattern's way ${pct(cell.against.finished)} of the time vs ${pct(cell.placeboAgainst.finished)} for random windows — a bad start has NOT usually meant the window failed`, tone: "text-emerald-400" };
  if (d <= -5) return { text: `finished the pattern's way only ${pct(cell.against.finished)} vs ${pct(cell.placeboAgainst.finished)} for random windows — a bad start has been worse than chance`, tone: "text-rose-400" };
  return { text: `finished the pattern's way ${pct(cell.against.finished)} vs ${pct(cell.placeboAgainst.finished)} for random windows — no better than chance; don't count on a recovery`, tone: "text-amber-400" };
}

export function CourseStudyPanel({ subject, tickers, pairBars, scanOpts, mv = PRICE_VIEW }: {
  subject: "stocks" | "pairs";
  tickers: string[];
  pairBars?: Record<string, { date: string; close: number }[]>;
  scanOpts?: SeasonalScanOpts;
  /** The page's metric + change mode (docs/metric-expansion-plan.md M1): stocks run the study
   *  on it server-side; the "rest of window" column reads in its unit. Pairs stay on price. */
  mv?: MetricView;
}) {
  const sgnPct = (v: number | null | undefined, d = 2) => (mv.isPrice ? sgnPctPrice(v, d) : fmtChange(v, mv.unit, d));
  const [open, setOpen] = useState(false);
  useExpandedSync("course-study", open, setOpen);
  const [years, setYears] = useState(8);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<[number, number] | null>(null);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<(Result & { subject: string }) | null>(null);
  // A result belongs to the metric it ran on: clear it when the page switches metric / mode.
  useEffect(() => { setRes(null); }, [mv.metric, mv.mode, mv.bar]);
  const run = async () => {
    if (!scanOpts) return;
    setBusy(true); setErr(""); setProg(null);
    try {
      let r: Result;
      if (subject === "pairs") {
        if (!pairBars || !Object.keys(pairBars).length) throw new Error("No pair set yet — add pairs with the toolbar's Pairs button");
        r = await runPairs(pairBars, scanOpts, years, (d, t) => setProg([d, t]), mv.bar);
      } else {
        const resp = await fetch("/api/performance/seasonal-course-study", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...scanOpts, tickers, testYears: years, ...mv.params }) });
        const t = await resp.text();
        if (t.trimStart().startsWith("<")) throw new Error("The server doesn't have the study route yet");
        const j = JSON.parse(t);
        if (!resp.ok) throw new Error(j?.error ?? `HTTP ${resp.status}`);
        r = j;
      }
      setRes({ ...r, subject });
    } catch (e: any) { setErr(String(e?.message ?? e)); }
    finally { setBusy(false); setProg(null); }
  };
  // Plain-English header with an instant hover (docs/plain-english-headers-plan.md §D6).
  const hth = (col: string, label: string, cls: string, hint: Hint) => (
    <th className={`font-normal ${cls}`} data-col={col}>
      <Hinted id={`course-study-col-${col}`} hint={hint} span><span className="whitespace-normal leading-tight inline-block max-w-[7rem]">{label}</span></Hinted>
    </th>
  );
  const cellRow = (c: CourseCell) => {
    const stat = (s: CourseStat, pl: CourseStat, rest = false) => (
      <>
        <td className="pr-2 text-right font-mono">{s.n}</td>
        <td className="pr-2 text-right font-mono font-semibold">{pct(s.finished)}</td>
        <td className="pr-2 text-right font-mono text-muted-foreground">{pct(pl.finished)}</td>
        {rest && <td className={`pr-3 text-right font-mono ${(s.rest ?? 0) > 0 ? "text-emerald-400" : "text-rose-400"}`} title={`t ${s.restT?.toFixed(2) ?? "—"} · placebo ${sgnPct(pl.rest)}`}>{sgnPct(s.rest)} <span className="text-muted-foreground">/ {sgnPct(pl.rest)}</span></td>}
      </>
    );
    return (
      <tr key={`${c.side}-${c.at}`} data-testid={`course-study-${c.side}-${Math.round(c.at * 100)}`}>
        <td className={`pr-3 ${c.side === "bull" ? "text-emerald-400" : "text-rose-400"}`}>{c.side === "bull" ? "Bullish" : "Bearish"} · {Math.round(c.at * 100)}% in</td>
        {stat(c.against, c.placeboAgainst, true)}
        {stat(c.onTrack, c.placeboOnTrack)}
        <td className="pr-2 text-right font-mono">{pct(c.all.finished)} <span className="text-muted-foreground">/ {pct(c.placeboAll.finished)}</span></td>
      </tr>
    );
  };
  return (
    <div className="border-b border-border" data-testid="course-study">
      <button className="w-full flex items-center gap-2 px-3 py-1 text-[11px] hover:bg-muted/30" onClick={() => setOpen((o) => !o)} data-testid="course-study-toggle">
        <span className="text-muted-foreground">{open ? "▾" : "▸"}</span>
        <b>Does it stay the course?</b>
        <span className="text-muted-foreground">out of sample: when a {subject === "pairs" ? "pair" : "stock"}'s window starts badly, does it still finish the pattern's way?</span>
      </button>
      {open && (
        <div className="px-3 pb-2 space-y-1.5 text-[11px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-muted-foreground">Each test year picks its windows from the years before it (this page's scan settings), then checks them at 25 / 50 / 75 % of the way through. Placebo = same length and side, random start.</span>
            <label className="flex items-center gap-1 ml-auto">test the last
              <select value={years} onChange={(e) => setYears(+e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="course-study-years">
                {[5, 8, 10, 12].map((y) => <option key={y} value={y}>{y} yrs</option>)}
              </select>
            </label>
            <Button size="sm" className="h-6 px-2 text-[11px]" disabled={busy || !scanOpts} onClick={run} data-testid="course-study-run">
              {busy ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Play className="w-3 h-3 mr-1" />}Run{subject === "pairs" ? ` on ${Object.keys(pairBars ?? {}).length.toLocaleString()} pairs` : ` on ${tickers.length} stocks`}
            </Button>
            {prog && <span className="text-muted-foreground font-mono">{prog[0]}/{prog[1]}</span>}
          </div>
          {err && <div className="text-rose-400" data-testid="course-study-error">{err}</div>}
          {res && (
            <>
              <div className="space-y-0.5" data-testid="course-study-verdict">
                {(["bull", "bear"] as const).map((side) => {
                  const v = verdictFor(res.cells.find((c) => c.side === side && c.at === 0.5));
                  return <div key={side}><b>{side === "bull" ? "Bullish" : "Bearish"} {res.subject === "pairs" ? "pair" : "stock"} windows against the pattern halfway through:</b> <span className={v?.tone ?? "text-muted-foreground"}>{v ? v.text : "too few cases to say"}</span></div>;
                })}
                <div className="text-muted-foreground">{res.names.toLocaleString()} names · {res.windows.toLocaleString()} picked windows · test years {res.testYears[0] ?? "—"}–{res.testYears[res.testYears.length - 1] ?? "—"}{res.ms != null ? ` · ${(res.ms / 1000).toFixed(1)}s` : ""}</div>
              </div>
              <table className="text-[11px]" data-testid="course-study-table">
                <thead className="text-muted-foreground">
                  <tr><th />
                    <th colSpan={4} className="text-center font-medium border-b border-border/50">Against the pattern so far</th>
                    <th colSpan={3} className="text-center font-medium border-b border-border/50">On track so far</th>
                    <th className="text-center font-medium border-b border-border/50">All</th>
                  </tr>
                  <tr className="align-bottom">
                    {hth("window", "Window · checked at", "text-left pr-3", { does: "The window's side and the check-in point (25 / 50 / 75 % of the way through) at which we look whether it is on track." })}
                    {hth("againstN", "Windows (against)", "pr-2 text-right", { does: "Picked windows that stood AGAINST the pattern at the check-in point, across the test years." })}
                    {hth("againstFin", "% finished right way", "pr-2 text-right", { does: "Of those windows against the pattern at check-in, the share that still finished the pattern's way.", read: "Compare with the random windows next to it: that is chance level." })}
                    {hth("againstPl", "Random windows %", "pr-2 text-right", { does: "The same share for random (placebo) windows of the same length and side that were equally against at check-in.", read: "Chance level for the column to its left." })}
                    {hth("againstRest", `Rest of window vs random (avg ${mv.unit === "%" ? "%" : mv.unit || "chg"})`, "pr-3 text-right", { does: mv.isPrice ? "Average return over the rest of the window, in the pattern's direction (+ = went the pattern's way), then the same for the random windows." : `Average change in ${mv.metric} over the rest of the window, in the pattern's direction (+ = went the pattern's way), then the same for the random windows.`, read: "Hover a cell for its t-stat." })}
                    {hth("onTrackN", "Windows (on track)", "pr-2 text-right", { does: "Picked windows that were ON TRACK (on the pattern's side) at the check-in point." })}
                    {hth("onTrackFin", "% finished (on track)", "pr-2 text-right", { does: "Of the windows on track at check-in, the share that finished the pattern's way." })}
                    {hth("onTrackPl", "Random % (on track)", "pr-2 text-right", { does: "The same share for random (placebo) windows that were equally on track at check-in: chance level." })}
                    {hth("allFin", "% finished vs random (all)", "pr-2 text-right", { does: "All picked windows: share that finished the pattern's way, then the same share for the random windows." })}
                  </tr>
                </thead>
                <tbody>{res.cells.map(cellRow)}</tbody>
              </table>
            </>
          )}
        </div>
      )}
    </div>
  );
}
