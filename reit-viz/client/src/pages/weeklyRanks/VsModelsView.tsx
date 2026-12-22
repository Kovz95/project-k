// Weekly Ranks › Vs models: your ranking next to the app's automated rankings (the Rank
// Matrix models), today and over time, and which ranked your names better afterwards.
import { formatClock } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { DirectionBadge, DIRECTION_HEADER, directionFilterColumn, directionSort } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import { getDates } from "@/lib/dataService";
import { RM_COLUMNS, type RMColKey } from "@/lib/rankMatrix";
import type { RMName } from "@/lib/rankMatrixRun";
import type { CloseMap, PriceBook } from "@/lib/rankScorecard";
import type { ChartPoint } from "@/lib/rankTrends";
import {
  CONSENSUS, DAILY, agreementOverTime, agreementWith, disagreements, mergeRuns, ranksByModel, runHas, summarizeVs, withDaily,
  type DailyDay, type ModelKey, type ModelRun, type VsSummary,
} from "@/lib/vsModels";
import { listsFor, type PlaceList } from "@/lib/dailyPlaces";
import { useDailyHistory, useDailyPlaces } from "@/lib/dailyRanksClient";
import { cancelModelRun, loadModelRuns, refreshNightly, startModelRun, useModelRuns, type StepKey } from "@/lib/vsModelsRun";
import { loadCloses, SC_BUCKETS, SC_HORIZONS, type ScBucket, type ScHorizon } from "@/pages/weeklyRanks/ScorecardView";
import { RankLineChart, RANK_PALETTE, type ChartSeries } from "@/pages/weeklyRanks/rankCharts";
import { WR_HINTS } from "@/lib/hints/weeklyRanks";

/** `daily` = the Daily Ranks list picked to compare with; 0 = the one that fits the ranking best. */
export interface VmSettings { horizon: ScHorizon; bucket: ScBucket; daily: number }
export const VM_DEFAULTS: VmSettings = { horizon: "1m", bucket: "q", daily: 0 };

const MODEL_KEYS: ModelKey[] = [CONSENSUS, ...RM_COLUMNS.map((c) => c.k), DAILY];
/** The rows to show: Daily Ranks only when a list holds these names. */
const keysFor = (runs: ModelRun[]) => MODEL_KEYS.filter((k) => k !== DAILY || runs.some((r) => r.daily));
const def = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!;
const labelOf = (k: ModelKey) => (k === CONSENSUS ? "Models' consensus" : k === DAILY ? "Daily Ranks" : def(k).label);
const headOf = (k: ModelKey) => (k === CONSENSUS ? "Consensus" : k === DAILY ? "Daily Ranks" : def(k).head);
// Daily Ranks is your own list, not a model: it takes the text colour, which no model has.
const colorOf = (k: ModelKey) => (k === DAILY ? "hsl(var(--foreground))" : RANK_PALETTE[MODEL_KEYS.indexOf(k) % RANK_PALETTE.length]);

const pct = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`);
const rhoTxt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`);
const POS = "text-emerald-800 dark:text-emerald-400", NEG = "text-rose-800 dark:text-rose-400", MUTED = "text-muted-foreground";
const signCls = (v: number | null | undefined) => (v == null ? MUTED : v > 0 ? POS : v < 0 ? NEG : MUTED);
const rhoCls = (v: number | null) => (v == null ? MUTED : v >= 0.3 ? POS : v <= -0.3 ? NEG : "");
const rhoWord = (v: number | null) => (v == null ? "too few names" : v >= 0.5 ? "agrees closely" : v >= 0.2 ? "agrees loosely" : v > -0.2 ? "unrelated" : v > -0.5 ? "leans against you" : "opposite to you");
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const STEP_LABEL = (k: StepKey) => (k === "prices" ? "Prices" : k === "history" ? "Past month-ends" : def(k).label);
const MISSING_WHY: Partial<Record<RMColKey, string>> = {
  seasonal: "it ranks a name against 3+ peers in the same subindustry",
  regime: "it needs the server's macro regimes data",
  earnings: "workbook names with reported prints only",
  harsi: "it reads each name's own candles on the server",
};
/** The day your HARSI pullback joined the models: a run from before it has no reading of it for that reason. */
const HARSI_ADDED = "2026-12-22";
const whyMissing = (k: RMColKey, run: ModelRun) => (k === "harsi" && run.at.slice(0, 10) < HARSI_ADDED ? "added after this run; the next run reads it" : MISSING_WHY[k]);
/** Shown beside the models, not in the consensus: Level proximity (not a view), your HARSI pullback (no record). */
const asideOf = (k: ModelKey) => (k === "level" ? " (not a view)" : k === "harsi" ? " (not counted)" : "");
const th = "sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground";

