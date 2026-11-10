// Thumbnail overview of a whole wall on ONE screen (docs/chart-wall-plan.md
// §6.7): every name as a small inline-SVG sparkline of the tile metric —
// the proven 100+-chart path (Ranking's Sparkline), no lightweight-charts.
// Route `#/wall/<id>/overview` (+ `?kiosk=1`). Hovering a thumb highlights
// that ticker's tile in every open wall window; the page badge focuses the
// window showing that page; click opens Charts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "wouter";
import { LayoutGrid, Maximize2, Settings2, X, ExternalLink, LineChart } from "lucide-react";
import { useWalls, useWallTickers, priceOnlyTileNote, wallPageTickers, wallPageUrl, effectiveTileTemplate, wallPairOpt, DEFAULT_WALL_METRIC, type Wall } from "@/lib/walls";
import { useBaskets } from "@/lib/useBaskets";
import { splitPairKey } from "@/lib/wallPairs";
import { openRatioInChartsWindow, openWallTileInCharts } from "@/lib/chartIndicatorHandoff";
import { loadWallSeries, clearWallSeriesCache } from "@/lib/wallData";
import { isKiosk } from "@/lib/kiosk";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { onWall, postWall } from "@/lib/wallChannel";
import { formatMetricDisplay, getDates, type TimeValue } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";

const LOOKBACKS: { key: string; label: string; bars: number }[] = [
  { key: "3m", label: "3M", bars: 63 },
  { key: "6m", label: "6M", bars: 126 },
  { key: "1y", label: "1Y", bars: 252 },
  { key: "2y", label: "2Y", bars: 504 },
  { key: "all", label: "All", bars: Infinity },
];
const LS_LOOKBACK = "reit-viz:wall-overview:lookback";
const LS_COLS = "reit-viz:wall-overview:cols";
const MAX_POINTS = 300;

