// Optimizer "Universe ranking": every config of the last universe run ranked
// across ALL names (lib/maPairRanking), long and short separately — which
// setup works best broadly, not just per ticker. Used by MA Crossover and the
// other optimizers (configHeader / what / testIdPrefix per page).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { usePersistedSort } from "@/lib/useTableSort";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Filter } from "lucide-react";
import { RANK_HORIZONS, type MaPairRanking, type MaPairRankRow, type RankSide } from "@/lib/maPairRanking";
import { ColHead } from "@/components/ColHead";
import { optHeader, optHelp } from "@/lib/optimizerColumns";
import type { Hint } from "@/lib/hints/types";

type SortKey = "avgScore" | "medianScore" | "names" | "signals" | "ret" | "hit" | "bestFor" | "label";

const pct = (v: number) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : "—");

export function MaPairRankingPanel({ ranking, onScreen, note, configHeader = "MA pair", what = "MA config", scoreHint, testIdPrefix = "ma-rank" }: {
  ranking: MaPairRanking;
  /** Config column header, e.g. "RSI setup". */
  configHeader?: string;
  /** Noun for the description line, e.g. "RSI config". */
  what?: string;
  /** Tooltip on the score columns (what the per-name score is on this page). */
  scoreHint?: string;
  /** data-testid prefix (default "ma-rank"). */
  testIdPrefix?: string;
  /** Screen this config's current signal across the run (the page's screen
   *  panel). Omitted when the run's rows aren't loaded. */
  onScreen?: (row: MaPairRankRow) => void;
  note?: string;
}) {
  const [open, setOpen] = useState(true);
  useExpandedSync("ma-pair-ranking", open, setOpen);
  const [side, setSide] = useState<RankSide>("long");
  const [horizon, setHorizon] = useState<(typeof RANK_HORIZONS)[number]>("3M");
  const [minNames, setMinNames] = useState(() => Math.max(2, Math.round(ranking.nNames * 0.25)));
  const [sort, setSort] = usePersistedSort<{ key: SortKey; dir: 1 | -1 }>("ma-pair-ranking", { key: "avgScore", dir: -1 });
  const [shown, setShown] = useState(25);

  const rows = useMemo(() => {
    const val = (r: MaPairRankRow): number | string => {
      switch (sort.key) {
        case "ret": return side === "long" ? r.avgReturn[horizon] : -r.avgReturn[horizon];
        case "hit": return r.hitRate[horizon];
        case "label": return r.label;
        default: return r[sort.key];
      }
    };
    return ranking[side]
      .filter((r) => r.names >= minNames)
      .sort((a, b) => {
        const x = val(a), y = val(b);
        if (typeof x === "string" || typeof y === "string") return String(x).localeCompare(String(y)) * sort.dir;
        const nx = Number.isFinite(x) ? x : -Infinity, ny = Number.isFinite(y) ? y : -Infinity;
        return (nx - ny) * sort.dir;
      });
  }, [ranking, side, horizon, minNames, sort]);

  const th = (key: SortKey, label: string, title: string | Hint, align: "left" | "right" = "right") => (
    <th
      className={`px-2 py-1 font-medium align-bottom ${align === "left" ? "text-left" : "text-right"}`}
      data-testid={`${testIdPrefix}-sort-${key}`}
    >
      <ColHead col={key} label={label} hint={title} hintId={`${testIdPrefix}-col-${key}`} align={align}
        active={sort.key === key} dir={sort.dir === -1 ? "desc" : "asc"}
        onSort={() => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "label" ? 1 : -1 }))} />
    </th>
  );
  const goodRet = (r: MaPairRankRow) => (side === "long" ? r.avgReturn[horizon] > 0 : r.avgReturn[horizon] < 0);

  return (
    <div className="border border-border rounded mb-3" data-testid={`${testIdPrefix}-panel`}>
      <button
        type="button"
        className="w-full flex items-center gap-2 px-2 py-1.5 text-left hover:bg-accent/30"
        onClick={() => setOpen((o) => !o)}
        data-testid={`${testIdPrefix}-toggle`}
      >
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <span className="text-[11px] font-mono font-bold">Universe ranking</span>
        <span className="text-[10px] font-mono text-muted-foreground">
          every {what} of the last run, scored across all {ranking.nNames} names: which setup works best broadly
        </span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono">
            <span className="inline-flex rounded border border-border overflow-hidden">
              {(["long", "short"] as RankSide[]).map((s) => (
                <button key={s} type="button" onClick={() => setSide(s)}
                  className={`px-2 py-0.5 ${side === s ? (s === "long" ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300") : "text-muted-foreground hover:text-foreground"}`}
                  data-testid={`${testIdPrefix}-side-${s}`}>{s === "long" ? "Long signals" : "Short signals"}</button>
              ))}
            </span>
            <span className="text-muted-foreground">horizon</span>
            <span className="inline-flex rounded border border-border overflow-hidden">
              {RANK_HORIZONS.map((h) => (
                <button key={h} type="button" onClick={() => setHorizon(h)}
                  className={`px-1.5 py-0.5 ${horizon === h ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  data-testid={`${testIdPrefix}-h-${h}`}>{h}</button>
              ))}
            </span>
            <label className="flex items-center gap-1 text-muted-foreground" title="Hide configs that fired on fewer names (thin evidence)">
              min names
              <input type="number" min={1} max={ranking.nNames} value={minNames}
                onChange={(e) => setMinNames(Math.max(1, Number(e.target.value) || 1))}
                className="w-12 bg-background border border-border rounded px-1 py-0.5" data-testid={`${testIdPrefix}-min-names`} />
            </label>
            <span className="text-muted-foreground" data-testid={`${testIdPrefix}-count`}>{rows.length} of {ranking[side].length} configs</span>
            {note && <span className="text-yellow-400" data-testid={`${testIdPrefix}-note`}>{note}</span>}
          </div>
          <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
            <table className="w-full text-[11px] font-mono" data-testid={`${testIdPrefix}-table`}>
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-2 py-1 text-right w-8 align-bottom"><ColHead col="rank" label={optHeader("rank")} hint={optHelp("rank")} hintId={`${testIdPrefix}-col-rank`} align="right" wrap={false} /></th>
                  {th("label", configHeader, "Config tested by the optimizer", "left")}
                  {th("names", optHeader("namesFired"), optHelp("namesFired"))}
                  {th("signals", optHeader("totalSignals"), optHelp("totalSignals"))}
                  {th("avgScore", optHeader("avgScore"), scoreHint ?? optHelp("avgScore"))}
                  {th("medianScore", optHeader("medianScore"), scoreHint ? `Median across names of: ${scoreHint}` : optHelp("medianScore"))}
                  {th("ret", optHeader("avg", { h: horizon }), { does: `Signal-weighted average ${horizon} forward return across the names.`, read: side === "short" ? "Raw sign: negative = good for shorts." : "Raw sign: positive = good for longs." })}
                  {th("hit", optHeader("hit", { h: horizon }), { ...optHelp("hit", { h: horizon }), does: `Signal-weighted share of signals across the names whose path reached the target within ${horizon}.` })}
                  {th("bestFor", optHeader("bestFor"), optHelp("bestFor"))}
                  <th className="px-2 py-1" />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((r, i) => (
                  <tr key={r.label} className="border-b border-border/30 hover:bg-accent/20" data-testid={`${testIdPrefix}-row-${i}`}>
                    <td className="px-2 py-1 text-right text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-1 font-semibold whitespace-nowrap">{r.label}</td>
                    <td className="px-2 py-1 text-right">{r.names}</td>
                    <td className="px-2 py-1 text-right text-muted-foreground">{r.signals}</td>
                    <td className="px-2 py-1 text-right">{r.avgScore.toFixed(1)}</td>
                    <td className="px-2 py-1 text-right text-muted-foreground">{r.medianScore.toFixed(1)}</td>
                    <td className={`px-2 py-1 text-right ${Number.isFinite(r.avgReturn[horizon]) ? (goodRet(r) ? "text-emerald-400" : "text-rose-400") : "text-muted-foreground"}`}>{pct(r.avgReturn[horizon])}</td>
                    <td className="px-2 py-1 text-right">{pct(r.hitRate[horizon])}</td>
                    <td className="px-2 py-1 text-right">{r.bestFor || ""}</td>
                    <td className="px-2 py-1 text-right">
                      {onScreen && <button type="button" onClick={() => onScreen(r)}
                        className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-amber-300"
                        title="Screen: which names are firing this config right now" data-testid={`${testIdPrefix}-screen-${i}`}>
                        <Filter className="w-3 h-3" /> Screen
                      </button>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={10} className="px-2 py-3 text-center text-muted-foreground">No config fired on at least {minNames} names. Lower "min names".</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <button type="button" className="text-[10px] font-mono text-muted-foreground hover:text-foreground" onClick={() => setShown((n) => n + 50)} data-testid={`${testIdPrefix}-more`}>
              Show 50 more ({rows.length - shown} left)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
