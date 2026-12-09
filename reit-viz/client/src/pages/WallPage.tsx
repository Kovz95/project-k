// One page of a Chart Wall: N tickers × one tile template as ChartPane tiles
// in a fixed cols×rows grid (docs/chart-wall-plan.md §4). Every browser
// window — tab or pop-out — is exactly this route: `#/wall/<wallId>/<page>`
// (page is 1-based in the URL). Add `?kiosk=1` to the REAL query string for
// chrome-less rendering (lib/kiosk.ts).
//
// Hosting pattern = Correlation's CorrLwcPane: ChartPane with a static
// chartConfig, no OHLC, no drawings. Data via lib/wallData (slim route).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { LineSeries, LineStyle, createSeriesMarkers, type IChartApi, type ISeriesApi } from "lightweight-charts";
import { Anchor, Link2, ChevronLeft, ChevronRight, Maximize2, Minimize2, LayoutGrid, MoreHorizontal, Settings2, ExternalLink, Trash2, Eraser, X, Grid2x2, Grid3x3, Sigma, TrendingUp, ScanSearch, Info, LineChart } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GridLinesRows } from "@/components/GridLinesRows";
import type { GridLines } from "@/lib/gridPref";
import ChartPane, { withSubTransform } from "@/components/ChartPane";
import type { ActiveIndicators } from "@/components/ChartPane";
import IndicatorsPanel, { cloneIndicators, type PanelPane } from "@/components/IndicatorsPanel";
import { deleteIndicatorBadge, getInstances, setInstances } from "@/lib/indicatorInstances";
import type { PlottedSeries } from "@/pages/Dashboard";
import { parseGrid } from "@/components/GridLayoutPicker";
import { getDates, getMetricSeries, formatMetricDisplay, type TimeValue } from "@/lib/dataService";
import { freshLast } from "@/lib/freshness";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { loadFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import { MetricPickerPanel, METRIC_PANEL_WIDTH } from "@/components/MetricPicker";
import { useGridProminence, useChartChrome } from "@/lib/gridPref";
import { useBaskets } from "@/lib/useBaskets";
import { loadWallSeries, clearWallSeriesCache } from "@/lib/wallData";
import { splitPairKey } from "@/lib/wallPairs";
import { openRatioInChartsWindow, openWallTileInCharts } from "@/lib/chartIndicatorHandoff";
import { isKiosk } from "@/lib/kiosk";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import WallScanPanel from "@/components/wall/WallScanPanel";
import WallInfoPopover, { wallSourceLabel } from "@/components/wall/WallInfoPopover";
import { wallScanHitKey, type WallScanHit } from "@/lib/wallScan";
import { usePatternSettings, setPatternSettings, notifyPatternsSettingsChanged } from "@/lib/patternSettings";
import { onWall, postWall, currentGeom, WIN_ID } from "@/lib/wallChannel";
import { useRegimeBands } from "@/lib/regimeShading";
import { REGIME_PRESETS } from "@shared/macroRegimes";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { useDataRev } from "@/lib/dataRefresh";
import {
  useWalls, useWallTickers, priceOnlyTileNote, wallPageTickers, wallPageSize, upsertWall, removeTickerFromWall, materializeSlots, wallOverviewUrl,
  effectiveTileTemplate, setTileOverride, wallPairOpt, applyTileEdit, clearTileEdits, wallTilesDiffer,
  wallReplayState, goLive, replayDateOf, withoutReplay,
  type Wall, type TileOverride as TileOverrideT, type TileView,
} from "@/lib/walls";

const EMPTY_INDICATORS: ActiveIndicators = {};
const TILE_COLORS = ["#60a5fa", "#f59e0b", "#34d399", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#facc15",
  "#93c5fd", "#fdba74", "#6ee7b7", "#f9a8d4", "#c4b5fd", "#fda4af", "#67e8f9", "#fde047"];
const CLOSE_COLOR = "rgba(200,205,215,0.55)";
const TILE_MIN_BAR_SPACING = 0.05;
const WALL_RANGES = ["1M", "3M", "6M", "YTD", "1Y", "2Y", "3Y", "5Y", "10Y", "Max"];

/** Open (or reuse) the app's Charts tab on a ticker without leaving this window. */
function openCharts(ticker: string) {
  const url = `${window.location.origin}${window.location.pathname}?ticker=${encodeURIComponent(ticker)}#/`;
  window.open(url, "reit-viz-charts");
}

function fmt(v: number | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  const a = Math.abs(v);
  return a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : v.toFixed(2);
}

interface TileData {
  series: PlottedSeries[];
  last?: number;
  /** Fiscal period of `last` for a parsed fundamental ("2Q26"), shown next to it. */
  lastPeriod?: string;
  error?: string;
  metric?: string;
  overridden?: boolean;
}

export default function WallPage() {
  const params = useParams<{ wallId: string; page: string }>();
  const [, setLocation] = useLocation();
  const wallId = decodeURIComponent(params.wallId ?? "");
  const page = Math.max(0, (parseInt(params.page ?? "1", 10) || 1) - 1);

  const { walls, ready } = useWalls();
  const { baskets, updateBasket } = useBaskets();
  const wall: Wall | undefined = walls.find((w) => w.id === wallId);

  // Source → sort (latest values when sorting by metric) → ordered tickers.
  const { tickers: allTickers, pages: wallPages, metas } = useWallTickers(wall);
  // Pairs wall: tile keys are "A/B" (A ÷ B of the tile metric).
  const pairOpt = useMemo(() => wallPairOpt(wall, baskets), [wall, baskets]);
  const nameOf = useMemo(() => {
    const m = new Map(metas.map((x) => [x.ticker.toUpperCase(), x.name]));
    if (pairOpt) for (const k of allTickers) {
      const ab = splitPairKey(k, pairOpt.legs);
      if (ab) m.set(k, `${m.get(ab[0]) ?? ab[0]} / ${m.get(ab[1]) ?? ab[1]}`);
    }
    return m;
  }, [metas, pairOpt, allTickers]);
  // A pair tile opens Charts' Research view of that ratio (new window).
  const openTile = (tk: string) => {
    const ab = pairOpt ? splitPairKey(tk, pairOpt.legs) : null;
    if (ab && wall) openRatioInChartsWindow(ab[0], ab[1], effectiveTileTemplate(wall, tk).metrics[0]);
    else if (wall) {
      // The whole tile: metrics, indicators (incl. replay dates), LOG / Z / % /
      // C·W·M and the wall's range (docs/wall-sync-plan.md W4).
      const eff = effectiveTileTemplate(wall, tk);
      openWallTileInCharts(tk, {
        metrics: eff.metrics,
        overlayClose: eff.overlayClose,
        indicators: eff.indicators,
        view: eff.view,
        range: wall.template.range,
      }, wall.name, isKiosk);
    } else openCharts(tk);
  };
  // Scan "matches only" view: a temporary ticker list paged arithmetically
  // (the wall definition — source, sort, slots — is untouched).
  const [scanFilter, setScanFilter] = useState<string[] | null>(null);
  useEffect(() => { setScanFilter(null); }, [wallId]);
  const viewSize = wall ? wallPageSize(wall) : 8;
  const pageCount = scanFilter ? Math.max(1, Math.ceil(scanFilter.length / viewSize)) : wallPages;
  // targetTickers = what this page SHOULD show; pageTickers (below) = what is
  // on screen. A page flip loads the new page's data first and then swaps
  // every tile in one commit — tiles never blank and pop in one by one.
  const targetTickers = useMemo(() => {
    if (!wall) return [];
    if (scanFilter) return scanFilter.slice(page * viewSize, (page + 1) * viewSize);
    return wallPageTickers(wall, allTickers, page);
  }, [wall, allTickers, page, scanFilter, viewSize]);

  // ── expand one tile to the whole grid (double-click, like a Charts pane) ──
  // The other tiles stay mounted (hidden) so restoring is instant and keeps
  // their synced range. Esc or a second double-click restores the grid.
  const [expandedPane, setExpandedPane] = useState<number | null>(null);
  useEffect(() => { setExpandedPane(null); }, [wallId, page]);

  // ── per-tile menu (⋯): open in Charts / remove from wall / clear slot ──
  const [tileMenu, setTileMenu] = useState<{ paneId: number; ticker: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!tileMenu) return;
    const close = () => setTileMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); };
  }, [tileMenu]);
  const removeFromWall = (tk: string) => {
    if (!wall) return;
    if (wall.source.kind === "basket") {
      const bId = wall.source.id;
      const b = baskets.find((x) => x.id === bId);
      if (!b || !window.confirm(`Remove ${tk} from basket "${b.name}"? (the wall follows the basket)`)) return;
      updateBasket(b.id, { tickers: b.tickers.filter((t) => t.toUpperCase() !== tk) });
      return;
    }
    const note = wall.source.kind === "universe" || wall.source.kind === "class" ? " (the wall becomes a frozen list)" : wall.source.kind === "pairs" ? " (its legs stay; Walls page → restore)" : "";
    if (!window.confirm(`Remove ${tk} from "${wall.name}"?${note}`)) return;
    upsertWall(removeTickerFromWall(wall, tk, allTickers));
  };
  const clearSlot = (paneId: number) => {
    if (!wall) return;
    const slots = materializeSlots(wall, allTickers);
    const row = slots[String(page)];
    if (!row) return;
    row[paneId - 1] = null;
    upsertWall({ ...wall, slots });
  };
  const openWallsIndex = () => {
    // The index/editor lives in a normal (non-kiosk) window; reuse one by name.
    window.open(`${window.location.origin}${window.location.pathname}#/walls`, "reit-viz-walls");
  };

  // ── cross-window bus (docs/chart-wall-plan.md §5) ──
  // Presence heartbeat (with geometry, so the launcher can remember where
  // this window lives), answer pings, and obey closeAll / refresh / goto /
  // focusTicker. Definition changes arrive through useWalls (type "walls").
  const [hlTicker, setHlTicker] = useState<string | null>(null);
  const [dataKey, setDataKey] = useState(0);
  const dataRev = useDataRev();
  useEffect(() => {
    if (!wallId) return;
    const hello = () => postWall({ type: "hello", wallId, page, win: WIN_ID, geom: currentGeom(), t: Date.now() });
    hello();
    const beat = setInterval(hello, 1000);
    window.addEventListener("resize", hello);
    const bye = () => postWall({ type: "bye", wallId, page, win: WIN_ID });
    window.addEventListener("pagehide", bye);
    const off = onWall((m) => {
      if (m.type === "ping" && (!m.wallId || m.wallId === wallId)) hello();
      else if (m.type === "closeAll" && (!m.wallId || m.wallId === wallId)) { bye(); window.close(); }
      else if (m.type === "refresh" && (!m.wallId || m.wallId === wallId)) { clearWallSeriesCache(); setDataKey((k) => k + 1); }
      else if (m.type === "goto" && m.wallId === wallId && m.page === page) { try { window.focus(); } catch {} }
      else if (m.type === "focusTicker") setHlTicker(m.ticker ? m.ticker.toUpperCase() : null);
      else if (m.type === "crosshair" && m.wallId === wallId && m.win !== WIN_ID && crosshairModeRef.current === "all" && hoveredPaneRef.current === null) applyCrosshair(m.time, null);
    });
    return () => { clearInterval(beat); window.removeEventListener("resize", hello); window.removeEventListener("pagehide", bye); off(); bye(); };
  }, [wallId, page]);
  const { cols, rows } = wall ? parseGrid(wall.layout) : { cols: 4, rows: 2 };
  const size = wall ? wallPageSize(wall) : cols * rows;
  const gridRows = Math.max(rows, Math.ceil(size / cols));

  // ── data: one PlottedSeries per (effective) template metric per tile ──
  const metrics = wall?.template.metrics?.length ? wall.template.metrics : ["P/FFO FY2"];
  const overlayClose = !!wall?.template.overlayClose;
  // Per-ticker overrides (a name without FFO shows P/AFFO, …) — part of the
  // effect key so changing one re-loads just this page's tiles.
  const overridesKey = wall?.tileOverrides
    ? targetTickers.filter(Boolean).map((tk) => { const o = wall.tileOverrides![tk as string]; return o ? `${tk}=${(o.metrics ?? []).join("+")}${o.overlayClose == null ? "" : o.overlayClose ? "+c" : "-c"}` : ""; }).filter(Boolean).join(",")
    : "";
  const metricsKey = metrics.join("|") + (overlayClose ? "|close" : "") + "#" + overridesKey;
  const [shown, setShown] = useState<{ tickers: (string | null)[]; tiles: Record<string, TileData> }>({ tickers: [], tiles: {} });
  const pageTickers = shown.tickers;
  const tiles = shown.tiles;
  useEffect(() => {
    if (expandedPane !== null && !pageTickers[expandedPane - 1]) setExpandedPane(null);
  }, [expandedPane, pageTickers]);
  useEffect(() => {
    let alive = true;
    const target = targetTickers;
    const list = target.filter((t): t is string => !!t);
    const wallNow = wall;
    const next: Record<string, TileData> = {};
    // Warm the global date axis BEFORE any tile mounts. ChartPane builds its
    // invisible spacer series from getDates(); the slim route answers faster
    // than that fetch, and a pane that fits its data before the spacer exists
    // broadcasts a range on the wrong axis through the sync (range ended up
    // 130 bars past the last date). The full loader never hit this because
    // getMetricSeries awaits getDates() itself.
    void Promise.all(list.map(async (tk) => {
      const i = target.indexOf(tk);
      const axis = await getDates();
      const out: PlottedSeries[] = [];
      let last: number | undefined;
      let lastPeriod: string | undefined;
      let error: string | undefined;
      const eff = wallNow ? effectiveTileTemplate(wallNow, tk) : { metrics, overlayClose, overridden: false };
      const wanted = eff.overlayClose ? [...eff.metrics, "close"] : eff.metrics;
      await Promise.all(wanted.map(async (metric, mi) => {
        try {
          const pts: TimeValue[] = dbg.get("full") && !pairOpt ? await getMetricSeries(tk, metric) : await loadWallSeries(tk, metric, pairOpt);
          const isClose = metric === "close" && eff.overlayClose;
          // A blank tile says why, rather than reading as a broken chart.
          if (mi === 0 && !pts.length) error = priceOnlyTileNote(tk, metric, metas) ?? undefined;
          // Header value: only a CURRENT print (shared freshness rule) — a
          // series that stopped years ago still charts but shows no "last".
          if (mi === 0) {
            last = freshLast(pts, metric, axis) ?? undefined;
            // Parsed fundamentals: name the print's fiscal period ("2Q26")
            // from the ticker's period table (lib/fundamentalPeriods).
            if (last != null && !pairOpt && fundamentalInfo(metric)) {
              const lastPt = [...pts].reverse().find((p) => p.value != null && Number.isFinite(p.value));
              if (lastPt) {
                try {
                  lastPeriod = periodLabelFor(await loadFundamentalPeriods(), metric, String(lastPt.time), null, tk)?.label;
                } catch { /* no period table */ }
              }
            }
          }
          out.push({
            id: `wall:${tk}:${metric}`,
            ticker: tk,
            metric,
            color: isClose ? CLOSE_COLOR : TILE_COLORS[(i + mi * 3) % TILE_COLORS.length],
            lineWidth: isClose ? 1 : undefined,
            paneIndex: i + 1,
            data: pts as any,
            visible: true,
            // Per-company fundamentals are already "DLR · NOI margin (Q)" —
            // don't prefix the ticker twice ("DLR DLR · …") on the tag/readout.
            label: metric.startsWith(`${tk} · `) ? metric : `${tk} ${metric}`,
          });
        } catch (e: any) {
          error = e?.message ?? String(e);
        }
      }));
      next[tk] = { series: out, last, lastPeriod, error, metric: eff.metrics[0], overridden: eff.overridden };
    })).then(() => { if (alive) setShown({ tickers: target, tiles: next }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTickers.join(","), metricsKey, dataKey, dataRev, pairOpt ? [...pairOpt.legs].join(",") : ""]);

  // ── indicators: the canonical IndicatorsPanel, scoped to this page's tiles ──
  // Single-pane edits become that ticker's override; "apply to all" becomes
  // the wall's template.indicators (and clears per-tile indicator overrides).
  const [showIndicators, setShowIndicators] = useState(false);
  // Macro regime shading on every tile (docs/macro-regimes-plan.md R5), remembered per
  // wall; the wall's other windows follow through the storage event.
  const regimeKey = `reit-viz:wall:${wallId}:regime-shading`;
  const readRegime = () => { try { return localStorage.getItem(regimeKey) ?? ""; } catch { return ""; } };
  const [regimeShade, setRegimeShadeState] = useState<string>(readRegime);
  const setRegimeShade = (v: string) => { setRegimeShadeState(v); try { localStorage.setItem(regimeKey, v); } catch { /* storage blocked */ } };
  useEffect(() => {
    setRegimeShadeState(readRegime());
    const onStorage = (e: StorageEvent) => { if (e.key === regimeKey) setRegimeShadeState(e.newValue ?? ""); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [regimeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const regimeShading = useRegimeBands(regimeShade || null);
  const [indicatorPaneId, setIndicatorPaneId] = useState<number | null>(null);
  const panelPanes: PanelPane<number>[] = useMemo(
    () => pageTickers.map((tk, i) => ({ id: i + 1, label: tk ?? `slot ${i + 1}`, ticker: tk ?? undefined })).filter((p) => !!p.ticker),
    [pageTickers],
  );
  const indicatorsMap: Record<number, ActiveIndicators> = useMemo(() => {
    const m: Record<number, ActiveIndicators> = {};
    if (!wall) return m;
    pageTickers.forEach((tk, i) => { if (tk) m[i + 1] = effectiveTileTemplate(wall, tk).indicators; });
    return m;
  }, [wall, pageTickers]);
  const tickerOfPane = (paneId: number) => pageTickers[paneId - 1] ?? null;
  // Every tile edit goes through applyTileEdit: Sync on -> the wall template
  // (every tile on every page), Sync off -> that ticker only.
  const setTileIndicators = useCallback((paneId: number, ind: ActiveIndicators) => {
    const tk = pageTickers[paneId - 1];
    if (!wall || !tk) return;
    upsertWall(applyTileEdit(wall, tk, { indicators: ind }));
  }, [wall, pageTickers]);
  // Tile view toggles (LOG, Raw / Z / % / SymLog, C / W / M) are wall
  // settings now, so they survive reloads and can sync.
  const viewMap: Record<number, TileView> = useMemo(() => {
    const m: Record<number, TileView> = {};
    if (!wall) return m;
    pageTickers.forEach((tk, i) => { if (tk) m[i + 1] = effectiveTileTemplate(wall, tk).view; });
    return m;
  }, [wall, pageTickers]);
  const setTileView = useCallback((paneId: number, patch: Partial<TileView>) => {
    const tk = pageTickers[paneId - 1];
    if (!wall || !tk) return;
    upsertWall(applyTileEdit(wall, tk, { view: patch }));
  }, [wall, pageTickers]);
  const syncOn = !!wall?.template.syncEdits;
  // Turning Sync on while tiles differ asks first: match the wall default, or cancel.
  const [syncConfirm, setSyncConfirm] = useState(false);
  const setSync = useCallback((on: boolean, matchDefault = false) => {
    if (!wall) return;
    const base = matchDefault ? clearTileEdits(wall) : wall;
    upsertWall({ ...base, template: { ...base.template, syncEdits: on || undefined } });
    setSyncConfirm(false);
  }, [wall]);
  const toggleSync = useCallback(() => {
    if (!wall) return;
    if (syncOn) setSync(false);
    else if (wallTilesDiffer(wall)) setSyncConfirm(true);
    else setSync(true);
  }, [wall, syncOn, setSync]);
  // "As-of anchor" pick mode (Charts-tab parity): the next bar click on a tile
  // anchors that tile's Fractal Trendlines (auto-enabled, n 10 daily) and, when
  // on, its Trendlines v2 at that date. "All tiles" writes the wall template
  // (and every tile override that carries its own indicators) instead.
  const [anchorPick, setAnchorPick] = useState<"off" | "tile" | "all">("off");
  const [replayMenu, setReplayMenu] = useState(false);
  // Which tiles replay right now (whole wall, not just this page).
  const replay = useMemo(
    () => (wall ? wallReplayState(wall, allTickers) : { wallDefault: null, tiles: [], dates: [] as string[] }),
    [wall, allTickers],
  );
  const goLiveAll = useCallback(() => { if (wall) upsertWall(goLive(wall)); }, [wall]);
  const anchorIndicators = (ind: ActiveIndicators, date: string): ActiveIndicators => {
    const fl = ind.fractalLines ?? { n: 10, timeframe: "daily" as const };
    const next: ActiveIndicators = { ...ind, fractalLines: { ...fl, anchorDate: date } };
    if (ind.autoTrendlines) next.autoTrendlineCfg = { ...(ind.autoTrendlineCfg ?? {}), anchorDate: date };
    return next;
  };
  const handleAnchorPick = useCallback((paneId: number, date: string) => {
    if (!wall) return;
    if (anchorPick === "all" || wall.template.syncEdits) {
      const tileOverrides = wall.tileOverrides
        ? Object.fromEntries(Object.entries(wall.tileOverrides).map(([tk, o]) => [tk, o.indicators ? { ...o, indicators: anchorIndicators(o.indicators, date) } : o]))
        : undefined;
      upsertWall({ ...wall, template: { ...wall.template, indicators: anchorIndicators(wall.template.indicators ?? {}, date) }, tileOverrides });
    } else {
      const tk = pageTickers[paneId - 1];
      if (!tk) return;
      const cur = wall.tileOverrides?.[tk] ?? {};
      upsertWall(setTileOverride(wall, tk, { ...cur, indicators: anchorIndicators(effectiveTileTemplate(wall, tk).indicators, date) }));
    }
    setAnchorPick("off");
  }, [wall, pageTickers, anchorPick]);
  const applyIndicatorsToAll = useCallback((ind: ActiveIndicators) => {
    if (!wall) return;
    const overrides: Record<string, TileOverrideT> = {};
    for (const [tk, o] of Object.entries(wall.tileOverrides ?? {})) {
      const { indicators: _drop, ...rest } = o;
      if (rest.metrics?.length || rest.overlayClose != null || rest.view) overrides[tk] = rest;
    }
    upsertWall({ ...wall, template: { ...wall.template, indicators: cloneIndicators(ind) }, tileOverrides: Object.keys(overrides).length ? overrides : undefined });
  }, [wall]);
  const copyIndicatorToPane = useCallback((defId: string, srcPaneId: number, target: number | "all") => {
    if (!wall) return;
    const src = getInstances(indicatorsMap[srcPaneId] || {}, defId);
    if (!src.length) return;
    // "All" = every tile on the WALL (all pages), not just this page.
    const srcTk = pageTickers[srcPaneId - 1];
    const targets = target === "all"
      ? allTickers.filter((tk) => tk !== srcTk)
      : [pageTickers[target - 1]].filter((tk): tk is string => !!tk);
    let next = wall;
    for (const tk of targets) {
      const cur = next.tileOverrides?.[tk] ?? {};
      const base = effectiveTileTemplate(next, tk).indicators;
      next = setTileOverride(next, tk, { ...cur, indicators: setInstances(base, defId, JSON.parse(JSON.stringify(src))) });
    }
    upsertWall(next);
  }, [wall, indicatorsMap, allTickers, pageTickers]);

  // ── per-tile metric picker (from the tile menu) ──
  const [metricPicker, setMetricPicker] = useState<{ ticker: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!metricPicker) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMetricPicker(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [metricPicker]);
  const setOverride = (tk: string, patch: { metrics?: string[]; overlayClose?: boolean } | null) => {
    if (!wall) return;
    if (patch === null) { upsertWall(setTileOverride(wall, tk, null)); return; }
    const cur = wall.tileOverrides?.[tk] ?? {};
    upsertWall(setTileOverride(wall, tk, { ...cur, ...patch }));
  };

  // ── staggered mount: reveal one grid row per frame (§6.5) ──
  const [visibleRows, setVisibleRows] = useState(0);
  useEffect(() => {
    setVisibleRows(0);
    let k = 0;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      k += 1;
      setVisibleRows(k);
      if (k < gridRows) raf = requestAnimationFrame(() => { timer = setTimeout(step, 0); });
    };
    step();
    return () => { cancelAnimationFrame(raf); if (timer) clearTimeout(timer); };
    // First mount only: later page flips REUSE the mounted charts (slot-keyed
    // tiles), so re-staggering would unmount them and flash empty rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridRows, pageTickers.length > 0]);

  // ── chart config + intra-window axis sync ──
  const [gridProminence] = useGridProminence();
  const [chrome] = useChartChrome();
  const chartConfig = useMemo(() => ({
    chartType: "line" as const,
    showVolume: false,
    gridProminence,
    // Per-wall grid (W2): unset rows follow the global grid preference.
    gridLines: wall?.template.grid,
    axisLabels: chrome.axisLabels,
    priceLines: chrome.priceLines,
    frequency: "daily" as const,
  }), [gridProminence, chrome, wall?.template.grid]);
  const setWallGrid = useCallback((grid: GridLines | undefined) => {
    if (wall) upsertWall({ ...wall, template: { ...wall.template, grid } });
  }, [wall]);

  // Debug overrides in the REAL query string: ?nosync=1 (no axis sync),
  // ?full=1 (full ticker-record loader instead of the slim route).
  const dbg = useMemo(() => new URLSearchParams(window.location.search), []);
  const sync = !dbg.get("nosync") && wall?.template.sync !== false;
  const chartsRef = useRef<Map<number, IChartApi>>(new Map());
  // Scan hits drawn on tiles (click a row in the scan list): our own line
  // series on the tile's chart, outside ChartPane's series map (so its
  // re-renders leave them alone). Re-synced on every tile series update.
  const scanDrawRef = useRef<Map<number, { chart: IChartApi; sig: string; series: ISeriesApi<any>[] }>>(new Map());
  const syncScanDrawingsRef = useRef<() => void>(() => {});
  const syncingRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Mirrors ChartArea.scheduleCoordinatedSync: after tiles mount/load, align
  // every chart to pane 1's range (all panes share the global spacer axis, so
  // logical indices map to the same dates).
  const rangeRef = useRef<string>("Max");
  const periodWindow = (r: string, paneIds: number[]): { from: string; to: string } | null => {
    if (!r) return null;
    let last = "", first = "";
    for (const id of paneIds) {
      for (const sr of paneSeriesRef.current.get(id)?.values() ?? []) {
        try {
          const d = sr.data();
          if (!d.length) continue;
          const t0 = String(d[0].time), t1 = String(d[d.length - 1].time);
          if (t1 > last) last = t1;
          if (!first || t0 < first) first = t0;
        } catch {}
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}/.test(last)) return null;
    if (r === "Max") return /^\d{4}-\d{2}-\d{2}/.test(first) ? { from: first.slice(0, 10), to: last.slice(0, 10) } : null;
    const a = new Date(`${last.slice(0, 10)}T00:00:00`);
    const f = new Date(a);
    const m = /^(\d+)([MY])$/.exec(r);
    if (r === "YTD") { f.setMonth(0, 1); }
    else if (m) { if (m[2] === "M") f.setMonth(f.getMonth() - Number(m[1])); else f.setFullYear(f.getFullYear() - Number(m[1])); }
    else return null;
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { from: iso(f), to: last.slice(0, 10) };
  };
  // Page-wide window, applied synchronously (same task as the tiles' setData,
  // so the next frame paints the final range — no intermediate jumps).
  const applyPageWindow = (): boolean => {
    if (syncingRef.current) return false;
    const entries = [...chartsRef.current.entries()];
    const win = periodWindow(rangeRef.current, entries.map(([id]) => id));
    if (!win) return false;
    syncingRef.current = true;
    try { for (const [, c] of entries) { try { c.timeScale().setVisibleRange({ from: win.from as any, to: win.to as any }); } catch {} } }
    finally { syncingRef.current = false; }
    return true;
  };
  const applyPageWindowRef = useRef(applyPageWindow);
  applyPageWindowRef.current = applyPageWindow;
  const scheduleCoordinatedSync = useCallback(() => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      if (syncingRef.current) return;
      const entries = [...chartsRef.current.entries()].sort((a, b) => a[0] - b[0]);
      // A period is selected: ONE window for the whole page, anchored on the
      // latest date any tile has (tiles share the axis; per-tile anchoring let
      // a name that stopped updating drag everyone to its own window).
      const win = periodWindow(rangeRef.current, entries.map(([id]) => id));
      if (win) {
        syncingRef.current = true;
        try { for (const [, c] of entries) { try { c.applyOptions({ timeScale: { minBarSpacing: TILE_MIN_BAR_SPACING } }); c.timeScale().setVisibleRange({ from: win.from as any, to: win.to as any }); } catch {} } }
        finally { syncingRef.current = false; }
        return;
      }
      if (entries.length < 2) return;
      try {
        const range = entries[0][1].timeScale().getVisibleLogicalRange();
        if (!range) return;
        syncingRef.current = true;
        for (let i = 1; i < entries.length; i++) { try { entries[i][1].timeScale().setVisibleLogicalRange(range); } catch {} }
      } catch {} finally {
        syncingRef.current = false;
      }
    }, 100);
  }, []);
  // Crosshair subscription is defined below (it needs the series map); reach
  // it through a ref so this callback can stay stable.
  const subscribeCrosshairRef = useRef<((paneId: number, chart: IChartApi) => void) | null>(null);
  const onChartReady = useCallback((paneId: number, chart: IChartApi) => {
    chartsRef.current.set(paneId, chart);
    // A tile is ~350 px wide; ChartPane's 1 px/bar floor capped it at ~16
    // months of daily bars, so 5Y / Max silently showed the same window.
    try { chart.applyOptions({ timeScale: { minBarSpacing: TILE_MIN_BAR_SPACING } }); } catch {}
    (window as any).__wallCharts = chartsRef.current; // probe hook
    subscribeCrosshairRef.current?.(paneId, chart);
    if (!sync) return;
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || syncingRef.current) return;
      syncingRef.current = true;
      try {
        chartsRef.current.forEach((c, id) => { if (id !== paneId) { try { c.timeScale().setVisibleLogicalRange(range); } catch {} } });
      } finally {
        syncingRef.current = false;
      }
    });
    scheduleCoordinatedSync();
  }, [sync, scheduleCoordinatedSync]);
  // ── crosshair sync (ChartArea pattern): only the hovered pane propagates,
  // and only from a real pointer event — programmatic crosshairs echo their
  // own move asynchronously and would otherwise wipe the master's line. ──
  const crosshairMode = wall?.template.crosshair ?? "window";
  const crosshairModeRef = useRef(crosshairMode);
  crosshairModeRef.current = crosshairMode;
  const hoveredPaneRef = useRef<number | null>(null);
  const paneSeriesRef = useRef<Map<number, Map<string, ISeriesApi<any>>>>(new Map());
  const applyCrosshair = useCallback((time: string | number | null, exceptPane: number | null) => {
    chartsRef.current.forEach((c, id) => {
      if (id === exceptPane) return;
      try {
        if (time == null) { c.clearCrosshairPosition(); return; }
        const first = paneSeriesRef.current.get(id)?.values().next().value;
        if (first) c.setCrosshairPosition(NaN, time as any, first);
      } catch {}
    });
  }, []);
  const crossRaf = useRef(0);
  const crossPending = useRef<{ time: string | number | null; pane: number } | null>(null);
  const subscribeCrosshair = useCallback((paneId: number, chart: IChartApi) => {
    chart.subscribeCrosshairMove((param: any) => {
      const mode = crosshairModeRef.current;
      if (mode === "off") return;
      if (hoveredPaneRef.current !== paneId) return;
      if (!param?.sourceEvent) return;
      crossPending.current = { time: param.time ?? null, pane: paneId };
      if (crossRaf.current) return;
      // One update per frame no matter how fast the pointer moves.
      crossRaf.current = requestAnimationFrame(() => {
        crossRaf.current = 0;
        const p = crossPending.current;
        if (!p) return;
        applyCrosshair(p.time, p.pane);
        if (crosshairModeRef.current === "all") postWall({ type: "crosshair", wallId, win: WIN_ID, time: p.time });
      });
    });
  }, [applyCrosshair, wallId]);
  subscribeCrosshairRef.current = subscribeCrosshair;
  const onChartDestroyed = useCallback((paneId: number) => { chartsRef.current.delete(paneId); paneSeriesRef.current.delete(paneId); scanDrawRef.current.delete(paneId); }, []);
  const onSeriesMapUpdate = useCallback((paneId: number, map: Map<string, ISeriesApi<any>>) => {
    paneSeriesRef.current.set(paneId, new Map(map));
    syncScanDrawingsRef.current();
    (window as any).__wallSeries = paneSeriesRef.current; // probe hook
    if (sync) { applyPageWindowRef.current(); scheduleCoordinatedSync(); }
  }, [sync, scheduleCoordinatedSync]);

  // ── paging + keyboard ──
  const goto = useCallback((p: number) => {
    const clamped = Math.min(Math.max(0, p), pageCount - 1);
    setLocation(`/wall/${encodeURIComponent(wallId)}/${clamped + 1}`);
  }, [pageCount, wallId, setLocation]);
  // Enlarged tile: step to the neighbouring tile; past the page edge, flip the
  // page and enlarge its first / last tile once the new page is on screen.
  const pendingExpandRef = useRef<"first" | "last" | null>(null);
  const stepExpanded = useCallback((dir: 1 | -1) => {
    if (expandedPane === null) return;
    const ids = pageTickers.map((tk, i) => (tk ? i + 1 : 0)).filter((x) => x > 0);
    const next = ids[ids.indexOf(expandedPane) + dir];
    if (next) { setExpandedPane(next); return; }
    if (dir > 0 && page < pageCount - 1) { pendingExpandRef.current = "first"; goto(page + 1); }
    else if (dir < 0 && page > 0) { pendingExpandRef.current = "last"; goto(page - 1); }
  }, [expandedPane, pageTickers, page, pageCount, goto]);
  useEffect(() => {
    const pe = pendingExpandRef.current;
    if (!pe) return;
    const ids = pageTickers.map((tk, i) => (tk ? i + 1 : 0)).filter((x) => x > 0);
    if (!ids.length) return;
    pendingExpandRef.current = null;
    setExpandedPane(pe === "first" ? ids[0] : ids[ids.length - 1]);
  }, [pageTickers]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      // While a tile is enlarged, ← / → step to the neighbouring tile (across pages).
      if (expandedPane !== null && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); stepExpanded(e.key === "ArrowRight" ? 1 : -1); }
      else if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); goto(page + 1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); goto(page - 1); }
      else if (e.key === "f" || e.key === "F") { e.preventDefault(); toggleFullscreen(); }
      else if (e.key === "Escape" && (anchorPick !== "off" || replayMenu)) { e.preventDefault(); setAnchorPick("off"); setReplayMenu(false); }
      else if (e.key === "Escape" && expandedPane !== null) { e.preventDefault(); setExpandedPane(null); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [goto, page, expandedPane, anchorPick, replayMenu, stepExpanded]);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  useEffect(() => {
    if (wall) document.title = `${wall.name} · ${page + 1}/${pageCount}`;
  }, [wall, page, pageCount]);

  // ── period buttons: saved on the wall (every window follows). Re-clicking
  // the active period (after panning/zooming) re-applies it: ChartPane only
  // reacts to a CHANGE of timeRange, so blink through "" for one frame. ──
  const savedRange = wall?.template.range ?? "Max";
  const [rangeView, setRangeView] = useState(savedRange);
  useEffect(() => { setRangeView(savedRange); }, [savedRange]);
  rangeRef.current = rangeView;
  // Re-apply the page-wide window after the tiles' own range effects ran.
  useEffect(() => { if (rangeView && sync) scheduleCoordinatedSync(); }, [rangeView, sync, scheduleCoordinatedSync]);
  const pickRange = (r: string) => {
    if (!wall) return;
    if (r === savedRange) {
      setRangeView("");
      requestAnimationFrame(() => setRangeView(r));
      return;
    }
    setRangeView(r);
    upsertWall({ ...wall, template: { ...wall.template, range: r === "Max" ? undefined : r } });
  };

  // ── scan (patterns / trendlines across every name) + ⓘ source/legend ──
  const [showScan, setShowScan] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [scanHits, setScanHits] = useState<WallScanHit[] | null>(null);
  useEffect(() => { setScanHits(null); }, [wallId]);

  // ── Workspace save/restore: UI-only state. The route (wall id + page) always
  // wins — it is never restored — and the wall definition lives in server prefs
  // (walls:v1). Pane-specific state (expanded tile, indicator pane) only
  // re-applies when the snapshot was taken on this same wall page. ──
  const serializeWallPage = useCallback(() => ({
    wallId, page, showScan, showIndicators, indicatorPaneId, expandedPane,
  }), [wallId, page, showScan, showIndicators, indicatorPaneId, expandedPane]);
  const restoreWallPage = useCallback((state: any) => {
    if (!state) return;
    if (typeof state.showScan === "boolean") setShowScan(state.showScan);
    if (typeof state.showIndicators === "boolean") setShowIndicators(state.showIndicators);
    if (state.wallId === wallId && state.page === page) {
      if (state.indicatorPaneId === null || typeof state.indicatorPaneId === "number") setIndicatorPaneId(state.indicatorPaneId);
      if (state.expandedPane === null || typeof state.expandedPane === "number") setExpandedPane(state.expandedPane);
    }
  }, [wallId, page]);
  useWorkspaceTab("wall-page", serializeWallPage, restoreWallPage);
  const basketName = wall?.source.kind === "basket" ? baskets.find((b) => b.id === (wall.source as { id: string }).id)?.name
    : wall?.source.kind === "pairs" && wall.source.basketId ? baskets.find((b) => b.id === (wall.source as { basketId: string }).basketId)?.name : undefined;
  // Per-ticker hits, actionable first (breaks / patterns / at-a-line); "intact"
  // listings trail and don't count as a setup on the scan button.
  const isIntact = (h: WallScanHit) => h.kind === "tl-intact" || h.kind === "sr-intact" || h.kind === "macdsr-intact";
  const hitsByTicker = useMemo(() => {
    const m = new Map<string, WallScanHit[]>();
    for (const h of scanHits ?? []) { const a = m.get(h.ticker); if (a) a.push(h); else m.set(h.ticker, [h]); }
    for (const a of m.values()) a.sort((x, y) => Number(isIntact(x)) - Number(isIntact(y)));
    return m;
  }, [scanHits]);
  const setupTickerCount = useMemo(() => [...hitsByTicker.values()].filter((hs) => hs.some((h) => !isIntact(h))).length, [hitsByTicker]);
  const wallPageOf = useCallback((tk: string): number | null => {
    if (!wall) return null;
    for (let p = 0; p < wallPages; p++) if (wallPageTickers(wall, allTickers, p).includes(tk)) return p;
    return null;
  }, [wall, wallPages, allTickers]);
  const pageOf = useCallback((tk: string): number | null => {
    if (!scanFilter) return wallPageOf(tk);
    const i = scanFilter.indexOf(tk);
    return i < 0 ? null : Math.floor(i / viewSize);
  }, [scanFilter, viewSize, wallPageOf]);
  const hlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpToTicker = (tk: string) => {
    let p = pageOf(tk);
    if (p == null && scanFilter) {
      // Not in the filtered view — drop the filter and find it on the wall.
      setScanFilter(null);
      p = wallPageOf(tk);
    }
    if (p != null && p !== page) setLocation(`/wall/${encodeURIComponent(wallId)}/${p + 1}`);
    setExpandedPane(null);
    setHlTicker(tk);
    if (hlTimer.current) clearTimeout(hlTimer.current);
    hlTimer.current = setTimeout(() => setHlTicker((cur) => (cur === tk ? null : cur)), 4000);
  };
  // ── scan hits drawn on their tiles (toggle by clicking a hit row) ──
  const [drawnHits, setDrawnHits] = useState<Map<string, WallScanHit>>(() => new Map());
  useEffect(() => { setDrawnHits(new Map()); }, [wallId, scanHits]);
  const drawableHit = useCallback((h: WallScanHit): boolean => {
    if (!wall || !h.metric) return true;
    const eff = effectiveTileTemplate(wall, h.ticker);
    return eff.metrics.includes(h.metric) || (h.metric === "close" && !!eff.overlayClose);
  }, [wall]);
  const toggleDrawHit = (h: WallScanHit) => {
    const k = wallScanHitKey(h);
    const turningOn = !drawnHits.has(k);
    setDrawnHits((cur) => { const m = new Map(cur); if (m.has(k)) m.delete(k); else m.set(k, h); return m; });
    if (turningOn) jumpToTicker(h.ticker);
  };
  const syncScanDrawings = () => {
    const live = new Set<number>();
    chartsRef.current.forEach((chart, paneId) => {
      live.add(paneId);
      const tk = pageTickers[paneId - 1];
      const smap = paneSeriesRef.current.get(paneId);
      const hits = tk && smap ? [...drawnHits.values()].filter((h) => h.ticker === tk && h.geom?.lines.length) : [];
      // Host = the tile series the hit was scanned on (its price scale + pane).
      const plan = hits.map((h) => ({ h, host: smap?.get(`wall:${tk}:${h.metric}`) ?? (h.metric ? undefined : smap?.values().next().value) }))
        .filter((x): x is { h: WallScanHit; host: ISeriesApi<any> } => !!x.host);
      const sig = plan.map((x) => wallScanHitKey(x.h)).join(";");
      const cur = scanDrawRef.current.get(paneId);
      if (cur && cur.chart === chart && cur.sig === sig) return;
      if (cur && cur.chart === chart) for (const sr of cur.series) { try { chart.removeSeries(sr); } catch {} }
      const added: ISeriesApi<any>[] = [];
      for (const { h, host } of plan) {
        let scaleId = "right", paneIdx = 0;
        try { scaleId = (host.options() as any).priceScaleId ?? "right"; } catch {}
        try { paneIdx = (host as any).getPane?.().paneIndex() ?? 0; } catch {}
        const bull = h.direction > 0, bear = h.direction < 0;
        const tone = bull ? "#34d399" : bear ? "#fb7185" : "#f59e0b";
        h.geom!.lines.forEach((ln, li) => {
          if (ln.pts.length < 2 && ln.role !== "line") return;
          try {
            const sr = chart.addSeries(LineSeries, {
              color: ln.role === "shape" ? "#c084fc" : ln.role === "target" ? tone : "#f59e0b",
              lineWidth: (ln.role === "shape" || ln.role === "target" ? 1 : 3) as any,
              lineStyle: ln.role === "target" ? LineStyle.Dashed : h.kind.endsWith("-intact") && ln.role === "line" ? LineStyle.Dotted : LineStyle.Solid,
              priceScaleId: scaleId,
              // Axis tag on the line itself (a level hidden under the price label stays findable).
              lastValueVisible: ln.role === "line",
              priceLineVisible: false,
              crosshairMarkerVisible: false,
              title: "",
              // Don't let a long projection stretch the tile's y-axis.
              autoscaleInfoProvider: () => null,
            }, paneIdx);
            sr.setData(ln.pts as any);
            if (li === 0 && h.geom!.breakTime) {
              const up = h.geom!.breakDir === "up";
              try { createSeriesMarkers(sr, [{ time: h.geom!.breakTime as any, position: up ? "belowBar" : "aboveBar", color: up ? "#34d399" : "#fb7185", shape: up ? "arrowUp" : "arrowDown", text: "" }]); } catch {}
            }
            added.push(sr);
          } catch {}
        });
      }
      scanDrawRef.current.set(paneId, { chart, sig, series: added });
    });
    for (const id of [...scanDrawRef.current.keys()]) if (!live.has(id)) scanDrawRef.current.delete(id);
  };
  syncScanDrawingsRef.current = syncScanDrawings;
  useEffect(() => { syncScanDrawings(); }); // cheap: no-op unless a tile's drawn set changed
  (window as any).__wallScanDrawn = scanDrawRef.current; // probe hook
  const applyScanFilter = (list: string[] | null) => {
    setScanFilter(list);
    setLocation(`/wall/${encodeURIComponent(wallId)}/1`);
  };
  // Detector overlays on every tile: trendlines are a wall indicator (server,
  // every window); Pattern Recognition settings are per pane slot in this
  // browser (the same `wall:<slot>` keys the Indicators panel edits).
  const [patternSlot1] = usePatternSettings("wall:1");
  const overlays = { trendlines: !!wall?.template.indicators?.autoTrendlines, levels: !!wall?.template.indicators?.srLevels, patterns: patternSlot1.enabled };
  const setOverlays = (next: { trendlines: boolean; levels: boolean; patterns: boolean }) => {
    if (!wall) return;
    if (next.trendlines !== overlays.trendlines || next.levels !== overlays.levels) {
      const flip = (ind?: ActiveIndicators): ActiveIndicators => ({ ...(ind ?? {}), autoTrendlines: next.trendlines || undefined, srLevels: next.levels || undefined });
      const tileOverrides = wall.tileOverrides
        ? Object.fromEntries(Object.entries(wall.tileOverrides).map(([tk, o]) => [tk, o.indicators ? { ...o, indicators: flip(o.indicators) } : o]))
        : undefined;
      upsertWall({ ...wall, template: { ...wall.template, indicators: flip(wall.template.indicators) }, tileOverrides });
    }
    if (next.patterns !== overlays.patterns) {
      for (let i = 1; i <= Math.max(viewSize, cols * rows); i++) {
        // Turning on from the wall = a tile-sized view: the 3 most recent
        // patterns in the last 2 years (the Charts default of 12 over all
        // history buries a small tile). The Indicators panel can widen it.
        setPatternSettings(`wall:${i}`, next.patterns ? { enabled: true, maxPatterns: 3, lookbackBars: 504 } : { enabled: false });
        notifyPatternsSettingsChanged(`wall:${i}`);
      }
    }
  };

  if (!ready) return <div className="h-full flex items-center justify-center text-xs text-muted-foreground">Loading wall…</div>;
  if (!wall) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
        <div>No wall named <span className="font-mono text-foreground">{wallId}</span>.</div>
        <a className="underline" href="#/walls">Walls index</a>
      </div>
    );
  }

  return (
    <div className="h-full w-full overflow-hidden flex flex-col bg-background" data-testid="wall-root">
      <div className="h-6 shrink-0 flex items-center gap-2 px-2 text-[11px] border-b border-border/40 select-none">
        <a href="#/walls" className="flex items-center gap-1 text-muted-foreground hover:text-foreground" title="Walls index">
          <LayoutGrid className="w-3 h-3" />
        </a>
        <span className="font-medium" data-testid="wall-name">{wall.name}</span>
        <span className="text-muted-foreground">{metrics.join(" + ")}{overlayClose ? " + close" : ""}</span>
        <ValuationAsOfChip metrics={metrics} tickers={allTickers} compact testId="wall-asof-chip" />
        <span className="text-muted-foreground">·</span>
        <button className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={page <= 0} onClick={() => goto(page - 1)} data-testid="wall-prev" title="Previous page (←)">
          <ChevronLeft className="w-3 h-3" />
        </button>
        <span className="font-mono" data-testid="wall-page">{page + 1}/{pageCount}</span>
        <button className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={page >= pageCount - 1} onClick={() => goto(page + 1)} data-testid="wall-next" title="Next page (→)">
          <ChevronRight className="w-3 h-3" />
        </button>
        <button className="text-muted-foreground hover:text-foreground underline decoration-dotted underline-offset-2" onClick={() => setShowInfo((s) => !s)} title="Where these names come from" data-testid="wall-source">
          {cols}×{rows} · {wallSourceLabel(wall, basketName)} · {allTickers.length} {wall.source.kind === "pairs" ? "pairs" : "names"}
        </button>
        <span className="flex items-center gap-px" data-testid="wall-range">
          {WALL_RANGES.map((r) => (
            <button
              key={r}
              className={`px-1 rounded font-mono text-[10px] leading-[14px] ${savedRange === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-accent/40"}`}
              onClick={() => pickRange(r)}
              title={savedRange === r ? `${r} (click again to reset the zoom)` : `Show the last ${r === "Max" ? "full history" : r === "YTD" ? "year to date" : r} on every tile`}
              data-testid={`wall-range-${r}`}
            >{r}</button>
          ))}
        </span>
        {scanFilter && (
          <span className="flex items-center gap-1 px-1.5 rounded bg-primary/15 text-primary" data-testid="wall-scan-filter-chip">
            scan matches · {scanFilter.length}
            <button className="hover:text-foreground" onClick={() => applyScanFilter(null)} title="Show every name again"><X className="w-3 h-3" /></button>
          </span>
        )}
        <span className="flex-1" />
        {isKiosk && <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">kiosk</span>}
        {expandedPane !== null && (
          <span className="inline-flex items-center text-primary">
            <button className="px-0.5 hover:text-foreground" onClick={() => stepExpanded(-1)} title="Previous tile (←)" data-testid="wall-expand-prev"><ChevronLeft className="w-3 h-3" /></button>
            <button className="px-1 flex items-center gap-1 hover:text-foreground" onClick={() => setExpandedPane(null)} title="Back to the grid (Esc / double-click the chart)" data-testid="wall-restore">
              <Minimize2 className="w-3 h-3" /> {pageTickers[expandedPane - 1]}
            </button>
            <button className="px-0.5 hover:text-foreground" onClick={() => stepExpanded(1)} title="Next tile (→)" data-testid="wall-expand-next"><ChevronRight className="w-3 h-3" /></button>
          </span>
        )}
        <button className={`px-1 flex items-center gap-1 hover:text-foreground ${showScan ? "text-primary" : "text-muted-foreground"}`} onClick={() => setShowScan((s) => !s)} title="Scan every name for chart patterns / trendline setups" data-testid="wall-scan-btn">
          <ScanSearch className="w-3 h-3" />{scanHits ? <span className="font-mono text-[10px]">{setupTickerCount}</span> : null}
        </button>
        <button className={`px-1 hover:text-foreground ${showInfo ? "text-primary" : "text-muted-foreground"}`} onClick={() => setShowInfo((s) => !s)} title="About this wall: source + what each box means" data-testid="wall-info-btn">
          <Info className="w-3 h-3" />
        </button>
        {/* Sync (docs/wall-sync-plan.md W1): edits on any tile go to every tile on every page. */}
        <span className="relative inline-flex">
          <button
            className={`px-1 flex items-center gap-1 hover:text-foreground ${syncOn ? "text-primary" : "text-muted-foreground"}`}
            onClick={toggleSync}
            title={syncOn
              ? `Sync is ON: indicators, LOG, Raw / Z / % / SymLog and C / W / M changes on any tile apply to all ${allTickers.length} tiles on every page. Click to turn off.`
              : "Sync is off: changes stay on the tile you make them on. Click to sync every tile on every page."}
            data-testid="wall-sync"
            data-on={syncOn ? "1" : "0"}
          >
            <Link2 className="w-3 h-3" />
            <span className="text-[10px]">{syncOn ? `Sync · ${allTickers.length} tiles` : "Sync"}</span>
          </button>
          {syncConfirm && (
            <div className="absolute left-0 top-full mt-1 z-[80] w-64 rounded border border-border bg-popover p-2 shadow-lg text-[11px] space-y-2" data-testid="wall-sync-confirm">
              <div>Some tiles have their own indicators or LOG / Z / % / W / M settings. Make every tile match the wall default and sync from now on?</div>
              <div className="flex flex-wrap gap-1 justify-end">
                <button className="px-2 py-0.5 rounded border border-border hover:bg-accent" onClick={() => setSyncConfirm(false)} data-testid="wall-sync-cancel">Cancel</button>
                <button className="px-2 py-0.5 rounded bg-primary text-primary-foreground" onClick={() => setSync(true, true)} data-testid="wall-sync-match">Match all and sync</button>
              </div>
            </div>
          )}
        </span>
        <button className={`px-1 hover:text-foreground ${showIndicators ? "text-primary" : "text-muted-foreground"}`} onClick={() => setShowIndicators((s) => !s)} title="Indicators (wall default or per tile)" data-testid="wall-indicators-btn">
          <TrendingUp className="w-3 h-3" />
        </button>
        <select
          value={regimeShade}
          onChange={(e) => setRegimeShade(e.target.value)}
          className={`h-5 max-w-[110px] rounded border px-0.5 text-[10px] bg-background ${regimeShade ? "border-primary text-primary" : "border-border text-muted-foreground"}`}
          title={regimeShading ? `Regime shading: ${regimeShading.label} — amber = ${regimeShading.names[0]}, blue = ${regimeShading.names[1]} (state known at the time; Performance › Regimes)` : "Shade every tile by a macro regime (10Y up/down, CPI, Fed, curve, credit…)"}
          data-testid="wall-regime-shading"
        >
          <option value="">Regime: off</option>
          {REGIME_PRESETS.map((pr) => <option key={pr.key} value={pr.key}>{pr.label}</option>)}
        </select>
        {/* As-of replay (docs/wall-sync-plan.md W3): an explicit menu, a picking
            banner with Cancel, and a "Replaying as of … · Go live" bar below. */}
        <span className="relative inline-flex">
          <button
            className={`px-1 flex items-center gap-1 hover:text-foreground ${anchorPick !== "off" || replay.tiles.length ? "text-primary" : "text-muted-foreground"}`}
            onClick={() => (anchorPick !== "off" ? setAnchorPick("off") : setReplayMenu((o) => !o))}
            title="Replay: show a tile's Fractal Trendlines and Trendlines v2 as they were on a past date. Pick a bar on one tile or for all tiles; 'Go live' returns to the latest bar."
            data-testid="wall-asof-anchor"
          >
            <Anchor className="w-3 h-3" />
            <span className="text-[10px]">Replay</span>
          </button>
          {replayMenu && (
            <div className="absolute left-0 top-full mt-1 z-[80] w-56 rounded border border-border bg-popover py-1 shadow-lg text-[11px]" data-testid="wall-replay-menu">
              <button
                className="block w-full text-left px-3 py-1.5 hover:bg-accent disabled:opacity-40"
                disabled={syncOn}
                title={syncOn ? "Sync is on, so a replay always applies to every tile" : undefined}
                onClick={() => { setAnchorPick("tile"); setReplayMenu(false); }}
                data-testid="wall-replay-pick-tile"
              >
                Pick a bar on one tile
              </button>
              <button
                className="block w-full text-left px-3 py-1.5 hover:bg-accent"
                onClick={() => { setAnchorPick("all"); setReplayMenu(false); }}
                data-testid="wall-replay-pick-all"
              >
                Pick a bar for all tiles
              </button>
              {replay.tiles.length > 0 && (
                <button
                  className="block w-full text-left px-3 py-1.5 hover:bg-accent border-t border-border/60 mt-1 text-primary"
                  onClick={() => { goLiveAll(); setReplayMenu(false); }}
                  data-testid="wall-replay-menu-live"
                >
                  Go live (clear every replay)
                </button>
              )}
            </div>
          )}
        </span>
        {/* Grid lines for this wall (W2): major / minor horizontal + vertical. */}
        <Popover>
          <PopoverTrigger asChild>
            <button
              className={`px-1 hover:text-foreground ${wall.template.grid ? "text-primary" : "text-muted-foreground"}`}
              title="Grid lines on this wall's tiles: horizontal, minor horizontal and vertical, each off / normal / bold"
              data-testid="wall-grid-btn"
            >
              <Grid3x3 className="w-3 h-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-2 space-y-2" data-testid="wall-grid-menu">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Grid lines · this wall</div>
            <GridLinesRows value={wall.template.grid} fallback={gridProminence} onChange={setWallGrid} testidPrefix="wall-grid" />
            {wall.template.grid && (
              <button className="text-[11px] text-muted-foreground hover:text-foreground underline" onClick={() => setWallGrid(undefined)} data-testid="wall-grid-reset">
                Use the app's grid setting
              </button>
            )}
          </PopoverContent>
        </Popover>
        <a href={wallOverviewUrl(wallId, isKiosk)} target={`reit-viz-wall-${wallId}-overview`} className="px-1 text-muted-foreground hover:text-foreground" title="Overview: every name of this wall as thumbnails" data-testid="wall-overview-link">
          <Grid2x2 className="w-3 h-3" />
        </a>
        <button className="px-1 text-muted-foreground hover:text-foreground" onClick={openWallsIndex} title="Edit this wall (opens the Walls page)" data-testid="wall-settings">
          <Settings2 className="w-3 h-3" />
        </button>
        <button className="px-1 text-muted-foreground hover:text-foreground" onClick={toggleFullscreen} title="Fullscreen (F)" data-testid="wall-fullscreen">
          <Maximize2 className="w-3 h-3" />
        </button>
        {isKiosk && (
          <button className="px-1 text-muted-foreground hover:text-destructive" onClick={() => { postWall({ type: "bye", wallId, page, win: WIN_ID }); window.close(); }} title="Close this window" data-testid="wall-close">
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      {anchorPick !== "off" && (
        <div className="shrink-0 flex flex-wrap items-center gap-2 px-2 py-1 text-[11px] bg-primary/10 border-b border-primary/30 text-primary" data-testid="wall-replay-picking">
          <Anchor className="w-3 h-3" />
          <span>Click a bar on any tile to replay its trend lines as of that date{anchorPick === "all" || syncOn ? " on every tile" : " on that tile only"}.</span>
          <button className="ml-auto px-2 py-0.5 rounded border border-primary/40 hover:bg-primary/20" onClick={() => setAnchorPick("off")} data-testid="wall-replay-cancel">Cancel (Esc)</button>
        </div>
      )}
      {anchorPick === "off" && replay.tiles.length > 0 && (
        <div className="shrink-0 flex flex-wrap items-center gap-2 px-2 py-1 text-[11px] bg-amber-500/10 border-b border-amber-500/30 text-amber-200" data-testid="wall-replay-bar">
          <Anchor className="w-3 h-3" />
          <span data-testid="wall-replay-summary">
            Replaying as of {replay.dates.length === 1 ? <b className="font-mono">{replay.dates[0]}</b> : `${replay.dates.length} dates (${replay.dates[0]} … ${replay.dates[replay.dates.length - 1]})`}
            {" · "}
            {replay.tiles.length === allTickers.length ? "all tiles" : `${replay.tiles.length} of ${allTickers.length} tiles`}
          </span>
          <button className="ml-auto px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium" onClick={goLiveAll} data-testid="wall-go-live">Go live</button>
        </div>
      )}
      <div className="flex-1 min-h-0 flex">
      <div
        className="flex-1 min-w-0 min-h-0"
        style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${gridRows}, 1fr)` }}
        data-testid="wall-grid"
      >
        {pageTickers.map((tk, i) => {
          const paneId = i + 1;
          const row = Math.floor(i / cols);
          const isExpanded = expandedPane === paneId;
          const hiddenByExpand = expandedPane !== null && !isExpanded;
          if (row >= visibleRows) return <div key={`slot:${i}`} className={`border border-border/20 ${hiddenByExpand ? "hidden" : ""}`} />;
          if (!tk) return <div key={`slot:${i}`} className={`border border-border/20 bg-muted/5 ${hiddenByExpand ? "hidden" : ""}`} data-testid={`wall-tile-empty-${paneId}`} />;
          const t = tiles[tk];
          return (
            <div
              key={`tile:${i}`}
              className={`relative flex flex-col min-w-0 min-h-0 overflow-hidden border ${hlTicker === tk ? "border-amber-400 ring-1 ring-amber-400/60" : "border-border/30"} ${hiddenByExpand ? "hidden" : ""}`}
              style={isExpanded ? { gridColumn: "1 / -1", gridRow: "1 / -1" } : undefined}
              data-testid={`wall-tile-${paneId}`}
              data-highlight={hlTicker === tk ? "1" : "0"}
              data-expanded={isExpanded ? "1" : "0"}
              onMouseEnter={() => { hoveredPaneRef.current = paneId; }}
              onMouseLeave={() => {
                if (hoveredPaneRef.current === paneId) hoveredPaneRef.current = null;
                if (crosshairModeRef.current !== "off") { applyCrosshair(null, paneId); if (crosshairModeRef.current === "all") postWall({ type: "crosshair", wallId, win: WIN_ID, time: null }); }
              }}
            >
              {/* Own header strip ABOVE the pane — ChartPane paints its own
                  label/toolbar row at its top-left, so an overlay there would
                  cover (and steal clicks from) that toolbar. */}
              <div className="h-[18px] shrink-0 flex items-stretch">
                <button
                  className="flex-1 min-w-0 flex items-baseline gap-1.5 px-2 text-[11px] leading-none text-left hover:bg-accent/40"
                  onClick={() => openTile(tk)}
                  onContextMenu={(e) => { e.preventDefault(); setTileMenu({ paneId, ticker: tk, x: e.clientX, y: e.clientY }); }}
                  title={`${nameOf.get(tk) ?? ""} — open in Charts (right-click: menu)`}
                  data-testid={`wall-tile-label-${paneId}`}
                >
                  <span className="font-semibold">{tk}</span>
                  {nameOf.get(tk) && <span className="text-muted-foreground max-w-[11rem] truncate">{nameOf.get(tk)}</span>}
                  {t?.overridden && (
                    <span className="px-1 rounded bg-amber-500/15 text-amber-300 text-[10px] leading-[14px]" title="This tile overrides the wall's metric" data-testid={`wall-tile-metric-${paneId}`}>{t.metric}</span>
                  )}
                  {wall.tileOverrides?.[tk]?.indicators && (
                    <span className="px-1 rounded bg-sky-500/15 text-sky-300 text-[10px] leading-[14px] inline-flex items-center gap-0.5" title="This tile has its own indicators" data-testid={`wall-tile-ind-${paneId}`}><TrendingUp className="w-2.5 h-2.5" />own</span>
                  )}
                  {hitsByTicker.has(tk) && (() => {
                    const hs = hitsByTicker.get(tk)!;
                    const actionable = hs.filter((h) => !isIntact(h)).length;
                    const d = hs[0].direction;
                    return (
                      <span
                        className={`px-1 rounded text-[10px] leading-[14px] truncate max-w-[12rem] ${d > 0 ? "bg-emerald-500/15 text-emerald-300" : d < 0 ? "bg-rose-500/15 text-rose-300" : "bg-muted text-muted-foreground"}`}
                        title={hs.map((h) => `${h.label} — ${h.date} · ${h.detail}`).join("\n")}
                        data-testid={`wall-tile-scan-${paneId}`}
                      >{hs[0].label}{actionable > 1 ? ` +${actionable - 1}` : ""}{actionable < hs.length ? ` · ${hs.length - actionable} intact` : ""}</span>
                    );
                  })()}
                  {t?.last != null && (
                    <span className="font-mono text-foreground/80 ml-auto whitespace-nowrap">
                      {t.metric && !pairOpt ? formatMetricDisplay(t.last, t.metric) : fmt(t.last)}
                      {t.lastPeriod && <span className="text-muted-foreground" title="Fiscal period of the latest print" data-testid={`wall-tile-period-${paneId}`}> · {t.lastPeriod}</span>}
                    </span>
                  )}
                </button>
                {replayDateOf(indicatorsMap[paneId]) && (
                  <button
                    className="shrink-0 flex items-center gap-0.5 px-1 my-[2px] rounded bg-amber-500/15 text-amber-300 text-[10px] leading-none hover:bg-amber-500/25"
                    onClick={(e) => { e.stopPropagation(); setTileIndicators(paneId, withoutReplay(indicatorsMap[paneId] ?? {})); }}
                    onMouseDown={(e) => e.stopPropagation()}
                    title={syncOn ? "Replaying as of this date. Click to go live on every tile (Sync is on)." : "Replaying as of this date. Click to go live on this tile."}
                    data-testid={`wall-tile-replay-${paneId}`}
                  >
                    <span className="font-mono">{replayDateOf(indicatorsMap[paneId])}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
                <button
                  className="px-1 text-muted-foreground dark:text-muted-foreground/85 hover:text-primary"
                  onClick={(e) => { e.stopPropagation(); openTile(tk); }}
                  onMouseDown={(e) => e.stopPropagation()}
                  title={pairOpt ? `Open ${tk} (the A/B ratio) on the Charts tab` : `Open ${tk} on the Charts tab with this tile's metrics, indicators and view`}
                  data-testid={`wall-tile-open-charts-${paneId}`}
                >
                  <LineChart className="w-3 h-3" />
                </button>
                <button
                  className={`px-1 hover:text-foreground ${isExpanded ? "text-primary" : "text-muted-foreground dark:text-muted-foreground/85"}`}
                  onClick={(e) => { e.stopPropagation(); setExpandedPane(isExpanded ? null : paneId); }}
                  onMouseDown={(e) => e.stopPropagation()}
                  title={isExpanded ? "Back to the grid (Esc or double-click)" : "Enlarge to fill the page (or double-click the chart) · ← / → step through tiles"}
                  data-testid={`wall-tile-expand-${paneId}`}
                >
                  {isExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                </button>
                <button
                  className="px-1 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                  onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setTileMenu({ paneId, ticker: tk, x: r.left, y: r.bottom }); }}
                  onMouseDown={(e) => e.stopPropagation()}
                  title="Tile menu"
                  data-testid={`wall-tile-menu-${paneId}`}
                >
                  <MoreHorizontal className="w-3 h-3" />
                </button>
              </div>
              {t?.error && <div className="flex-1 flex items-center justify-center text-[11px] text-destructive">{t.error}</div>}
              {t && !t.error && (
                <div
                  className="relative flex-1 min-h-0"
                  onDoubleClick={() => setExpandedPane(isExpanded ? null : paneId)}
                >
                <ChartPane
                  paneId={paneId}
                  paneLabel={tk}
                  patternsScope="wall"
                  hideValuationAsOf
                  series={t.series}
                  ohlcData={null}
                  activeTicker={null}
                  chartConfig={chartConfig}
                  activeIndicators={indicatorsMap[paneId] ?? EMPTY_INDICATORS}
                  onCloseSubIndicator={(type) => setTileIndicators(paneId, deleteIndicatorBadge(indicatorsMap[paneId] ?? {}, { kind: "sub", key: type }))}
                  onToggleHideSubIndicator={(type) => {
                    const ind = indicatorsMap[paneId] ?? {};
                    const hidden = ind.hiddenSubCharts ?? [];
                    const nextHidden = hidden.includes(type) ? hidden.filter((t) => t !== type) : [...hidden, type];
                    setTileIndicators(paneId, { ...ind, hiddenSubCharts: nextHidden.length ? nextHidden : undefined });
                  }}
                  onReorderSubChart={(order) => setTileIndicators(paneId, { ...(indicatorsMap[paneId] ?? {}), subPaneOrder: order })}
                  onSubTransformChange={(type, s) => setTileIndicators(paneId, withSubTransform(indicatorsMap[paneId] ?? {}, type, s))}
                  logScaleProp={!!viewMap[paneId]?.log}
                  onLogScaleChange={(on) => setTileView(paneId, { log: on })}
                  paneTransformProp={viewMap[paneId]?.transform ?? { t: "raw", w: 0 }}
                  onPaneTransformChange={(t) => setTileView(paneId, { transform: t })}
                  paneFreqProp={viewMap[paneId]?.freq ?? "chart"}
                  onPaneFreqChange={(f) => setTileView(paneId, { freq: f })}
                  timeRange={sync ? "host" : rangeView}
                  minBarSpacing={TILE_MIN_BAR_SPACING}
                  activeTool={anchorPick !== "off" ? "fractal-anchor" : "none"}
                  onFractalAnchorPick={(date) => handleAnchorPick(paneId, date)}
                  regimeBands={regimeShading?.bands ?? null}
                  drawColor="#f59e0b"
                  onChartReady={onChartReady}
                  onChartDestroyed={onChartDestroyed}
                  onSeriesMapUpdate={onSeriesMapUpdate}
                />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {showScan && (
        <WallScanPanel
          wall={wall}
          tickers={allTickers}
          pageOf={pageOf}
          onJump={jumpToTicker}
          hits={scanHits}
          onHits={setScanHits}
          drawn={new Set(drawnHits.keys())}
          onToggleDraw={toggleDrawHit}
          onClearDrawn={() => setDrawnHits(new Map())}
          drawable={drawableHit}
          filterActive={!!scanFilter}
          onFilter={applyScanFilter}
          overlays={overlays}
          onOverlays={setOverlays}
          onClose={() => setShowScan(false)}
        />
      )}
      {showIndicators && panelPanes.length > 0 && (
        <IndicatorsPanel<number>
          panes={panelPanes}
          indicatorsMap={indicatorsMap}
          activePaneId={indicatorPaneId != null && indicatorsMap[indicatorPaneId] ? indicatorPaneId : panelPanes[0].id}
          onSelectPane={(id) => setIndicatorPaneId(id)}
          onChangeIndicators={(paneId, ind) => setTileIndicators(paneId, ind)}
          onApplyToAllPanes={applyIndicatorsToAll}
          onCopyIndicatorToPane={copyIndicatorToPane}
          onClose={() => setShowIndicators(false)}
          // The selected tile's own bars (its W / M chip; tiles are daily otherwise), so the
          // panel labels "Chart (W)" and offers weekly-sized parameter defaults on a weekly tile.
          frequency={(() => {
            const id = indicatorPaneId != null && indicatorsMap[indicatorPaneId] ? indicatorPaneId : panelPanes[0].id;
            const f = viewMap[id]?.freq;
            return f === "weekly" || f === "monthly" ? f : "daily";
          })()}
          patternsScope="wall"
          applyAllMode={{
            on: syncOn,
            onChange: (on) => (on ? toggleSync() : setSync(false)),
            label: "Sync every tile on every page",
            onLabel: `Syncing all ${allTickers.length} tiles on every page`,
          }}
        />
      )}
      </div>
      {showInfo && (
        <WallInfoPopover wall={wall} tickers={allTickers} basketName={basketName} onClose={() => setShowInfo(false)} />
      )}
      {tileMenu && (
        <div
          className="rounded border border-border bg-popover shadow-lg text-xs overflow-hidden"
          style={{ position: "fixed", left: Math.min(tileMenu.x, window.innerWidth - 200), top: tileMenu.y, zIndex: 70 }}
          onMouseDown={(e) => e.stopPropagation()}
          data-testid={`wall-tile-menu-panel-${tileMenu.paneId}`}
        >
          <div className="px-3 py-1.5 text-[10px] text-muted-foreground border-b border-border/60 font-mono">{tileMenu.ticker}</div>
          <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left" onClick={() => { openTile(tileMenu.ticker); setTileMenu(null); }} data-testid="wall-tile-menu-charts">
            <ExternalLink className="w-3 h-3" /> Open in Charts
          </button>
          <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left" onClick={() => { setExpandedPane(expandedPane === tileMenu.paneId ? null : tileMenu.paneId); setTileMenu(null); }} data-testid="wall-tile-menu-expand">
            {expandedPane === tileMenu.paneId ? <><Minimize2 className="w-3 h-3" /> Back to the grid</> : <><Maximize2 className="w-3 h-3" /> Enlarge this tile</>}
          </button>
          <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left" onClick={() => { setMetricPicker({ ticker: tileMenu.ticker, x: tileMenu.x, y: tileMenu.y }); setTileMenu(null); }} data-testid="wall-tile-menu-metric">
            <Sigma className="w-3 h-3" /> Metric for this tile…
          </button>
          <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left" onClick={() => { setIndicatorPaneId(tileMenu.paneId); setShowIndicators(true); setTileMenu(null); }} data-testid="wall-tile-menu-indicators">
            <TrendingUp className="w-3 h-3" /> Indicators for this tile…
          </button>
          {wall.slots && (
            <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left" onClick={() => { clearSlot(tileMenu.paneId); setTileMenu(null); }} data-testid="wall-tile-menu-clear">
              <Eraser className="w-3 h-3" /> Clear this slot
            </button>
          )}
          <button type="button" className="flex items-center gap-1.5 px-3 py-1.5 text-destructive hover:bg-destructive/10 w-full text-left border-t border-border/60" onClick={() => { const tk = tileMenu.ticker; setTileMenu(null); removeFromWall(tk); }} data-testid="wall-tile-menu-remove">
            <Trash2 className="w-3 h-3" /> Remove from wall
          </button>
        </div>
      )}
      {metricPicker && wall && (() => {
        const tk = metricPicker.ticker;
        const eff = effectiveTileTemplate(wall, tk);
        return (
          <div
            className={`rounded border border-border bg-popover shadow-lg text-xs p-2 space-y-1.5 ${METRIC_PANEL_WIDTH}`}
            // Same landscape width as every metric picker; keep the whole menu on screen.
            style={{ position: "fixed", left: Math.max(8, Math.min(metricPicker.x, window.innerWidth - Math.min(780, window.innerWidth - 32) - 8)), top: Math.min(metricPicker.y, window.innerHeight - 140), zIndex: 70 }}
            onMouseDown={(e) => e.stopPropagation()}
            data-testid="wall-metric-picker"
          >
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              <span className="font-mono text-foreground">{tk}</span> metric for this tile
              <button className="ml-auto hover:text-foreground" onClick={() => setMetricPicker(null)} title="Close"><X className="w-3 h-3" /></button>
            </div>
            {/* Shared picker panel inline (this menu is already a floating
                layer): search + All | Market | Fundamentals over the universe. */}
            <div className="rounded border border-border bg-background" data-testid="wall-metric-picker-select" data-value={eff.metrics[0]}>
              <MetricPickerPanel
                value={eff.metrics[0]}
                onChange={(m) => setOverride(tk, { metrics: [m] })}
                symbols={[tk]}
                testId="wall-metric-picker-select"
                autoFocus
              />
            </div>
            <label className="flex items-center gap-1 text-muted-foreground">
              <input type="checkbox" checked={eff.overlayClose} onChange={(e) => setOverride(tk, { overlayClose: e.target.checked })} data-testid="wall-metric-picker-close" /> + close overlay
            </label>
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">wall default: {metrics[0]}{overlayClose ? " + close" : ""}</span>
              <button
                className="ml-auto px-2 h-6 rounded border border-border text-[11px] hover:bg-accent disabled:opacity-40"
                disabled={!eff.overridden}
                onClick={() => setOverride(tk, null)}
                data-testid="wall-metric-picker-reset"
              >
                Use wall default
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
