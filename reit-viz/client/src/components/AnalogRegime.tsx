// Analogs regime split: the controls, and the same setup in each regime.
import type { ChangeUnitLabel } from "@shared/metricChange";
import { fmtOutcome, outUnit, diffUnit } from "@/lib/analogOutcome";
import { Fragment } from "react";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { HintTh } from "@/components/ValidateTable";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import type { MacroSeriesMeta } from "@/lib/macroStatic";
import { loadExternal } from "@/lib/analogExternal";
import { regimeNames, type PoolRegimeCell, type PoolRegimeResult, type RegimeHorizon, type RegimeMode, type RegimeResult, type RegimeSpec } from "@/lib/analogRegime";

export interface RegimeConfig {
  /** Macro series id; empty is off. */
  series: string;
  mode: RegimeMode;
  /** Change window for rising and falling. */
  months: number;
  level: number;
}

export const DEFAULT_REGIME: RegimeConfig = { series: "DGS10", mode: "direction", months: 3, level: 0 };
const WINDOWS = [1, 3, 6, 12];
const THIN = 10;
const BARS_PER_MONTH: Record<string, number> = { daily: 21, weekly: 13 / 3, monthly: 1 };

/** The regime series on these bars, for the page's run and the peer run alike. */
export async function loadRegime(r: RegimeConfig, ticker: string, times: string[], freq: string): Promise<{ points: { time: string; value: number }[]; spec: RegimeSpec } | null> {
  if (!r.series) return null;
  const points = await loadExternal("macro", { series: r.series, change: 0 }, ticker, times).catch(() => undefined);
  if (!points?.length) return null;
  return { points, spec: { mode: r.mode, bars: Math.max(1, Math.round(r.months * BARS_PER_MONTH[freq])), level: r.level } };
}

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const share = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
/** Plain-English header with a hover definition (docs/plain-english-headers-plan.md §E14). */
const rth = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right", prefix = "analogs-regime-col") => <HintTh col={col} label={label} hint={hint} align={align} className="py-1" hintId={`${prefix}-${col}`} />;

export function AnalogRegimeControls({ value, macro, onChange }: { value: RegimeConfig; macro: MacroSeriesMeta[]; onChange: (next: RegimeConfig) => void }) {
  const sel = "h-6 bg-background border border-border rounded text-[11px]";
  return (
    <div className="flex items-center gap-2 flex-wrap text-[11px]" data-testid="analogs-regime-controls">
      <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Split results by</span>
      <Hinted id="analogs-regime-series">
        <select value={value.series} onChange={(e) => onChange({ ...value, series: e.target.value })} className={`${sel} max-w-[240px]`} data-testid="analogs-regime-series">
          <option value="">Off</option>
          {macro.length === 0 && value.series && <option value={value.series}>{value.series}</option>}
          {[...new Set(macro.map((s) => s.category))].map((cat) => (
            <optgroup key={cat} label={cat}>
              {macro.filter((s) => s.category === cat).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </optgroup>
          ))}
        </select>
      </Hinted>
      {value.series && (
        <>
          <Hinted id="analogs-regime-mode">
            <select value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as RegimeMode })} className={sel} data-testid="analogs-regime-mode">
              <option value="direction">Rising or falling</option>
              <option value="history">High or low for its history</option>
              <option value="level">Above or below a level</option>
            </select>
          </Hinted>
          {value.mode === "direction" && (
            <Hinted id="analogs-regime-months">
              <select value={value.months} onChange={(e) => onChange({ ...value, months: Number(e.target.value) })} className={sel} data-testid="analogs-regime-months">
                {WINDOWS.map((m) => <option key={m} value={m}>over {m === 12 ? "1 year" : `${m} month${m === 1 ? "" : "s"}`}</option>)}
              </select>
            </Hinted>
          )}
          {value.mode === "level" && (
            <Hinted id="analogs-regime-level">
              <Input type="number" step="any" value={value.level} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ ...value, level: v }); }} className="h-6 w-20 text-[11px] font-mono px-1" data-testid="analogs-regime-level" />
            </Hinted>
          )}
        </>
      )}
    </div>
  );
}

