// Inline "past moves" panel under a Sigma › Live row (docs/sigma-analogs-plan.md §1.3):
// restates the question, lists the analog days with their forward returns,
// draws the average path against the unconditional baseline, and hands off to
// the full Event Study.
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { THIN_N, type SigmaAnalogResult } from "@/lib/sigmaAnalogs";
import { ColHead } from "@/components/ColHead";
import { fsHead, type FsCtx } from "@/lib/forwardStatsColumns";
import { SIGMA_PANEL_EVENT_HEADS } from "@/lib/sigmaColumns";

// Stats table: rows are horizons in trading days after each past move (lib/forwardStatsColumns).
const PANEL_FS_CTX: FsCtx = { from: "the past move day's close" };

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
/** A forward change in the run's unit: "%" (price) → pct(); a level unit → "+12bp" / "+0.12pp" / "+0.12". */
const chgFmt = (unit: string) => (v: number | null | undefined, d = 1) =>
  unit === "%" ? pct(v, d) : v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(unit === "bp" ? 0 : 2)}${unit}`;
const share = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${Math.round(v * 100)}%`);
const tone = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");

export interface SigmaAnalogPanelProps {
  ticker: string;
  /** Today's signed σ-move. */
  z: number;
  window: number;
  result: SigmaAnalogResult;
  excludeEarnings: boolean;
  live: boolean;
  onStudy?: () => void;
  /** Metric run (docs/metric-expansion-plan.md M3): forward changes in this unit ("%" = price). */
  unit?: string;
  /** Metric name on a metric run (headline wording); absent = price. */
  metric?: string;
  /** Bar size of the run (frequency plan F3 #10): moves, σ window and horizons are in these bars. */
  freq?: "daily" | "weekly" | "monthly";
}

