// Wall scan panel (wall page, right side): run pattern + trendline detection
// across EVERY name of the wall (all pages), list the hits, jump to a tile,
// narrow the wall to the matches, and draw the detectors on the tiles.
// Compute runs in workers/wallScan.worker.ts (inline fallback = same kernel).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { X, ScanSearch, Filter, FilterX, ArrowUpRight, ArrowDownRight, Minus, Eye, EyeOff, Crosshair } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import { AlertMeButton } from "@/components/AlertMeButton";
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { loadWallSeries } from "@/lib/wallData";
import { effectiveTileTemplate, wallPairOpt, type Wall } from "@/lib/walls";
import { useBaskets } from "@/lib/useBaskets";
import { scanSeries, wallScanHitKey, DEFAULT_WALL_SCAN, type WallScanHit, type WallScanKind, type WallScanOptions } from "@/lib/wallScan";

const KIND_LABEL: Record<WallScanKind, string> = { pattern: "Pattern", "tl-near": "At trendline", "tl-break": "Trendline break", "sr-break": "S/R break", "tl-intact": "Intact trendline", "sr-intact": "Intact S/R", "macdsr-break": "MACD S/R break", "macdsr-intact": "Intact MACD S/R" };
const BATCH = 6;

export interface WallScanPanelProps {
  wall: Wall;
  tickers: string[];
  /** 0-based page a ticker sits on in the CURRENT view (null = not on the wall view). */
  pageOf: (ticker: string) => number | null;
  onJump: (ticker: string) => void;
  hits: WallScanHit[] | null;
  onHits: (hits: WallScanHit[] | null) => void;
  filterActive: boolean;
  onFilter: (tickers: string[] | null) => void;
  /** Keys (wallScanHitKey) of hits currently drawn on their tiles. */
  drawn: Set<string>;
  /** Click a hit row: draw it on its tile / take it off again. */
  onToggleDraw: (hit: WallScanHit) => void;
  onClearDrawn: () => void;
  /** False when the tile doesn't plot the series the hit was found on. */
  drawable: (hit: WallScanHit) => boolean;
  overlays: { trendlines: boolean; levels: boolean; patterns: boolean };
  onOverlays: (next: { trendlines: boolean; levels: boolean; patterns: boolean }) => void;
  onClose: () => void;
}

