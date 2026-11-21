// Macro → Yield Corr views (Recharts). One component per tab of the former
// standalone app, same series / colours / axes / notes; data from /api/yc/*.

import { Fragment, useCallback, useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { G } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import {
  AXIS_LABEL, BandTip, Empty, GRID, matrixCell, monthYear, Note, OverlayTip, PE, sectorCell, TICK, ValueTip, ViewCard,
  downsample, fullDate, type Num, type YcDashboard, type YcRankingRow, type YcSector,
} from "./shared";
import { chartTheme, guardLine, guardText, legendText, useChartTheme } from "@/lib/chartTheme";
import { currentTheme } from "@/lib/theme";

const H = 420;
// Chart chrome per theme: dark = the original shared literals, light = chartTheme's.
// The helpers read the theme on screen; every chart component calls useChartTheme()
// so it re-renders on a switch.
const YC_DARK = { grid: GRID, axis: GRID, tick: TICK, label: AXIS_LABEL };
const YC_LIGHT = (() => {
  const t = chartTheme("light");
  return { grid: t.border, axis: t.border, tick: { ...TICK, fill: t.text }, label: { ...AXIS_LABEL, fill: t.text } };
})();
const ch = () => (currentTheme() === "dark" ? YC_DARK : YC_LIGHT);
/** "hsl(h, s%, l%)" → "#rrggbb" so guardLine (hex / rgb only) can check it; anything else passes through. */
const HSL = /^hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/i;
const hslHex = (c: string): string => {
  const m = HSL.exec(c.trim());
  if (!m) return c;
  const h = +m[1], sat = +m[2] / 100, l = +m[3] / 100;
  const a = sat * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
/** A data line colour: unchanged in dark, contrast-guarded on the light background. */
const lc = (c: string): string => (currentTheme() === "dark" ? c : guardLine(hslHex(c), "light"));
const grid = () => <CartesianGrid strokeDasharray="3 3" stroke={ch().grid} opacity={0.4} />;
const xAxis = (n: number, fontSize = 11) => (
  <XAxis dataKey="date" tickFormatter={monthYear} tick={{ ...ch().tick, fontSize }} stroke={ch().axis} interval={Math.max(0, Math.floor(n / 8))} />
);
const legend = (payload?: any[]) => <Legend wrapperStyle={{ fontSize: 11 }} iconType="line" formatter={legendText} payload={payload?.map((p) => (p.color ? { ...p, color: lc(p.color) } : p))} />;
const zero = (yAxisId?: string) => <ReferenceLine yAxisId={yAxisId} y={0} stroke="hsl(215, 8%, 35%)" strokeDasharray="4 4" />;
const pctTick = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)}%`;
const line = (key: string, name: string, stroke: string, extra: Record<string, any> = {}) => (
  <Line type="monotone" dataKey={key} name={name} stroke={lc(stroke)} dot={false} strokeWidth={1.5} connectNulls isAnimationActive={false} {...extra} />
);

type Common = { dash: YcDashboard; ticker: string; window: string };
/** The bars the dashboard ran on ("daily" / "weekly" / "monthly"), for the wording. */
const perOf = (dash: YcDashboard): string => {
  const f = (dash.metadata as { freq?: string }).freq;
  return f === "weekly" || f === "monthly" ? f : "daily";
};
const winNote = (dash: YcDashboard, window: string): string => {
  const m = dash.metadata as { freq?: string; windowBars?: number };
  return m.freq === "weekly" || m.freq === "monthly" ? `${window}-day (${m.windowBars} ${m.freq === "weekly" ? "weeks" : "months"})` : `${window}-day`;
};

/** REIT price normalised to % change from its first observation. */
function useNormalised(dash: YcDashboard) {
  return useMemo(() => {
    const ts = downsample(dash.timeSeries);
    const base = ts.find((r) => r.reit != null)?.reit ?? 1;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return ts.map((r) => ({
      date: r.date,
      reit_norm: r.reit != null ? (r.reit / base - 1) * 100 : null,
      yield2y: r.yield2y, yield5y: r.yield5y, yield10y: r.yield10y,
      spread_10y_2y: r.yield10y != null && r.yield2y != null ? r2(r.yield10y - r.yield2y) : null,
      spread_5y_2y: r.yield5y != null && r.yield2y != null ? r2(r.yield5y - r.yield2y) : null,
      spread_10y_5y: r.yield10y != null && r.yield5y != null ? r2(r.yield10y - r.yield5y) : null,
    }));
  }, [dash]);
}

export function PriceOverlay({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useNormalised(dash);
  return (
    <ViewCard title={`${ticker} (% chg) vs Treasury Yields`} subtitle={`${ticker} shown as cumulative % change from start; yields on right axis`}>
      <ResponsiveContainer width="100%" height={H}>
        <LineChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
          {grid()}{xAxis(data.length)}
          <YAxis yAxisId="left" tick={ch().tick} stroke={ch().axis} tickFormatter={pctTick} label={{ value: `${ticker} % Chg`, angle: -90, position: "insideLeft", style: ch().label }} />
          <YAxis yAxisId="right" orientation="right" tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => `${v.toFixed(1)}%`} label={{ value: "Yield %", angle: 90, position: "insideRight", style: ch().label }} />
          <Tooltip content={<OverlayTip unit="%" />} />
          {legend()}
          {line("reit_norm", `${ticker} (% Chg)`, PE.reit, { yAxisId: "left" })}
          {line("yield2y", "2Y Yield", PE.yield2y, { yAxisId: "right", strokeWidth: 1, opacity: 0.8 })}
          {line("yield5y", "5Y Yield", PE.yield5y, { yAxisId: "right", strokeWidth: 1, opacity: 0.8 })}
          {line("yield10y", "10Y Yield", PE.yield10y, { yAxisId: "right", strokeWidth: 1, opacity: 0.8 })}
        </LineChart>
      </ResponsiveContainer>
    </ViewCard>
  );
}

export function CurveOverlay({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useNormalised(dash);
  return (
    <ViewCard title={`${ticker} vs Yield Curve Slope`}
      subtitle={`${ticker} cumulative % return (left axis) overlaid with yield curve spreads: 10Y-2Y, 5Y-2Y, and 10Y-5Y (right axis, in percentage points)`}>
      <ResponsiveContainer width="100%" height={H}>
        <LineChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
          {grid()}{xAxis(data.length)}
          <YAxis yAxisId="left" tick={ch().tick} stroke={ch().axis} tickFormatter={pctTick} label={{ value: `${ticker} % Chg`, angle: -90, position: "insideLeft", style: ch().label }} />
          <YAxis yAxisId="right" orientation="right" tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => `${v.toFixed(1)}%`} label={{ value: "Curve Spread (pp)", angle: 90, position: "insideRight", style: ch().label }} />
          <Tooltip content={<OverlayTip unit="pp" />} />
          {legend()}
          <ReferenceLine yAxisId="right" y={0} stroke={lc("hsl(0, 72%, 55%)")} strokeDasharray="4 4" opacity={0.5} />
          {line("reit_norm", `${ticker} (% Chg)`, PE.reit, { yAxisId: "left" })}
          {line("spread_10y_2y", "10Y-2Y Spread", PE.yield10y, { yAxisId: "right" })}
          {line("spread_5y_2y", "5Y-2Y Spread", PE.yield5y, { yAxisId: "right", strokeWidth: 1.2, opacity: 0.8 })}
          {line("spread_10y_5y", "10Y-5Y Spread", PE.reit_5y, { yAxisId: "right", strokeWidth: 1.2, opacity: 0.8, strokeDasharray: "6 3" })}
        </LineChart>
      </ResponsiveContainer>
      <Note>
        <p><strong>Reading the chart:</strong> The yield curve spread = long-dated yield minus short-dated yield. When spreads are positive, the curve is "normal" (upward-sloping). When negative, the curve is inverted. A visual co-movement between {ticker} and the 10Y-2Y spread suggests the REIT is driven more by the shape of the yield curve than by the absolute level of rates.</p>
        <p><strong>Key insight:</strong> If {ticker} tracks the curve slope, steepening is bullish and flattening/inversion is bearish — meaning the rate regime (bull steepener vs bear flattener) matters more than whether the 10Y is at 3% or 5%.</p>
      </Note>
    </ViewCard>
  );
}

export function RollingCorr({ dash, ticker, window }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.rollingCorrelations), [dash]);
  return (
    <ViewCard title={`${window}-Day Rolling Correlation: ${ticker} Returns vs Yield Changes`}
      subtitle={`Pearson r of ${perOf(dash)} % returns vs ${perOf(dash)} yield change (bps) over a rolling ${winNote(dash, window)} window`}>
      <ResponsiveContainer width="100%" height={H}>
        <LineChart data={data} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
          {grid()}{xAxis(data.length)}
          <YAxis domain={[-1, 1]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(1)} />
          <Tooltip content={<ValueTip />} />
          {legend()}{zero()}
          {line("reit_vs_2y", "vs 2Y", PE.reit_2y)}
          {line("reit_vs_5y", "vs 5Y", PE.reit_5y)}
          {line("reit_vs_10y", "vs 10Y", PE.reit_10y)}
        </LineChart>
      </ResponsiveContainer>
    </ViewCard>
  );
}

export function AdjustedRolling({ dash, ticker, window }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.adjustedRollingCorrelations ?? []), [dash]);
  return (
    <ViewCard title={`Autocorrelation-Adjusted Rolling: ${ticker} Returns vs Yield Changes`}
      subtitle={`Rolling ${winNote(dash, window)} correlation of ${perOf(dash)} returns vs ${perOf(dash)} Δyield (bps), with 95% Bartlett-adjusted significance bands`}>
      {data.length > 0 ? (
        <ResponsiveContainer width="100%" height={H}>
          <ComposedChart data={data} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
            {grid()}{xAxis(data.length)}
            <YAxis domain={[-1, 1]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(1)} />
            <Tooltip content={<BandTip />} />
            {legend([
              { value: "±Sig. Threshold", type: "line", color: PE.sigBand },
              { value: "vs 2Y", type: "line", color: PE.reit_2y },
              { value: "vs 5Y", type: "line", color: PE.reit_5y },
              { value: "vs 10Y", type: "line", color: PE.reit_10y },
            ])}
            {zero()}
            {line("sig_upper", "+sig", PE.sigBand, { strokeWidth: 1, strokeDasharray: "6 3", opacity: 0.5, legendType: "none", connectNulls: false })}
            {line("sig_lower", "−sig", PE.sigBand, { strokeWidth: 1, strokeDasharray: "6 3", opacity: 0.5, legendType: "none", connectNulls: false })}
            {line("adj_r_2y", "vs 2Y", PE.reit_2y)}
            {line("adj_r_5y", "vs 5Y", PE.reit_5y)}
            {line("adj_r_10y", "vs 10Y", PE.reit_10y)}
          </ComposedChart>
        </ResponsiveContainer>
      ) : <Empty>Insufficient data for adjusted rolling correlation on {ticker}.</Empty>}
      <Note><p><strong>Reading the chart:</strong> Dashed gold lines mark ±r_critical. Correlations inside the band are not statistically different from zero after accounting for autocorrelation.</p></Note>
    </ViewCard>
  );
}

export function CorrMatrix({ dash, ticker }: Common) {
  const m = dash.correlationMatrix;
  const labels = [`${ticker} Return`, "Δ2Y Yield", "Δ5Y Yield", "Δ10Y Yield"];
  const rows = [
    [1, m.reit_vs_2y, m.reit_vs_5y, m.reit_vs_10y],
    [m.reit_vs_2y, 1, m.yield2y_vs_5y, m.yield2y_vs_10y],
    [m.reit_vs_5y, m.yield2y_vs_5y, 1, m.yield5y_vs_10y],
    [m.reit_vs_10y, m.yield2y_vs_10y, m.yield5y_vs_10y, 1],
  ];
  return (
    <ViewCard title={`Full-Period Correlation Matrix — ${ticker} (Returns vs Δ Yields)`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="yc-matrix">
          <thead><tr><th className="p-2" />{labels.map((l) => <th key={l} className="p-2 text-center text-xs text-muted-foreground font-medium">{l}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="p-2 text-xs text-muted-foreground font-medium">{labels[i]}</td>
                {r.map((v, j) => {
                  const c = matrixCell(v);
                  return <td key={j} className="p-2 text-center tabular-nums font-medium" style={{ backgroundColor: c.bg, color: c.fg, borderRadius: 4, minWidth: 64 }}>{v === 1 ? "1.00" : v.toFixed(4)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ViewCard>
  );
}

export function StatTests({ dash, ticker }: Common) {
  const stats = dash.autocorrelationAdjusted;
  const th = "p-2 text-xs text-muted-foreground font-medium";
  return (
    <ViewCard title={`Autocorrelation-Adjusted Significance — ${ticker}`} subtitle={`Bartlett effective N on ${perOf(dash)} returns vs ${perOf(dash)} yield changes (bps)`}>
      {stats.length > 0 ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="yc-stats">
              <thead>
                <tr className="border-b border-border/50">
                  {hth(`${th} text-left`, "pair", "Pair", { does: `${ticker}'s ${perOf(dash)} % return against the ${perOf(dash)} change in one Treasury yield (bp).` })}
                  {hth(`${th} text-right`, "r", "Corr", { does: `Full-period Pearson correlation of ${perOf(dash)} % returns with ${perOf(dash)} yield changes (bp).` })}
                  {hth(`${th} text-right`, "raw_n", perOf(dash) === "daily" ? "Days" : perOf(dash) === "weekly" ? "Weeks" : "Months", { does: `${perOf(dash)} observations where the return and all three yield changes exist.` })}
                  {hth(`${th} text-right`, "effective_n", "Effective days", { does: "Days after the autocorrelation adjustment N · (1 − ρx·ρy) / (1 + ρx·ρy), using each series' lag-1 autocorrelation.", read: "Fewer effective days = wider error bars." })}
                  {hth(`${th} text-right`, "adjusted_se", "Std error (adj.)", { does: "Standard error of the correlation, √((1 − r²) / (Effective days − 2))." })}
                  {hth(`${th} text-right`, "t_stat", G.tStat, { does: "Corr ÷ Std error (adj.).", read: "|t| ≥ 2 is the usual bar." })}
                  {hth(`${th} text-right`, "p_value", "p-value", { does: "Two-sided p from a normal approximation to the t-stat." })}
                  {hth(`${th} text-right`, "ci", "95% CI", { does: "Corr ± 1.96 × Std error (adj.)." })}
                  {hth(`${th} text-center`, "significant", "Significant (5%)", { does: "Yes when the adjusted two-sided p < 0.05." })}
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={s.pair} className="border-b border-border/30">
                    <td className="p-2 text-sm font-medium">{s.pair}</td>
                    <td className="p-2 text-right tabular-nums">{s.raw_correlation.toFixed(4)}</td>
                    <td className="p-2 text-right tabular-nums">{s.raw_n.toLocaleString()}</td>
                    <td className="p-2 text-right tabular-nums">{s.effective_n.toLocaleString()}</td>
                    <td className="p-2 text-right tabular-nums">{s.adjusted_se.toFixed(4)}</td>
                    <td className="p-2 text-right tabular-nums">{s.t_stat.toFixed(2)}</td>
                    <td className="p-2 text-right tabular-nums">{s.p_value < 1e-4 ? "<0.0001" : s.p_value.toFixed(4)}</td>
                    <td className="p-2 text-right tabular-nums text-xs">[{s.ci_lower.toFixed(4)}, {s.ci_upper.toFixed(4)}]</td>
                    <td className="p-2 text-center"><Badge variant={s.significant ? "default" : "secondary"} className="text-xs">{s.significant ? "Yes" : "No"}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Note>
            <p><strong>Method:</strong> Effective sample size from the lag-1 autocorrelations of both series, N* = N · (1 − ρx·ρy) / (1 + ρx·ρy). The adjusted SE uses N*; the p-value is two-sided from a normal approximation, and the 95% CI is r ± 1.96 · adjusted SE.</p>
          </Note>
        </>
      ) : <Empty>Insufficient data for {ticker}.</Empty>}
    </ViewCard>
  );
}