/** One line on what the split shows, today's regime first. */
function regimeRead(x: Pick<RegimeHorizon, "a" | "b" | "luck" | "q">, names: [string, string], today: number, label: string, peers = false, u: ChangeUnitLabel = "%"): string {
  const pct = (v: number | null | undefined) => fmtOutcome(v, u);
  const count = (c: RegimeHorizon["a"]) => (peers ? (c as PoolRegimeCell).months : c.n);
  const side = (name: string, c: RegimeHorizon["a"]) => `${name}: ${c.n} episode${c.n === 1 ? "" : "s"}${peers ? ` in ${count(c)} month${count(c) === 1 ? "" : "s"}` : ""}, median ${pct(c.median)}, ${pct(c.vsNormal)} vs ordinary days there.`;
  const a = side(names[0], x.a), b = side(names[1], x.b);
  const both = today === -1 ? `${b} ${a}` : `${a} ${b}`;
  if (Math.min(count(x.a), count(x.b)) < THIN) return `${both} Too few${peers ? " separate months" : ""} in ${(count(x.a) < count(x.b) ? names[0] : names[1]).toLowerCase()} to compare at ${label}.`;
  if (x.luck == null) return `${both} The luck test couldn't run on this one.`;
  if (x.q != null && x.q < 0.1) return `${both} The gap is unlikely to be luck, even after allowing for every split here.`;
  if (x.luck < 0.05) return `${both} The gap looks better than chance alone, but not once you allow for every split here.`;
  return `${both} Random splits gave gaps this wide, so this isn't evidence that the regime matters.`;
}