function AvgPath({ path, sign, fmt = pct }: { path: SigmaAnalogResult["avgPath"]; sign: number; fmt?: (v: number | null | undefined) => string }) {
  if (!path.length) return null;
  const W = 220, H = 56, padX = 4, padY = 6;
  const ys = path.map((p) => p.cumret);
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys);
  const span = hi - lo || 1;
  const x = (i: number) => padX + (i / Math.max(1, path.length - 1)) * (W - 2 * padX);
  const y = (v: number) => padY + (1 - (v - lo) / span) * (H - 2 * padY);
  const d = path.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.cumret).toFixed(1)}`).join(" ");
  const last = path[path.length - 1].cumret;
  const continues = sign !== 0 && Math.sign(last) === sign;
  return (
    <svg width={W} height={H} className="block" data-testid="sigma-analog-path">
      <line x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 2" />
      <path d={d} fill="none" stroke={continues ? "#f59e0b" : "#38bdf8"} strokeWidth={1.5} />
      <text x={W - padX} y={y(last) - 3} textAnchor="end" fontSize={9} fill="currentColor" opacity={0.8}>{fmt(last)}</text>
    </svg>
  );
}

export function SigmaAnalogPanel({ ticker, z, window, result, excludeEarnings, live, onStudy, unit = "%", metric, freq = "daily" }: SigmaAnalogPanelProps) {
  const barWord = freq === "monthly" ? "month" : freq === "weekly" ? "week" : "day";
  const bu = freq === "monthly" ? "mo" : freq === "weekly" ? "wk" : "d";
  const sign = Math.sign(z);
  const f = chgFmt(unit);
  const isLevel = unit !== "%";
  const lvlHead = (key: string, word: string) => {
    const h = fsHead(key, PANEL_FS_CTX);
    return isLevel ? { ...h, label: `${word} change (${unit || "units"})`, hint: { does: `${word} level change of ${metric ?? "the metric"} over the horizon after each past move, in ${unit || "its own units"}.` } } : h;
  };
  const dirWord = result.direction === "either" ? "either direction" : result.direction === "up" ? "up" : "down";
  const bandText = result.hi == null ? `≥ ${result.lo}σ` : `${result.lo}–${result.hi}σ`;
  const events = result.events.slice().reverse().slice(0, 15);
  return (
    <div className="px-3 py-2 text-[11px] font-sans bg-card/40 border-b border-border/60" data-testid={`sigma-analog-panel-${ticker}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-foreground">{ticker} {z >= 0 ? "+" : ""}{z.toFixed(1)}σ {metric ? `latest ${metric} move` : freq === "daily" ? "today" : `this ${barWord}`}</span>
        <span className="text-muted-foreground">
          {result.n} past {result.n === 1 ? barWord : `${barWord}s`} {bandText} {dirWord} · {window}{bu} σ
          {excludeEarnings ? ` · earnings days excluded${result.nAll > result.n ? ` (${result.nAll - result.n})` : ""}` : ""}
          {result.lastEvent ? ` · last ${result.lastEvent}` : ""}
        </span>
        {result.thin && <span className="text-amber-400" data-testid={`sigma-analog-thin-${ticker}`}>thin sample (&lt; {THIN_N}) — read as anecdote</span>}
        {live && <span className="text-muted-foreground italic">σ today is live; analogs are close-to-close days — read as "if it closes here"</span>}
        {onStudy && (
          <Hinted id="sigma-analog-panel-study"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1 ml-auto" onClick={onStudy} data-testid={`sigma-analog-panel-study-${ticker}`}>
            <FlaskConical className="w-3 h-3" /> Full study
          </Button></Hinted>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-start gap-6">
        <table className="text-[11px] font-mono self-start" data-testid={`sigma-analog-stats-${ticker}`}>
          <thead className="text-muted-foreground"><tr>
            <th className="text-left pr-3 font-medium align-bottom"><ColHead {...fsHead("horizon", PANEL_FS_CTX)} /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...lvlHead("median", "Median")} align="right" /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...lvlHead("mean", "Avg")} align="right" /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...fsHead("keptGoing", PANEL_FS_CTX)} align="right" /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...fsHead("anyDaySameWay", PANEL_FS_CTX)} align="right" /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...fsHead("p25p75", PANEL_FS_CTX)} align="right" /></th>
          </tr></thead>
          <tbody>
            {result.stats.map((s, i) => {
              const c = result.continuation[i];
              const b = result.baseline[i];
              const baseSame = sign === 0 ? null : sign > 0 ? b.pUp : 1 - b.pUp;
              return (
                <tr key={s.horizon} className="border-t border-border/40">
                  <td className="pr-3 py-0.5">+{s.horizon}{bu}</td>
                  <td className={`text-right pr-3 ${tone(s.median)}`}>{f(s.median)}</td>
                  <td className={`text-right pr-3 ${tone(s.mean)}`}>{f(s.mean)}</td>
                  <td className="text-right pr-3">{share(c?.pSameSign)}<span className="text-muted-foreground"> /{c?.n ?? 0}</span></td>
                  <td className="text-right pr-3 text-muted-foreground">{share(baseSame)}</td>
                  <td className="text-right pr-3 text-muted-foreground">{f(s.p25)} / {f(s.p75)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div>
          <div className="text-muted-foreground mb-0.5">Average path after the move (amber = continues)</div>
          <AvgPath path={result.avgPath} sign={sign} fmt={f} />
        </div>
        <table className="text-[11px] font-mono" data-testid={`sigma-analog-events-${ticker}`}>
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground"><tr>
            <th className="text-left pr-3 font-medium align-bottom"><ColHead {...SIGMA_PANEL_EVENT_HEADS.date} col="sap-date" /></th>
            <th className="text-right pr-3 font-medium align-bottom"><ColHead {...SIGMA_PANEL_EVENT_HEADS.z} col="sap-z" align="right" /></th>
            {result.stats.map((s) => <th key={s.horizon} className="text-right pr-3 font-medium align-bottom"><ColHead {...SIGMA_PANEL_EVENT_HEADS.fwd(s.horizon, unit, freq)} col={`sap-fwd${s.horizon}`} align="right" /></th>)}
          </tr></thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.date} className={`border-t border-border/40 ${e.earnings ? "text-muted-foreground line-through" : ""}`} title={e.earnings ? "Within ±1 day of an earnings date" : undefined}>
                <td className="pr-3 py-0.5">{e.date}{e.earnings ? " ⓔ" : ""}</td>
                <td className="text-right pr-3">{e.z >= 0 ? "+" : ""}{e.z.toFixed(1)}</td>
                {result.stats.map((s) => <td key={s.horizon} className={`text-right pr-3 ${tone(e.fwd[s.horizon])}`}>{f(e.fwd[s.horizon])}</td>)}
              </tr>
            ))}
            {events.length === 0 && <tr><td colSpan={2 + result.stats.length} className="py-1 text-muted-foreground">No past {barWord}s in this band.</td></tr>}
            {result.events.length > events.length && <tr><td colSpan={2 + result.stats.length} className="py-0.5 text-muted-foreground">… {result.events.length - events.length} earlier</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