export function RollingCurve({ dash, ticker, window }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.rollingCurveCorr ?? []), [dash]);
  return (
    <ViewCard title={`${window}-Day Rolling Correlation: ${ticker} Returns vs Curve Spread Changes`}
      subtitle={`Pearson r of ${perOf(dash)} % returns vs ${perOf(dash)} change in yield curve spreads (bps) over a rolling ${winNote(dash, window)} window — Bartlett-adjusted 95% significance bands shown`}>
      {data.length > 0 ? (
        <ResponsiveContainer width="100%" height={H}>
          <ComposedChart data={data} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
            {grid()}{xAxis(data.length)}
            <YAxis domain={[-0.5, 0.5]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(2)} allowDataOverflow />
            <Tooltip content={<BandTip />} />
            {legend([
              { value: "vs Δ(10Y-2Y)", type: "line", color: PE.yield10y },
              { value: "vs Δ(5Y-2Y)", type: "line", color: PE.yield5y },
              { value: "vs Δ(10Y-5Y)", type: "line", color: PE.reit_5y },
              { value: "95% Sig Band", type: "line", color: PE.sigBand },
            ])}
            {zero()}
            <Area type="monotone" dataKey="sig_upper" stroke={lc(PE.sigBand)} strokeDasharray="4 4" strokeWidth={0.8} strokeOpacity={0.5} fill={PE.sigBand} fillOpacity={0.08} legendType="none" connectNulls isAnimationActive={false} />
            <Area type="monotone" dataKey="sig_lower" stroke={lc(PE.sigBand)} strokeDasharray="4 4" strokeWidth={0.8} strokeOpacity={0.5} fill={PE.sigBand} fillOpacity={0.08} legendType="none" connectNulls isAnimationActive={false} />
            {line("corr_10y2y", "vs Δ(10Y-2Y)", PE.yield10y, { strokeWidth: 1.8 })}
            {line("corr_5y2y", "vs Δ(5Y-2Y)", PE.yield5y, { strokeWidth: 1.3, opacity: 0.85 })}
            {line("corr_10y5y", "vs Δ(10Y-5Y)", PE.reit_5y, { strokeWidth: 1.3, opacity: 0.85, strokeDasharray: "6 3" })}
          </ComposedChart>
        </ResponsiveContainer>
      ) : <Empty>Insufficient data for {ticker}.</Empty>}
      <Note>
        <p><strong>Reading the chart:</strong> Positive rolling correlation vs Δ(10Y-2Y) means {ticker} has recently been rallying when the curve steepens. Negative means it benefits from flattening. The dashed yellow bands show the Bartlett-adjusted 95% significance threshold — correlations inside the band are not statistically distinguishable from zero.</p>
        <p><strong>Curve spreads:</strong> Δ(10Y-2Y) = daily change in the 2s10s slope. Δ(5Y-2Y) = belly-to-front slope. Δ(10Y-5Y) = long-end slope. A divergence between the 2s10s and 5s10s lines tells you whether {ticker} is more sensitive to the front or the long end of the curve.</p>
      </Note>
    </ViewCard>
  );
}

// Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §G9).
// Keys (sort, filter, workspace) unchanged; the filter labels read from here.
const RANK_COLS: { key: keyof YcRankingRow; label: string; w: string; hint: Hint }[] = [
  { key: "rank", label: "Rank", w: "w-12", hint: { does: "Position by the size of the 2s10s correlation, either sign (largest |Corr to 2s10s chg| = 1).", read: "The table itself opens sorted by the signed correlation, steepening longs first." } },
  { key: "ticker", label: "Ticker", w: "w-16", hint: { does: "The REIT. Click a row to load it on the Price Overlay tab." } },
  { key: "sector", label: "Sector", w: "w-28", hint: { does: "The REIT's sector from the Yield Corr dataset." } },
  { key: "corr_vs_spread", label: "Corr to 2s10s chg", w: "w-24", hint: { does: "Full-sample Pearson correlation of daily % returns with the daily change in the 10Y − 2Y spread (bp).", read: "+ = rallies when the curve steepens; − = benefits from flattening." } },
  { key: "beta_vs_spread", label: "Beta to 2s10s (% per bp)", w: "w-24", hint: { does: "OLS slope: daily % return per 1bp change in the 10Y − 2Y spread.", read: "0.05 = +5bp of return per 1bp of steepening." } },
  { key: "r2_spread", label: "R² (2s10s)", w: "w-16", hint: { does: "Share of the REIT's daily return variance explained by daily 2s10s changes (0–1)." } },
  { key: "corr_vs_10y", label: "Corr to 10Y chg", w: "w-24", hint: { does: "Full-sample correlation of daily % returns with the daily 10Y yield change (bp), for comparison.", read: "− = benefits from falling rates (shown green)." } },
  { key: "corr_spread_1y", label: "Corr to 2s10s, 1Y", w: "w-20", hint: { does: "Corr to 2s10s chg over the last year only.", read: "Blank with fewer than 60 days of data." } },
  { key: "corr_spread_3y", label: "Corr to 2s10s, 3Y", w: "w-20", hint: { does: "Corr to 2s10s chg over the last 3 years only.", read: "Blank with fewer than 180 days of data." } },
  { key: "annualized_vol", label: "Ann. vol %", w: "w-20", hint: { does: "Standard deviation of daily % returns × √252, over the full sample." } },
  { key: "significant", label: "Significant (5%)", w: "w-16", hint: { does: "Yes when the 2s10s correlation's two-sided p < 0.05 after the autocorrelation (Bartlett effective-N) adjustment." } },
];
const RANK_LABEL = Object.fromEntries(RANK_COLS.map((c) => [c.key, c.label])) as Record<string, string>;
// Column filters (keys = sort keys; Rank is sort-only, unfiltered). annualized_vol is
// already in % units (shown as "x.x%"), correlations / beta / R² are raw.
const RANK_FILTER_COLUMNS: FilterColumn<YcRankingRow>[] = [
  { key: "ticker", type: "text", label: RANK_LABEL.ticker, get: (r) => r.ticker },
  { key: "sector", type: "cat", label: RANK_LABEL.sector, get: (r) => r.sector },
  { key: "corr_vs_spread", type: "num", label: RANK_LABEL.corr_vs_spread, get: (r) => r.corr_vs_spread },
  { key: "beta_vs_spread", type: "num", label: RANK_LABEL.beta_vs_spread, get: (r) => r.beta_vs_spread },
  { key: "r2_spread", type: "num", label: RANK_LABEL.r2_spread, get: (r) => r.r2_spread },
  { key: "corr_vs_10y", type: "num", label: RANK_LABEL.corr_vs_10y, get: (r) => r.corr_vs_10y },
  { key: "corr_spread_1y", type: "num", label: RANK_LABEL.corr_spread_1y, get: (r) => r.corr_spread_1y },
  { key: "corr_spread_3y", type: "num", label: RANK_LABEL.corr_spread_3y, get: (r) => r.corr_spread_3y },
  { key: "annualized_vol", type: "num", label: RANK_LABEL.annualized_vol, get: (r) => r.annualized_vol },
  { key: "significant", type: "bool", label: RANK_LABEL.significant, get: (r) => r.significant },
];
/** Non-sortable header with a hover definition. */
const hth = (cls: string, col: string, label: string, hint: Hint) => (
  <th className={`${cls} align-bottom`} data-col={col}>
    <Hinted id={`yc-col-${col}`} hint={hint} span><span className="whitespace-normal leading-tight">{label}</span></Hinted>
  </th>
);
const tone = (v: Num, flip = false) => {
  if (v == null) return "text-muted-foreground dark:text-muted-foreground/85";
  const x = flip ? -v : v;
  return x > 0.15 ? "text-green-400" : x < -0.15 ? "text-red-400" : "text-muted-foreground";
};

