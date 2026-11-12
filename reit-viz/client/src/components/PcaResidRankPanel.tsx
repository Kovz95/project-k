// PCA › Residual s-score Rank: every name's stretch away from its PCA-factor-
// predicted path (Avellaneda–Lee s-score), with a month-end walk-forward test.
// Kernel lib/pcaResidRank, worker workers/pcaResidRank.worker.ts.
import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { PR_DEFAULTS, validatePcaResid, type PRCfg, type PRDate } from "@/lib/pcaResidRank";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));

export function PcaResidRankPanel({ tickers }: { tickers: string[] }) {
  const [open, setOpen] = useState(false);
  const [cfg, setCfg] = useState<PRCfg>(PR_DEFAULTS);
  const [res, setRes] = useState<{ key: string; now: PRDate | null; months: PRDate[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [onlyFast, setOnlyFast] = useState(true);
  const cancel = useRef(false);
  const workerRef = useRef<Worker | null>(null);
  const runKey = `${tickers.join(",")}|${cfg.W}|${cfg.L}|${cfg.k}|${cfg.h}|${cfg.years}`;
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setErr(""); setBusy("loading prices"); setProgress([0, tickers.length]);
    const t0 = performance.now();
    const series: Array<{ ticker: string; dates: string[]; closes: number[] }> = [], missing: string[] = [];
    const queue = [...tickers]; let done = 0;
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length && !cancel.current) {
        const t = queue.shift()!;
        try { const r = await fetchTickerOHLCV(t); const c = r.adjCloses.length === r.dates.length ? r.adjCloses : r.closes; if (r.dates.length > cfg.W + cfg.L) series.push({ ticker: t, dates: r.dates, closes: c }); else missing.push(t); }
        catch { missing.push(t); }
        setProgress([++done, tickers.length]);
      }
    }));
    if (cancel.current) { setBusy(""); return; }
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
  const verdict = !val || val.icRes.t == null ? "Not enough month-ends to judge."
    : (val.icRes.t ?? 0) >= 2 ? `Stretched residuals reverted: residual IC t ${val.icRes.t.toFixed(2)}; trading |s| ≥ ${cfg.sEntry} earned ${pct(val.signals.mean, 2)} per ${cfg.h} days factor-hedged (t ${f2(val.signals.t)}).${(val.icRev.t ?? 0) >= (val.icRes.t ?? 0) ? " Plain short-term reversal did at least as well." : ""}`
    : (val.icRes.t ?? 0) <= -2 ? `Stretched residuals kept GOING (residual IC t ${val.icRes.t.toFixed(2)}) — idiosyncratic momentum, not reversion.`
    : `The s-score didn't predict the next ${cfg.h} days' residual return (IC t ${val.icRes.t.toFixed(2)}).`;
  const csv = () => {
    if (!current?.now) return;
    const head = ["ticker", "s_score", "signal", "half_life_d", "idio_ret_pct", "raw_ret_pct", "factor_r2", ...Array.from({ length: cfg.k }, (_, i) => `beta${i + 1}`)];
    const lines = ranked.map((r) => [r.ticker, r.s!.toFixed(3), Math.abs(r.s!) >= cfg.sEntry ? (r.s! > 0 ? "short" : "long") : "", r.halfLife?.toFixed(1) ?? "", r.resid.toFixed(2), r.ret.toFixed(2), r.r2.toFixed(3), ...r.betas.map((b) => b.toFixed(4))].join(","));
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
              <Button size="sm" className="h-6 text-[10px] gap-1" disabled={tickers.length < 8} onClick={() => void run()} data-testid="prr-run"><Play className="w-3 h-3" /> Rank {tickers.length} names</Button>
            )}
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
                  <thead className="sticky top-0 bg-card text-muted-foreground text-[10px]"><tr>
                    <th className="px-1.5 text-right">#</th><th className="px-1.5 text-left">Ticker</th>
                    <th className="px-1.5 text-right" title="(residual level − mean) ÷ equilibrium σ">s-score</th><th className="px-1.5 text-left">Signal</th>
                    <th className="px-1.5 text-right" title="OU half-life of the residual level, days (short-window estimate — read as fast / slow)">Half-life</th>
                    <th className="px-1.5 text-right" title={`Return the factors don't explain over the last ${cfg.L} days (actual − β·factors, drift included)`}>Idio {cfg.L}d</th>
                    <th className="px-1.5 text-right" title={`Raw return over the last ${cfg.L} days`}>Raw {cfg.L}d</th>
                    <th className="px-1.5 text-right" title="Share of daily variance the factors explain">Factor R²</th>
                    {Array.from({ length: Math.min(cfg.k, 3) }, (_, i) => <th key={i} className="px-1.5 text-right" title={`Loading on factor ${i + 1}`}>β{i + 1}</th>)}
                    <th />
                  </tr></thead>
                  <tbody>
                    {ranked.length === 0 && <tr><td colSpan={12} className="px-2 py-2 text-muted-foreground">No names qualify.</td></tr>}
                    {ranked.map((r, i) => {
                      const sig = Math.abs(r.s!) >= cfg.sEntry ? (r.s! > 0 ? "Short" : "Long") : "";
                      return (
                        <tr key={r.ticker} className="border-t border-border/30 hover:bg-accent/20" data-testid={`prr-row-${r.ticker}`}>
                          <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                          <td className="px-1.5 font-bold">{r.ticker}</td>
                          <td className={`px-1.5 text-right font-semibold ${r.s! > 0 ? "text-rose-400" : "text-emerald-400"}`}>{r.s!.toFixed(2)}</td>
                          <td className={`px-1.5 ${sig === "Long" ? "text-emerald-400" : sig === "Short" ? "text-rose-400" : "text-muted-foreground"}`}>{sig || "—"}</td>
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
                  <table className="text-[11px]" data-testid="prr-val-table">
                    <thead className="text-muted-foreground"><tr><th className="text-left pr-3">Test</th><th className="text-right pr-2">Mean</th><th className="text-right pr-2">t</th><th className="text-left">What it is</th></tr></thead>
                    <tbody>
                      <tr className="border-t border-border/40" data-testid="prr-val-res"><td className="pr-3 py-0.5 font-medium">−s vs residual return (IC)</td><td className="pr-2 text-right font-mono">{f2(val.icRes.mean, 3)}</td><td className={`pr-2 text-right font-mono ${Math.abs(val.icRes.t ?? 0) >= 2 ? "font-bold" : ""}`}>{f2(val.icRes.t)}</td><td className="text-muted-foreground">does a stretched residual revert, factor moves hedged out?</td></tr>
                      <tr className="border-t border-border/40" data-testid="prr-val-raw"><td className="pr-3 py-0.5 font-medium">−s vs raw return (IC)</td><td className="pr-2 text-right font-mono">{f2(val.icRaw.mean, 3)}</td><td className="pr-2 text-right font-mono">{f2(val.icRaw.t)}</td><td className="text-muted-foreground">the same, unhedged</td></tr>
                      <tr className="border-t border-border/40" data-testid="prr-val-sig"><td className="pr-3 py-0.5 font-medium">Trade |s| ≥ {cfg.sEntry}</td><td className="pr-2 text-right font-mono">{pct(val.signals.mean, 2)}</td><td className="pr-2 text-right font-mono">{f2(val.signals.t)}</td><td className="text-muted-foreground">mean factor-hedged return of long cheap / short rich, per {cfg.h}d ({val.signals.perMonth.toFixed(1)} names a month, positive in {f2(val.signals.hit, 0)}% of months)</td></tr>
                      <tr className="border-t border-border/40" data-testid="prr-val-rev"><td className="pr-3 py-0.5 font-medium">Short-term reversal (control)</td><td className="pr-2 text-right font-mono">{f2(val.icRev.mean, 3)}</td><td className="pr-2 text-right font-mono">{f2(val.icRev.t)}</td><td className="text-muted-foreground">−(raw {cfg.L}-day return) vs raw forward return — no factor model</td></tr>
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
