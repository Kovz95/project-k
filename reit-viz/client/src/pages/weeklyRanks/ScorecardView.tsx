// Weekly Ranks › Scorecard — did the saved rankings and the calls work afterwards?
// docs/weekly-ranks-history-plan.md §3. Engines: lib/rankScorecard (returns,
// spread, IC, pairs right, call hits) and lib/rankHistory (which calls to score).
import { useEffect, useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { getCloseIndexMap, getDates } from "@/lib/dataService";
import { callInstances, sortSnapshots, type CallEvent, type CallInstance, type CallMeta, type HistSnapshot } from "@/lib/rankHistory";
import { scoreRanking, scoreCalls, type Bucket, type Horizon, type PriceBook, type RankingScore, type CallScore, type CloseMap } from "@/lib/rankScorecard";
import { WR_HINTS } from "@/lib/hints/weeklyRanks";
import { onDataCleared } from "@/lib/dataCaches";

export type ScHorizon = "since" | "1w" | "1m" | "3m" | "6m" | "1y";
export type ScBucket = "5" | "10" | "q" | "t";
export type ScScope = "all" | "live";
export interface ScSettings { horizon: ScHorizon; bucket: ScBucket; scope: ScScope }
export const SC_DEFAULTS: ScSettings = { horizon: "since", bucket: "q", scope: "all" };
export const SC_HORIZONS: Array<{ v: ScHorizon; label: string; h: Horizon }> = [
  { v: "since", label: "Since then", h: "since" },
  { v: "1w", label: "1 week", h: 5 },
  { v: "1m", label: "1 month", h: 21 },
  { v: "3m", label: "3 months", h: 63 },
  { v: "6m", label: "6 months", h: 126 },
  { v: "1y", label: "1 year", h: 252 },
];
export const SC_BUCKETS: Array<{ v: ScBucket; label: string; b: Bucket }> = [
  { v: "5", label: "Top / bottom 5", b: { kind: "n", n: 5 } },
  { v: "10", label: "Top / bottom 10", b: { kind: "n", n: 10 } },
  { v: "q", label: "Top / bottom fifth", b: { kind: "frac", frac: 0.2 } },
  { v: "t", label: "Top / bottom third", b: { kind: "frac", frac: 1 / 3 } },
];

export interface ScorecardViewProps {
  snapshots: HistSnapshot[];
  order: string[];
  pins: Array<[string, string]>;
  pinMeta: Record<string, CallMeta>;
  log: CallEvent[];
  nameOf: (t: string) => string;
  settings: ScSettings;
  setSettings: (s: ScSettings) => void;
}

// Closes are cached for the session (the data layer caches too; this skips the
// re-map). Keyed by symbol; a data-mode switch reloads the page anyway.
const closeCache = new Map<string, Promise<CloseMap>>();
onDataCleared(() => closeCache.clear());
export const loadCloses = (t: string) => {
  let p = closeCache.get(t);
  if (!p) { p = getCloseIndexMap(t).catch(() => new Map<number, number>()); closeCache.set(t, p); }
  return p;
};

const pct = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`);
const signCls = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "text-muted-foreground");
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const x100 = (v: number | null) => (v == null ? null : v * 100); // filters work in the displayed units (%)

interface SnapRow { snap: HistSnapshot; s: RankingScore }
type CallRow = CallScore<CallInstance>;

export function ScorecardView(p: ScorecardViewProps) {
  const { horizon, bucket, scope } = p.settings;
  const h = SC_HORIZONS.find((x) => x.v === horizon)?.h ?? "since";
  const b = SC_BUCKETS.find((x) => x.v === bucket)?.b ?? SC_BUCKETS[2].b;

  // ── Which names need prices: every snapshot's names + every scored call's legs.
  const { instances, undated } = useMemo(() => callInstances(p.log, p.snapshots, p.pins, p.pinMeta), [p.log, p.snapshots, p.pins, p.pinMeta]);
  const names = useMemo(() => {
    const s = new Set<string>();
    for (const sn of p.snapshots) sn.order.forEach((t) => s.add(t));
    for (const c of instances) { s.add(c.a); s.add(c.b); }
    return [...s].sort();
  }, [p.snapshots, instances]);

  const [pb, setPb] = useState<PriceBook | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const namesKey = names.join(","); // reload only when the SET of names changes
  useEffect(() => {
    let alive = true;
    if (!names.length) { setPb(null); return; }
    setProgress({ done: 0, total: names.length });
    void (async () => {
      const dates = await getDates();
      const closes = new Map<string, CloseMap>();
      let next = 0, done = 0;
      const worker = async () => {
        while (alive && next < names.length) {
          const t = names[next++];
          closes.set(t, await loadCloses(t));
          done++;
          if (alive) setProgress({ done, total: names.length });
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, names.length) }, worker));
      if (alive) setPb({ dates, closes });
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namesKey]);

  // ── Rankings ──────────────────────────────────────────────────────────────
  const snapRows = useMemo<SnapRow[]>(() => (pb ? sortSnapshots(p.snapshots).reverse().map((snap) => ({ snap, s: scoreRanking(snap.order, snap.date, h, pb, b) })) : []), [pb, p.snapshots, h, b]);
  const scored = snapRows.filter((r) => r.s.spread != null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
  const avgSpread = avg(scored.map((r) => r.s.spread!));
  const avgIc = avg(scored.filter((r) => r.s.ic != null).map((r) => r.s.ic!));
  const posShare = scored.length ? scored.filter((r) => r.s.spread! > 0).length / scored.length : null;

  const snapCols = useMemo<FilterColumn<SnapRow>[]>(() => [
    { key: "date", type: "text", label: "Dated", get: (r) => r.snap.date },
    { key: "name", type: "text", label: "Snapshot", get: (r) => r.snap.name },
    { key: "n", type: "num", label: "Names priced", get: (r) => r.s.n },
    { key: "top", type: "num", label: "Top return", get: (r) => x100(r.s.top) },
    { key: "bottom", type: "num", label: "Bottom return", get: (r) => x100(r.s.bottom) },
    { key: "spread", type: "num", label: "Spread", get: (r) => x100(r.s.spread) },
    { key: "ic", type: "num", label: "Rank IC", get: (r) => r.s.ic },
    { key: "pairs", type: "num", label: "Pairs right", get: (r) => x100(r.s.pairsRight) },
  ], []);
  const cfSnaps = useColumnFilters(snapCols, { persistKey: "weekly-ranks-sc-snaps" });
  const sortSnaps = useTableSort<SnapRow>("", "desc", "desc", "wr-sc-snaps");
  const shownSnaps = useMemo(() => sortSnaps.apply(cfSnaps.apply(snapRows), (r, k) => {
    switch (k) {
      case "date": return r.snap.date;
      case "name": return r.snap.name;
      case "n": return r.s.n;
      case "top": return r.s.top;
      case "bottom": return r.s.bottom;
      case "spread": return r.s.spread;
      case "ic": return r.s.ic;
      case "pairs": return r.s.pairsRight;
      default: return null;
    }
  }), [snapRows, cfSnaps.apply, sortSnaps.apply]);

  const [selId, setSelId] = useState("");
  const sel = snapRows.find((r) => r.snap.id === selId) ?? snapRows.find((r) => r.s.spread != null) ?? null;

  // ── Calls ─────────────────────────────────────────────────────────────────
  const callsIn = useMemo(() => (scope === "live" ? instances.filter((c) => c.live) : instances), [instances, scope]);
  const calls = useMemo(() => (pb ? scoreCalls(callsIn, h, pb) : null), [pb, callsIn, h]);
  const callCols = useMemo<FilterColumn<CallRow>[]>(() => [
    { key: "date", type: "text", label: "Made", get: (r) => r.call.date },
    { key: "a", type: "text", label: "Preferred", get: (r) => r.call.a },
    { key: "b", type: "text", label: "Over", get: (r) => r.call.b },
    { key: "aRet", type: "num", label: "Preferred return", get: (r) => x100(r.aRet) },
    { key: "bRet", type: "num", label: "Other return", get: (r) => x100(r.bRet) },
    { key: "diff", type: "num", label: "Difference", get: (r) => x100(r.diff) },
    { key: "hit", type: "cat", label: "Right?", get: (r) => (r.hit == null ? "" : r.hit ? "Right" : "Wrong") },
    { key: "status", type: "cat", label: "Status", get: (r) => (r.call.live ? "Live" : "Retracted") },
    { key: "note", type: "text", label: "Note", get: (r) => r.call.note ?? "" },
  ], []);
  const cfCalls = useColumnFilters(callCols, { persistKey: "weekly-ranks-sc-calls" });
  const sortCalls = useTableSort<CallRow>("", "desc", "desc", "wr-sc-calls");
  const callRows = calls?.rows ?? [];
  const shownCalls = useMemo(() => sortCalls.apply(cfCalls.apply(callRows.slice().reverse()), (r, k) => {
    switch (k) {
      case "date": return r.call.date;
      case "a": return r.call.a;
      case "b": return r.call.b;
      case "aRet": return r.aRet;
      case "bRet": return r.bRet;
      case "diff": return r.diff;
      case "hit": return r.hit == null ? null : r.hit ? 1 : 0;
      case "status": return r.call.live ? 1 : 0;
      case "note": return r.call.note ?? null;
      default: return null;
    }
  }), [callRows, cfCalls.apply, sortCalls.apply]);

  // ── Per-name detail of the selected snapshot ──────────────────────────────
  type NameRow = RankingScore["perName"][number] & { now: number | null };
  const nameRows = useMemo<NameRow[]>(() => {
    if (!sel) return [];
    const nowRank = new Map(p.order.map((t, i) => [t, i + 1]));
    return sel.s.perName.map((r) => ({ ...r, now: nowRank.get(r.ticker) ?? null }));
  }, [sel, p.order]);
  const nameCols = useMemo<FilterColumn<NameRow>[]>(() => [
    { key: "rank", type: "num", label: "Rank then", get: (r) => r.rank },
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "name", type: "text", label: "Name", get: (r) => p.nameOf(r.ticker) },
    { key: "ret", type: "num", label: "Return", get: (r) => x100(r.ret) },
    { key: "excess", type: "num", label: "Vs list average", get: (r) => x100(r.excess) },
    { key: "now", type: "num", label: "Rank now", get: (r) => r.now },
  ], [p.nameOf]);
  const cfNames = useColumnFilters(nameCols, { persistKey: "weekly-ranks-sc-names" });
  const sortNames = useTableSort<NameRow>("", "asc", "asc", "wr-sc-names");
  const shownNames = useMemo(() => sortNames.apply(cfNames.apply(nameRows), (r, k) => {
    switch (k) {
      case "rank": return r.rank;
      case "ticker": return r.ticker;
      case "name": return p.nameOf(r.ticker);
      case "ret": return r.ret;
      case "excess": return r.excess;
      case "now": return r.now;
      default: return null;
    }
  }), [nameRows, cfNames.apply, sortNames.apply, p.nameOf]);

  const lastDate = pb?.dates[pb.dates.length - 1];
  const horizonLabel = SC_HORIZONS.find((x) => x.v === horizon)?.label ?? "";

  const th = "sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground";

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4" data-testid="wr-scorecard-view">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Controls */}
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <span className="text-muted-foreground">Horizon</span>
          <Hinted id="wr-sc-horizon"><select value={horizon} onChange={(e) => p.setSettings({ ...p.settings, horizon: e.target.value as ScHorizon })} data-testid="wr-sc-horizon"
            className="h-7 bg-background border border-border rounded px-1 text-[11px]">
            {SC_HORIZONS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
          </select></Hinted>
          <span className="text-muted-foreground ml-2">Buckets</span>
          <Hinted id="wr-sc-bucket"><select value={bucket} onChange={(e) => p.setSettings({ ...p.settings, bucket: e.target.value as ScBucket })} data-testid="wr-sc-bucket"
            className="h-7 bg-background border border-border rounded px-1 text-[11px]">
            {SC_BUCKETS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
          </select></Hinted>
          <span className="ml-auto text-muted-foreground" data-testid="wr-sc-status">
            {!names.length ? "Nothing to score yet" : !pb ? `Loading prices ${progress.done} / ${progress.total}…` : `Price returns (dividends excluded) · prices through ${lastDate}`}
          </span>
        </div>

        {!names.length && (
          <div className="text-sm text-muted-foreground text-center py-10" data-testid="wr-sc-empty">
            Save a snapshot or make some calls first. Rankings are scored from the date they were saved (or the earlier date you give them), calls from the day you made them.
          </div>
        )}

        {/* ── Rankings ─────────────────────────────────────────────────────── */}
        {pb && (
          <section className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Saved rankings · {horizonLabel.toLowerCase()}</div>
            <div className="grid grid-cols-4 gap-2">
              <Tile label="Snapshots scored" value={`${scored.length} / ${snapRows.length}`} testId="wr-sc-snaps-scored" />
              <Tile label="Avg spread" value={pct(avgSpread)} testId="wr-sc-avg-spread" cls={signCls(avgSpread)} />
              <Tile label="Avg rank IC" value={avgIc == null ? "—" : avgIc.toFixed(2)} testId="wr-sc-avg-ic" cls={signCls(avgIc)} />
              <Tile label="Positive spread" value={posShare == null ? "—" : `${Math.round(posShare * 100)}%`} testId="wr-sc-pos-share" />
            </div>
            {snapRows.length === 0 ? (
              <div className="text-[11px] text-muted-foreground">No snapshots saved in this list.</div>
            ) : (
              <div className="border border-border rounded overflow-auto max-h-[40vh]" data-scroll-table="">
                <ColumnFilterBar cf={cfSnaps} shown={shownSnaps.length} total={snapRows.length} className="px-2 py-1 border-b border-border bg-card/30" />
                <table className="w-full text-xs" data-testid="wr-sc-snaps">
                  <thead className={th}>
                    <tr>
                      {([
                        ["date", "Dated", "left"], ["name", "Snapshot", "left"], ["n", "Names priced", "right"], ["top", "Top return", "right"],
                        ["bottom", "Bottom return", "right"], ["spread", "Spread", "right"], ["ic", "Rank IC", "right"], ["pairs", "Pairs right", "right"],
                      ] as const).map(([k, label, al]) => (
                        <th key={k} className={`p-1.5 align-bottom ${al === "right" ? "text-right" : "text-left"}`} data-testid={`wr-sc-col-${k}`}>
                          <SortHeader label={label} columnKey={k} sort={sortSnaps} align={al} hint={WR_HINTS[`wr-sc-col-${k}`]} hintId={`wr-sc-col-${k}`} filter={<ColumnFilterButton cf={cfSnaps} columnKey={k} rows={snapRows} />} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shownSnaps.map((r) => (
                      <tr key={r.snap.id} onClick={() => setSelId(r.snap.id)} data-testid={`wr-sc-snap-${r.snap.id}`}
                        className={`border-t border-border/40 cursor-pointer ${sel?.snap.id === r.snap.id ? "bg-primary/10" : "hover:bg-card/60"}`}>
                        <td className="p-1.5 whitespace-nowrap">{fmtDate(r.snap.date)}{r.snap.backdated ? <span className="ml-1 text-[9px] text-amber-400">backdated</span> : null}</td>
                        <td className="p-1.5 truncate max-w-[220px]">{r.snap.name}</td>
                        <td className="p-1.5 text-right font-mono">{r.s.window ? `${r.s.n} / ${r.snap.order.length}` : <span className="text-muted-foreground">too recent</span>}</td>
                        <td className={`p-1.5 text-right font-mono ${signCls(r.s.top)}`}>{pct(r.s.top)}</td>
                        <td className={`p-1.5 text-right font-mono ${signCls(r.s.bottom)}`}>{pct(r.s.bottom)}</td>
                        <td className={`p-1.5 text-right font-mono font-semibold ${signCls(r.s.spread)}`} data-testid={`wr-sc-spread-${r.snap.id}`}>{pct(r.s.spread)}</td>
                        <td className={`p-1.5 text-right font-mono ${signCls(r.s.ic)}`} data-testid={`wr-sc-ic-${r.snap.id}`}>{r.s.ic == null ? "—" : r.s.ic.toFixed(2)}</td>
                        <td className="p-1.5 text-right font-mono" data-testid={`wr-sc-pairs-${r.snap.id}`}>{r.s.pairsRight == null ? "—" : `${Math.round(r.s.pairsRight * 100)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {sel && sel.s.window && (
              <div className="grid grid-cols-[260px_1fr] gap-3" data-testid="wr-sc-detail">
                <div className="rounded border border-border p-2 space-y-1">
                  <Hinted id="wr-sc-quintiles" span><span className="text-[10px] uppercase tracking-wider text-muted-foreground">Return by fifth of your order</span></Hinted>
                  <div className="text-[10px] text-muted-foreground">{sel.snap.name} · {fmtDate(sel.snap.date)} → {pb.dates[sel.s.window.exitIdx]}</div>
                  <QuintileBars q={sel.s.quintiles} />
                  {sel.s.unpriced.length > 0 && <div className="text-[10px] text-muted-foreground" data-testid="wr-sc-unpriced">No price for: <span className="font-mono">{sel.s.unpriced.join(", ")}</span></div>}
                </div>
                <div className="border border-border rounded overflow-auto max-h-[40vh]" data-scroll-table="">
                  <ColumnFilterBar cf={cfNames} shown={shownNames.length} total={nameRows.length} className="px-2 py-1 border-b border-border bg-card/30" />
                  <table className="w-full text-xs" data-testid="wr-sc-names">
                    <thead className={th}>
                      <tr>
                        {([["rank", "Rank then", "right"], ["ticker", "Ticker", "left"], ["name", "Name", "left"], ["ret", "Return", "right"], ["excess", "Vs list average", "right"], ["now", "Rank now", "right"]] as const).map(([k, label, al]) => (
                          <th key={k} className={`p-1.5 align-bottom ${al === "right" ? "text-right" : "text-left"}`} data-testid={`wr-sc-ncol-${k}`}>
                            <SortHeader label={label} columnKey={k} sort={sortNames} align={al} hint={WR_HINTS[`wr-sc-ncol-${k}`]} hintId={`wr-sc-ncol-${k}`} filter={<ColumnFilterButton cf={cfNames} columnKey={k} rows={nameRows} />} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {shownNames.map((r) => (
                        <tr key={r.ticker} className="border-t border-border/40" data-testid={`wr-sc-name-${r.ticker}`}>
                          <td className="p-1.5 text-right font-mono">{r.rank}</td>
                          <td className="p-1.5 font-mono font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Weekly Ranks" className="ml-1.5" testId={`wr-sc-open-charts-${r.ticker}`} /></td>
                          <td className="p-1.5 text-muted-foreground truncate max-w-[200px]">{p.nameOf(r.ticker)}</td>
                          <td className={`p-1.5 text-right font-mono ${signCls(r.ret)}`} data-testid={`wr-sc-ret-${r.ticker}`}>{pct(r.ret)}</td>
                          <td className={`p-1.5 text-right font-mono ${signCls(r.excess)}`}>{pct(r.excess)}</td>
                          <td className="p-1.5 text-right font-mono text-muted-foreground">{r.now ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* ── Calls ────────────────────────────────────────────────────────── */}
        {pb && calls && (
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Your A-over-B calls · {horizonLabel.toLowerCase()}</span>
              <Hinted id="wr-sc-calls-scope"><select value={scope} onChange={(e) => p.setSettings({ ...p.settings, scope: e.target.value as ScScope })} data-testid="wr-sc-calls-scope"
                className="ml-auto h-7 bg-background border border-border rounded px-1 text-[11px]">
                <option value="all">All calls ever made</option>
                <option value="live">Live calls only</option>
              </select></Hinted>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Tile label="Calls scored" value={`${calls.scored} / ${callsIn.length}`} testId="wr-sc-calls-scored" />
              <Tile label="Hit rate" value={calls.hitRate == null ? "—" : `${Math.round(calls.hitRate * 100)}%`} testId="wr-sc-hit-rate" cls={calls.hitRate == null ? "" : calls.hitRate > 0.5 ? "text-emerald-400" : calls.hitRate < 0.5 ? "text-rose-400" : ""} />
              <Tile label="Avg difference" value={pct(calls.avgDiff)} testId="wr-sc-avg-diff" cls={signCls(calls.avgDiff)} />
            </div>
            {undated > 0 && <div className="text-[10px] text-muted-foreground" data-testid="wr-sc-undated">{undated} live call{undated > 1 ? "s were" : " was"} made before calls were dated and {undated > 1 ? "aren't" : "isn't"} in any snapshot, so {undated > 1 ? "they aren't" : "it isn't"} scored. Save a snapshot to start {undated > 1 ? "their" : "its"} clock.</div>}
            {callsIn.length === 0 ? (
              <div className="text-[11px] text-muted-foreground">No calls to score yet.</div>
            ) : (
              <div className="border border-border rounded overflow-auto max-h-[50vh]" data-scroll-table="">
                <ColumnFilterBar cf={cfCalls} shown={shownCalls.length} total={callRows.length} className="px-2 py-1 border-b border-border bg-card/30" />
                <table className="w-full text-xs" data-testid="wr-sc-calls">
                  <thead className={th}>
                    <tr>
                      {([
                        ["date", "Made", "left"], ["a", "Preferred", "left"], ["b", "Over", "left"], ["aRet", "Preferred return", "right"], ["bRet", "Other return", "right"],
                        ["diff", "Difference", "right"], ["hit", "Right?", "center"], ["status", "Status", "left"], ["note", "Note", "left"],
                      ] as const).map(([k, label, al]) => (
                        <th key={k} className={`p-1.5 align-bottom ${al === "right" ? "text-right" : al === "center" ? "text-center" : "text-left"}`} data-testid={`wr-sc-ccol-${k}`}>
                          <SortHeader label={label} columnKey={k} sort={sortCalls} align={al} hint={WR_HINTS[`wr-sc-ccol-${k}`]} hintId={`wr-sc-ccol-${k}`} filter={<ColumnFilterButton cf={cfCalls} columnKey={k} rows={callRows} />} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shownCalls.map((r, i) => {
                      const id = `${r.call.a}-${r.call.b}-${r.call.date}`;
                      return (
                        <tr key={`${id}-${i}`} className="border-t border-border/40" data-testid={`wr-sc-call-${id}`}>
                          <td className="p-1.5 whitespace-nowrap">{fmtDate(r.call.date)}{r.call.source === "snapshot" ? <span className="ml-1 text-[9px] text-muted-foreground">(by)</span> : null}</td>
                          <td className="p-1.5 font-mono font-semibold">{r.call.a}</td>
                          <td className="p-1.5 font-mono">{r.call.b}</td>
                          <td className={`p-1.5 text-right font-mono ${signCls(r.aRet)}`}>{pct(r.aRet)}</td>
                          <td className={`p-1.5 text-right font-mono ${signCls(r.bRet)}`}>{pct(r.bRet)}</td>
                          <td className={`p-1.5 text-right font-mono font-semibold ${signCls(r.diff)}`} data-testid={`wr-sc-call-diff-${id}`}>{pct(r.diff)}</td>
                          <td className={`p-1.5 text-center ${r.hit == null ? "text-muted-foreground" : r.hit ? "text-emerald-400" : "text-rose-400"}`} data-testid={`wr-sc-call-hit-${id}`}>
                            {r.hit == null ? (r.diff == null ? "—" : "even") : r.hit ? "✓ right" : "✗ wrong"}
                          </td>
                          <td className="p-1.5 text-[10.5px]">{r.call.live ? "Live" : <span className="text-muted-foreground">Retracted{r.call.endedOn ? ` ${fmtDate(r.call.endedOn)}` : ""}</span>}</td>
                          <td className="p-1.5 text-[10.5px] text-muted-foreground truncate max-w-[260px]">{r.call.note ?? ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Tile({ label, value, testId, cls = "" }: { label: string; value: string; testId: string; cls?: string }) {
  return (
    <Hinted id={testId}><div className="rounded border border-border bg-card/40 p-2 text-center">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-lg font-mono font-bold ${cls}`} data-testid={testId}>{value}</div>
    </div></Hinted>
  );
}

/** Average return of each fifth of the order: Q1 (your top fifth) … Q5. One
 *  series, polarity carried by bar direction AND colour, values labelled. */
function QuintileBars({ q }: { q: Array<number | null> }) {
  if (q.length !== 5) return <div className="text-[10px] text-muted-foreground py-4" data-testid="wr-sc-quintiles">Needs at least 5 priced names.</div>;
  const max = Math.max(0.0001, ...q.map((v) => Math.abs(v ?? 0)));
  // Only draw the side(s) of the zero line that have bars; one-sided = taller bars.
  const anyPos = q.some((v) => (v ?? 0) >= 0);
  const anyNeg = q.some((v) => (v ?? 0) < 0);
  const H = anyPos && anyNeg ? 46 : 80; // px per drawn side
  return (
    <div className="flex items-stretch gap-1.5 pt-1" data-testid="wr-sc-quintiles">
      {q.map((v, i) => {
        const hgt = v == null ? 0 : Math.max(2, (Math.abs(v) / max) * H);
        const up = (v ?? 0) >= 0;
        return (
          <div key={i} className="flex-1 flex flex-col items-center" title={`Q${i + 1} (${i === 0 ? "your top fifth" : i === 4 ? "your bottom fifth" : `fifth #${i + 1}`}): ${pct(v, 2)}`} data-testid={`wr-sc-q${i + 1}`}>
            {anyPos && <>
              <div className="text-[9.5px] font-mono text-foreground h-3.5">{up ? pct(v) : ""}</div>
              <div className="w-full flex items-end justify-center" style={{ height: H }}>
                {up && <div className="w-3/4 rounded-t bg-emerald-500/70" style={{ height: hgt }} />}
              </div>
            </>}
            <div className="w-full h-px bg-border" />
            {anyNeg && <>
              <div className="w-full flex items-start justify-center" style={{ height: H }}>
                {!up && <div className="w-3/4 rounded-b bg-rose-500/70" style={{ height: hgt }} />}
              </div>
              <div className="text-[9.5px] font-mono text-foreground h-3.5">{!up ? pct(v) : ""}</div>
            </>}
            <div className="text-[9.5px] text-muted-foreground">Q{i + 1}</div>
          </div>
        );
      })}
    </div>
  );
}