export interface VsModelsViewProps {
  rankingKey: string;
  order: string[];
  points: ChartPoint[];
  today: string;
  nameOf: (t: string) => string;
  rmNameOf: (t: string) => RMName;
  settings: VmSettings;
  setSettings: (s: VmSettings) => void;
}

export function VsModelsView(p: VsModelsViewProps) {
  const tv = useTimeView();
  const { blob, nightly, job, loaded } = useModelRuns();
  // A nightly run may have landed since the page loaded: re-read that store on open.
  useEffect(() => { void (loaded ? refreshNightly() : loadModelRuns()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saved = useMemo(() => mergeRuns(blob.runs[p.rankingKey] ?? [], nightly.runs[p.rankingKey] ?? []), [blob, nightly, p.rankingKey]);
  // Daily Ranks (its own nightly job): the list that fits this ranking, joined to each reading by date.
  const places = useDailyPlaces();
  const lists = useMemo(() => listsFor(places.data?.lists ?? [], p.order, p.rankingKey, p.settings.daily, 5), [places.data, p.order, p.rankingKey, p.settings.daily]);
  const list = lists[0] ?? null;
  const past = useDailyHistory(list);
  const days = useMemo<DailyDay[]>(() => (!list || !past.data ? [] : past.data.dates.map((date, i) => ({
    date, kind: past.data!.kinds[i], n: past.data!.counts[i],
    places: Object.fromEntries(Object.entries(past.data!.r).flatMap(([t, v]) => (v[i] == null ? [] : [[t, v[i]!]]))),
  }))), [list, past.data]);
  const runs = useMemo(() => withDaily(saved, days), [saved, days]);
  const nightlyNote = nightly.status
    ? `Runs automatically every trading night after the close · last nightly run ${fmtDate(nightly.status.date || nightly.status.at.slice(0, 10))} at ${formatClock(nightly.status.at, tv)}${nightly.status.rankings[p.rankingKey] ? `: ${nightly.status.rankings[p.rankingKey]}` : " (this ranking wasn't in it yet)"}`
    : "Runs automatically every trading night after the close (from tonight, for rankings with 5+ names).";
  // Today's comparison reads the newest list, even when the models last ran a day or two before it.
  const latest = useMemo<ModelRun | null>(() => {
    const r = [...saved].reverse().find((x) => x.kind === "live") ?? null;
    return r && list ? { ...r, daily: { date: list.date, kind: "live", n: list.n, places: Object.fromEntries(Object.entries(list.names).map(([t, v]) => [t, v[0]])) } } : r;
  }, [saved, list]);
  const mine = job && job.key === p.rankingKey ? job : null;
  const busyElsewhere = !!job?.running && job.key !== p.rankingKey;
  const tooFew = p.order.length < 5;

  const run = () => { void startModelRun({ key: p.rankingKey, order: p.order, points: p.points, today: p.today, nameOf: p.rmNameOf }); };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-3 space-y-4" data-testid="wr-vm-view">
      {/* ── Run bar ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        {mine?.running ? (
          <Hinted id="wr-vm-cancel"><button type="button" onClick={cancelModelRun} data-testid="wr-vm-cancel"
            className="h-7 px-2 rounded border border-border flex items-center gap-1 hover:bg-muted"><Square className="w-3 h-3" /> Cancel</button></Hinted>
        ) : (
          <Hinted id="wr-vm-run"><button type="button" onClick={run} disabled={tooFew || busyElsewhere || !loaded} data-testid="wr-vm-run"
            className="h-7 px-2 rounded border border-primary bg-primary text-primary-foreground flex items-center gap-1 disabled:opacity-50">
            <Play className="w-3 h-3" /> {latest?.date === p.today ? "Run the models again" : "Run the models for today"}
          </button></Hinted>
        )}
        <span className={MUTED} data-testid="wr-vm-last">
          {!loaded ? "Loading saved runs…"
            : latest ? `Latest reading ${latest.date === p.today ? "today" : fmtDate(latest.date)} at ${formatClock(latest.at, tv)} (${latest.by === "nightly" ? "nightly run" : "your run"}) · ${runs.length} saved model reading${runs.length === 1 ? "" : "s"} for this ranking`
            : "No run yet for this ranking. A run takes about a minute; each model uses the settings its own page last used (as Rank Matrix)."}
        </span>
        {busyElsewhere && <span className={MUTED}>Another ranking's run is in progress.</span>}
      </div>
      {loaded && <div className={`text-[10.5px] ${MUTED}`} data-testid="wr-vm-nightly">{nightlyNote}</div>}
      {mine && (mine.running || mine.error || Object.values(mine.steps).some((s) => s?.status === "error")) && (
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[10.5px]" data-testid="wr-vm-progress">
          {mine.running && <Loader2 className="w-3 h-3 animate-spin" />}
          {(Object.entries(mine.steps) as Array<[StepKey, NonNullable<(typeof mine.steps)[StepKey]>]>).map(([k, s]) => (
            <span key={k} className={s.status === "error" ? NEG : s.status === "done" ? MUTED : ""} title={s.error ?? ""} data-testid={`wr-vm-step-${k}`}>
              {STEP_LABEL(k)} {s.status === "done" ? "✓" : s.status === "error" ? "— failed" : s.total ? `${s.done}/${s.total}` : "…"}
            </span>
          ))}
          {mine.error && <span className={NEG} data-testid="wr-vm-error">{mine.error}</span>}
        </div>
      )}
      {tooFew && <div className={`text-[11px] ${MUTED}`} data-testid="wr-vm-too-few">Rank at least 5 names to compare them with the models.</div>}

      {latest ? <TodaySection {...p} run={latest} list={list} lists={lists} /> : loaded && !mine?.running && (
        <div className="rounded border border-border bg-card/40 px-3 py-2 text-[11px] text-muted-foreground" data-testid="wr-vm-empty">
          Run the models to see how your order compares with each automated ranking in the app (the Rank Matrix models), scored on the names in this ranking. The first run also rebuilds month-ends back to your first saved snapshot or recorded day, so the over-time chart and the scoring below start with some history.
        </div>
      )}
      {runs.length > 0 && <OverTimeSection points={p.points} runs={runs} />}
      {runs.length > 0 && <WhoWasRight {...p} runs={runs} />}
    </div>
  );
}

// ── Today ──────────────────────────────────────────────────────────────────

interface TodayRow { t: string; you: number; cons: number | null; gap: number | null; daily: number | null; ranks: Partial<Record<RMColKey, number>> }

function TodaySection(p: VsModelsViewProps & { run: ModelRun; list: PlaceList | null; lists: PlaceList[] }) {
  const { run, order, list } = p;
  const keys = useMemo(() => MODEL_KEYS.filter((k) => runHas(run, k)), [run]);
  const missing = useMemo(() => RM_COLUMNS.map((c) => c.k).filter((k) => !run.cols.includes(k)), [run]);
  const agree = useMemo(() => keys.map((k) => ({ k, ...agreementWith(order, run, k) })), [keys, order, run]);
  const ranks = useMemo(() => ranksByModel(order, run), [order, run]);
  const dis = useMemo(() => disagreements(order, run), [order, run]);
  const disMap = useMemo(() => new Map(dis.map((d) => [d.ticker, d])), [dis]);
  const rows = useMemo<TodayRow[]>(() => order.map((t, i) => {
    const r: TodayRow["ranks"] = {};
    for (const k of run.cols) { const v = ranks.get(k)?.get(t); if (v != null) r[k] = v; }
    return { t, you: i + 1, cons: ranks.get(CONSENSUS)?.get(t) ?? null, gap: disMap.get(t)?.gap ?? null, daily: ranks.get(DAILY)?.get(t) ?? null, ranks: r };
  }), [order, run, ranks, disMap]);
  const counts = useMemo(() => new Map(keys.map((k) => [k, ranks.get(k)?.size ?? 0])), [keys, ranks]);
  const big = Math.max(3, Math.round(dis.length / 4));
  const moreBull = useMemo(() => dis.filter((d) => d.gap >= big).sort((a, b) => b.gap - a.gap).slice(0, 6), [dis, big]);
  const moreBear = useMemo(() => dis.filter((d) => d.gap <= -big).sort((a, b) => a.gap - b.gap).slice(0, 6), [dis, big]);

  // Chart says: each name's own-chart up/down (absolute) next to the relative ranks.
  const { get: dirOf } = useAbsDirection(order);
  const cols = useMemo<FilterColumn<TodayRow>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.t },
    { key: "name", type: "text", label: "Name", get: (r) => p.nameOf(r.t) },
    { key: "you", type: "num", label: "You", get: (r) => r.you },
    { key: "consensus", type: "num", label: "Consensus", get: (r) => r.cons },
    { key: "gap", type: "num", label: "You vs models", get: (r) => r.gap },
    ...(list ? [{ key: "daily", type: "num", label: "Daily Ranks", get: (r) => r.daily } satisfies FilterColumn<TodayRow>] : []),
    directionFilterColumn<TodayRow>((r) => dirOf(r.t), "chart"),
    ...run.cols.map((k): FilterColumn<TodayRow> => ({ key: k, type: "num", label: headOf(k), get: (r) => r.ranks[k] ?? null })),
  ], [run.cols, p.nameOf, dirOf, list]);
  const cf = useColumnFilters(cols, { persistKey: "weekly-ranks-vm-today" });
  const sort = useTableSort<TodayRow>("", "asc", "asc", "wr-vm-today");
  const shown = useMemo(() => sort.apply(cf.apply(rows), (r, k) => {
    switch (k) {
      case "ticker": return r.t;
      case "name": return p.nameOf(r.t);
      case "you": return r.you;
      case "consensus": return r.cons;
      case "gap": return r.gap;
      case "daily": return r.daily;
      case "chart": return directionSort(dirOf(r.t));
      default: return r.ranks[k as RMColKey] ?? null;
    }
  }), [rows, cf.apply, sort.apply, p.nameOf, dirOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const tier = (rank: number | undefined | null, n: number) => (rank == null || n < 5 ? "" : rank <= Math.ceil(n / 5) ? POS : rank > n - Math.ceil(n / 5) ? NEG : "");

  return (
    <section className="space-y-2" data-testid="wr-vm-today">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Today · your order vs the models {run.date !== p.today && <span className="normal-case font-normal text-amber-800 dark:text-amber-400" data-testid="wr-vm-stale">(model readings from {fmtDate(run.date)}; run the models for today's)</span>}
      </div>
      <div className="flex gap-2 flex-wrap" data-testid="wr-vm-agree">
        {agree.map((a) => (
          <div key={a.k} className={`rounded border px-2 py-1 min-w-[118px] ${a.k === CONSENSUS ? "border-primary/60 bg-primary/[0.05]" : "border-border bg-card/40"}`} data-testid={`wr-vm-agree-${a.k}`}
            title={`${labelOf(a.k)}: rank correlation with your order over the ${a.n} names it scores (+1 = same order, 0 = unrelated, −1 = reversed).${a.k === "level" ? " Level proximity says how close a name is to support — not a bullish or bearish view." : ""}${a.k === "harsi" ? " Your HARSI pullback is shown, not in the consensus: its own test found no record." : ""}${a.k === CONSENSUS ? " Consensus = the average percentile of the directional models (Level proximity and your HARSI pullback aren't counted)." : ""}${a.k === DAILY && list ? ` From your “${list.name}” list, closes of ${fmtDate(list.date)}. It isn't one of the models and isn't in the consensus.` : ""}`}>
            <div className="text-[10px] text-muted-foreground truncate">{headOf(a.k)}{asideOf(a.k)}</div>
            <div className="flex items-baseline gap-1.5">
              <span className={`font-mono text-sm font-semibold ${rhoCls(a.rho)}`} data-testid={`wr-vm-rho-${a.k}`}>{rhoTxt(a.rho)}</span>
              <span className="text-[10px] text-muted-foreground">{rhoWord(a.rho)} · {a.n}</span>
            </div>
          </div>
        ))}
      </div>

      {list && (
        <div className={`flex items-center gap-1.5 flex-wrap text-[10.5px] ${MUTED}`} data-testid="wr-vm-daily-note">
          <span>Daily Ranks is your saved list</span>
          {p.lists.length > 1 ? (
            <Hinted id="wr-vm-daily-list"><select value={list.id} onChange={(e) => p.setSettings({ ...p.settings, daily: Number(e.target.value) })} data-testid="wr-vm-daily-list" aria-label="Daily Ranks list to compare with"
              className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground max-w-[220px]">
              {[...p.lists].sort((a, b) => a.id - b.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></Hinted>
          ) : <b className="font-medium text-foreground">{list.name}</b>}
          <span>: {list.n} names, {list.judging}, closes of {fmtDate(list.date)}. It isn't one of the models and isn't in the consensus. <a href="#/daily-ranks" className="underline underline-offset-2 hover:text-foreground">Open Daily Ranks</a></span>
        </div>
      )}

      {missing.length > 0 && (
        <div className={`text-[10.5px] ${MUTED}`} data-testid="wr-vm-missing">
          No reading for these names from: {missing.map((k) => `${def(k).label}${whyMissing(k, run) ? ` (${whyMissing(k, run)})` : ""}`).join(", ")}.
        </div>
      )}

      {(moreBull.length > 0 || moreBear.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
          {([["wr-vm-more", "You rank higher than the models", moreBull], ["wr-vm-less", "You rank lower than the models", moreBear]] as const).map(([id, title, list]) => (
            <div key={id} className="rounded border border-border bg-card/30 px-2 py-1.5" data-testid={id}>
              <div className="text-[10px] text-muted-foreground mb-1">{title} (by {big}+ places)</div>
              {list.length === 0 ? <div className={MUTED}>None by that much.</div> : (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                  {list.map((d) => (
                    <span key={d.ticker} className="font-mono" data-testid={`wr-vm-dis-${d.ticker}`} title={`${d.ticker} ${p.nameOf(d.ticker)}: you #${d.yourRank}, models' consensus #${d.modelRank}`}>
                      <span className="font-semibold">{d.ticker}</span> <span className={MUTED}>#{d.yourRank} vs #{d.modelRank}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="border border-border rounded overflow-auto max-h-[60vh]" data-scroll-table="">
        <ColumnFilterBar cf={cf} shown={shown.length} total={rows.length} className="px-2 py-1 border-b border-border bg-card/30" />
        <table className="w-full text-xs" data-testid="wr-vm-table">
          <thead className={th}>
            <tr>
              {([["ticker", "Ticker", "left"], ["name", "Name", "left"], ["you", "You", "right"], ["consensus", "Consensus", "right"], ["gap", "You vs models", "right"], ...(list ? [["daily", "Daily Ranks", "right"] as const] : []), ["chart", DIRECTION_HEADER, "left"]] as const).map(([k, label, al]) => (
                <th key={k} className={`p-1.5 align-bottom ${al === "right" ? "text-right" : "text-left"}`}>
                  <SortHeader label={label} columnKey={k} sort={sort} align={al} hint={WR_HINTS[`wr-vm-col-${k}`]} hintId={`wr-vm-col-${k}`} filter={<ColumnFilterButton cf={cf} columnKey={k} rows={rows} />} />
                </th>
              ))}
              {run.cols.map((k) => (
                <th key={k} className="p-1.5 align-bottom text-right">
                  <SortHeader label={headOf(k)} columnKey={k} sort={sort} align="right" hint={WR_HINTS[`wr-vm-col-${k}`]} hintId={`wr-vm-col-${k}`} filter={<ColumnFilterButton cf={cf} columnKey={k} rows={rows} />} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.t} className="border-t border-border/40 hover:bg-card/60" data-testid={`wr-vm-row-${r.t}`}>
                <td className="p-1.5 font-mono font-semibold whitespace-nowrap">
                  {r.t}<OpenInChartsButton ticker={r.t} source="Weekly Ranks" className="ml-1.5" testId={`wr-vm-open-charts-${r.t}`} />
                </td>
                <td className="p-1.5 text-muted-foreground truncate max-w-[200px]">{p.nameOf(r.t)}</td>
                <td className="p-1.5 text-right font-mono" data-testid={`wr-vm-you-${r.t}`}>{r.you}</td>
                <td className={`p-1.5 text-right font-mono ${tier(r.cons, counts.get(CONSENSUS) ?? 0)}`} data-testid={`wr-vm-cons-${r.t}`}>{r.cons ?? <span className={MUTED}>—</span>}</td>
                <td className={`p-1.5 text-right font-mono ${r.gap != null && Math.abs(r.gap) >= big ? "font-semibold" : ""}`} data-testid={`wr-vm-gap-${r.t}`}>
                  {r.gap == null ? <span className={MUTED}>—</span> : r.gap === 0 ? "0" : `${r.gap > 0 ? "+" : ""}${r.gap}`}
                </td>
                {list && <td className={`p-1.5 text-right font-mono ${tier(r.daily, counts.get(DAILY) ?? 0)}`} title={list.names[r.t] ? `#${list.names[r.t][0]} of ${list.n} on ${list.name}` : `Not on ${list.name}`} data-testid={`wr-vm-daily-${r.t}`}>{r.daily ?? <span className={MUTED}>—</span>}</td>}
                <td className="p-1.5 text-left"><DirectionBadge cell={dirOf(r.t)} testId={`wr-vm-chart-says-${r.t}`} /></td>
                {run.cols.map((k) => (
                  <td key={k} className={`p-1.5 text-right font-mono ${tier(r.ranks[k], counts.get(k) ?? 0)}`} data-testid={`wr-vm-cell-${r.t}-${k}`}>
                    {r.ranks[k] ?? <span className={MUTED}>—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-muted-foreground">
        Each model column is that model's rank of your names (1 = it likes it most), among the names it scores; green = its top fifth, red = its bottom fifth. You vs models: + means you rank the name higher than the consensus does.{list ? " Daily Ranks is read the same way: the names' order on that list, counted among yours." : ""}
      </div>
    </section>
  );
}

// ── Over time ──────────────────────────────────────────────────────────────

function OverTimeSection({ points, runs }: { points: ChartPoint[]; runs: ModelRun[] }) {
  const [hidden, setHidden] = useState<ModelKey[]>(["level"]);
  const keys = useMemo(() => keysFor(runs), [runs]);
  const ser = useMemo(() => agreementOverTime(points, runs, keys), [points, runs, keys]);
  const series: ChartSeries[] = useMemo(() => keys.filter((k) => !hidden.includes(k) && ser.series.get(k)!.some((v) => v != null))
    .map((k) => ({ key: k, label: headOf(k), values: ser.series.get(k)!, color: colorOf(k), strong: true })), [ser, hidden, keys]);
  const toggle = (k: ModelKey) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]));
  const tip = (s: ChartSeries, i: number) => {
    const v = s.values[i], day = ser.daily[i];
    if (s.key === DAILY) return v == null || !day ? `Daily Ranks: no list for ${ser.dates[i]}` : `Daily Ranks: ${rhoTxt(v)} (${rhoWord(v)}) on ${ser.dates[i]} — list of ${day.date}, ${day.kind === "rebuilt" ? "filled in later from data up to that day" : "made that evening"}`;
    return `${labelOf(s.key as ModelKey)}: ${v == null ? "no reading" : `${rhoTxt(v)} (${rhoWord(v)})`} on ${ser.dates[i]} — ${ser.kinds[i] === "rebuilt" ? "rebuilt from data up to that month-end" : ser.by[i] === "nightly" ? "nightly run after the close" : "your run that day"}`;
  };
  const rebuilt = ser.kinds.filter((k) => k === "rebuilt").length;
  return (
    <section className="space-y-2" data-testid="wr-vm-ot">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Over time · how closely each model agreed with your order</div>
      <div className="flex items-center gap-1 flex-wrap text-[10.5px]">
        {keys.map((k) => {
          const off = hidden.includes(k);
          return (
            <Hinted key={k} id="wr-vm-ot-chip"><button type="button" onClick={() => toggle(k)} data-testid={`wr-vm-ot-chip-${k}`} data-on={off ? "false" : "true"}
              className={`px-1.5 h-6 rounded border flex items-center gap-1 ${off ? "border-border text-muted-foreground" : "border-border bg-card"}`}>
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: off ? "transparent" : colorOf(k), border: `1px solid ${colorOf(k)}` }} />{headOf(k)}
            </button></Hinted>
          );
        })}
      </div>
      {ser.dates.length < 2 ? (
        <div className="rounded border border-border bg-card/40 px-3 py-2 text-[11px] text-muted-foreground" data-testid="wr-vm-ot-empty">
          One reading so far. Each day you run the models adds a point, and month-ends since your first saved snapshot or recorded day are rebuilt from each model's own history, so the lines fill in as your ranking's history grows.
        </div>
      ) : (
        <div className="rounded border border-border bg-card/30 p-2">
          <RankLineChart dates={ser.dates} series={series} yMin={-1} yMax={1} invert={false} yTicks={[-1, -0.5, 0, 0.5, 1]} fmtY={(v) => (v === 0 ? "0" : v.toFixed(1))} height={280} tooltip={tip} testId="wr-vm-ot-chart" />
          <div className="text-[10px] text-muted-foreground px-1" data-testid="wr-vm-ot-note">
            Rank correlation with your order as it stood that day: +1 = same order, 0 = unrelated, −1 = reversed. {rebuilt > 0 && `${rebuilt} month-end point${rebuilt === 1 ? " is" : "s are"} rebuilt from each model's own point-in-time history (Analogs and Macro regime can't be rebuilt, so they start with your first run).`}
          </div>
        </div>
      )}
    </section>
  );
}

// ── Who was right ──────────────────────────────────────────────────────────

function WhoWasRight(p: VsModelsViewProps & { runs: ModelRun[] }) {
  const { runs } = p;
  const h = SC_HORIZONS.find((x) => x.v === p.settings.horizon)?.h ?? 21;
  const b = SC_BUCKETS.find((x) => x.v === p.settings.bucket)?.b ?? SC_BUCKETS[2].b;
  const names = useMemo(() => { const s = new Set<string>(); for (const r of runs) for (const t of Object.keys(r.rows)) s.add(t); return [...s].sort(); }, [runs]);
  const [pb, setPb] = useState<PriceBook | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const namesKey = names.join(",");
  useEffect(() => {
    let alive = true;
    if (!names.length) { setPb(null); return; }
    setProgress({ done: 0, total: names.length });
    void (async () => {
      const dates = await getDates();
      const closes = new Map<string, CloseMap>();
      let next = 0, done = 0;
      await Promise.all(Array.from({ length: Math.min(6, names.length) }, async () => {
        while (alive && next < names.length) { const t = names[next++]; closes.set(t, await loadCloses(t)); done++; if (alive) setProgress({ done, total: names.length }); }
      }));
      if (alive) setPb({ dates, closes });
    })();
    return () => { alive = false; };
  }, [namesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const sums = useMemo<VsSummary[]>(() => (pb ? keysFor(runs).map((k) => summarizeVs(p.points, runs, k, h, pb, b)) : []), [pb, p.points, runs, h, b]);
  const sort = useTableSort<VsSummary>("", "desc", "desc", "wr-vm-score");
  const shown = useMemo(() => sort.apply(sums, (s, k) => {
    switch (k) {
      case "model": return headOf(s.k);
      case "dates": return s.dates;
      case "yspread": return s.youSpread;
      case "mspread": return s.modelSpread;
      case "yic": return s.youIc;
      case "mic": return s.modelIc;
      case "won": return s.dates ? s.youWon / s.dates : null;
      default: return null;
    }
  }), [sums, sort.apply]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<ModelKey | null>(null);
  const scored = sums.some((s) => s.dates > 0);
  const horizonLabel = SC_HORIZONS.find((x) => x.v === p.settings.horizon)?.label ?? "";

  return (
    <section className="space-y-2" data-testid="wr-vm-score">
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-muted-foreground">Who was right · same names, same window</span>
        <span className={MUTED}>window</span>
        <Hinted id="wr-vm-horizon"><select value={p.settings.horizon} onChange={(e) => p.setSettings({ ...p.settings, horizon: e.target.value as ScHorizon })} data-testid="wr-vm-horizon"
          className="h-6 bg-background border border-border rounded px-1 text-[11px]">
          {SC_HORIZONS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
        </select></Hinted>
        <span className={MUTED}>buckets</span>
        <Hinted id="wr-vm-bucket"><select value={p.settings.bucket} onChange={(e) => p.setSettings({ ...p.settings, bucket: e.target.value as ScBucket })} data-testid="wr-vm-bucket"
          className="h-6 bg-background border border-border rounded px-1 text-[11px]">
          {SC_BUCKETS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
        </select></Hinted>
        {!pb && <span className={`${MUTED} flex items-center gap-1`}><Loader2 className="w-3 h-3 animate-spin" /> prices {progress.done}/{progress.total}</span>}
      </div>
      {pb && !scored && (
        <div className="rounded border border-border bg-card/40 px-3 py-2 text-[11px] text-muted-foreground" data-testid="wr-vm-score-empty">
          Nothing to score at “{horizonLabel}” yet: a reading is scored once that window has passed after it. Pick a shorter window, or come back as runs age.
        </div>
      )}
      {pb && scored && (
        <>
          <div className="border border-border rounded overflow-auto max-h-[50vh]" data-scroll-table="">
            <table className="w-full text-xs" data-testid="wr-vm-score-table">
              <thead className={th}>
                <tr>
                  {([["model", "Model", "left"], ["dates", "Dates scored", "right"], ["yspread", "Your spread", "right"], ["mspread", "Model spread", "right"], ["yic", "Your IC", "right"], ["mic", "Model IC", "right"], ["won", "You did better", "right"]] as const).map(([k, label, al]) => (
                    <th key={k} className={`p-1.5 align-bottom ${al === "right" ? "text-right" : "text-left"}`}>
                      <SortHeader label={label} columnKey={k} sort={sort} align={al} hint={WR_HINTS[`wr-vm-sc-col-${k}`]} hintId={`wr-vm-sc-col-${k}`} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <ScoreRows key={s.k} s={s} open={open === s.k} onToggle={() => setOpen(open === s.k ? null : s.k)} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[10px] text-muted-foreground">
            For each reading (one a week at most, so overlapping windows don't count many times), your order then and the model's order are scored on the same names over the {horizonLabel.toLowerCase()} after it. Spread = average return of the top bucket minus the bottom bucket; IC = rank correlation with the returns. Click a row for each date.
          </div>
        </>
      )}
    </section>
  );
}

function ScoreRows({ s, open, onToggle }: { s: VsSummary; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className={`border-t border-border/40 ${s.dates ? "cursor-pointer hover:bg-card/60" : ""} ${open ? "bg-primary/[0.06]" : ""}`} onClick={s.dates ? onToggle : undefined} data-testid="wr-vm-score-row" data-key={s.k}>
        <td className="p-1.5 whitespace-nowrap">
          <span className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle" style={{ background: colorOf(s.k) }} />{labelOf(s.k)}{asideOf(s.k) ? <span className={MUTED}>{asideOf(s.k)}</span> : null}
        </td>
        <td className="p-1.5 text-right font-mono">{s.dates}</td>
        <td className={`p-1.5 text-right font-mono ${signCls(s.youSpread)}`} data-testid={`wr-vm-sc-you-${s.k}`}>{pct(s.youSpread)}</td>
        <td className={`p-1.5 text-right font-mono ${signCls(s.modelSpread)}`} data-testid={`wr-vm-sc-model-${s.k}`}>{pct(s.modelSpread)}</td>
        <td className={`p-1.5 text-right font-mono ${signCls(s.youIc)}`}>{rhoTxt(s.youIc)}</td>
        <td className={`p-1.5 text-right font-mono ${signCls(s.modelIc)}`}>{rhoTxt(s.modelIc)}</td>
        <td className="p-1.5 text-right font-mono" data-testid={`wr-vm-sc-won-${s.k}`}>{s.dates ? `${s.youWon} of ${s.dates}` : "—"}</td>
      </tr>
      {open && (
        <tr data-testid="wr-vm-score-detail">
          <td colSpan={7} className="p-0">
            <table className="w-full text-[11px] bg-card/30">
              <thead className="text-[10px] text-muted-foreground">
                <tr>
                  <th className="text-left p-1 pl-6 font-normal">Date</th><th className="text-left p-1 font-normal">Reading</th><th className="text-right p-1 font-normal">Names</th>
                  <th className="text-right p-1 font-normal">Your spread</th><th className="text-right p-1 font-normal">Model spread</th>
                  <th className="text-right p-1 font-normal">Your IC</th><th className="text-right p-1 font-normal">Model IC</th>
                </tr>
              </thead>
              <tbody>
                {[...s.rows].reverse().map((r) => (
                  <tr key={r.date} className="border-t border-border/30">
                    <td className="p-1 pl-6 font-mono">{r.date}</td>
                    <td className="p-1 text-muted-foreground">{s.k === DAILY ? (r.kind === "rebuilt" ? "list filled in later" : "that evening's list") : r.kind === "rebuilt" ? "rebuilt month-end" : r.by === "nightly" ? "nightly run" : "your run"}</td>
                    <td className="p-1 text-right font-mono">{r.n}</td>
                    <td className={`p-1 text-right font-mono ${signCls(r.you.spread)} ${r.you.spread! > r.model.spread! ? "font-semibold" : ""}`}>{pct(r.you.spread)}</td>
                    <td className={`p-1 text-right font-mono ${signCls(r.model.spread)} ${r.model.spread! > r.you.spread! ? "font-semibold" : ""}`}>{pct(r.model.spread)}</td>
                    <td className={`p-1 text-right font-mono ${signCls(r.you.ic)}`}>{rhoTxt(r.you.ic)}</td>
                    <td className={`p-1 text-right font-mono ${signCls(r.model.ic)}`}>{rhoTxt(r.model.ic)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