interface Spark { path: string; first: number; last: number; min: number; max: number; n: number }
function buildSpark(series: TimeValue[], bars: number): Spark | null {
  const pts = Number.isFinite(bars) ? series.slice(-bars) : series;
  if (pts.length < 2) return null;
  const stride = Math.max(1, Math.ceil(pts.length / MAX_POINTS));
  const sampled: number[] = [];
  for (let i = 0; i < pts.length; i += stride) sampled.push(pts[i].value);
  if ((pts.length - 1) % stride !== 0) sampled.push(pts[pts.length - 1].value);
  let min = Infinity, max = -Infinity;
  for (const v of sampled) { if (v < min) min = v; if (v > max) max = v; }
  const span = max - min || 1;
  const W = 100, H = 40, pad = 2;
  const d = sampled.map((v, i) => {
    const x = (i / (sampled.length - 1)) * W;
    const y = pad + (1 - (v - min) / span) * (H - pad * 2);
    return `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }).join(" ");
  return { path: d, first: pts[0].value, last: pts[pts.length - 1].value, min, max, n: pts.length };
}

export default function WallOverview() {
  const params = useParams<{ wallId: string }>();
  const wallId = decodeURIComponent(params.wallId ?? "");
  const { walls, ready } = useWalls();
  const wall: Wall | undefined = walls.find((w) => w.id === wallId);
  const { tickers, pages, metas } = useWallTickers(wall);
  // Pairs wall: thumbs are "A/B" ratios of the tile metric.
  const { baskets } = useBaskets();
  const pairOpt = useMemo(() => wallPairOpt(wall, baskets), [wall, baskets]);
  const nameOf = useMemo(() => {
    const m = new Map(metas.map((x) => [x.ticker.toUpperCase(), x.name]));
    if (pairOpt) for (const k of tickers) {
      const ab = splitPairKey(k, pairOpt.legs);
      if (ab) m.set(k, `${m.get(ab[0]) ?? ab[0]} / ${m.get(ab[1]) ?? ab[1]}`);
    }
    return m;
  }, [metas, pairOpt, tickers]);
  // A thumbnail (click or its chart icon) opens the tile on Charts as a
  // temporary Wall-tile research view — its metrics, indicators and view, the
  // wall's range; the user's layout is parked — same as the wall page's tile
  // icon. A pop-out (kiosk) overview opens a new tab and stays put. Pair
  // walls open the A/B ratio. (It used to rewrite ?ticker=, swapping the
  // symbol inside the user's saved Charts layout.)
  const openThumb = useCallback((tk: string) => {
    if (!wall) return;
    const ab = pairOpt ? splitPairKey(tk, pairOpt.legs) : null;
    if (ab) { openRatioInChartsWindow(ab[0], ab[1], effectiveTileTemplate(wall, tk).metrics[0]); return; }
    const eff = effectiveTileTemplate(wall, tk);
    openWallTileInCharts(tk, { metrics: eff.metrics, overlayClose: eff.overlayClose, indicators: eff.indicators, view: eff.view, range: wall.template.range }, wall.name, isKiosk);
  }, [pairOpt, wall]);
  const metric = wall?.template.metrics[0] ?? DEFAULT_WALL_METRIC;

  // page badge per ticker (honors manual slots)
  const pageOf = useMemo(() => {
    const m = new Map<string, number>();
    if (!wall) return m;
    for (let p = 0; p < pages; p++) wallPageTickers(wall, tickers, p).forEach((t) => { if (t && !m.has(t)) m.set(t, p); });
    return m;
  }, [wall, tickers, pages]);

  const [lookback, setLookback] = useState<string>(() => { try { return localStorage.getItem(LS_LOOKBACK) || "1y"; } catch { return "1y"; } });
  const [colsPref, setColsPref] = useState<string>(() => { try { return localStorage.getItem(LS_COLS) || "auto"; } catch { return "auto"; } });
  useEffect(() => { try { localStorage.setItem(LS_LOOKBACK, lookback); } catch {} }, [lookback]);
  useEffect(() => { try { localStorage.setItem(LS_COLS, colsPref); } catch {} }, [colsPref]);
  const bars = LOOKBACKS.find((l) => l.key === lookback)?.bars ?? 252;

  // ── Workspace save/restore: overview UI settings only. The wall itself comes
  // from the route (wall id) and its definition lives in server prefs. ──
  const serializeWallOverview = useCallback(() => ({ lookback, colsPref }), [lookback, colsPref]);
  const restoreWallOverview = useCallback((state: any) => {
    if (!state) return;
    if (typeof state.lookback === "string" && LOOKBACKS.some((l) => l.key === state.lookback)) setLookback(state.lookback);
    if (typeof state.colsPref === "string" && (state.colsPref === "auto" || /^\d+$/.test(state.colsPref))) setColsPref(state.colsPref);
  }, []);
  useWorkspaceTab("wall-overview", serializeWallOverview, restoreWallOverview);

  // ── data ──
  const [series, setSeries] = useState<Record<string, TimeValue[] | null>>({});
  const [dataKey, setDataKey] = useState(0);
  // Global date axis for the freshness check on each thumb's header value.
  const [axis, setAxis] = useState<string[]>([]);
  useEffect(() => { getDates().then(setAxis).catch(() => {}); }, []);
  useEffect(() => {
    let alive = true;
    setSeries({});
    const list = tickers.slice();
    // a few at a time keeps the main thread responsive while 60+ arrive
    let i = 0;
    const wallNow = wall;
    const next = async () => {
      while (i < list.length && alive) {
        const tk = list[i++];
        try {
          const m = wallNow ? effectiveTileTemplate(wallNow, tk).metrics[0] : metric;
          const pts = await loadWallSeries(tk, m, pairOpt);
          if (!alive) return;
          setSeries((prev) => ({ ...prev, [tk]: pts }));
        } catch {
          if (!alive) return;
          setSeries((prev) => ({ ...prev, [tk]: null }));
        }
      }
    };
    Array.from({ length: 6 }, next);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickers.join(","), metric, dataKey, JSON.stringify(wall?.tileOverrides ?? null), pairOpt ? [...pairOpt.legs].join(",") : ""]);

  // ── grid: fit N thumbs to the container (thumb aspect ≈ 1.6) ──
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 1600, h: 900 });
  useEffect(() => {
    const el = gridRef.current; if (!el) return;
    const ro = new ResizeObserver((entries) => { const r = entries[0].contentRect; if (r.width > 0 && r.height > 0) setBox({ w: r.width, h: r.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = Math.max(1, tickers.length);
  const cols = colsPref === "auto"
    ? Math.min(n, Math.max(1, Math.round(Math.sqrt((n * (box.w / Math.max(1, box.h))) / 1.6))))
    : Math.min(n, parseInt(colsPref, 10) || 8);
  const rows = Math.ceil(n / cols);

  // ── cross-window: highlight, closeAll, refresh ──
  const [hl, setHl] = useState<string | null>(null);
  useEffect(() => {
    const off = onWall((m) => {
      if (m.type === "closeAll" && (!m.wallId || m.wallId === wallId)) window.close();
      else if (m.type === "refresh" && (!m.wallId || m.wallId === wallId)) { clearWallSeriesCache(); setDataKey((k) => k + 1); }
      else if (m.type === "focusTicker") setHl(m.ticker ? m.ticker.toUpperCase() : null);
    });
    return off;
  }, [wallId]);
  const hoverTicker = useCallback((tk: string | null) => {
    setHl(tk);
    postWall({ type: "focusTicker", ticker: tk });
  }, []);
  const focusPage = (p: number) => {
    postWall({ type: "goto", wallId, page: p });
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "f" || e.key === "F") { e.preventDefault(); toggleFullscreen(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  useEffect(() => { if (wall) document.title = `${wall.name} · overview`; }, [wall]);

  if (!ready) return <div className="h-full flex items-center justify-center text-xs text-muted-foreground">Loading wall…</div>;
  if (!wall) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
        <div>No wall named <span className="font-mono text-foreground">{wallId}</span>.</div>
        <a className="underline" href="#/walls">Walls index</a>
      </div>
    );
  }
  const loaded = Object.keys(series).length;

  return (
    <div className="h-full w-full overflow-hidden flex flex-col bg-background" data-testid="wall-overview-root">
      <div className="h-6 shrink-0 flex items-center gap-2 px-2 text-[11px] border-b border-border/40 select-none">
        <a href="#/walls" className="text-muted-foreground hover:text-foreground" title="Walls index"><LayoutGrid className="w-3 h-3" /></a>
        <span className="font-medium" data-testid="wall-overview-name">{wall.name}</span>
        <span className="text-muted-foreground">overview · {metric} · {tickers.length} names · {loaded < tickers.length ? `${loaded}/${tickers.length} loaded` : `${cols}×${rows}`}</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1 text-muted-foreground">
          lookback
          <select className="h-5 bg-background border border-border rounded px-1 text-[11px]" value={lookback} onChange={(e) => setLookback(e.target.value)} data-testid="wall-overview-lookback">
            {LOOKBACKS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          cols
          <select className="h-5 bg-background border border-border rounded px-1 text-[11px]" value={colsPref} onChange={(e) => setColsPref(e.target.value)} data-testid="wall-overview-cols">
            <option value="auto">auto</option>
            {[4, 5, 6, 8, 10, 12, 15].map((c) => <option key={c} value={String(c)}>{c}</option>)}
          </select>
        </label>
        <a href={wallPageUrl(wall.id, 0, isKiosk)} target={`reit-viz-wall-${wall.id}-0`} className="text-muted-foreground hover:text-foreground flex items-center gap-1" title="Open page 1 of this wall (full charts)"><ExternalLink className="w-3 h-3" />pages</a>
        <button className="px-1 text-muted-foreground hover:text-foreground" onClick={() => window.open(`${window.location.origin}${window.location.pathname}#/walls`, "reit-viz-walls")} title="Edit this wall" data-testid="wall-overview-settings"><Settings2 className="w-3 h-3" /></button>
        <button className="px-1 text-muted-foreground hover:text-foreground" onClick={toggleFullscreen} title="Fullscreen (F)"><Maximize2 className="w-3 h-3" /></button>
        {isKiosk && <button className="px-1 text-muted-foreground hover:text-destructive" onClick={() => window.close()} title="Close this window"><X className="w-3 h-3" /></button>}
      </div>
      <div
        ref={gridRef}
        className="flex-1 min-h-0 p-1"
        style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, gap: 3 }}
        data-testid="wall-overview-grid"
      >
        {tickers.map((tk) => (
          <Thumb
            key={tk}
            tk={tk}
            name={nameOf.get(tk) ?? ""}
            series={series[tk]}
            loading={!(tk in series)}
            bars={bars}
            page={pageOf.get(tk)}
            metricBadge={(() => { const e = effectiveTileTemplate(wall, tk); return e.overridden ? e.metrics[0] : null; })()}
            tileMetric={effectiveTileTemplate(wall, tk).metrics[0] ?? metric}
            priceOnlyNote={priceOnlyTileNote(tk, effectiveTileTemplate(wall, tk).metrics[0] ?? metric, metas)}
            isRatio={!!pairOpt}
            onOpen={openThumb}
            axis={axis}
            hl={hl === tk}
            onHover={hoverTicker}
            onFocusPage={focusPage}
          />
        ))}
      </div>
    </div>
  );
}

