// PCA › Residual s-score Rank: every name's stretch away from its PCA-factor-
// predicted path (Avellaneda–Lee s-score), with a month-end walk-forward test.
// Kernel lib/pcaResidRank, worker workers/pcaResidRank.worker.ts.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import { HintTh, ValidateTable } from "@/components/ValidateTable";
import { G } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { loadBars, sinceForWindow } from "@/lib/yahooBars";
import { PR_DEFAULTS, validatePcaResid, type PRCfg, type PRDate } from "@/lib/pcaResidRank";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`prr-col-${col}`} />;

/** Above this many names a run is flagged as slow (it still runs — never trimmed). */
const LARGE_RUN = 800;

export function PcaResidRankPanel({ tickers, outside = [] }: {
  /** Workbook names (workbook prices). */ tickers: string[];
  /** Names outside the workbook — Global group members, basket outsiders (Yahoo adjusted closes). */ outside?: string[];
}) {
  const [open, setOpen] = useState(false);
  useExpandedSync("pca-resid-rank", open, setOpen);
  const [cfg, setCfg] = useState<PRCfg>(PR_DEFAULTS);
  const [res, setRes] = useState<{ key: string; now: PRDate | null; months: PRDate[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [onlyFast, setOnlyFast] = useState(true);
  usePublishRankSettings("pca", { cfg, onlyFast }, "PCA");
  const cancel = useRef(false);
  const workerRef = useRef<Worker | null>(null);
  const total = tickers.length + outside.length;
  const runKey = `${tickers.join(",")}|${outside.join(",")}|${cfg.W}|${cfg.L}|${cfg.k}|${cfg.h}|${cfg.years}`;
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setErr(""); setBusy("loading prices"); setProgress([0, total]);
    const t0 = performance.now();
    const series: Array<{ ticker: string; dates: string[]; closes: number[] }> = [], missing: string[] = [];
    const queue = [...tickers]; let done = 0;
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length && !cancel.current) {
        const t = queue.shift()!;
        try { const r = await fetchTickerOHLCV(t); const c = r.adjCloses.length === r.dates.length ? r.adjCloses : r.closes; if (r.dates.length > cfg.W + cfg.L) series.push({ ticker: t, dates: r.dates, closes: c }); else missing.push(t); }
        catch { missing.push(t); }
        setProgress([++done, total]);
      }
    }));
    if (outside.length && !cancel.current) {
      // Batched cache-first bars for names outside the workbook (the PCA page's Global path).
      const bars = Math.round(cfg.years * 252) + cfg.W + cfg.h + 30;
      const got = new Set<string>();
      const of = new Map(outside.map((t) => [t.toUpperCase(), t]));
      await loadBars(outside, {
        since: sinceForWindow(bars), fields: ["adjCloses"], isCancelled: () => cancel.current,
        onChunk: (rows: Record<string, any>, d: number) => {
          for (const [id, row] of Object.entries(rows)) {
            const t = of.get(id.toUpperCase()) ?? id;
            if (row?.adjCloses && row.dates?.length > cfg.W + cfg.L) { series.push({ ticker: t, dates: row.dates, closes: row.adjCloses }); got.add(t); }
          }
          setProgress([tickers.length + d, total]);
        },
      }).catch(() => null);
      for (const t of outside) if (!got.has(t)) missing.push(t);
    }
    if (cancel.current) { setBusy(""); return; }
    if (series.length < 8) {
      setErr(`Only ${series.length} of ${total} names had enough price history (more than ${cfg.W + cfg.L} days) — need at least 8.${outside.length ? " Prices for names outside the workbook come from the alert price store; try again in a minute if they were still loading." : ""}`);
      setBusy(""); return;
    }
    setBusy("factoring month-ends");
    try {
      const out = await new Promise<{ now: PRDate | null; months: PRDate[] }>((resolve, reject) => {
        const w = new Worker(new URL("../workers/pcaResidRank.worker.ts", import.meta.url), { type: "module" });
        workerRef.current = w;
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === "progress") setProgress([m.done, m.total]);
          else if (m.type === "result") { w.terminate(); resolve(m.result); }
          else if (m.type === "error") { w.terminate(); reject(new Error(m.error)); }
        };
        w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
        w.postMessage({ type: "run", series, cfg });
      });
      if (!out.now) setErr(`Fewer than 8 names share a full ${cfg.W}-day window with no gaps on one calendar — names on different exchange holiday calendars drop out. Narrow the scope to one region.`);
      setRes({ key: runKey, ...out, missing, ms: performance.now() - t0 });
    } catch (e: any) { if (!cancel.current) setErr(e?.message ?? "Run failed"); }
    finally { workerRef.current = null; setBusy(""); }
  };
  const stop = () => { cancel.current = true; workerRef.current?.terminate(); workerRef.current = null; setBusy(""); };

  const ranked = useMemo(() => {
    if (!current?.now) return [];
    return current.now.rows.filter((r) => r.s != null && (!onlyFast || (r.halfLife ?? Infinity) <= cfg.maxHalfLife))
      .sort((a, b) => Math.abs(b.s!) - Math.abs(a.s!));
  }, [current, onlyFast, cfg.maxHalfLife]);
  const val = useMemo(() => (current ? validatePcaResid(current.months, cfg) : null), [current, cfg]);
  // Chart says: each name's own-chart up/down (absolute; the s-score is vs its factors) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => current?.now?.rows.map((r) => r.ticker) ?? [], [current]));
  const verdict = !val || val.icRes.t == null ? "Not enough month-ends to judge."
    : (val.icRes.t ?? 0) >= 2 ? `Stretched residuals reverted: residual IC t ${val.icRes.t.toFixed(2)}; trading |s| ≥ ${cfg.sEntry} earned ${pct(val.signals.mean, 2)} per ${cfg.h} days factor-hedged (t ${f2(val.signals.t)}).${(val.icRev.t ?? 0) >= (val.icRes.t ?? 0) ? " Plain short-term reversal did at least as well." : ""}`
    : (val.icRes.t ?? 0) <= -2 ? `Stretched residuals kept GOING (residual IC t ${val.icRes.t.toFixed(2)}) — idiosyncratic momentum, not reversion.`
    : `The s-score didn't predict the next ${cfg.h} days' residual return (IC t ${val.icRes.t.toFixed(2)}).`;
  const csv = () => {
    if (!current?.now) return;
    const head = ["ticker", "s_score", "signal", "half_life_d", "idio_ret_pct", "raw_ret_pct", "factor_r2", ...Array.from({ length: cfg.k }, (_, i) => `beta${i + 1}`), "chart_says"];
    const lines = ranked.map((r) => [r.ticker, r.s!.toFixed(3), Math.abs(r.s!) >= cfg.sEntry ? (r.s! > 0 ? "short" : "long") : "", r.halfLife?.toFixed(1) ?? "", r.resid.toFixed(2), r.ret.toFixed(2), r.r2.toFixed(3), ...r.betas.map((b) => b.toFixed(4)), `"${directionCsv(dirOf(r.ticker))}"`].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "pca_residual_sscore.csv"; a.click();
  };
  const sel = (k: keyof PRCfg, opts: number[], label: string, title: string, suffix = "") => (
    <label className="flex items-center gap-1" title={title}>{label}
      <select value={cfg[k]} onChange={(e) => setCfg((c) => ({ ...c, [k]: +e.target.value }))} className="h-6 bg-background border border-border rounded text-[11px]" data-testid={`prr-${k}`}>
        {opts.map((o) => <option key={o} value={o}>{o}{suffix}</option>)}
      </select></label>
  );

  return (
    <div className="border border-border rounded" data-testid="prr-section">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-left hover:bg-muted/40" data-testid="prr-toggle" title="Rank every name by how far it has stretched from its factor-predicted path">
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Residual s-score Rank
        <span className="font-normal text-[10px] text-muted-foreground">— how far each name has moved away from its PCA-factor-predicted path, in equilibrium σ (Avellaneda–Lee)</span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-2" data-testid="prr-panel">
          <div className="text-[10px] text-muted-foreground">
            Factors = the top {cfg.k} PCA eigenportfolios of the last {cfg.W} days. Each name's last {cfg.L} daily returns are regressed on them; the summed residual X is fitted as a mean-reverting (OU) process. <b>s</b> = (X − its mean) ÷ its equilibrium σ: s ≥ +{cfg.sEntry} = rich vs its factors (short), s ≤ −{cfg.sEntry} = cheap (long).
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            {sel("k", [1, 2, 3, 4, 5, 8], "factors", "Principal components used as factors")}
            {sel("W", [126, 252, 504], "PCA window", "Days of returns the factors are estimated on", "d")}
            {sel("L", [40, 60, 90, 120], "residual window", "Days the residual level and its OU fit use", "d")}
            {sel("h", [5, 10, 21, 30, 40], "validate horizon", "Forward days Validate tests against — most of the reversion lands in the first ~10 days; 21–40 trade less often", "d")}
            {sel("years", [3, 5, 8, 10], "years", "Years of month-ends Validate covers")}
            <label className="flex items-center gap-1 cursor-pointer" title={`Only names whose residual half-life is ≤ ${cfg.maxHalfLife} days (fast reverters)`}>
              <input type="checkbox" checked={onlyFast} onChange={(e) => setOnlyFast(e.target.checked)} data-testid="prr-only-fast" /> half-life ≤ {cfg.maxHalfLife}d</label>
            {busy ? (
              <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={stop} data-testid="prr-cancel"><Square className="w-3 h-3" /> Cancel</Button>
            ) : (
              <Button size="sm" className="h-6 text-[10px] gap-1" disabled={total < 8} onClick={() => void run()} data-testid="prr-run"><Play className="w-3 h-3" /> Rank {total.toLocaleString()} names</Button>
            )}
            {outside.length > 0 && !busy && <span data-testid="prr-outside" title="Names outside the workbook use the alert price store's dividend-adjusted closes; a name needs a full PCA window with no gaps on the shared calendar, so names on other exchanges' holiday calendars mostly drop out">{outside.length.toLocaleString()} outside the workbook (price only){total > LARGE_RUN ? ` · large run — expect a few minutes` : ""}</span>}
            {busy && <span className="inline-flex items-center gap-1" data-testid="prr-busy"><Loader2 className="w-3 h-3 animate-spin" /> {busy} {progress[0]}/{progress[1]}</span>}
            {current?.now && <span data-testid="prr-read">{ranked.length} of {current.now.rows.length} names with a full {cfg.W}-day window · factors explain {(current.now.explained * 100).toFixed(0)}% of variance · as of {current.now.date}{current.missing.length ? ` · ${current.missing.length} without enough history` : ""} · {(current.ms / 1000).toFixed(0)}s</span>}
            {current?.now && <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="prr-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>}
          </div>
          {err && <div className="text-[11px] text-rose-400">{err}</div>}
          {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}
          {current?.now && (
            <>
              <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
                <table className="text-[11px] font-mono w-full" data-testid="prr-table">
                  <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                    {th("rank", "Rank", "Position in the list.")}{th("ticker", "Ticker", "The stock.", "left")}
                    {th("s", "Residual z (s)", { does: "(Residual level − its mean) ÷ equilibrium σ: how far the name has drifted from its factor-predicted path.", read: "Above 0 = rich vs the factors, below 0 = cheap." })}
                    {th("signal", "Trade signal", `Long if s ≤ −${cfg.sEntry}, Short if s ≥ +${cfg.sEntry}; blank otherwise.`, "left")}
                    {th("chart-says", DIRECTION_HEADER, directionHint(), "left")}
                    {th("half-life", G.halfLifeDays, { does: "OU half-life of the residual level, in days.", read: "Short-window estimate — read it as fast / slow, not a precise date." })}
                    {th("idio", `Unexplained ${cfg.L}d %`, `Return the factors don't explain over the last ${cfg.L} days (actual − β·factors, drift included).`)}
                    {th("raw", `Price chg ${cfg.L}d %`, `Raw return over the last ${cfg.L} days.`)}
                    {th("r2", "Factor R²", "Share of daily variance the factors explain (0–1).")}
                    {Array.from({ length: Math.min(cfg.k, 3) }, (_, i) => <Fragment key={i}>{th(`beta${i + 1}`, `Factor ${i + 1} beta`, `Loading on PCA factor ${i + 1}.`)}</Fragment>)}
                    <th />
                  </tr></thead>
                  <tbody>
                    {ranked.length === 0 && <tr><td colSpan={13} className="px-2 py-2 text-muted-foreground">No names qualify.</td></tr>}
                    {ranked.map((r, i) => {
                      const sig = Math.abs(r.s!) >= cfg.sEntry ? (r.s! > 0 ? "Short" : "Long") : "";
                      return (
                        <tr key={r.ticker} className="border-t border-border/30 hover:bg-accent/20" data-testid={`prr-row-${r.ticker}`}>
                          <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                          <td className="px-1.5 font-bold">{r.ticker}</td>
                          <td className={`px-1.5 text-right font-semibold ${r.s! > 0 ? "text-rose-400" : "text-emerald-400"}`}>{r.s!.toFixed(2)}</td>
                          <td className={`px-1.5 ${sig === "Long" ? "text-emerald-400" : sig === "Short" ? "text-rose-400" : "text-muted-foreground"}`}>{sig || "—"}</td>
                          <td className="px-1.5"><DirectionBadge cell={dirOf(r.ticker)} testId={`prr-chart-says-${r.ticker}`} /></td>
                          <td className="px-1.5 text-right">{r.halfLife == null ? "—" : `${r.halfLife.toFixed(1)}d`}</td>
                          <td className="px-1.5 text-right">{pct(r.resid)}</td>
                          <td className="px-1.5 text-right text-muted-foreground">{pct(r.ret)}</td>
                          <td className="px-1.5 text-right">{r.r2.toFixed(2)}</td>
                          {r.betas.slice(0, 3).map((b, z) => <td key={z} className="px-1.5 text-right text-muted-foreground">{b.toFixed(2)}</td>)}
                          <td className="px-1"><OpenInChartsButton ticker={r.ticker} source="PCA · Residual s-score" testId={`prr-chart-${i}`} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {val && (
                <div className="border border-border/40 rounded p-2 space-y-1" data-testid="prr-validate">
                  <div className="text-[10px] text-muted-foreground"><span className="font-semibold text-foreground text-[11px]">Validate</span> — at each month-end over {cfg.years}y the factors, betas and s-scores were refit from returns up to that date only; outcomes are the next {cfg.h} days' raw return and residual return (same factor weights and betas held fixed). Names with half-life ≤ {cfg.maxHalfLife}d. {val.decisions.toLocaleString()} stock-months · {val.months} month-ends.</div>
                  <div className="text-[11px]" data-testid="prr-val-verdict"><b>{verdict}</b></div>
                  <ValidateTable testId="prr-val-table" whatLabel="What it is" rows={[
                    { testId: "prr-val-res", test: "Cheapness (−s) vs residual return", unit: "corr", mean: val.icRes.mean, t: val.icRes.t, what: "does a stretched residual revert, factor moves hedged out?" },
                    { testId: "prr-val-raw", test: "Cheapness (−s) vs raw return", unit: "corr", mean: val.icRaw.mean, t: val.icRaw.t, what: "the same, unhedged" },
                    { testId: "prr-val-sig", test: `Trade |s| ≥ ${cfg.sEntry}`, unit: "%", unitNote: `per ${cfg.h}d`, mean: val.signals.mean, t: val.signals.t, what: `mean factor-hedged return of long cheap / short rich, per ${cfg.h}d (${val.signals.perMonth.toFixed(1)} names a month, positive in ${f2(val.signals.hit, 0)}% of months)` },
                    { testId: "prr-val-rev", test: "Short-term reversal (control)", unit: "corr", mean: val.icRev.mean, t: val.icRev.t, what: `−(raw ${cfg.L}-day return) vs raw forward return — no factor model` },
                  ]} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
