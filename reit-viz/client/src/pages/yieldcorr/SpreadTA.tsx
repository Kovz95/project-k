// Spread TA — yield-curve spread with moving averages, Bollinger Bands, MACD and
// RSI (Lightweight Charts, three time-synced panes). The former standalone app
// expected these indicators from its server but the server only ever sent the
// raw spread, so every toggle drew nothing; they are computed here instead.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_BASE } from "@/lib/queryClient";
import { createChart, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, type IChartApi, type ISeriesApi } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import { currentTheme, useResolvedTheme, type ResolvedTheme } from "@/lib/theme";
import { chartTheme } from "@/lib/chartTheme";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { computeBollingerBands, computeMACD, computeRSI } from "@/lib/indicators";
import { demaSeries, emaSeries, smaSeries, temaSeries, wmaSeries } from "@/lib/maEngine";
import { ViewCard } from "./shared";
import { useWorkspaceTab } from "@/lib/workspaceContext";

const SPREADS = [
  { value: "10y2y", label: "10Y – 2Y (2s10s)" },
  { value: "5y2y", label: "5Y – 2Y (2s5s)" },
  { value: "10y5y", label: "10Y – 5Y (5s10s)" },
];
const MA_COLOR: Record<string, string> = { sma: "#22d3ee", ema: "#f59e0b", wma: "#a78bfa", dema: "#34d399", tema: "#f472b6" };
const MA_FN: Record<string, (v: number[], p: number) => (number | null)[]> = { sma: smaSeries, ema: emaSeries, wma: wmaSeries, dema: demaSeries, tema: temaSeries };
const LONG_PERIODS = [10, 20, 50, 100, 200];
const SHORT_PERIODS = [20, 50];
const MA_DEFS = [
  ...["sma", "ema", "wma"].flatMap((t) => LONG_PERIODS.map((p) => ({ key: `${t}_${p}`, type: t, period: p, width: p <= 50 ? 1 : 2, style: t === "wma" ? LineStyle.Dashed : LineStyle.Solid }))),
  ...["dema", "tema"].flatMap((t) => SHORT_PERIODS.map((p) => ({ key: `${t}_${p}`, type: t, period: p, width: 1, style: t === "tema" ? LineStyle.Dotted : LineStyle.Solid }))),
];

// Chrome colours per theme. The dark values are hsl() strings, which
// createThemedChart can't map by role (it only parses hex/rgb), so the light
// values are chosen here and re-applied on a theme switch (see the effect below).
const chrome = (t: ResolvedTheme) => {
  const lt = chartTheme("light");
  const text = t === "dark" ? "hsl(215, 8%, 55%)" : lt.text;
  const grid = t === "dark" ? "hsl(220, 12%, 16%)" : lt.grid;
  const border = t === "dark" ? "hsl(220, 12%, 20%)" : lt.border;
  return {
    layout: { textColor: text },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    rightPriceScale: { borderColor: border },
    timeScale: { borderColor: border },
  };
};
const chartOptions = (fontSize: number, margins: number, hideTime = false) => {
  const c = chrome(currentTheme());
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.layout.textColor, fontFamily: "Inter, system-ui, sans-serif", fontSize },
    grid: c.grid,
    crosshair: { mode: CrosshairMode.Normal },
    // Same axis width on every pane so the synced panes line up horizontally.
    rightPriceScale: { borderColor: c.rightPriceScale.borderColor, scaleMargins: { top: margins, bottom: margins }, minimumWidth: 84 },
    // minBarSpacing below the 0.5 default so fitContent can show all ~4,200 daily bars.
    timeScale: { borderColor: c.timeScale.borderColor, timeVisible: false, visible: !hideTime, minBarSpacing: 0.1 },
    handleScroll: { vertTouchDrag: false },
    autoSize: true,
  };
};
const bps = (d = 0) => ({ type: "custom" as const, formatter: (v: number) => (v * 100).toFixed(d) });

type Pt = { time: string; value: number };

