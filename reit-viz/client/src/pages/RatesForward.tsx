// Reconstructed from recovered-bundle/RatesForward-CrzUd_CP.js on 2026-06-11
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineSeries,
  AreaSeries,
  BaselineSeries,
} from "lightweight-charts";
import type { IChartApi } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import { PANE_HANDLERS, PANE_TIME_SCALE, makeViewPreserver, seriesFingerprint } from "@/lib/chartView";
import { TrendingDown, TrendingUp, Activity } from "lucide-react";
import { useGridColor } from "@/lib/gridPref";
import { useResolvedTheme } from "@/lib/theme";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { renderBandIndicators } from "@/lib/bandIndicators";
import { useAlertStoreRev } from "@/lib/indicatorInstances";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { resampleSeries } from "@shared/barMode";
import {
  convexityNowOf, cutImpliedOf, fmtRate, forwardScenariosOf, latestDateOf, loadRatesForward, scoreHistoryOf, scoreStatsOf, spot3mOf,
  tenDecompInfoOf, twoTenInfoOf, twoYearInfoOf, type CutImplied, type ForwardScenarios, type RateSeries, type ScoreStats,
} from "@/lib/ratesForward";
import { SCORE_FREQ_DEFAULT, SCORE_FREQ_KEY } from "@/lib/ratesForwardDefaults";

function makeChartOptions(gridColor: string) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#a1a1aa", fontSize: 11 },
    grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
    crosshair: { mode: CrosshairMode.Normal },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false, timeVisible: false, secondsVisible: false, ...PANE_TIME_SCALE },
    ...PANE_HANDLERS,
    autoSize: false,
  };
}

// ── Mini stat card ────────────────────────────────────────────────────────────