export function AnalogRegimeTable({ regime, seriesName, hPick, hLabel, u }: { regime: RegimeResult; seriesName: string; hPick: number; hLabel: string; u?: ChangeUnitLabel }) {
  const pct = (v: number | null | undefined, d = 1) => fmtOutcome(v, u, d);
  const U = outUnit(u), D = diffUnit(u);
  const names = regimeNames(regime.spec);
  const todayName = regime.today === 1 ? names[0] : regime.today === -1 ? names[1] : "Neither";
  const value = regime.todayValue == null ? "no reading on the last bar" : `reading ${regime.todayValue.toFixed(2)}`;
  return (
    <div data-testid="analogs-regime">
      <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Split by {seriesName} at {hLabel}</div>
      <div className="text-[11px] mb-1" data-testid="analogs-regime-today">
        Today: <b>{todayName}</b> ({value}). Past bars: {names[0].toLowerCase()} {regime.daysA.toLocaleString()}, {names[1].toLowerCase()} {regime.daysB.toLocaleString()}, neither or no reading {regime.daysNone.toLocaleString()}.
      </div>
      <div className="overflow-x-auto">
        <table className="text-[11px] w-full" data-testid="analogs-regime-table">
          <thead>
            <tr className="text-muted-foreground text-left border-b border-border/40">
              {rth("setup", `Setup (fwd ${hLabel})`, `Each set of conditions takes two rows, one per regime; every column is measured at ${hLabel}.`, "left")}
              {rth("regime", "Regime", "Which regime the episodes started in. The highlighted row is today's regime.", "left")}
              {rth("n", `Episodes counted ${hLabel}`, { does: `Finished, non-overlapping episodes at ${hLabel} that started in this regime.`, read: `Yellow = fewer than ${THIN}.` })}
              {rth("median", `Median fwd ${hLabel} ${U}`, `Median ${hLabel} forward return after the episodes in this regime.`)}
              {rth("mean", `Avg fwd ${hLabel} ${U}`, `Average ${hLabel} forward return after the episodes in this regime.`)}
              {rth("hit", G.pctUp(hLabel), GH.pctUp(hLabel))}
              {rth("normal", `Avg any day in regime ${hLabel} ${U}`, `The stock's average ${hLabel} return over every day in this regime: the baseline for this row.`)}
              {rth("vsNormal", `${G.vsNormal(hLabel)} in regime (${D})`, { does: `Average ${hLabel} return after the episodes minus the every-day average in the same regime.`, read: "Compare this column between the two regimes, not the raw return: a regime that lifts the stock anyway doesn't count for the setup." })}
              {rth("gap", `Regime A − B (${D})`, { does: "The first regime's vs-normal minus the second's.", read: "How much better the setup did in the first regime than in the second, each against its own normal." })}
              {rth("luck", "Luck odds (slid regimes)", { does: "Share of slid regime series (the regime dates moved along history) that gave a gap at least this wide, either way.", read: "Lower is better: below 5% is unlikely to be luck." })}
              {rth("q", "Luck odds (adj. for splits)", { does: "The luck odds adjusted for every setup × horizon split checked in this run.", read: "Below 10% is the stronger evidence." })}
            </tr>
          </thead>
          <tbody>
            {regime.rows.map((r) => {
              const x = r.horizons[hPick];
              if (!x) return null;
              const line = (name: string, c: RegimeHorizon["a"], normal: number | null, isToday: boolean, top: boolean) => (
                <tr className={`font-mono ${top ? "" : "border-b border-border/20"} ${isToday ? "bg-primary/10" : ""}`} data-testid={`analogs-regime-row-${r.key}`}>
                  {top && <td rowSpan={2} className="py-1 pr-3 font-sans align-top">{r.label}</td>}
                  <td className="py-1 pr-3 font-sans whitespace-nowrap">{name}{isToday ? " (today)" : ""}</td>
                  <td className={`py-1 px-2 text-right ${c.n < THIN ? "text-yellow-400" : ""}`}>{c.n}</td>
                  <td className={`py-1 px-2 text-right ${tone(c.median)}`}>{pct(c.median)}</td>
                  <td className={`py-1 px-2 text-right ${tone(c.mean)}`}>{pct(c.mean)}</td>
                  <td className="py-1 px-2 text-right">{c.hit == null ? "—" : `${c.hit.toFixed(0)}%`}</td>
                  <td className="py-1 px-2 text-right text-muted-foreground">{pct(normal)}</td>
                  <td className={`py-1 px-2 text-right ${tone(c.vsNormal)}`}>{pct(c.vsNormal)}</td>
                  {top && (
                    <>
                      <td rowSpan={2} className={`py-1 px-2 text-right align-top ${tone(x.gap)}`}>{pct(x.gap)}</td>
                      <td rowSpan={2} className="py-1 px-2 text-right align-top">{share(x.luck)}</td>
                      <td rowSpan={2} className="py-1 px-2 text-right align-top">{share(x.q)}</td>
                    </>
                  )}
                </tr>
              );
              return (
                <Fragment key={r.key}>
                  {line(names[0], x.a, regime.normalA[hPick], regime.today === 1, true)}
                  {line(names[1], x.b, regime.normalB[hPick], regime.today === -1, false)}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="space-y-1 mt-1" data-testid="analogs-regime-reads">
        {regime.rows.map((r) => r.horizons[hPick] && (
          <div key={r.key} className="text-[11px]"><span className="font-medium">{r.label}.</span> {regimeRead(r.horizons[hPick], names, regime.today, hLabel, false, u)}</div>
        ))}
      </div>
      <div className="text-[10px] text-muted-foreground mt-1">
        Each episode takes the regime known on its first bar. "Avg any day in regime" is every day in that regime, so a regime that lifts the stock anyway doesn't count for the setup. "Regime A − B" is the first regime's "vs normal" minus the second's. The luck odds slide the regime dates along history, which keeps long regimes and bunched episodes as they are. Yellow means fewer than {THIN}.
      </div>
    </div>
  );
}

export function AnalogPeerRegimeTable({ regime, seriesName, horizons, hPick, u }: { regime: PoolRegimeResult; seriesName: string; horizons: { label: string }[]; hPick: number; u?: ChangeUnitLabel }) {
  const pct = (v: number | null | undefined, d = 1) => fmtOutcome(v, u, d);
  const U = outUnit(u), D = diffUnit(u);
  const names = regimeNames(regime.spec);
  const todayName = regime.today === 1 ? names[0] : regime.today === -1 ? names[1] : "Neither";
  const picked = regime.rows[hPick];
  return (
    <div data-testid="analogs-peers-regime">
      <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Peers split by {seriesName}</div>
      <div className="text-[11px] mb-1" data-testid="analogs-peers-regime-today">
        Today: <b>{todayName}</b>. Regime dates run {regime.from} to {regime.to}, from the stock above. Earlier peer dates aren't counted here.
      </div>
      {picked && <div className="text-[11px] mb-1" data-testid="analogs-peers-regime-read"><span className="font-medium">At {horizons[hPick]?.label}.</span> {regimeRead(picked, names, regime.today, horizons[hPick]?.label ?? "", true, u)}</div>}
      <div className="overflow-x-auto">
        <table className="text-[11px] w-full" data-testid="analogs-peers-regime-table">
          <thead>
            <tr className="text-muted-foreground text-left border-b border-border/40">
              {rth("h", "Fwd horizon", "Forward window for this pair of rows. The bold rows are the horizon picked above.", "left", "analogs-peers-regime-col")}
              {rth("regime", "Regime", "Which regime the episodes started in. The highlighted row is today's regime.", "left", "analogs-peers-regime-col")}
              {rth("n", "Episodes counted", "Finished, non-overlapping peer episodes at this horizon that started in this regime.", "right", "analogs-peers-regime-col")}
              {rth("names", "Names with episodes", "Peers with at least one counted episode in this regime.", "right", "analogs-peers-regime-col")}
              {rth("months", "Separate months", { does: "Distinct calendar months the episodes fall in: the real sample size, since peers move together.", read: `Yellow = fewer than ${THIN}.` }, "right", "analogs-peers-regime-col")}
              {rth("median", `Median fwd ${U}`, "Median forward return across the peer episodes in this regime.", "right", "analogs-peers-regime-col")}
              {rth("hit", G.pctUp(), GH.pctUp(), "right", "analogs-peers-regime-col")}
              {rth("normal", `Avg any day in regime ${U}`, "Average return of the matched peer episodes minus their vs-normal: each name's every-day average in this regime, weighted by its episodes.", "right", "analogs-peers-regime-col")}
              {rth("vsNormal", `${G.vsNormal()} in regime (${D})`, "Average return after the episodes minus each name's own every-day average in the same regime.", "right", "analogs-peers-regime-col")}
              {rth("gap", `Regime A − B (${D})`, "The first regime's vs-normal minus the second's: how much better the setup did in the first regime, each against its own normal.", "right", "analogs-peers-regime-col")}
              {rth("luck", "Luck odds (slid regimes)", { does: "Share of slid regime calendars (moved by the same amount for every name) that gave a gap at least this wide.", read: "Lower is better: below 5% is unlikely to be luck." }, "right", "analogs-peers-regime-col")}
              {rth("q", "Luck odds (adj. for horizons)", { does: "The luck odds adjusted for testing every horizon in this table.", read: "Below 10% is the stronger evidence." }, "right", "analogs-peers-regime-col")}
            </tr>
          </thead>
          <tbody>
            {regime.rows.map((x, i) => {
              const line = (name: string, c: PoolRegimeCell, isToday: boolean, top: boolean) => (
                <tr className={`font-mono ${top ? "" : "border-b border-border/20"} ${isToday ? "bg-primary/10" : ""} ${i === hPick ? "font-semibold" : ""}`}>
                  {top && <td rowSpan={2} className="py-1 pr-3 font-sans align-top">{horizons[i]?.label}</td>}
                  <td className="py-1 pr-3 font-sans whitespace-nowrap">{name}{isToday ? " (today)" : ""}</td>
                  <td className="py-1 px-2 text-right">{c.n.toLocaleString()}</td>
                  <td className="py-1 px-2 text-right">{c.names}</td>
                  <td className={`py-1 px-2 text-right ${c.months < THIN ? "text-yellow-400" : ""}`}>{c.months}</td>
                  <td className={`py-1 px-2 text-right ${tone(c.median)}`}>{pct(c.median)}</td>
                  <td className="py-1 px-2 text-right">{c.hit == null ? "—" : `${c.hit.toFixed(0)}%`}</td>
                  <td className="py-1 px-2 text-right text-muted-foreground">{pct(c.normal)}</td>
                  <td className={`py-1 px-2 text-right ${tone(c.vsNormal)}`}>{pct(c.vsNormal)}</td>
                  {top && (
                    <>
                      <td rowSpan={2} className={`py-1 px-2 text-right align-top ${tone(x.gap)}`}>{pct(x.gap)}</td>
                      <td rowSpan={2} className="py-1 px-2 text-right align-top">{share(x.luck)}</td>
                      <td rowSpan={2} className="py-1 px-2 text-right align-top">{share(x.q)}</td>
                    </>
                  )}
                </tr>
              );
              return (
                <Fragment key={x.h}>
                  {line(names[0], x.a, regime.today === 1, true)}
                  {line(names[1], x.b, regime.today === -1, false)}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-muted-foreground mt-1">
        Every name uses the same regime dates, and each episode is judged against that name's ordinary days in the regime. The luck odds slide the regime dates by the same amount for every name. Yellow means fewer than {THIN} separate months.
      </div>
    </div>
  );
}
