// Pair spread backtest modal — historical fade-the-spread stats for one pair.
import { useEffect, useMemo, useState } from "react";
import { X, FlaskConical, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getMetricSeries } from "@/lib/dataService";
import { runPairBacktest, runPairAnalogs, DEFAULT_BT_PARAMS, type PairBtParams, type PairBtResult } from "@/lib/pairBacktest";
import type { SignalAnalogResult } from "@/lib/pairSignalAnalyzer";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";

type BtTrade = PairBtResult["trades"][number];
// Trade log columns; Return / MAE are already in % units (cells show "+1.23%").
// Trade-table headers + hover definitions (docs/plain-english-headers-plan.md §B10).
// Keys are the persisted filter keys — unchanged; the CSV keeps its machine headers.
const TRADE_COL: Record<"entry" | "exit" | "days" | "entryZ" | "ret" | "mae" | "exitVia", { label: string; hint: Hint; align: "left" | "right" }> = {
  entry: { label: "Entry date", align: "left", hint: { does: "Bar on which |z| of the spread first reached the entry threshold." } },
  exit: { label: "Exit date", align: "left", hint: { does: "Bar on which the trade closed (see Exit reason)." } },
  days: { label: "Days held", align: "right", hint: { does: "Trading days (bars) between entry and exit." } },
  entryZ: { label: "z at entry", align: "right", hint: { does: "z of the hedged log spread on the entry bar, over the backtest's z window.", read: "Above 0 = A rich vs B, so the trade shorts the spread; below 0 = long the spread." } },
  ret: { label: "Trade return (log %)", align: "right", hint: { does: "Change in the hedged log spread from entry to exit × 100, signed so a fade that reconverges is positive.", note: "Log %, before costs." } },
  mae: { label: "Worst drawdown in trade (log %)", align: "right", hint: { does: "Maximum adverse excursion: the worst open loss on any bar while the trade was on, in log % of the spread." } },
  exitVia: { label: "Exit reason", align: "left", hint: { does: "converged = |z| fell to the exit threshold; timeout = hit the max hold; end = data ran out with the trade still open." } },
};
const TRADE_COLUMNS: FilterColumn<BtTrade>[] = [
  { key: "entry", type: "date", label: TRADE_COL.entry.label, get: (t) => t.entryDate },
  { key: "exit", type: "date", label: TRADE_COL.exit.label, get: (t) => t.exitDate },
  { key: "days", type: "num", label: TRADE_COL.days.label, get: (t) => t.days },
  { key: "entryZ", type: "num", label: TRADE_COL.entryZ.label, get: (t) => t.entryZ },
  { key: "ret", type: "num", label: TRADE_COL.ret.label, get: (t) => t.retPct },
  { key: "mae", type: "num", label: TRADE_COL.mae.label, get: (t) => t.maePct },
  { key: "exitVia", type: "cat", label: TRADE_COL.exitVia.label, get: (t) => t.exitReason },
];

