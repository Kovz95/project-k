// Shared pieces for Macro → Yield Corr (native rebuild of the former standalone
// :8091 app). Palette, formatters, sector groups, tooltips and small cards are
// carried over from its UI so the views read the same. Data: /api/yc/* (server/yieldCorr.ts).

import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { guardText } from "@/lib/chartTheme";
import { currentTheme } from "@/lib/theme";

// ── API shapes ──
export type Num = number | null;
export interface YcDashboard {
  metadata: { startDate: string; endDate: string; dataPoints: number; lastUpdated: string; window: number; ticker: string };
  tickers: string[];
  timeSeries: { date: string; yield2y: Num; yield5y: Num; yield10y: Num; realYield10y: Num; breakeven10y: Num; reit: Num }[];
  correlationMatrix: { reit_vs_2y: number; reit_vs_5y: number; reit_vs_10y: number; yield2y_vs_5y: number; yield2y_vs_10y: number; yield5y_vs_10y: number };
  autocorrelationAdjusted: {
    pair: string; raw_correlation: number; raw_n: number; effective_n: number; adjusted_se: number;
    t_stat: number; p_value: number; ci_lower: number; ci_upper: number; significant: boolean;
  }[];
  rollingCorrelations: { date: string; reit_vs_2y: Num; reit_vs_5y: Num; reit_vs_10y: Num }[];
  adjustedRollingCorrelations: { date: string; adj_r_2y: Num; adj_r_5y: Num; adj_r_10y: Num; sig_upper: Num; sig_lower: Num }[];
  rollingCurveCorr: { date: string; corr_10y2y: Num; corr_5y2y: Num; corr_10y5y: Num; sig_upper: Num; sig_lower: Num }[];
  rollingBeta: { date: string; beta_2y: Num; beta_5y: Num; beta_10y: Num; r2_2y: Num; r2_5y: Num; r2_10y: Num }[];
  spreadSensitivity: { date: string; corr_vs_spread: Num; spread: Num }[];
  realRateSensitivity: { date: string; corr_vs_real: Num; corr_vs_breakeven: Num; realYield: Num; breakeven: Num }[];
  earningsYieldSpread: { date: string; reitCumReturn: number; treasuryCumReturn: number; spread: number; yield10y: Num }[];
  regimeCorrelations: {
    correlations: { regime: string; count: number; r_vs_2y: Num; r_vs_5y: Num; r_vs_10y: Num }[];
    timeSeries: { date: string; regime: string | null; yieldChange?: Num }[];
  };
}
export interface YcRankingRow {
  ticker: string; sector: string; n_obs: number; rank: number;
  corr_vs_2y: Num; corr_vs_5y: Num; corr_vs_10y: Num; corr_vs_spread: Num; r_vs_spread: Num;
  beta_vs_spread: Num; r2_spread: Num; annualized_vol: number; corr_spread_1y: Num; corr_spread_3y: Num; significant: boolean;
}
export interface YcSector { sector: string; tickers: string[]; r_vs_2y: Num; r_vs_5y: Num; r_vs_10y: Num; r_vs_spread: Num }
export interface YcFreshness {
  lastUpdated: string; latestDate: string; calendarDaysOld: number;
  overallStatus: "current" | "slightly_stale" | "stale"; totalTickers: number;
  summary: { current: number; slightlyStale: number; stale: number; missing: number };
  items: { ticker: string; lastDate: string | null; daysOld: number | null; status: string }[];
}

// ── Palette (from the original UI) ──
export const PE = {
  reit: "hsl(195, 70%, 50%)", yield2y: "hsl(25, 85%, 55%)", yield5y: "hsl(160, 50%, 40%)", yield10y: "hsl(45, 80%, 52%)",
  reit_2y: "hsl(195, 70%, 58%)", reit_5y: "hsl(25, 85%, 62%)", reit_10y: "hsl(160, 50%, 52%)",
  negative: "hsl(0, 72%, 55%)", positive: "hsl(160, 50%, 40%)", sigBand: "hsl(45, 80%, 52%)",
  rising: "hsl(0, 72%, 55%)", falling: "hsl(160, 60%, 45%)", flat: "hsl(220, 15%, 55%)",
  realYield: "hsl(270, 60%, 55%)", breakeven: "hsl(35, 85%, 55%)", spread: "hsl(280, 55%, 50%)", treasury: "hsl(45, 80%, 52%)",
};
export const GRID = "hsl(220, 12%, 20%)";
export const TICK = { fontSize: 11, fill: "hsl(215, 8%, 55%)" };
export const AXIS_LABEL = { fontSize: 10, fill: "hsl(215, 8%, 55%)" };