export function CurveRanking({ rows, onPick }: { rows: YcRankingRow[] | undefined; onPick: (t: string) => void }) {
  const [sortKey, setSortKey] = useState<keyof YcRankingRow>("corr_vs_spread");
  const [asc, setAsc] = useState(false);
  const [sector, setSector] = useState("All");
  // Filter on the sectors the rows actually carry (the original offered a
  // different, finer sector list that matched almost nothing).
  const sectors = useMemo(() => [...new Set((rows ?? []).map((r) => r.sector))].sort(), [rows]);
  const cf = useColumnFilters(RANK_FILTER_COLUMNS, { persistKey: "yc-ranking" });
  // Workspace save/restore (sub-key of the Yield Correlation page).
  const serializeRanking = useCallback(() => ({ sortKey, asc, sector, colFilters: cf.filters }), [sortKey, asc, sector, cf.filters]);
  const restoreRanking = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (typeof s.sortKey === "string") setSortKey(s.sortKey as keyof YcRankingRow);
    if (typeof s.asc === "boolean") setAsc(s.asc);
    if (typeof s.sector === "string") setSector(s.sector);
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
  }, [cf.setAll]);
  useWorkspaceTab("yield-correlation:ranking", serializeRanking, restoreRanking);
  // Sector Select first (page-level), then column filters, then sort.
  const baseRows = useMemo(() => {
    const r = rows ?? [];
    return sector !== "All" ? r.filter((x) => x.sector === sector) : r;
  }, [rows, sector]);
  const filtered = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);
  const shown = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const x = a[sortKey], y = b[sortKey];
      if (typeof x === "string" || typeof y === "string") return (asc ? 1 : -1) * String(x).localeCompare(String(y));
      const nx = x == null ? -Infinity : Number(x), ny = y == null ? -Infinity : Number(y);
      return asc ? nx - ny : ny - nx;
    });
  }, [filtered, sortKey, asc]);
  return (
    <ViewCard title="Cross-REIT Curve Spread Ranking" bodyClass="p-0"
      subtitle="Daily returns vs daily Δ(10Y-2Y) spread — sorted by correlation to identify strongest curve-steepening long candidates. Click a row to load that REIT."
      right={
        <div className="flex items-center gap-2">
          <Select value={sector} onValueChange={setSector}>
            <SelectTrigger className="w-[160px] h-8 text-xs" data-testid="yc-ranking-sector"><SelectValue placeholder="Filter sector" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All Sectors</SelectItem>
              {sectors.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{shown.length} REITs</Badge>
        </div>
      }>
      {!rows ? <Skeleton className="h-60 m-4" /> : (
        <>
          <ColumnFilterBar cf={cf} shown={filtered.length} total={baseRows.length} className="px-2 py-1 border-b border-border/50" />
          <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
            <table className="w-full text-xs" data-testid="yc-ranking-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                <tr className="border-b border-border/50">
                  {RANK_COLS.map((c) => (
                    <th key={c.key} className={`px-2 py-2 text-left align-bottom font-semibold cursor-pointer hover:bg-muted/50 select-none ${c.w} ${sortKey === c.key ? "text-primary" : "text-muted-foreground"}`}
                      onClick={() => { if (sortKey === c.key) setAsc(!asc); else { setSortKey(c.key); setAsc(c.key === "ticker" || c.key === "sector"); } }}
                      data-testid={`yc-ranking-sort-${c.key}`} data-col={c.key}>
                      <span className="flex items-end gap-1"><Hinted id={`yc-ranking-col-${c.key}`} hint={c.hint} span><span className="whitespace-normal leading-tight">{c.label}</span></Hinted>{sortKey === c.key && <span className="text-[10px]">{asc ? "▲" : "▼"}</span>}<ColumnFilterButton cf={cf} columnKey={c.key} rows={baseRows} /></span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={r.ticker} onClick={() => onPick(r.ticker)} className={`border-b border-border/20 hover:bg-muted/20 cursor-pointer ${i % 2 ? "bg-muted/10" : ""}`} data-testid={`yc-ranking-row-${r.ticker}`}>
                    <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{r.rank}</td>
                    <td className="px-2 py-1.5 font-semibold text-foreground">{r.ticker}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{r.sector}</td>
                    <td className={`px-2 py-1.5 tabular-nums font-medium ${tone(r.corr_vs_spread)}`}>{r.corr_vs_spread?.toFixed(4)}</td>
                    <td className={`px-2 py-1.5 tabular-nums font-medium ${r.beta_vs_spread == null ? "" : r.beta_vs_spread > 0 ? "text-green-400" : r.beta_vs_spread < 0 ? "text-red-400" : "text-muted-foreground"}`}>{r.beta_vs_spread?.toFixed(4)}</td>
                    <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{r.r2_spread?.toFixed(4)}</td>
                    <td className={`px-2 py-1.5 tabular-nums font-medium ${tone(r.corr_vs_10y, true)}`}>{r.corr_vs_10y?.toFixed(4)}</td>
                    <td className={`px-2 py-1.5 tabular-nums ${tone(r.corr_spread_1y)}`}>{r.corr_spread_1y != null ? r.corr_spread_1y.toFixed(4) : "—"}</td>
                    <td className={`px-2 py-1.5 tabular-nums ${tone(r.corr_spread_3y)}`}>{r.corr_spread_3y != null ? r.corr_spread_3y.toFixed(4) : "—"}</td>
                    <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{r.annualized_vol.toFixed(1)}%</td>
                    <td className="px-2 py-1.5">
                      {r.significant
                        ? <Badge className="text-[9px] px-1.5 py-0 bg-green-600/80 hover:bg-green-600/80">Yes</Badge>
                        : <Badge variant="secondary" className="text-[9px] px-1.5 py-0">No</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 && <div className="text-center py-8 text-muted-foreground text-sm">No ranking data available</div>}
          <div className="px-4 py-3 border-t border-border/30 bg-muted/20 text-xs text-muted-foreground space-y-1">
            <p><strong>Interpretation:</strong> A positive Corr to 2s10s chg means the REIT rallies when the yield curve steepens (10Y rises more than 2Y). These are your curve-steepening longs. Negative correlation means the REIT benefits from flattening/inversion.</p>
            <p><strong>Beta:</strong> The daily % return per 1bp change in the 2s10s spread. A beta of 0.05 means +5bps return per 1bp steepening.</p>
            <p><strong>Corr to 10Y chg:</strong> For comparison — sensitivity to outright 10Y moves (negative = benefits from falling rates).</p>
            <p><strong>Significance:</strong> Bartlett-adjusted for autocorrelation. "Yes" = p &lt; 0.05 after adjusting effective sample size.</p>
          </div>
        </>
      )}
    </ViewCard>
  );
}

const regimeColor = (r: string | null) => (r === "rising" ? PE.rising : r === "falling" ? PE.falling : PE.flat);
const regimeLabel = (r: string) => (r === "rising" ? "Rising (+50bps)" : r === "falling" ? "Falling (-50bps)" : r === "flat" ? "Flat (±50bps)" : "All");

export function Regime({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const rc = dash.regimeCorrelations;
  const bars = useMemo(() => downsample(rc?.timeSeries ?? [], 500).filter((r) => r.yieldChange != null), [rc]);
  const cellColor = (v: Num) => (v != null ? (v >= 0 ? PE.positive : PE.negative) : undefined);
  const th = "p-2 text-xs text-muted-foreground font-medium";
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <ViewCard title={`Regime-Based Correlations — ${ticker}`} subtitle="Daily return vs daily Δyield correlation, segmented by rate regime (10Y level Δ over trailing 126d)">
        {rc ? (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="yc-regime-table">
                <thead><tr className="border-b border-border/50">
                  {hth(`${th} text-left`, "regime", "Regime", { does: "Rate regime from the trailing 126-day change in the 10Y yield: rising (> +50bp), falling (< −50bp), flat (in between), or all days." })}
                  {hth(`${th} text-right`, "count", "Days", { does: "Daily observations in this rate regime." })}
                  {(["2Y", "5Y", "10Y"] as const).map((y) => <Fragment key={y}>{hth(`${th} text-right`, `r_vs_${y.toLowerCase()}`, `Corr to ${y} chg`, { does: `Correlation of ${ticker}'s daily % return with the daily ${y} yield change (bp), on days in this regime only.` })}</Fragment>)}
                </tr></thead>
                <tbody>
                  {rc.correlations.map((k) => (
                    <tr key={k.regime} className="border-b border-border/30">
                      <td className="p-2 text-sm font-medium"><span className="inline-flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: k.regime === "all" ? "hsl(215, 8%, 55%)" : regimeColor(k.regime) }} />{regimeLabel(k.regime)}</span></td>
                      <td className="p-2 text-right tabular-nums text-muted-foreground">{k.count.toLocaleString()}</td>
                      {[k.r_vs_2y, k.r_vs_5y, k.r_vs_10y].map((v, i) => <td key={i} className="p-2 text-right tabular-nums" style={{ color: guardText(cellColor(v)) }}>{v != null ? v.toFixed(4) : "—"}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Note><p><strong>How to read:</strong> Rising = 10Y yield level increased &gt;50bps over trailing 6 months. Correlations computed on daily returns vs daily Δyield within each regime. A REIT negatively correlated in rising regimes is a classic rate-sensitive short candidate.</p></Note>
          </div>
        ) : <Skeleton className="h-40" />}
      </ViewCard>
      <ViewCard title="Rate Regime Timeline" subtitle="Trailing 126-day change in 10Y yield (bps)">
        {bars.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={bars} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
              {grid()}{xAxis(bars.length * 8 / 6, 10)}
              <YAxis tick={{ ...ch().tick, fontSize: 10 }} stroke={ch().axis} tickFormatter={(v) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(0)}bp`} />
              <Tooltip content={({ active, payload, label }: any) => {
                if (!active || !payload?.length) return null;
                const p = payload[0]?.payload;
                return (
                  <div className="bg-card border border-border/50 rounded-md p-3 shadow-md text-sm">
                    <p className="text-muted-foreground text-xs mb-1">{label ? fullDate(label) : ""}</p>
                    <p className="tabular-nums">{p?.regime?.toUpperCase()} · Δ10Y: {((p?.yieldChange ?? 0) * 100).toFixed(0)}bps</p>
                  </div>
                );
              }} />
              <ReferenceLine y={0.5} stroke={lc(PE.rising)} strokeDasharray="4 4" opacity={0.5} />
              <ReferenceLine y={-0.5} stroke={lc(PE.falling)} strokeDasharray="4 4" opacity={0.5} />
              <Bar dataKey="yieldChange" name="Yield Change" isAnimationActive={false}>
                {bars.map((b, i) => <Cell key={i} fill={regimeColor(b.regime)} opacity={0.7} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : <Skeleton className="h-[300px]" />}
      </ViewCard>
    </div>
  );
}

export function RollingBeta({ dash, ticker, window }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.rollingBeta ?? []), [dash]);
  return (
    <ViewCard title={`${window}-Day Rolling Beta: ${ticker} Returns vs Yield Changes`}
      subtitle="OLS β: daily REIT return (%) = α + β × daily yield change (bps). β = expected return per 1bp yield move. Negative β = sells off when yields rise.">
      {data.length > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={H}>
            <ComposedChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
              {grid()}{xAxis(data.length)}
              <YAxis yAxisId="left" tick={ch().tick} stroke={ch().axis} label={{ value: "Beta (β)", angle: -90, position: "insideLeft", style: ch().label }} />
              <YAxis yAxisId="right" orientation="right" domain={[0, 1]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(1)} label={{ value: "R²", angle: 90, position: "insideRight", style: ch().label }} />
              <Tooltip content={<ValueTip />} />
              {legend()}{zero("left")}
              {line("beta_2y", "β vs 2Y", PE.reit_2y, { yAxisId: "left" })}
              {line("beta_5y", "β vs 5Y", PE.reit_5y, { yAxisId: "left" })}
              {line("beta_10y", "β vs 10Y", PE.reit_10y, { yAxisId: "left" })}
              {line("r2_10y", "R² (10Y)", "hsl(280, 55%, 50%)", { yAxisId: "right", strokeWidth: 1, strokeDasharray: "4 2", opacity: 0.6 })}
            </ComposedChart>
          </ResponsiveContainer>
          <Note><p><strong>Why beta matters:</strong> Correlation tells direction, beta tells magnitude. β = -0.05 means "the REIT loses ~5bps of return for every 1bp rise in the 10Y yield." R² shows how much of the REIT's daily return variation is explained by yield moves.</p></Note>
        </>
      ) : <Empty>Insufficient data.</Empty>}
    </ViewCard>
  );
}

export function SpreadSensitivity({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.spreadSensitivity ?? []), [dash]);
  return (
    <ViewCard title={`Yield Curve Spread Sensitivity: ${ticker}`}
      subtitle={`Rolling correlation of daily ${ticker} return vs daily change in the 10Y-2Y spread (bps). Positive = benefits from steepening.`}>
      {data.length > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={H}>
            <ComposedChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
              {grid()}{xAxis(data.length)}
              <YAxis yAxisId="left" domain={[-1, 1]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(1)} label={{ value: "Correlation", angle: -90, position: "insideLeft", style: ch().label }} />
              <YAxis yAxisId="right" orientation="right" tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => `${v.toFixed(1)}%`} label={{ value: "10Y-2Y Spread", angle: 90, position: "insideRight", style: ch().label }} />
              <Tooltip content={<ValueTip />} />
              {legend()}{zero("left")}
              {line("corr_vs_spread", "Corr vs Spread", PE.spread, { yAxisId: "left" })}
              {line("spread", "10Y-2Y Spread", PE.treasury, { yAxisId: "right", strokeWidth: 1, opacity: 0.6 })}
            </ComposedChart>
          </ResponsiveContainer>
          <Note><p><strong>Trade signal:</strong> A REIT that benefits from steepening (positive correlation) is a different trade than one sensitive to absolute yield levels. Classic cross-REIT pair trade: go long the steepener, short the flattener.</p></Note>
        </>
      ) : <Empty>Insufficient data.</Empty>}
    </ViewCard>
  );
}

export function SectorMap({ sectors }: { sectors: YcSector[] | undefined }) {
  const th = "p-2 text-center text-xs text-muted-foreground font-medium min-w-[80px]";
  return (
    <ViewCard title="Sector-Aggregate Rate Sensitivity Heatmap"
      subtitle="Average of each sector's per-REIT correlations — daily returns vs daily yield changes (bps), full sample. Sorted by Δ10Y sensitivity.">
      {sectors ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="yc-sector-table">
            <thead><tr className="border-b border-border/50">
              {hth("p-2 text-left text-xs text-muted-foreground font-medium", "sector", "Sector", { does: "Sector from the Yield Corr dataset. Hover a name to see its members." })}
              {hth("p-2 text-center text-xs text-muted-foreground font-medium", "reits", "# REITs", { does: "Names averaged in the sector." })}
              {(["2Y", "5Y", "10Y"] as const).map((y) => <Fragment key={y}>{hth(th, `r_vs_${y.toLowerCase()}`, `Avg corr to ${y} chg`, { does: `Average of the members' full-sample correlations of daily % return with the daily ${y} yield change (bp).` })}</Fragment>)}
              {hth(th, "r_vs_spread", "Avg corr to 2s10s chg", { does: "The same average against the daily change in the 10Y − 2Y spread.", read: "+ = the sector tends to rally when the curve steepens." })}
            </tr></thead>
            <tbody>
              {sectors.map((s) => (
                <tr key={s.sector} className="border-b border-border/30 hover:bg-muted/20">
                  <td className="p-2 text-sm font-medium" title={s.tickers.join(", ")}>{s.sector}</td>
                  <td className="p-2 text-center text-xs text-muted-foreground">{s.tickers.length}</td>
                  {[s.r_vs_2y, s.r_vs_5y, s.r_vs_10y, s.r_vs_spread].map((v, i) => {
                    const c = sectorCell(v);
                    return <td key={i} className="p-2 text-center tabular-nums font-medium text-xs" style={{ backgroundColor: c.bg, color: c.fg, borderRadius: 3 }}>{v != null ? v.toFixed(4) : "—"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <Note><p><strong>Portfolio construction:</strong> Green = positive (return rises when yields rise), Red = negative (sells off when yields rise). Computed on daily returns vs daily Δyield (bps). "Avg corr to 2s10s chg" = sensitivity to the daily change in the 10Y-2Y spread.</p></Note>
        </div>
      ) : <Skeleton className="h-60" />}
    </ViewCard>
  );
}

export function RealRate({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.realRateSensitivity ?? []), [dash]);
  return (
    <ViewCard title={`Real Rate vs Inflation Breakeven Sensitivity: ${ticker}`}
      subtitle="Daily return vs daily change in real yield (TIPS) and inflation breakeven. Shows which yield component drives the REIT.">
      {data.length > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={H}>
            <ComposedChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
              {grid()}{xAxis(data.length)}
              <YAxis yAxisId="left" domain={[-1, 1]} tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => v.toFixed(1)} label={{ value: "Correlation", angle: -90, position: "insideLeft", style: ch().label }} />
              <YAxis yAxisId="right" orientation="right" tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => `${v.toFixed(1)}%`} label={{ value: "Rate / Breakeven %", angle: 90, position: "insideRight", style: ch().label }} />
              <Tooltip content={<ValueTip />} />
              {legend()}{zero("left")}
              {line("corr_vs_real", "Corr vs Real Yield", PE.realYield, { yAxisId: "left" })}
              {line("corr_vs_breakeven", "Corr vs Breakeven", PE.breakeven, { yAxisId: "left" })}
              {line("realYield", "10Y Real Yield", PE.realYield, { yAxisId: "right", strokeWidth: 1, strokeDasharray: "4 2", opacity: 0.4 })}
              {line("breakeven", "10Y Breakeven", PE.breakeven, { yAxisId: "right", strokeWidth: 1, strokeDasharray: "4 2", opacity: 0.4 })}
            </ComposedChart>
          </ResponsiveContainer>
          <Note><p><strong>Thesis implication:</strong> If a REIT sells off with rising real rates but holds up as inflation expectations rise, it may be a decent inflation hedge — which changes the thesis entirely. Purple = real rate sensitivity, Orange = inflation expectations sensitivity.</p></Note>
        </>
      ) : <Empty>Insufficient data (TIPS data starts Jan 2003).</Empty>}
    </ViewCard>
  );
}

export function ExcessReturn({ dash, ticker }: Common) {
  useChartTheme(); // re-render on a theme switch (the chrome helpers read the theme)
  const data = useMemo(() => downsample(dash.earningsYieldSpread ?? []), [dash]);
  return (
    <ViewCard title={`Cumulative Excess Return: ${ticker} vs 10Y Treasury`}
      subtitle="REIT price return minus an approximate 10Y Treasury total return (coupon carry − 9 × Δyield). Widening = REIT outperforming, compressing = underperforming.">
      {data.length > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={H}>
            <ComposedChart data={data} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
              {grid()}{xAxis(data.length)}
              <YAxis yAxisId="left" tick={ch().tick} stroke={ch().axis} tickFormatter={pctTick} label={{ value: "Cumulative Return %", angle: -90, position: "insideLeft", style: ch().label }} />
              <YAxis yAxisId="right" orientation="right" tick={ch().tick} stroke={ch().axis} tickFormatter={(v) => `${v.toFixed(1)}%`} label={{ value: "10Y Yield", angle: 90, position: "insideRight", style: ch().label }} />
              <Tooltip content={<ValueTip />} />
              {legend()}{zero("left")}
              {line("reitCumReturn", `${ticker} Return`, PE.reit, { yAxisId: "left" })}
              {line("treasuryCumReturn", "Treasury Accrual", PE.treasury, { yAxisId: "left", strokeWidth: 1, opacity: 0.7 })}
              {line("spread", "Excess Return", PE.spread, { yAxisId: "left", strokeWidth: 2 })}
              {line("yield10y", "10Y Yield", "hsl(215, 8%, 45%)", { yAxisId: "right", strokeWidth: 1, strokeDasharray: "4 2", opacity: 0.4 })}
            </ComposedChart>
          </ResponsiveContainer>
          <Note><p><strong>Valuation signal:</strong> When the excess return compresses to historically tight levels, the REIT is "expensive" relative to risk-free. When it widens, there's value. The purple line is the key — it shows the REIT's cumulative alpha (or lack thereof) over simply holding treasuries.</p></Note>
        </>
      ) : <Empty>Insufficient data.</Empty>}
    </ViewCard>
  );
}