export default function PairBacktestModal({ a, b, onClose }: { a: string; b: string; onClose: () => void }) {
  const [params, setParams] = useState<PairBtParams>(DEFAULT_BT_PARAMS);
  const [closes, setCloses] = useState<{ a: any[]; b: any[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getMetricSeries(a, "close", { slim: true }), getMetricSeries(b, "close", { slim: true })])
      .then(([ca, cb]) => { if (!cancelled) setCloses({ a: ca, b: cb }); })
      .catch((e) => { if (!cancelled) setError(String(e?.message ?? e)); });
    return () => { cancelled = true; };
  }, [a, b]);

  const result: PairBtResult | null = useMemo(() => {
    if (!closes) return null;
    try { return runPairBacktest(closes.a, closes.b, params); } catch { return null; }
  }, [closes, params]);

  // Analog matching granularity: daily bars (5/20/60d) or month-end sampling
  // (distinct months, 1/3/6mo forward returns).
  const [analogBarMode, setAnalogBarMode] = useState<"daily" | "monthly">("daily");
  const analogs: SignalAnalogResult | null = useMemo(() => {
    if (!closes) return null;
    try { return runPairAnalogs(closes.a, closes.b, params, analogBarMode); } catch { return null; }
  }, [closes, params, analogBarMode]);
  const anMonthly = analogBarMode === "monthly" && analogs?.horizonBars?.[0] === 1;
  const anHz: [string, string, string] = anMonthly ? ["1mo", "3mo", "6mo"] : ["5d", "20d", "60d"];

  const setP = (key: keyof PairBtParams, v: number | string) =>
    setParams((p) => ({ ...p, [key]: v }));

  const cf = useColumnFilters(TRADE_COLUMNS, { persistKey: "pair-bt-trades" });
  const allTrades = useMemo(() => (result ? [...result.trades].reverse() : []), [result]);
  const shownTrades = useMemo(() => cf.apply(allTrades), [cf.apply, allTrades]);

  const exportCsv = () => {
    if (!result) return;
    const lines = ["entry,exit,days,entryZ,retPct,maePct,exitReason"];
    for (const t of [...shownTrades].reverse()) lines.push([t.entryDate, t.exitDate, t.days, t.entryZ.toFixed(2), t.retPct.toFixed(3), t.maePct.toFixed(3), t.exitReason].join(","));
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url;
    el.download = `pair-bt-${a}-${b}.csv`;
    el.click();
    URL.revokeObjectURL(url);
  };

  const num = (label: string, key: keyof PairBtParams, step = 1, min = 0) => (
    <div className="flex items-center gap-1">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <Input
        type="number"
        className="h-6 w-16 text-[10px] px-1.5"
        value={params[key] as number}
        step={step}
        min={min}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) setP(key, v); }}
        data-testid={`bt-${key}`}
      />
    </div>
  );

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose} data-testid="pair-bt-modal">
      <div className="w-[min(860px,94vw)] max-h-[86vh] overflow-auto bg-card border border-border rounded-md shadow-2xl p-3 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-primary" />
          <span className="text-sm font-bold">Spread Backtest — {a} / {b}</span>
          <span className="text-[10px] text-muted-foreground">fade the spread: enter |z| ≥ entry, exit |z| ≤ exit or max hold</span>
          <Button variant="ghost" size="sm" className="h-6 w-6 p-0 ml-auto" onClick={onClose}><X className="w-3.5 h-3.5" /></Button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {num("z window", "window")}
          {num("entry |z|", "entryZ", 0.25)}
          {num("exit |z|", "exitZ", 0.25)}
          {num("max hold", "maxHold")}
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">hedge</span>
            <select
              className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
              value={params.hedge}
              onChange={(e) => setP("hedge", e.target.value)}
              data-testid="bt-hedge"
              title="ratio = log price ratio (1:1); beta = rolling OLS hedge; kalman = time-varying Kalman hedge (adapts as the relationship drifts)"
            >
              <option value="ratio">Ratio (1:1)</option>
              <option value="beta">Rolling β</option>
              <option value="kalman">Kalman β</option>
            </select>
          </div>
          {result && result.n > 0 && (
            <Button variant="outline" size="sm" className="h-6 px-2 text-[10px] gap-1 ml-auto" onClick={exportCsv}>
              <Download className="w-3 h-3" /> CSV
            </Button>
          )}
        </div>

        {error && <div className="text-xs text-red-400">{error}</div>}
        {!closes && !error && <div className="text-xs text-muted-foreground py-6 text-center">Loading price history…</div>}
        {closes && result === null && <div className="text-xs text-muted-foreground py-6 text-center">Not enough shared history for these parameters.</div>}

        {result && (
          <>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 text-center" data-testid="bt-stats">
              {[
                ["Trades", String(result.n)],
                ["Win rate", `${result.winRate.toFixed(0)}%`],
                ["Avg trade return", `${result.avgRetPct >= 0 ? "+" : ""}${result.avgRetPct.toFixed(2)}%`],
                ["Median trade return", `${result.medianRetPct >= 0 ? "+" : ""}${result.medianRetPct.toFixed(2)}%`],
                ["Median days held", String(result.medianDays)],
                ["Worst drawdown in a trade", `${result.worstMaePct.toFixed(2)}%`],
                ["Total", `${result.totalRetPct >= 0 ? "+" : ""}${result.totalRetPct.toFixed(1)}%`],
                ["History", `${result.bars} bars`],
              ].map(([k, v]) => (
                <div key={k} className="rounded border border-border/60 bg-background px-2 py-1.5">
                  <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{k}</div>
                  <div className={`text-xs font-mono font-bold ${v.startsWith("+") ? "text-emerald-400" : v.startsWith("-") ? "text-red-400" : ""}`}>{v}</div>
                </div>
              ))}
            </div>
            {analogs && (
              <div className="rounded border border-border/60 bg-background/60 px-2.5 py-2 space-y-1.5" data-testid="bt-analogs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">Analogs to today's z ({analogs.todayValue >= 0 ? "+" : ""}{analogs.todayValue.toFixed(2)})</span>
                  <div className="inline-flex rounded border border-border/50 overflow-hidden">
                    {(["daily", "monthly"] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setAnalogBarMode(m)}
                        data-testid={`bt-analog-bars-${m}`}
                        title={m === "monthly" ? "Match distinct historical MONTHS (month-end readings) with 1/3/6-month forward returns" : "Match daily bars with 5/20/60-day forward returns"}
                        className={`px-1.5 py-0.5 text-[9px] font-mono font-bold ${m === "monthly" ? "border-l border-border/50" : ""} ${analogBarMode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        {m === "daily" ? "D" : "M"}
                      </button>
                    ))}
                  </div>
                  <span className="text-[9.5px] text-muted-foreground">
                    {analogs.matches.length} closest historical {anMonthly ? "month-end readings" : "readings"} · fwd % move of {a}/{b} ratio · revert = {analogs.isLong ? "ratio up" : "ratio down"}
                  </span>
                </div>
                <div className="flex items-center gap-4 flex-wrap text-[10px] font-mono">
                  {([[anHz[0], analogs.h5d], [anHz[1], analogs.h20d], [anHz[2], analogs.h60d]] as const).map(([hz, s]) => (
                    <span key={hz}>
                      <span className="text-muted-foreground uppercase">{hz} </span>
                      {s ? (
                        <>
                          <span className={s.median >= 0 ? "text-emerald-400" : "text-red-400"}>{s.median >= 0 ? "+" : ""}{s.median.toFixed(2)}%</span>
                          <span className="text-muted-foreground"> med · revert {s.hitRate.toFixed(0)}% · n={s.n}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {analogs.matches.map((m) => (
                    <span
                      key={m.date}
                      className={`text-[9px] font-mono px-1 py-0.5 rounded border ${
                        m.fwd20d == null ? "border-border/40 text-muted-foreground dark:text-muted-foreground/60"
                          : (analogs.isLong ? m.fwd20d >= 0 : m.fwd20d < 0)
                          ? "border-emerald-500/30 text-emerald-300 dark:text-emerald-300/90"
                          : "border-rose-500/30 text-rose-300 dark:text-rose-300/90"
                      }`}
                      title={`z ${m.value >= 0 ? "+" : ""}${m.value.toFixed(2)} · fwd ${anHz[1]} ${m.fwd20d == null ? "—" : `${m.fwd20d >= 0 ? "+" : ""}${m.fwd20d.toFixed(2)}%`}`}
                    >
                      {m.date}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {result.n === 0 ? (
              <div className="text-xs text-muted-foreground text-center py-4">No trades at these thresholds — loosen entry z or extend max hold.</div>
            ) : (
              <>
              <ColumnFilterBar cf={cf} shown={shownTrades.length} total={allTrades.length} />
              <table className="w-full text-[11px]" data-testid="pair-bt-trades">
                <thead className="text-[9px] uppercase tracking-wider text-muted-foreground border-b border-border">
                  <tr>
                    {(Object.keys(TRADE_COL) as (keyof typeof TRADE_COL)[]).map((k) => (
                      <th key={k} className={`px-2 py-1 align-bottom ${TRADE_COL[k].align === "right" ? "text-right" : "text-left"}`}>
                        <ColHead col={k} align={TRADE_COL[k].align} hintId={`pair-bt-col-${k}`} label={TRADE_COL[k].label} hint={TRADE_COL[k].hint}
                          filter={<ColumnFilterButton cf={cf} columnKey={k} rows={allTrades} />} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownTrades.length === 0 && (
                    <tr><td colSpan={7} className="px-2 py-2 text-muted-foreground" data-testid="pair-bt-trades-cf-empty">No rows match the column filters.</td></tr>
                  )}
                  {shownTrades.map((t, i) => (
                    <tr key={i} className="border-b border-border/30">
                      <td className="px-2 py-0.5 font-mono">{t.entryDate}</td>
                      <td className="px-2 py-0.5 font-mono">{t.exitDate}</td>
                      <td className="px-2 py-0.5 text-right font-mono">{t.days}</td>
                      <td className="px-2 py-0.5 text-right font-mono">{t.entryZ.toFixed(1)}</td>
                      <td className={`px-2 py-0.5 text-right font-mono font-bold ${t.retPct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {t.retPct >= 0 ? "+" : ""}{t.retPct.toFixed(2)}%
                      </td>
                      <td className="px-2 py-0.5 text-right font-mono text-red-400 dark:text-red-400/70">{t.maePct.toFixed(2)}%</td>
                      <td className="px-2 py-0.5 text-muted-foreground">{t.exitReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