// ── Formatting ──
export const monthYear = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", year: "2-digit" });
export const fullDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
/** Keep every k-th point (plus the last) so charts stay ≤ ~max points. */
export function downsample<T>(rows: T[], max = 1000): T[] {
  if (rows.length <= max) return rows;
  const step = Math.max(1, Math.floor(rows.length / max));
  return rows.filter((_, i) => i % step === 0 || i === rows.length - 1);
}

// ── Sector groups for the ticker picker (the original UI's grouping) ──
export const SECTOR_GROUPS: Record<string, string[]> = {
  Apartments: ["CPT", "ESS", "IRT", "MAA", "UDR", "VMRK"], "Single-Family Rental": ["AMH", "INVH"],
  "Manufactured Housing": ["ELS", "SUI"], "Data Centers": ["DLR", "EQIX"],
  Healthcare: ["AHR", "DOC", "HR", "VTR", "WELL", "OHI", "SBRA", "MPT", "NHI", "CTRE"], "Life Science": ["ARE"],
  Hotels: ["APLE", "DRH", "HST", "PEB", "PK", "RHP"], Industrial: ["COLD", "EGP", "FR", "LINE", "LXP", "PLD", "REXR", "STAG", "TRNO"],
  Timber: ["RYN", "WY"], Gaming: ["GLPI", "VICI"], "Net Lease": ["ADC", "BNL", "EPRT", "EPR", "FCPT", "NNN", "NTST", "O", "WPC"],
  Office: ["BXP", "CDP", "CUZ", "DEI", "ESRT", "HIW", "KRC", "SLG"], Retail: ["AKR", "BRX", "FRT", "KIM", "KRG", "MAC", "PECO", "REG", "SKT", "SPG", "VNO"],
  "Self-Storage": ["CUBE", "EXR", "NSA", "PSA", "SMA"], Specialty: ["IRM", "LAMR", "OUT"], Towers: ["AMT", "CCI", "SBAC"],
  "Broad REIT ETF": ["VNQ"],
};
// Groups sent by the server (each name's sub-industry from the app's
// workbook classification); SECTOR_GROUPS is the fallback for older data.
let serverSectors: Record<string, string> | null = null;
export function setYcSectors(map: Record<string, string> | null | undefined): void {
  serverSectors = map && Object.keys(map).length ? map : null;
}
export function ycGroupNames(tickers: string[]): string[] {
  if (!serverSectors) return Object.keys(SECTOR_GROUPS);
  const names = [...new Set(tickers.map((t) => serverSectors![t] ?? "Other"))];
  return names.sort((a, b) => (a === "Index" ? 1 : b === "Index" ? -1 : a.localeCompare(b)));
}
export function sectorGroupOf(t: string): string {
  if (serverSectors) return serverSectors[t] ?? "Other";
  for (const [g, list] of Object.entries(SECTOR_GROUPS)) if (list.includes(t)) return g;
  return "Other";
}

// ── Heat colours ──
// Light theme (docs/light-mode-plan.md): pale cells of the same hues, getting
// stronger with |v|, dark text until the cell is dark enough for white.
const LIGHT_FG = "hsl(222, 25%, 15%)";
function lightCell(hue: number, strength: number): { bg: string; fg: string } {
  const l = Math.round(96 - strength * 46); // 96% (≈0) → 50% (|v| = 1)
  return { bg: `hsl(${hue}, ${Math.round(35 + strength * 40)}%, ${l}%)`, fg: l < 58 ? "hsl(0, 0%, 100%)" : LIGHT_FG };
}
export function matrixCell(v: number): { bg: string; fg: string } {
  if (currentTheme() === "light") {
    if (v === 1) return { bg: "hsl(220, 14%, 90%)", fg: LIGHT_FG };
    return lightCell(v > 0 ? 160 : 0, Math.abs(v));
  }
  if (v === 1) return { bg: "hsl(220, 12%, 20%)", fg: "hsl(0, 0%, 95%)" };
  const a = Math.abs(v);
  const bg = v > 0 ? `hsl(160, ${Math.round(a * 70)}%, ${Math.round(50 - a * 20)}%)` : `hsl(0, ${Math.round(a * 70)}%, ${Math.round(50 - a * 15)}%)`;
  return { bg, fg: a > 0.5 ? "hsl(0, 0%, 95%)" : "hsl(0, 0%, 85%)" };
}
export function sectorCell(v: Num): { bg: string; fg: string } {
  if (currentTheme() === "light") {
    if (v == null) return { bg: "hsl(220, 14%, 94%)", fg: "hsl(220, 9%, 40%)" };
    return lightCell(v > 0 ? 160 : 0, Math.min(Math.abs(v) * 1.5, 1));
  }
  if (v == null) return { bg: "hsl(220, 12%, 18%)", fg: "hsl(215, 8%, 45%)" };
  const r = Math.min(Math.abs(v) * 1.5, 1);
  const fg = r > 0.3 ? "hsl(0,0%,95%)" : "hsl(0,0%,85%)";
  return v > 0
    ? { bg: `hsl(160, ${Math.round(r * 60)}%, ${Math.round(45 - r * 18)}%)`, fg }
    : { bg: `hsl(0, ${Math.round(r * 65)}%, ${Math.round(48 - r * 15)}%)`, fg };
}