function Thumb({ tk, name, series, loading, bars, page, metricBadge, tileMetric, priceOnlyNote, isRatio, onOpen, axis, hl, onHover, onFocusPage }: {
  priceOnlyNote: string | null; tk: string; name: string; series: TimeValue[] | null | undefined; loading: boolean; bars: number; page: number | undefined; metricBadge: string | null; tileMetric: string; isRatio: boolean; onOpen: (tk: string) => void; axis: string[]; hl: boolean;
  onHover: (tk: string | null) => void; onFocusPage: (p: number) => void;
}) {
  const spark = useMemo(() => (series ? buildSpark(series, bars) : null), [series, bars]);
  // Parsed fundamentals: "2Q26" chip after the latest print.
  const fundPeriods = useFundamentalPeriods();
  // Data-tab formatting; loadWallSeries returns display units (×multiplier).
  // A pair thumb is a plain A ÷ B ratio (no % / unit suffix).
  const fmt = (v: number | undefined) => (isRatio ? (v == null || !Number.isFinite(v) ? "" : v.toFixed(3)) : formatMetricDisplay(v, tileMetric));
  // A series that stopped printing has no current value/change (shared
  // freshness rule) — the sparkline still draws its history.
  const stale = !!series?.length && !isFreshTime(tileMetric, series[series.length - 1].time, axis);
  const chg = !stale && spark && spark.first ? spark.last / spark.first - 1 : null;
  const tone = chg == null ? "text-muted-foreground" : chg >= 0 ? "text-emerald-400" : "text-rose-400";
  const stroke = chg == null ? "#94a3b8" : chg >= 0 ? "#34d399" : "#fb7185";
  return (
    <div
      className={`relative min-w-0 min-h-0 flex flex-col rounded border bg-card/40 cursor-pointer ${hl ? "border-amber-400 ring-1 ring-amber-400/60" : "border-border/40 hover:border-border"}`}
      onMouseEnter={() => onHover(tk)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onOpen(tk)}
      title={`${name} — click: open in Charts`}
      data-testid={`wall-thumb-${tk}`}
      data-highlight={hl ? "1" : "0"}
    >
      <div className="h-[16px] shrink-0 flex items-baseline gap-1 px-1 text-[10px] leading-none overflow-hidden whitespace-nowrap">
        <span className="font-semibold shrink-0">{tk}</span>
        {metricBadge && <span className="px-1 rounded bg-amber-500/15 text-amber-300 shrink-0" title="Overrides the wall's metric" data-testid={`wall-thumb-metric-${tk}`}>{metricBadge}</span>}
        <span className="text-muted-foreground truncate min-w-0">{name}</span>
        <span className="ml-auto font-mono text-foreground/80" title={stale ? `Stale — last print ${series![series!.length - 1].time}` : undefined}>{stale ? "—" : fmt(spark?.last)}</span>
        {!stale && !isRatio && series?.length ? <PeriodChip period={periodLabelFor(fundPeriods, tileMetric, String(series[series.length - 1].time), null, tk)} testId={`wall-thumb-period-${tk}`} /> : null}
        {chg != null && <span className={`font-mono ${tone}`}>{chg >= 0 ? "+" : ""}{(chg * 100).toFixed(1)}%</span>}
        <button
          className="ml-0.5 text-muted-foreground hover:text-primary shrink-0"
          onClick={(e) => { e.stopPropagation(); onOpen(tk); }}
          title={isRatio ? `Open ${tk} (the A/B ratio) on the Charts tab` : `Open ${tk} on the Charts tab with this tile's metrics, indicators and view`}
          data-testid={`wall-thumb-open-charts-${tk}`}
        >
          <LineChart className="w-2.5 h-2.5" />
        </button>
        {page != null && (
          <button
            className="ml-0.5 px-1 rounded bg-muted/60 text-muted-foreground hover:text-foreground font-mono"
            onClick={(e) => { e.stopPropagation(); onFocusPage(page); }}
            title={`On wall page ${page + 1} — click to focus that window`}
            data-testid={`wall-thumb-page-${tk}`}
          >
            p{page + 1}
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 relative">
        {spark ? (
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="absolute inset-0 w-full h-full" data-testid={`wall-thumb-svg-${tk}`}>
            <path d={spark.path} fill="none" stroke={stroke} strokeWidth={1.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground/60" title={priceOnlyNote ?? undefined}>{loading ? "…" : priceOnlyNote ? "price only" : "no data"}</div>
        )}
        {spark && (
          <>
            <span className="absolute left-1 top-0 text-[9px] font-mono text-muted-foreground/60 leading-none">{fmt(spark.max)}</span>
            <span className="absolute left-1 bottom-0 text-[9px] font-mono text-muted-foreground/60 leading-none">{fmt(spark.min)}</span>
          </>
        )}
      </div>
    </div>
  );
}