interface StatCardProps { label: string; value: React.ReactNode; sub?: React.ReactNode }
function StatCard({ label, value, sub }: StatCardProps) {
  return (
    <div className="px-3 py-1.5 rounded bg-muted/40 border border-border">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-semibold text-foreground">{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function RatesForward() {
  const [allSeries, setAllSeries] = useState<Record<string, RateSeries[]>>({});
  const [twoTenSpread, setTwoTenSpread] = useState<RateSeries[]>([]);
  const [tpSeries, setTpSeries] = useState<RateSeries[]>([]);       // THREEFYTP10
  const [expSeries, setExpSeries] = useState<RateSeries[]>([]);     // THREEFY10
  const [fittedSeries, setFittedSeries] = useState<RateSeries[]>([]); // THREEFF10
  const [vnqSeries, setVnqSeries] = useState<RateSeries[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Score-history observation frequency (persisted).
  const [scoreFreq, setScoreFreq] = useState<"daily" | "weekly" | "monthly">(() => {
    try {
      const s = localStorage.getItem(SCORE_FREQ_KEY);
      return s === "daily" || s === "monthly" ? s : SCORE_FREQ_DEFAULT;
    } catch { return SCORE_FREQ_DEFAULT; }
  });
  const changeScoreFreq = (f: "daily" | "weekly" | "monthly") => {
    setScoreFreq(f);
    try { localStorage.setItem(SCORE_FREQ_KEY, f); } catch {}
  };
  const [error, setError] = useState<string | null>(null);
  const gridColor = useGridColor("rgba(82, 82, 91, 0.15)");
  const theme = useResolvedTheme(); // forward-curve canvas text colours
  // Canonical indicators panel: per-chart configs, rendered via the shared
  // band renderer inside each chart's rebuild effect.
  const [indicatorsMap, setIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});
  const alertRev = useAlertStoreRev(...Object.values(indicatorsMap)); // the Alert store's server answers
  const [showIndicators, setShowIndicators] = useState(false);
  const [indicatorPaneId, setIndicatorPaneId] = useState("score");

  // ── Workspace save/restore ──
  const serializeRatesForward = useCallback(() => ({
    scoreFreq,
    indicatorsMap,
    showIndicators,
    indicatorPaneId,
  }), [scoreFreq, indicatorsMap, showIndicators, indicatorPaneId]);
  const restoreRatesForward = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.scoreFreq === "daily" || state.scoreFreq === "weekly" || state.scoreFreq === "monthly") {
      setScoreFreq(state.scoreFreq);
      try { localStorage.setItem(SCORE_FREQ_KEY, state.scoreFreq); } catch {}
    }
    if (state.indicatorsMap && typeof state.indicatorsMap === "object") setIndicatorsMap(state.indicatorsMap);
    if (typeof state.showIndicators === "boolean") setShowIndicators(state.showIndicators);
    if (typeof state.indicatorPaneId === "string") setIndicatorPaneId(state.indicatorPaneId);
  }, []);
  useWorkspaceTab("rates-forward", serializeRatesForward, restoreRatesForward);

  // Chart refs
  const scoreHistoryRef = useRef<HTMLDivElement>(null);
  const twoYearRef = useRef<HTMLDivElement>(null);
  const tenDecompRef = useRef<HTMLDivElement>(null);
  const twoTenRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scoreChartRef = useRef<IChartApi | null>(null);
  const twoYearChartRef = useRef<IChartApi | null>(null);
  const tenDecompChartRef = useRef<IChartApi | null>(null);
  const twoTenChartRef = useRef<IChartApi | null>(null);
  // Preserve pan/zoom across the theme-driven recreate each chart effect does.
  const scoreView = useRef(makeViewPreserver());
  const twoYearView = useRef(makeViewPreserver());
  const tenDecompView = useRef(makeViewPreserver());
  const twoTenView = useRef(makeViewPreserver());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setIsLoading(true);
        const d = await loadRatesForward();
        if (cancelled) return;
        setAllSeries(d.allSeries);
        setTpSeries(d.tpSeries); setExpSeries(d.expSeries); setFittedSeries(d.fittedSeries); setVnqSeries(d.vnqSeries);
        setTwoTenSpread(d.twoTenSpread);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Computed values
  const latestDate = useMemo(() => latestDateOf(allSeries), [allSeries]);

  const forwardScenarios = useMemo<ForwardScenarios | null>(() => forwardScenariosOf(allSeries, latestDate), [allSeries, latestDate]);

  const spot3m = useMemo(() => spot3mOf(allSeries), [allSeries]);

  const twoYearInfo = useMemo(() => twoYearInfoOf(allSeries), [allSeries]);

  const tenDecompInfo = useMemo(() => tenDecompInfoOf(tpSeries, expSeries, fittedSeries, allSeries), [tpSeries, expSeries, fittedSeries, allSeries]);

  const twoTenInfo = useMemo(() => twoTenInfoOf(twoTenSpread), [twoTenSpread]);

  const convexityScore = useMemo(() => convexityNowOf(forwardScenarios, spot3m, twoYearInfo, tenDecompInfo, twoTenInfo), [forwardScenarios, spot3m, twoYearInfo, tenDecompInfo, twoTenInfo]);

  // Score history at the selected observation frequency (daily = every bar;
  // weekly/monthly = last observation per ISO week / calendar month).
  const scoreHistory = useMemo(() => scoreHistoryOf(allSeries, expSeries, tpSeries, twoTenSpread, scoreFreq), [allSeries, expSeries, tpSeries, twoTenSpread, scoreFreq]);

  const scoreStats = useMemo<ScoreStats | null>(() => scoreStatsOf(scoreHistory), [scoreHistory]);

  const cutImplied = useMemo<CutImplied | null>(() => cutImpliedOf(forwardScenarios, spot3m), [forwardScenarios, spot3m]);

  // Chart: Score history
  useEffect(() => {
    if (!scoreHistoryRef.current || !scoreHistory.length) return;
    const el = scoreHistoryRef.current;
    const chart = createThemedChart(el, {
      ...makeChartOptions(gridColor), width: el.clientWidth, height: 280,
      timeScale: { borderVisible: false, timeVisible: false, secondsVisible: false, fixLeftEdge: false, fixRightEdge: false, ...PANE_TIME_SCALE },
      leftPriceScale: { visible: true, borderVisible: false },
      rightPriceScale: { visible: true, borderVisible: false },
    });
    if (vnqSeries.length) {
      const startDate = scoreHistory[0].time;
      const vnqDaily = vnqSeries.filter(p => p.time >= startDate);
      // Same bars as the score (last close of each week / month), not daily under a weekly score.
      const rs = resampleSeries(vnqDaily.map(p => p.time), vnqDaily.map(p => p.value), scoreFreq);
      const vnqFiltered = rs.dates.map((time, k) => ({ time, value: rs.values[k] as number })).filter(p => Number.isFinite(p.value));
      if (vnqFiltered.length) {
        const base = vnqFiltered[0].value;
        const rebased = vnqFiltered.map(p => ({ time: p.time, value: +(p.value / base * 100).toFixed(2) }));
        chart.addSeries(LineSeries, { color: "rgba(139, 92, 246, 0.9)", lineWidth: 2, priceFormat: { type: "price" as const, precision: 0, minMove: 1 }, priceScaleId: "left", lastValueVisible: true, title: "VNQ (rebased)" }).setData(rebased);
      }
    }
    const scoreSeries = chart.addSeries(BaselineSeries, {
      baseValue: { type: "price", price: 0 },
      topLineColor: "#10b981", topFillColor1: "rgba(16, 185, 129, 0.35)", topFillColor2: "rgba(16, 185, 129, 0.05)",
      bottomLineColor: "#f43f5e", bottomFillColor1: "rgba(244, 63, 94, 0.05)", bottomFillColor2: "rgba(244, 63, 94, 0.35)",
      lineWidth: 2, priceFormat: { type: "price" as const, precision: 0, minMove: 1 }, priceScaleId: "right", title: "Score",
    });
    scoreSeries.setData(scoreHistory.map(p => ({ time: p.time, value: p.value })));
    scoreSeries.createPriceLine({ price: 50, color: "rgba(16, 185, 129, 0.6)", lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: "+50 Activated" });
    scoreSeries.createPriceLine({ price: 20, color: "rgba(16, 185, 129, 0.35)", lineStyle: 3, lineWidth: 1, axisLabelVisible: false, title: "" });
    scoreSeries.createPriceLine({ price: 0, color: "rgba(161, 161, 170, 0.4)", lineStyle: 0, lineWidth: 1, axisLabelVisible: false, title: "" });
    scoreSeries.createPriceLine({ price: -20, color: "rgba(244, 63, 94, 0.35)", lineStyle: 3, lineWidth: 1, axisLabelVisible: false, title: "" });
    scoreSeries.createPriceLine({ price: -50, color: "rgba(244, 63, 94, 0.6)", lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: "−50 Suppressed" });
    try { renderBandIndicators(chart, scoreHistory, indicatorsMap["score"] ?? {}, () => {}); } catch {}
    scoreView.current.applyView(chart, seriesFingerprint(scoreHistory, vnqSeries));
    scoreChartRef.current = chart;
    const ro = new ResizeObserver(() => { if (scoreHistoryRef.current) chart.applyOptions({ width: scoreHistoryRef.current.clientWidth }); });
    ro.observe(el);
    return () => { ro.disconnect(); scoreView.current.capture(chart); chart.remove(); scoreChartRef.current = null; };
  }, [scoreHistory, vnqSeries, gridColor, indicatorsMap, scoreFreq, alertRev]);

  // Chart: 2Y Treasury
  useEffect(() => {
    if (!twoYearRef.current || !allSeries["DGS2"]?.length) return;
    const el = twoYearRef.current;
    const chart = createThemedChart(el, { ...makeChartOptions(gridColor), width: el.clientWidth, height: 280 });
    chart.addSeries(LineSeries, { color: "#3b82f6", lineWidth: 2, priceFormat: { type: "price" as const, precision: 2, minMove: 0.01 } })
      .setData(allSeries["DGS2"].map(p => ({ time: p.time, value: p.value })));
    try { renderBandIndicators(chart, allSeries["DGS2"], indicatorsMap["dgs2"] ?? {}, () => {}); } catch {}
    twoYearView.current.applyView(chart, seriesFingerprint(allSeries["DGS2"]));
    twoYearChartRef.current = chart;
    const ro = new ResizeObserver(() => { if (twoYearRef.current) chart.applyOptions({ width: twoYearRef.current.clientWidth }); });
    ro.observe(el);
    return () => { ro.disconnect(); twoYearView.current.capture(chart); chart.remove(); twoYearChartRef.current = null; };
  }, [allSeries, gridColor, indicatorsMap, alertRev]);

  // Chart: 10Y Decomp
  useEffect(() => {
    if (!tenDecompRef.current || !expSeries.length || !tpSeries.length) return;
    const el = tenDecompRef.current;
    const chart = createThemedChart(el, { ...makeChartOptions(gridColor), width: el.clientWidth, height: 320 });
    const tpMap = new Map(tpSeries.map(p => [p.time, p.value]));
    const combined = expSeries.filter(p => tpMap.has(p.time)).map(p => ({ time: p.time, exp: p.value, total: p.value + tpMap.get(p.time)! }));
    chart.addSeries(AreaSeries, { lineColor: "#3b82f6", topColor: "rgba(59, 130, 246, 0.45)", bottomColor: "rgba(59, 130, 246, 0.05)", lineWidth: 2, priceFormat: { type: "price" as const, precision: 2, minMove: 0.01 } })
      .setData(combined.map(p => ({ time: p.time, value: p.exp })));
    chart.addSeries(LineSeries, { color: "#f59e0b", lineWidth: 2, priceFormat: { type: "price" as const, precision: 2, minMove: 0.01 } })
      .setData(combined.map(p => ({ time: p.time, value: p.total })));
    try { renderBandIndicators(chart, combined.map(p => ({ time: p.time, value: p.total })), indicatorsMap["ten-decomp"] ?? {}, () => {}); } catch {}
    tenDecompView.current.applyView(chart, seriesFingerprint(expSeries, tpSeries));
    tenDecompChartRef.current = chart;
    const ro = new ResizeObserver(() => { if (tenDecompRef.current) chart.applyOptions({ width: tenDecompRef.current.clientWidth }); });
    ro.observe(el);
    return () => { ro.disconnect(); tenDecompView.current.capture(chart); chart.remove(); tenDecompChartRef.current = null; };
  }, [expSeries, tpSeries, gridColor, indicatorsMap, alertRev]);

  // Chart: 2s10s
  useEffect(() => {
    if (!twoTenRef.current || !twoTenSpread.length) return;
    const el = twoTenRef.current;
    const chart = createThemedChart(el, { ...makeChartOptions(gridColor), width: el.clientWidth, height: 280 });
    chart.addSeries(AreaSeries, { lineColor: "#10b981", topColor: "rgba(16, 185, 129, 0.35)", bottomColor: "rgba(239, 68, 68, 0.20)", lineWidth: 2, priceFormat: { type: "price" as const, precision: 2, minMove: 0.01 } })
      .setData(twoTenSpread.map(p => ({ time: p.time, value: p.value })));
    try { renderBandIndicators(chart, twoTenSpread, indicatorsMap["two-ten"] ?? {}, () => {}); } catch {}
    twoTenView.current.applyView(chart, seriesFingerprint(twoTenSpread));
    twoTenChartRef.current = chart;
    const ro = new ResizeObserver(() => { if (twoTenRef.current) chart.applyOptions({ width: twoTenRef.current.clientWidth }); });
    ro.observe(el);
    return () => { ro.disconnect(); twoTenView.current.capture(chart); chart.remove(); twoTenChartRef.current = null; };
  }, [twoTenSpread, gridColor, indicatorsMap, alertRev]);

  // Canvas: Forward curve
  useEffect(() => {
    if (!canvasRef.current || !forwardScenarios) return;
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = 320;
    canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const padL = 50, padR = 20, padT = 24, padB = 36;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const allPoints = [...forwardScenarios.today.curve, ...forwardScenarios.d30.curve, ...forwardScenarios.d90.curve];
    if (!allPoints.length) return;
    const allX = allPoints.map(p => p.years), allY = allPoints.map(p => p.forward);
    const xMin = Math.min(...allX), xMax = Math.max(...allX);
    const yMin = Math.min(...allY) - 0.2, yMax = Math.max(...allY) + 0.2;
    const toCanvasX = (y: number) => padL + (y - xMin) / ((xMax - xMin) || 1) * plotW;
    const toCanvasY = (v: number) => padT + (1 - (v - yMin) / ((yMax - yMin) || 1)) * plotH;
    // Grid
    const dark = theme === "dark";
    const axisText = dark ? "#a1a1aa" : "#52525b";
    ctx.font = "11px ui-sans-serif, system-ui";
    ctx.fillStyle = axisText;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const v = yMin + i * (yMax - yMin) / 5;
      const y = toCanvasY(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      ctx.fillText(`${v.toFixed(2)}%`, padL - 6, y);
    }
    const xLabels = [0.25, 0.5, 1, 2, 3, 5, 7, 10];
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (const x of xLabels) {
      if (x < xMin || x > xMax) continue;
      const cx = toCanvasX(x);
      ctx.fillText(x < 1 ? `${(x * 12).toFixed(0)}M` : `${x}Y`, cx, padT + plotH + 6);
      ctx.beginPath(); ctx.moveTo(cx, padT + plotH); ctx.lineTo(cx, padT + plotH + 4);
      ctx.strokeStyle = "rgba(82, 82, 91, 0.4)"; ctx.stroke();
      ctx.strokeStyle = gridColor;
    }
    // 12-24m band
    const x12 = toCanvasX(1), x24 = toCanvasX(2);
    ctx.fillStyle = "rgba(245, 158, 11, 0.08)";
    ctx.fillRect(x12, padT, x24 - x12, plotH);
    ctx.strokeStyle = "rgba(245, 158, 11, 0.5)"; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(x24, padT); ctx.lineTo(x24, padT + plotH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#f59e0b"; ctx.textAlign = "center"; ctx.font = "10px ui-sans-serif, system-ui";
    ctx.fillText("12-24m horizon", (x12 + x24) / 2, padT + 2);
    // Spot 3M line
    if (spot3m != null) {
      const cy = toCanvasY(spot3m);
      ctx.strokeStyle = dark ? "rgba(161, 161, 170, 0.6)" : "rgba(113, 113, 122, 0.7)"; ctx.setLineDash([2, 4]); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(padL, cy); ctx.lineTo(padL + plotW, cy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = axisText; ctx.font = "10px ui-sans-serif, system-ui"; ctx.textAlign = "left";
      ctx.fillText(`Spot 3M ${spot3m.toFixed(2)}%`, padL + 6, cy - 4);
    }
    // Curves
    const curves = [
      { name: "90d ago", color: "rgba(99, 102, 241, 0.4)", lineWidth: 1.5, data: forwardScenarios.d90.curve, dash: [3, 3] as number[] },
      { name: "30d ago", color: "rgba(99, 102, 241, 0.7)", lineWidth: 1.8, data: forwardScenarios.d30.curve, dash: [4, 2] as number[] },
      { name: "Today", color: "#3b82f6", lineWidth: 2.5, data: forwardScenarios.today.curve, dash: null },
    ];
    for (const c of curves) {
      if (!c.data.length) continue;
      ctx.strokeStyle = c.color; ctx.lineWidth = c.lineWidth;
      c.dash ? ctx.setLineDash(c.dash) : ctx.setLineDash([]);
      ctx.beginPath();
      c.data.forEach((p, i) => { const cx = toCanvasX(p.years), cy = toCanvasY(p.forward); i === 0 ? ctx.moveTo(cx, cy) : ctx.lineTo(cx, cy); });
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // Legend
    let lx = padL + 8, ly = padT + 6;
    ctx.font = "11px ui-sans-serif, system-ui"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    for (const c of curves) {
      ctx.strokeStyle = c.color; ctx.lineWidth = c.lineWidth;
      c.dash ? ctx.setLineDash(c.dash) : ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(lx, ly + 6); ctx.lineTo(lx + 18, ly + 6); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = dark ? "#d4d4d8" : "#52525b"; ctx.fillText(c.name, lx + 22, ly);
      lx += 80;
    }
  }, [forwardScenarios, spot3m, gridColor, theme]);

  if (isLoading) {
    return <div className="flex items-center justify-center h-full text-muted-foreground" data-testid="rates-forward-loading">Loading rates data...</div>;
  }
  if (error) {
    return <div className="flex items-center justify-center h-full text-destructive" data-testid="rates-forward-error">Error: {error}</div>;
  }

  const scoreColorClass = convexityScore.score >= 50 ? "text-emerald-400"
    : convexityScore.score >= 20 ? "text-emerald-300"
    : convexityScore.score >= -20 ? "text-zinc-300"
    : convexityScore.score >= -50 ? "text-amber-400"
    : "text-rose-400";

  return (
    <div className="h-full flex overflow-hidden bg-background" data-testid="rates-forward-page">
    <div className="flex-1 min-w-0 overflow-auto">
      <div className="max-w-[1600px] mx-auto px-6 py-5 space-y-5">
        {/* Title */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Rates Forward</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Forward-expectations dashboard for REIT convexity activation. Latest data: {latestDate ?? "—"}</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Activity className="w-3.5 h-3.5" />FRED daily series + NY Fed ACM term-premium decomposition
            <button
              type="button"
              onClick={() => setShowIndicators((v) => !v)}
              className={`flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${showIndicators ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
              title="Indicators panel for the rate charts"
              data-testid="rates-indicators-toggle"
            >
              <TrendingUp className="w-3 h-3" /> Indicators
            </button>
            <GridProminenceToggle />
          </div>
        </div>

        {/* Composite score */}
        <div className="rounded-lg border border-border bg-card p-4" data-testid="composite-signal">
          <div className="flex items-start justify-between gap-6 flex-wrap">
            <div className="flex-1 min-w-[260px]">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5">Convexity Activation Score</div>
              <div className="flex items-baseline gap-3">
                <div className={`text-4xl font-bold ${scoreColorClass}`} data-testid="composite-score">
                  {convexityScore.score >= 0 ? "+" : ""}{convexityScore.score.toFixed(0)}
                </div>
                <div className={`text-base font-medium ${scoreColorClass}`} data-testid="composite-regime">{convexityScore.regime}</div>
              </div>
              <div className="mt-2 text-xs text-muted-foreground max-w-md leading-relaxed">
                Composite of forward path, 2Y direction, term-premium reopen, and 2s10s slope. Range −100 (rates risk-on) to +100 (full convexity activation).
              </div>
            </div>
            <div className="flex-1 min-w-[440px] grid grid-cols-2 gap-2">
              {convexityScore.components.map(c => {
                const cls = c.score >= 30 ? "text-emerald-800 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30"
                  : c.score >= -30 ? "text-zinc-300 bg-zinc-500/10 border-zinc-500/30"
                  : "text-rose-400 bg-rose-500/10 border-rose-500/30";
                return (
                  <div key={c.label} className={`rounded border px-3 py-2 ${cls}`} data-testid={`component-${c.label.toLowerCase().replace(/\s+/g, "-")}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-wider opacity-80">{c.label}</span>
                      <span className="text-sm font-semibold">{c.score >= 0 ? "+" : ""}{c.score.toFixed(0)}</span>
                    </div>
                    <div className="text-[11px] mt-0.5 opacity-90">{c.reason}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Score history chart */}
        {scoreHistory.length > 0 && (
          <div className="rounded-lg border border-border bg-card p-4" data-testid="panel-score-history">
            <div className="flex items-start justify-between mb-3 gap-4 flex-wrap">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-semibold text-foreground">Convexity Activation Score — History</h2>
                  <div className="flex gap-px rounded border border-border overflow-hidden">
                    {(["daily", "weekly", "monthly"] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => changeScoreFreq(f)}
                        className={`px-1.5 py-0.5 text-[10px] font-mono ${scoreFreq === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                        title={f === "daily" ? "Score at every daily observation (slower)" : `Score at the last observation of each ${f === "weekly" ? "ISO week" : "calendar month"}`}
                        data-testid={`rates-score-freq-${f}`}
                      >
                        {f === "daily" ? "D" : f === "weekly" ? "W" : "M"}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Same composite formula applied {scoreFreq === "daily" ? "daily" : scoreFreq === "weekly" ? "weekly" : "monthly"} across the last {scoreStats ? Math.round((Date.now() - new Date(scoreStats.startDate).getTime()) / (365 * 86400e3)) : 10} years. Score on right axis (green above 0 = convexity bias, red below = rates-selling-off). VNQ rebased to 100 on left axis (violet).
                </p>
              </div>
              {scoreStats && (
                <div className="flex gap-3 text-xs flex-wrap">
                  <StatCard label="Today" value={<span data-testid="score-today">{scoreStats.today >= 0 ? "+" : ""}{scoreStats.today.toFixed(0)}</span>} sub={`${scoreStats.percentile.toFixed(0)}th pct`} />
                  <StatCard label="10y range" value={`${scoreStats.min >= 0 ? "+" : ""}${scoreStats.min.toFixed(0)} to ${scoreStats.max >= 0 ? "+" : ""}${scoreStats.max.toFixed(0)}`} sub={`median ${scoreStats.p50 >= 0 ? "+" : ""}${scoreStats.p50.toFixed(0)}`} />
                  <StatCard label="25/75 band" value={`${scoreStats.p25 >= 0 ? "+" : ""}${scoreStats.p25.toFixed(0)} to ${scoreStats.p75 >= 0 ? "+" : ""}${scoreStats.p75.toFixed(0)}`} sub={`${scoreStats.points} ${scoreFreq} obs`} />
                </div>
              )}
            </div>
            <div ref={scoreHistoryRef} className="w-full" style={{ height: 280 }} data-testid="chart-score-history" />
          </div>
        )}

        {/* Forward curve canvas */}
        <div className="rounded-lg border border-border bg-card p-4" data-testid="panel-forward-curve">
          <div className="flex items-start justify-between mb-3 gap-4 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Forward Treasury Curve</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Instantaneous forwards bootstrapped from the par curve. The single best forward-expectations measure for "where rates go next 24 months."</p>
            </div>
            {cutImplied && (
              <div className="flex gap-3 text-xs">
                <StatCard label="12m horizon" value={<span data-testid="cuts-12m">{cutImplied.cuts12 != null ? `${cutImplied.cuts12 >= 0 ? "+" : ""}${cutImplied.cuts12.toFixed(1)} cuts` : "—"}</span>} sub={cutImplied.drop12bp != null ? `${cutImplied.drop12bp >= 0 ? "−" : "+"}${Math.abs(cutImplied.drop12bp).toFixed(0)}bp` : undefined} />
                <StatCard label="24m horizon" value={<span data-testid="cuts-24m">{cutImplied.cuts24 >= 0 ? "+" : ""}{cutImplied.cuts24.toFixed(1)} cuts</span>} sub={`${cutImplied.drop24bp >= 0 ? "−" : "+"}${Math.abs(cutImplied.drop24bp).toFixed(0)}bp`} />
              </div>
            )}
          </div>
          <div className="w-full"><canvas ref={canvasRef} className="w-full" style={{ height: 320 }} data-testid="canvas-forward-curve" /></div>
          <div className="mt-2 text-[11px] text-muted-foreground">X-axis = forward horizon (years). Curves shown for today, 30d ago, and 90d ago. Implied cuts assume 25bp per cut.</div>
        </div>

        {/* 2Y + 10Y grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 2Y Treasury */}
          <div className="rounded-lg border border-border bg-card p-4" data-testid="panel-two-year">
            <div className="flex items-start justify-between mb-3 gap-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground">2-Year Treasury</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Fastest proxy for "where rates go next 24 months." Tracks expected policy path.</p>
              </div>
              {twoYearInfo && (
                <div className="text-right">
                  <div className="text-2xl font-semibold text-foreground" data-testid="two-year-latest">{fmtRate(twoYearInfo.latest)}</div>
                  <div className="text-[11px] text-muted-foreground">{twoYearInfo.time}</div>
                </div>
              )}
            </div>
            <div ref={twoYearRef} className="w-full" style={{ height: 280 }} data-testid="chart-two-year" />
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <StatCard label="30d change" value={<span className={twoYearInfo?.d30 != null && twoYearInfo.d30 < 0 ? "text-emerald-400" : twoYearInfo?.d30 != null && twoYearInfo.d30 > 0 ? "text-rose-400" : "text-foreground"}>{twoYearInfo?.d30 != null ? `${twoYearInfo.d30 >= 0 ? "+" : ""}${(twoYearInfo.d30 * 100).toFixed(0)}bp` : "—"}</span>} />
              <StatCard label="90d change" value={<span className={twoYearInfo?.d90 != null && twoYearInfo.d90 < 0 ? "text-emerald-400" : twoYearInfo?.d90 != null && twoYearInfo.d90 > 0 ? "text-rose-400" : "text-foreground"}>{twoYearInfo?.d90 != null ? `${twoYearInfo.d90 >= 0 ? "+" : ""}${(twoYearInfo.d90 * 100).toFixed(0)}bp` : "—"}</span>} />
            </div>
          </div>

          {/* 10Y ACM Decomp */}
          <div className="rounded-lg border border-border bg-card p-4" data-testid="panel-ten-decomp">
            <div className="flex items-start justify-between mb-3 gap-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground">10Y Decomposition (ACM)</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Cluster 1's activation depends on the 10Y falling for the right reason — expectations vs term premium.</p>
              </div>
              {tenDecompInfo.fitted && (
                <div className="text-right">
                  <div className="text-2xl font-semibold text-foreground" data-testid="ten-year-latest">{fmtRate(tenDecompInfo.fitted.value)}</div>
                  <div className="text-[11px] text-muted-foreground">ACM fitted · {tenDecompInfo.fitted.time}</div>
                  {tenDecompInfo.ten && <div className="text-[10px] text-muted-foreground">DGS10 par · {fmtRate(tenDecompInfo.ten.value)}</div>}
                </div>
              )}
            </div>
            <div ref={tenDecompRef} className="w-full" style={{ height: 320 }} data-testid="chart-ten-decomp" />
            <div className="mt-2 flex items-center gap-3 text-[11px] flex-wrap">
              <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-blue-500/60" /><span className="text-muted-foreground">Risk-neutral expectations</span></span>
              <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500" /><span className="text-muted-foreground">Fitted total (= exp + TP)</span></span>
              <span className="text-muted-foreground dark:text-muted-foreground/85">Vertical band = term premium</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <StatCard label="Term premium" value={<span className="font-semibold text-amber-400" data-testid="term-premium-latest">{fmtRate(tenDecompInfo.tp?.value)}</span>} sub={tenDecompInfo.tp30 != null ? `${tenDecompInfo.tp30 >= 0 ? "+" : ""}${(tenDecompInfo.tp30 * 100).toFixed(0)}bp 30d` : undefined} />
              <StatCard label="Expectations" value={<span className="font-semibold text-blue-400" data-testid="expectations-latest">{fmtRate(tenDecompInfo.exp?.value)}</span>} sub={tenDecompInfo.exp30 != null ? `${tenDecompInfo.exp30 >= 0 ? "+" : ""}${(tenDecompInfo.exp30 * 100).toFixed(0)}bp 30d` : undefined} />
            </div>
          </div>
        </div>

        {/* 2s10s */}
        <div className="rounded-lg border border-border bg-card p-4" data-testid="panel-two-ten-slope">
          <div className="flex items-start justify-between mb-3 gap-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground">2s10s Curve Slope</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Bull-steepening (2Y falling faster than 10Y) is the T0 trigger for Cluster 1/5 convexity activation.</p>
            </div>
            {twoTenInfo && (
              <div className="text-right">
                <div className={`text-2xl font-semibold ${twoTenInfo.latest >= 0 ? "text-emerald-400" : "text-rose-400"}`} data-testid="two-ten-latest">
                  {twoTenInfo.latest >= 0 ? "+" : ""}{(twoTenInfo.latest * 100).toFixed(0)}bp
                </div>
                <div className="text-[11px] text-muted-foreground">{twoTenInfo.time}</div>
              </div>
            )}
          </div>
          <div ref={twoTenRef} className="w-full" style={{ height: 280 }} data-testid="chart-two-ten" />
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <StatCard label="Regime" value={
              <div className="font-semibold text-foreground flex items-center gap-1.5" data-testid="two-ten-regime">
                {twoTenInfo && twoTenInfo.latest < 0 ? <><TrendingDown className="w-3.5 h-3.5 text-rose-400" /> Inverted</>
                  : twoTenInfo && twoTenInfo.latest < 0.25 ? <><Activity className="w-3.5 h-3.5 text-amber-400" /> Flat</>
                  : <><TrendingUp className="w-3.5 h-3.5 text-emerald-400" /> Steepening</>}
              </div>
            } />
            <StatCard label="30d slope change" value={<span className={twoTenInfo?.d30 != null && twoTenInfo.d30 > 0 ? "text-emerald-400" : twoTenInfo?.d30 != null && twoTenInfo.d30 < 0 ? "text-rose-400" : "text-foreground"}>{twoTenInfo?.d30 != null ? `${twoTenInfo.d30 >= 0 ? "+" : ""}${(twoTenInfo.d30 * 100).toFixed(0)}bp` : "—"}</span>} />
            <StatCard label="90d slope change" value={<span className={twoTenInfo?.d90 != null && twoTenInfo.d90 > 0 ? "text-emerald-400" : twoTenInfo?.d90 != null && twoTenInfo.d90 < 0 ? "text-rose-400" : "text-foreground"}>{twoTenInfo?.d90 != null ? `${twoTenInfo.d90 >= 0 ? "+" : ""}${(twoTenInfo.d90 * 100).toFixed(0)}bp` : "—"}</span>} />
          </div>
        </div>

        {/* Framework note */}
        <div className="rounded-lg border border-border bg-card/50 p-4 text-xs text-muted-foreground" data-testid="framework-note">
          <div className="font-semibold text-foreground mb-1">Framework</div>
          <div className="leading-relaxed">
            The forward Treasury curve is the single best forward-expectations measure, but for REIT convexity work specifically you need the 10Y decomposed into expectations and term premium — because Cluster 1's activation depends on the 10Y falling <em>for the right reason</em>. Bull-steepening (2s10s widening with 2Y falling) is the T0 trigger.
          </div>
        </div>
      </div>
    </div>

    {/* Canonical indicators panel — FRED series, so no pane ticker (no OHLC
        endpoint for Find-Best-MA / best-lag). */}
    {showIndicators && (() => {
      const panelPanes = [
        { id: "score", label: "Convexity Score" },
        { id: "dgs2", label: "2Y Treasury" },
        { id: "ten-decomp", label: "10Y Fitted (ACM)" },
        { id: "two-ten", label: "2s10s Slope" },
      ];
      const activeId = panelPanes.some((p) => p.id === indicatorPaneId) ? indicatorPaneId : "score";
      return (
        <IndicatorsPanel
          panes={panelPanes}
          indicatorsMap={indicatorsMap}
          activePaneId={activeId}
          onSelectPane={setIndicatorPaneId}
          onChangeIndicators={(id, ind) => setIndicatorsMap((prev) => ({ ...prev, [id]: ind }))}
          onApplyToAllPanes={(ind) =>
            setIndicatorsMap((prev) => {
              const next = { ...prev };
              for (const p of panelPanes) next[p.id] = cloneIndicators(ind);
              return next;
            })
          }
          onCopyIndicatorToPane={(defId, srcId, target) =>
            setIndicatorsMap((prev) => {
              const src = getInstances(prev[srcId] || {}, defId);
              if (!src.length) return prev;
              const ids = target === "all" ? panelPanes.filter((p) => p.id !== srcId).map((p) => p.id) : [target];
              const next = { ...prev };
              for (const id of ids) next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
              return next;
            })
          }
          onClose={() => setShowIndicators(false)}
          frequency={activeId === "score" ? scoreFreq : "daily"}
          supportsPatterns={false}
        />
      );
    })()}
    </div>
  );
}