export default function SpreadTA() {
  const [spread, setSpread] = useState("10y2y");
  const [mas, setMas] = useState<Set<string>>(() => new Set(["sma_50"]));
  const [showMacd, setShowMacd] = useState(true);
  const [showRsi, setShowRsi] = useState(true);
  const [showBb, setShowBb] = useState(false);
  // Workspace save/restore (sub-key of the Yield Correlation page; this tab
  // owns its own settings).
  const serializeSpreadTA = useCallback(() => ({ spread, mas: [...mas], showMacd, showRsi, showBb }), [spread, mas, showMacd, showRsi, showBb]);
  const restoreSpreadTA = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (SPREADS.some((x) => x.value === s.spread)) setSpread(s.spread);
    if (Array.isArray(s.mas)) setMas(new Set(s.mas.filter((k: any) => MA_DEFS.some((d) => d.key === k))));
    if (typeof s.showMacd === "boolean") setShowMacd(s.showMacd);
    if (typeof s.showRsi === "boolean") setShowRsi(s.showRsi);
    if (typeof s.showBb === "boolean") setShowBb(s.showBb);
  }, []);
  useWorkspaceTab("yield-correlation:spread-ta", serializeSpreadTA, restoreSpreadTA);
  const { data, isLoading } = useQuery<{ data: Pt[] }>({
    queryKey: ["/api/yc/spread-ta", spread],
    queryFn: async () => (await fetch(`${API_BASE || ""}/api/yc/spread-ta?spread=${spread}`)).json(),
    staleTime: 24 * 3600e3,
  });
  const pts = data?.data ?? [];

  // Indicators, all in spread units (% points); displayed ×100 as bps.
  const ind = useMemo(() => {
    const values = pts.map((p) => p.value);
    const ma: Record<string, Pt[]> = {};
    for (const d of MA_DEFS) {
      const s = MA_FN[d.type](values, d.period);
      ma[d.key] = pts.flatMap((p, i) => (s[i] != null && Number.isFinite(s[i]!) ? [{ time: p.time, value: s[i]! }] : []));
    }
    const bb = computeBollingerBands(pts, 20, 2);
    const macd = computeMACD(pts, 12, 26, 9);
    const rsi = computeRSI(pts, 14);
    return { ma, bb, macd, rsi };
  }, [pts]);

  const mainEl = useRef<HTMLDivElement>(null), macdEl = useRef<HTMLDivElement>(null), rsiEl = useRef<HTMLDivElement>(null);
  const main = useRef<IChartApi | null>(null);
  const maSeries = useRef(new Map<string, ISeriesApi<"Line">>());
  const bbSeries = useRef<ISeriesApi<"Line">[]>([]);
  // Every live pane, so a theme switch can restyle the hsl() chrome in place.
  const liveCharts = useRef(new Set<IChartApi>());
  const theme = useResolvedTheme();
  useEffect(() => {
    for (const c of liveCharts.current) { try { c.applyOptions(chrome(theme)); } catch { /* disposed */ } }
  }, [theme]);

  // Main pane: spread + zero line (rebuilt when the series changes).
  useEffect(() => {
    if (!mainEl.current || pts.length === 0) return;
    const c = createThemedChart(mainEl.current, chartOptions(11, 0.05));
    main.current = c;
    liveCharts.current.add(c);
    maSeries.current.clear();
    bbSeries.current = [];
    c.addSeries(LineSeries, { color: "#60a5fa", lineWidth: 2, title: SPREADS.find((s) => s.value === spread)?.label ?? "Spread", priceFormat: { type: "custom", formatter: (v: number) => `${(v * 100).toFixed(0)} bps` } }).setData(pts);
    c.addSeries(LineSeries, { color: "rgba(255,255,255,0.15)", lineWidth: 1, lineStyle: LineStyle.Dashed, priceFormat: { type: "custom", formatter: () => "0" }, lastValueVisible: false, priceLineVisible: false })
      .setData(pts.map((p) => ({ time: p.time, value: 0 })));
    c.timeScale().fitContent();
    return () => { liveCharts.current.delete(c); c.remove(); main.current = null; };
  }, [pts, spread]);

  // Moving-average overlays follow the toggles.
  useEffect(() => {
    const c = main.current;
    if (!c) return;
    for (const [k, s] of maSeries.current) if (!mas.has(k)) { c.removeSeries(s); maSeries.current.delete(k); }
    for (const d of MA_DEFS) {
      if (!mas.has(d.key) || maSeries.current.has(d.key)) continue;
      const s = c.addSeries(LineSeries, { color: MA_COLOR[d.type], lineWidth: d.width as 1 | 2, lineStyle: d.style, title: `${d.type.toUpperCase()}(${d.period})`, priceFormat: bps() });
      s.setData(ind.ma[d.key]);
      maSeries.current.set(d.key, s);
    }
  }, [mas, ind, pts]);

  // Bollinger Bands (20, 2).
  useEffect(() => {
    const c = main.current;
    if (!c) return;
    for (const s of bbSeries.current) c.removeSeries(s);
    bbSeries.current = [];
    if (!showBb) return;
    const mk = (color: string, style: LineStyle, title: string, rows: Pt[]) => {
      const s = c.addSeries(LineSeries, { color, lineWidth: 1, lineStyle: style, title, priceFormat: bps() });
      s.setData(rows);
      return s;
    };
    bbSeries.current = [
      mk("rgba(253,224,71,0.4)", LineStyle.Dashed, "BB Upper", ind.bb.upper),
      mk("rgba(253,224,71,0.6)", LineStyle.Dotted, "BB Mid", ind.bb.basis),
      mk("rgba(253,224,71,0.4)", LineStyle.Dashed, "BB Lower", ind.bb.lower),
    ];
  }, [showBb, ind, pts]);

  // Sub-panes sync to the main pane by LOGICAL (bar) index, so every sub-pane
  // series carries a point — whitespace where the indicator has no value yet —
  // for every date of the spread. Otherwise RSI (14-bar warm-up) and MACD (25)
  // start later and the panes drift out of line.
  const allTimes = useMemo(() => pts.map((p) => p.time), [pts]);
  const padded = useCallback(<T extends { time: string }>(rows: T[]) => {
    const by = new Map(rows.map((r) => [r.time, r]));
    return allTimes.map((t) => by.get(t) ?? { time: t });
  }, [allTimes]);

  // Sub-pane helper: build a chart and keep its visible range synced to the main pane.
  const subPane = useCallback((el: HTMLDivElement, fill: (c: IChartApi) => void) => {
    const c = createThemedChart(el, chartOptions(10, 0.1));
    liveCharts.current.add(c);
    fill(c);
    c.timeScale().fitContent();
    const m = main.current;
    if (!m) return () => { liveCharts.current.delete(c); c.remove(); };
    const toSub = (r: any) => { if (r) try { c.timeScale().setVisibleLogicalRange(r); } catch { /* disposed */ } };
    const toMain = (r: any) => { if (r) try { m.timeScale().setVisibleLogicalRange(r); } catch { /* disposed */ } };
    m.timeScale().subscribeVisibleLogicalRangeChange(toSub);
    c.timeScale().subscribeVisibleLogicalRangeChange(toMain);
    return () => {
      try { m.timeScale().unsubscribeVisibleLogicalRangeChange(toSub); } catch { /* main already gone */ }
      liveCharts.current.delete(c);
      c.remove();
    };
  }, []);

  useEffect(() => {
    if (!showMacd || !macdEl.current || pts.length === 0) return;
    return subPane(macdEl.current, (c) => {
      c.addSeries(HistogramSeries, { priceFormat: bps(1) })
        .setData(padded(ind.macd.histogram.map((p) => ({ ...p, color: p.value >= 0 ? "rgba(34,197,94,0.6)" : "rgba(239,68,68,0.6)" }))));
      c.addSeries(LineSeries, { color: "#60a5fa", lineWidth: 1, title: "MACD", priceFormat: bps(1) }).setData(padded(ind.macd.macdLine));
      c.addSeries(LineSeries, { color: "#f59e0b", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "Signal", priceFormat: bps(1) }).setData(padded(ind.macd.signalLine));
    });
  }, [showMacd, ind, pts, subPane, padded]);

  useEffect(() => {
    if (!showRsi || !rsiEl.current || pts.length === 0) return;
    return subPane(rsiEl.current, (c) => {
      c.addSeries(LineSeries, { color: "#a78bfa", lineWidth: 1, title: "RSI(14)", priceFormat: { type: "price", precision: 1, minMove: 0.1 } }).setData(padded(ind.rsi));
      const times = allTimes;
      for (const [v, color, style] of [[70, "rgba(239,68,68,0.4)", LineStyle.Dashed], [30, "rgba(34,197,94,0.4)", LineStyle.Dashed], [50, "rgba(255,255,255,0.15)", LineStyle.Dotted]] as const) {
        c.addSeries(LineSeries, { color, lineWidth: 1, lineStyle: style, priceFormat: { type: "price", precision: 0, minMove: 1 }, lastValueVisible: false, priceLineVisible: false })
          .setData(times.map((t) => ({ time: t, value: v })));
      }
    });
  }, [showRsi, ind, pts, subPane, padded, allTimes]);

  const last = pts[pts.length - 1], prev = pts[pts.length - 2];
  const lastBps = last ? (last.value * 100).toFixed(0) : "—";
  const chg = last && prev ? (last.value - prev.value) * 100 : null;
  const lastRsi = ind.rsi[ind.rsi.length - 1]?.value;
  const lastMacd = ind.macd.macdLine[ind.macd.macdLine.length - 1]?.value;
  const toggleMa = (k: string) => setMas((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <ViewCard title="Yield Curve Spread — Technical Analysis" subtitle="Moving averages, MACD, RSI and Bollinger Bands on the Treasury curve spread" bodyClass="p-0"
      right={
        <div className="flex items-center gap-2">
          <Select value={spread} onValueChange={setSpread}>
            <SelectTrigger className="w-[170px] h-8 text-xs" data-testid="yc-spread-ta-select"><SelectValue /></SelectTrigger>
            <SelectContent>{SPREADS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex gap-1.5 text-xs tabular-nums">
            <Badge variant="secondary" className="text-[10px]">{lastBps} bps</Badge>
            {chg != null && (
              <Badge variant={chg > 0.05 ? "default" : chg < -0.05 ? "destructive" : "secondary"}
                className={`text-[10px] ${chg > 0.05 ? "bg-green-600/80 hover:bg-green-600/80" : ""}`} title="Change vs previous day, bps">
                {chg > 0.05 ? "+" : ""}{chg.toFixed(1)}
              </Badge>
            )}
          </div>
        </div>
      }>
      {isLoading ? <div className="h-[500px] flex items-center justify-center text-muted-foreground text-sm">Loading spread data...</div> : (
        <>
          <div className="px-4 py-2 border-b border-border/30 bg-muted/20 flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {Object.keys(MA_COLOR).map((t) => (
              <div key={t} className="flex items-center gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: MA_COLOR[t] }}>{t}</span>
                {(t === "dema" || t === "tema" ? SHORT_PERIODS : LONG_PERIODS).map((p) => {
                  const k = `${t}_${p}`, on = mas.has(k);
                  return (
                    <button key={k} onClick={() => toggleMa(k)} data-testid={`yc-ta-${k}`}
                      className={`px-1.5 py-0.5 text-[10px] rounded tabular-nums ${on ? "font-medium" : "text-muted-foreground hover:text-foreground"}`}
                      style={on ? { backgroundColor: MA_COLOR[t] + "33", color: MA_COLOR[t] } : undefined}>{p}</button>
                  );
                })}
              </div>
            ))}
            <div className="flex items-center gap-1.5 ml-2 border-l border-border/30 pl-2">
              {[{ k: "bb", l: "Bollinger", on: showBb, t: () => setShowBb((v) => !v) }, { k: "macd", l: "MACD", on: showMacd, t: () => setShowMacd((v) => !v) }, { k: "rsi", l: "RSI", on: showRsi, t: () => setShowRsi((v) => !v) }].map((b) => (
                <button key={b.k} onClick={b.t} data-testid={`yc-ta-${b.k}`} className={`px-2 py-0.5 text-[10px] rounded font-medium ${b.on ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{b.l}</button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-2 text-[10px] text-muted-foreground tabular-nums">
              <span>RSI: <span className={`font-medium ${lastRsi == null ? "" : lastRsi > 70 ? "text-red-400" : lastRsi < 30 ? "text-green-400" : "text-foreground"}`}>{lastRsi?.toFixed(1) ?? "—"}</span></span>
              <span>MACD: <span className={`font-medium ${lastMacd == null ? "" : lastMacd > 0 ? "text-green-400" : "text-red-400"}`}>{lastMacd != null ? (lastMacd * 100).toFixed(1) : "—"}</span></span>
            </div>
          </div>
          <div ref={mainEl} className="w-full" style={{ height: 420 }} data-testid="yc-spread-ta-main" />
          {showMacd && (
            <div className="border-t border-border/30">
              <div className="px-4 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">MACD (12, 26, 9) · bps</div>
              <div ref={macdEl} className="w-full" style={{ height: 140 }} data-testid="yc-spread-ta-macd" />
            </div>
          )}
          {showRsi && (
            <div className="border-t border-border/30">
              <div className="px-4 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">RSI (14)</div>
              <div ref={rsiEl} className="w-full" style={{ height: 140 }} data-testid="yc-spread-ta-rsi" />
            </div>
          )}
        </>
      )}
    </ViewCard>
  );
}