// ── Layout pieces ──
export function KpiCard({ label, value, detail, color }: { label: string; value: string; detail?: string; color?: string }) {
  return (
    <Card className="border border-border/60">
      <CardContent className="pt-4 pb-3 px-4">
        <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{label}</p>
        <p className="text-xl font-semibold tabular-nums" style={color ? { color: guardText(color) } : undefined}>{value}</p>
        {detail && <p className="text-xs text-muted-foreground mt-0.5">{detail}</p>}
      </CardContent>
    </Card>
  );
}
export function ViewCard({ title, subtitle, right, children, bodyClass }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; bodyClass?: string }) {
  return (
    <Card className="border border-border/60">
      <CardHeader className="pb-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-medium">{title}</CardTitle>
            {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
          </div>
          {right}
        </div>
      </CardHeader>
      <CardContent className={bodyClass}>{children}</CardContent>
    </Card>
  );
}
export function Note({ children }: { children: ReactNode }) {
  return <div className="mt-3 p-3 bg-muted/30 rounded-md text-xs text-muted-foreground space-y-1">{children}</div>;
}
export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground py-8 text-center">{children}</p>
);

// ── Tooltips ──
type TipProps = { active?: boolean; payload?: any[]; label?: string };
const TipShell = ({ label, children }: { label?: string; children: ReactNode }) => (
  <div className="bg-card border border-border/50 rounded-md p-3 shadow-md text-sm max-w-xs">
    <p className="text-muted-foreground text-xs mb-1">{label ? fullDate(label) : ""}</p>
    {children}
  </div>
);
const TipRow = ({ color, name, value }: { color: string; name: string; value: string }) => (
  <div className="flex items-center gap-2">
    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
    <span className="text-xs text-muted-foreground">{name}:</span>
    <span className="font-medium tabular-nums">{value}</span>
  </div>
);
const isBand = (p: any) => p.dataKey === "sig_upper" || p.dataKey === "sig_lower";
const num4 = (v: any) => (typeof v === "number" ? v.toFixed(4) : "—");

/** Generic: every series to 4dp, significance-band series hidden. */
export function ValueTip({ active, payload, label }: TipProps) {
  if (!active || !payload?.length) return null;
  return <TipShell label={label}>{payload.filter((p) => !isBand(p)).map((p) => <TipRow key={p.dataKey} color={p.color} name={p.name} value={num4(p.value)} />)}</TipShell>;
}
/** With the ±significance threshold appended. */
export function BandTip({ active, payload, label }: TipProps) {
  if (!active || !payload?.length) return null;
  const band = payload.find((p) => p.dataKey === "sig_upper")?.value;
  return (
    <TipShell label={label}>
      {payload.filter((p) => !isBand(p)).map((p) => <TipRow key={p.dataKey} color={p.color} name={p.name} value={num4(p.value)} />)}
      {typeof band === "number" && <div className="text-[10px] text-muted-foreground mt-1 pt-1 border-t border-border/30">95% band: ±{band.toFixed(4)}</div>}
    </TipShell>
  );
}
/** REIT % change (1dp) alongside another unit (2dp) — Price / Curve overlays. */
export function OverlayTip({ active, payload, label, unit }: TipProps & { unit: string }) {
  if (!active || !payload?.length) return null;
  return (
    <TipShell label={label}>
      {payload.map((p) => (
        <TipRow key={p.dataKey} color={p.color} name={p.name}
          value={p.dataKey === "reit_norm" ? `${p.value?.toFixed(1)}%` : `${p.value?.toFixed(2)}${unit}`} />
      ))}
    </TipShell>
  );
}