export default function WallScanPanel(p: WallScanPanelProps) {
  const [opts, setOpts] = useState<WallScanOptions>(DEFAULT_WALL_SCAN);
  const [seriesMode, setSeriesMode] = useState<"tile" | "close">("tile");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [kinds, setKinds] = useState<Record<WallScanKind, boolean>>({ pattern: true, "tl-near": true, "tl-break": true, "sr-break": true, "tl-intact": true, "sr-intact": true, "macdsr-break": true, "macdsr-intact": true });
  const [dir, setDir] = useState<"all" | "bull" | "bear">("all");
  // Scan settings are part of the workspace (results are not — re-run to refresh).
  const serializeScan = useCallback(() => ({ opts, seriesMode, kinds, dir }), [opts, seriesMode, kinds, dir]);
  const restoreScan = useCallback((s: any) => {
    if (!s) return;
    if (s.opts && typeof s.opts === "object") setOpts({ ...DEFAULT_WALL_SCAN, ...s.opts });
    if (s.seriesMode === "tile" || s.seriesMode === "close") setSeriesMode(s.seriesMode);
    if (s.kinds && typeof s.kinds === "object") setKinds((prev) => ({ ...prev, ...s.kinds }));
    if (s.dir === "all" || s.dir === "bull" || s.dir === "bear") setDir(s.dir);
  }, []);
  useWorkspaceTab("wall-scan", serializeScan, restoreScan);
  const { baskets } = useBaskets();
  const pairOpt = useMemo(() => wallPairOpt(p.wall, baskets), [p.wall, baskets]);
  const runRef = useRef(0);
  const poolRef = useRef<SweepPool | null>(null);
  useEffect(() => () => { runRef.current++; poolRef.current?.terminate(); }, []);

  const run = async () => {
    const id = ++runRef.current;
    const list = p.tickers.slice();
    setProgress({ done: 0, total: list.length });
    p.onHits(null);
    const pool = poolRef.current ?? (poolRef.current = createSweepPool(
      () => new Worker(new URL("../../workers/wallScan.worker.ts", import.meta.url), { type: "module" }),
      Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 2)),
    ));
    const out: WallScanHit[] = [];
    let done = 0;
    const batches: string[][] = [];
    for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH));
    let next = 0;
    const worker = async () => {
      while (next < batches.length && runRef.current === id) {
        const batch = batches[next++];
        const metricOf = new Map<string, string>();
        const items = (await Promise.all(batch.map(async (tk) => {
          const metric = seriesMode === "close" ? "close" : effectiveTileTemplate(p.wall, tk).metrics[0];
          metricOf.set(tk, metric);
          try { return { ticker: tk, pts: await loadWallSeries(tk, metric, pairOpt) }; } catch { return null; }
        }))).filter((x): x is { ticker: string; pts: { time: string; value: number }[] } => !!x);
        const res = await pool.run<WallScanHit[]>({ items, opts }, async () => {
          const r: WallScanHit[] = [];
          for (const it of items) r.push(...scanSeries(it.ticker, it.pts, opts));
          return r;
        });
        if (runRef.current !== id) return;
        if (res) for (const h of res) out.push({ ...h, metric: metricOf.get(h.ticker) });
        done += batch.length;
        setProgress({ done, total: list.length });
      }
    };
    await Promise.all(Array.from({ length: pool.size }, worker));
    if (runRef.current !== id) return;
    out.sort((a, b) => b.score - a.score);
    p.onHits(out);
    setProgress(null);
  };
  const cancel = () => { runRef.current++; setProgress(null); };

  const shown = useMemo(() => (p.hits ?? []).filter((h) =>
    kinds[h.kind] && (dir === "all" || (dir === "bull" ? h.direction > 0 : h.direction < 0))), [p.hits, kinds, dir]);
  const matchTickers = useMemo(() => [...new Set(shown.map((h) => h.ticker))], [shown]);

  const num = (k: keyof WallScanOptions, v: string, lo: number, hi: number) => {
    const n = Number(v);
    if (Number.isFinite(n)) setOpts((o) => ({ ...o, [k]: Math.max(lo, Math.min(hi, n)) }));
  };

  return (
    // Drag the left edge to resize (double-click resets); shrinks on small windows
    // instead of crowding the tiles (docs/wall-sync-plan.md W6).
    <ResizableSidebar storageKey="wall-scan-width" defaultWidth={320} minWidth={240} maxWidth={720} maxFraction={0.4} reserve={560} className="bg-background">
    <div className="h-full flex flex-col min-h-0 text-xs bg-background" data-testid="wall-scan-panel">
      <div className="h-7 shrink-0 flex items-center gap-2 px-2 border-b border-border/40">
        <ScanSearch className="w-3.5 h-3.5 text-primary" />
        <span className="font-medium">Scan wall</span>
        <span className="text-[10px] text-muted-foreground">{p.tickers.length} names · all pages</span>
        <span className="flex-1" />
        <button className="text-muted-foreground hover:text-foreground" onClick={p.onClose} title="Close"><X className="w-3.5 h-3.5" /></button>
      </div>

      <div className="p-2 space-y-2 border-b border-border/40">
        <div className="text-[10px] text-muted-foreground leading-snug">
          Runs the tiles' own detectors (Pattern Recognition + Trendlines v2) on every name and lists who is in a setup <i>now</i>.
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="flex items-center gap-1"><input type="checkbox" checked={opts.patterns} onChange={(e) => setOpts({ ...opts, patterns: e.target.checked })} data-testid="wall-scan-opt-patterns" /> chart patterns</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={opts.trendlines} onChange={(e) => setOpts({ ...opts, trendlines: e.target.checked })} data-testid="wall-scan-opt-trendlines" /> trendlines</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={opts.levels !== false} onChange={(e) => setOpts({ ...opts, levels: e.target.checked })} data-testid="wall-scan-opt-levels" /> S/R levels</label>
          <label className="flex items-center gap-1" title="MACD S/R levels (ChartPrime): a level set at the 6-bar swing high/low on each MACD cross, removed when price trades through it — same levels as the Charts 'MACD S/R levels' overlay"><input type="checkbox" checked={!!opts.macdSr} onChange={(e) => setOpts({ ...opts, macdSr: e.target.checked })} data-testid="wall-scan-opt-macdsr" /> MACD S/R</label>
          <label className="flex items-center gap-1" title="Also list key trendlines and S/R levels that have NOT broken in the window, with distance from price"><input type="checkbox" checked={opts.intact !== false} onChange={(e) => setOpts({ ...opts, intact: e.target.checked })} data-testid="wall-scan-opt-intact" /> intact levels</label>
        </div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <label className="flex items-center justify-between gap-1" title="Scan the tile's plotted metric (what you see) or the share price">
            series
            <select className="h-6 px-1 bg-background border border-border rounded text-[11px]" value={seriesMode} onChange={(e) => setSeriesMode(e.target.value as "tile" | "close")} data-testid="wall-scan-series">
              <option value="tile">tile metric</option>
              <option value="close">price (close)</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-1" title="Bar size: the daily series, or each completed week's last value (the forming week is left out). Recent / history stay in trading days and convert to weeks.">
            bars
            <select className="h-6 px-1 bg-background border border-border rounded text-[11px]" value={opts.bars ?? "daily"} onChange={(e) => setOpts({ ...opts, bars: e.target.value === "weekly" ? "weekly" : undefined })} data-testid="wall-scan-bars">
              <option value="daily">daily</option>
              <option value="weekly">weekly</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-1" title="A pattern must complete / a line must break within this many trading days">
            recent bars
            <input type="number" className="h-6 w-14 px-1 bg-background border border-border rounded" value={opts.recentBars} onChange={(e) => num("recentBars", e.target.value, 1, 500)} data-testid="wall-scan-recent" />
          </label>
          <label className="flex items-center justify-between gap-1" title="Pattern sensitivity: 0 strict … 100 loose">
            sensitivity
            <input type="number" className="h-6 w-14 px-1 bg-background border border-border rounded" value={opts.sensitivity} onChange={(e) => num("sensitivity", e.target.value, 0, 100)} />
          </label>
          <label className="flex items-center justify-between gap-1" title="'At trendline' = last value within this % of the line">
            near %
            <input type="number" step="0.5" className="h-6 w-14 px-1 bg-background border border-border rounded" value={opts.nearPct} onChange={(e) => num("nearPct", e.target.value, 0.1, 20)} />
          </label>
          <label className="flex items-center justify-between gap-1 col-span-2" title="How much history the detectors look at (trading days; 0 = all)">
            history
            <select className="h-6 px-1 bg-background border border-border rounded text-[11px]" value={opts.historyBars} onChange={(e) => setOpts({ ...opts, historyBars: Number(e.target.value) })}>
              <option value={252}>1 year</option>
              <option value={504}>2 years</option>
              <option value={756}>3 years</option>
              <option value={1260}>5 years</option>
              <option value={0}>all</option>
            </select>
          </label>
        </div>
        <div className="flex items-center gap-2">
          {progress ? (
            <>
              <div className="flex-1 h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} /></div>
              <span className="font-mono text-[10px]" data-testid="wall-scan-progress">{progress.done}/{progress.total}</span>
              <Button size="sm" variant="ghost" className="h-6 text-[11px]" onClick={cancel}>Cancel</Button>
            </>
          ) : (
            <>
              <Button size="sm" className="h-6 text-[11px] gap-1 flex-1" disabled={!opts.patterns && !opts.trendlines} onClick={run} data-testid="wall-scan-run">
                <ScanSearch className="w-3 h-3" /> Scan {p.tickers.length} names
              </Button>
              <AlertMeButton
                screenId="wall-scan"
                route={`/wall/${encodeURIComponent(p.wall.id)}/1`}
                defaultName={`${p.wall.name} · wall scan`}
                getSpec={() => (!opts.patterns && !opts.trendlines && opts.levels === false)
                  ? { error: "Turn on patterns, trendlines or S/R levels first." }
                  : {
                      spec: { wallId: p.wall.id, opts, seriesMode, kinds, dir },
                      summary: `Every night: scan this wall's names (as the wall is then — it follows edits) for new pattern breakouts, trendline touches/breaks and S/R breaks within ${opts.recentBars} bars${dir === "all" ? "" : `, ${dir === "bull" ? "bullish" : "bearish"} only`}.`,
                    }}
                testIdPrefix="wall-scan-alert"
              />
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-border/30 text-[11px]">
          <span className="text-muted-foreground">draw on tiles</span>
          <label className="flex items-center gap-1" title="Trendlines v2 support/resistance lines on every tile (wall setting)"><input type="checkbox" checked={p.overlays.trendlines} onChange={(e) => p.onOverlays({ ...p.overlays, trendlines: e.target.checked })} data-testid="wall-scan-draw-trendlines" /> trendlines</label>
          <label className="flex items-center gap-1" title="Key support/resistance levels on every tile (wall setting; 2 S + 2 R near price in Main-lines mode)"><input type="checkbox" checked={p.overlays.levels} onChange={(e) => p.onOverlays({ ...p.overlays, levels: e.target.checked })} data-testid="wall-scan-draw-levels" /> S/R levels</label>
          <label className="flex items-center gap-1" title="Pattern Recognition overlays on every tile (this browser)"><input type="checkbox" checked={p.overlays.patterns} onChange={(e) => p.onOverlays({ ...p.overlays, patterns: e.target.checked })} data-testid="wall-scan-draw-patterns" /> patterns</label>
        </div>
      </div>

      {p.hits && (
        <div className="px-2 py-1.5 space-y-1 border-b border-border/40">
          <div className="flex flex-wrap items-center gap-1">
            {(Object.keys(KIND_LABEL) as WallScanKind[]).map((k) => (
              <button key={k} className={`px-1.5 h-5 rounded border text-[10px] ${kinds[k] ? "border-primary/60 bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`} onClick={() => setKinds({ ...kinds, [k]: !kinds[k] })} data-testid={`wall-scan-kind-${k}`}>
                {KIND_LABEL[k]} {(p.hits ?? []).filter((h) => h.kind === k).length}
              </button>
            ))}
            <select className="h-5 px-1 bg-background border border-border rounded text-[10px] ml-auto" value={dir} onChange={(e) => setDir(e.target.value as "all" | "bull" | "bear")} data-testid="wall-scan-dir">
              <option value="all">bull + bear</option>
              <option value="bull">bullish</option>
              <option value="bear">bearish</option>
            </select>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-muted-foreground" data-testid="wall-scan-summary">{shown.length} hits · {matchTickers.length} names</span>
            {p.drawn.size > 0 && (
              <button className="flex items-center gap-0.5 text-amber-300 hover:text-foreground" onClick={p.onClearDrawn} title="Take every drawn hit off the tiles" data-testid="wall-scan-clear-drawn">
                <EyeOff className="w-3 h-3" />{p.drawn.size}
              </button>
            )}
            <span className="flex-1" />
            {p.filterActive ? (
              <Button size="sm" variant="secondary" className="h-6 text-[11px] gap-1" onClick={() => p.onFilter(null)} data-testid="wall-scan-unfilter"><FilterX className="w-3 h-3" /> Show all names</Button>
            ) : (
              <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1" disabled={!matchTickers.length} onClick={() => p.onFilter(matchTickers)} title="Page through only the matching names (temporary — the wall itself is unchanged)" data-testid="wall-scan-filter"><Filter className="w-3 h-3" /> Wall = matches only</Button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto" data-testid="wall-scan-results">
        {p.hits && shown.length === 0 && <div className="p-3 text-[11px] text-muted-foreground">No setups match. Try more recent bars, a looser sensitivity, or a wider near %.</div>}
        {p.hits && shown.length > 0 && (
          <div className="px-2 py-1 text-[10px] text-muted-foreground border-b border-border/20">Click a hit to draw it on its tile; click again to remove it.</div>
        )}
        {shown.map((h, i) => {
          const pg = p.pageOf(h.ticker);
          const Icon = h.direction > 0 ? ArrowUpRight : h.direction < 0 ? ArrowDownRight : Minus;
          const on = p.drawn.has(wallScanHitKey(h));
          const canDraw = !!h.geom?.lines.length && p.drawable(h);
          return (
            <div
              key={`${h.ticker}:${h.kind}:${h.label}:${i}`}
              role="button"
              tabIndex={0}
              className={`w-full text-left px-2 py-1 border-b border-border/20 block cursor-pointer ${on ? "bg-amber-500/10 hover:bg-amber-500/20 border-l-2 border-l-amber-400" : "hover:bg-accent/40"}`}
              onClick={() => (canDraw ? p.onToggleDraw(h) : p.onJump(h.ticker))}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); canDraw ? p.onToggleDraw(h) : p.onJump(h.ticker); } }}
              title={canDraw ? (on ? "Drawn on the tile — click to remove" : "Draw on the tile (and go to it)") : "Go to this tile (the tile doesn't plot the scanned series, so it can't be drawn)"}
              data-testid={`wall-scan-hit-${i}`}
              data-drawn={on ? "1" : "0"}
            >
              <div className="flex items-center gap-1.5">
                <Icon className={`w-3 h-3 shrink-0 ${h.direction > 0 ? "text-emerald-400" : h.direction < 0 ? "text-rose-400" : "text-muted-foreground"}`} />
                <span className="font-mono font-semibold">{h.ticker}</span>
                <span className="truncate">{h.label}</span>
                <span className="ml-auto flex items-center gap-1 shrink-0">
                  {canDraw && <Eye className={`w-3 h-3 ${on ? "text-amber-300" : "text-muted-foreground dark:text-muted-foreground/85"}`} />}
                  <button
                    className="text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                    onClick={(e) => { e.stopPropagation(); p.onJump(h.ticker); }}
                    title="Go to this tile"
                    data-testid={`wall-scan-hit-jump-${i}`}
                  ><Crosshair className="w-3 h-3" /></button>
                  <span className="text-[10px] text-muted-foreground font-mono">{pg != null ? `p${pg + 1}` : "—"}</span>
                </span>
              </div>
              <div className="pl-[18px] text-[10px] text-muted-foreground truncate">{h.date} · {h.detail}</div>
            </div>
          );
        })}
      </div>
    </div>
    </ResizableSidebar>
  );
}
