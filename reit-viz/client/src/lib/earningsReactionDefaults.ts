// Event Lab › Earnings reaction's choices and settings, and its Screen view's nightly "Alert me", moved as they stood
// out of lib/earningsReaction (the horizons, surprise bases and run-up windows, which it re-exports) and
// pages/eventlab/EarningsFamily.tsx (the settings, their defaults, a pair set's subjects and the alert), so the connector
// (server/mcp/pageScreens.ts) reads them on the server's own thread. Pure: no imports but the pair splitter.
import { splitPairKey } from "@/lib/wallPairs";

export const EARNINGS_HORIZONS = [1, 3, 5, 7, 10, 14, 20, 30, 60] as const;

// ── Surprise ─────────────────────────────────────────────────────────────────
// The Bloomberg / FactSet workbooks carry CONSENSUS (FY1 / FY2 for many
// metrics) but no reported quarterly actuals, so the workbook-based surprise
// is the Street's revision across the print: the FY1 consensus for the chosen
// metric `bars` trading days after the reaction bar vs. the bar before it,
// chain-linked across the fiscal-year roll (a Q4 print rolls FY1 to the next
// year the same day — the comparison is always the same fiscal year, so the
// FY1→FY2 growth spread never reads as a "raise"). "fmp" keeps FMP's GAAP EPS
// actual-vs-estimate beat as the basis. "reported" (plan Phase D / P3) is the
// TRUE surprise from the uploaded fundamentals: the quarter's reported value
// (the metric's concept, resolved per company through the concept map) vs
// the Street the bar before the print — the next-quarter consensus when the
// workbook carries one (EPS / Sales / EBITDA), else, on the Q4 print, the
// reported FISCAL YEAR vs the FY consensus the bar before, else the same
// quarter a year earlier (a YoY stand-in; `surpriseKind` says which).
export type SurpriseBasis = "revision" | "fmp" | "reported";
export type ReportedSurpriseKind = "nq" | "fy" | "yoy";
export const REPORTED_SURPRISE_KIND_LABEL: Record<ReportedSurpriseKind, string> = {
  nq: "vs next-quarter consensus", fy: "FY actual vs FY consensus", yoy: "vs same quarter last year",
};
export const SURPRISE_BARS = [1, 3, 5, 10] as const;
export interface SurpriseMetricDef {
  key: string; label: string; fy1: string; fy2: string;
  /** reported basis: the concept of the uploaded fundamentals ("auto" = FFO/share when mapped, else EPS) */
  concept?: string;
  /** reported basis: the workbook's next-quarter consensus series, when one exists */
  nq?: string;
  /** reported basis: the workbook's FY0 series (the just-ended year after the roll) */
  fy0?: string;
}
/** Every consensus pair the workbooks carry (a name without the series → null surprise). */
export const SURPRISE_METRICS: SurpriseMetricDef[] = [
  { key: "auto", label: "Company default (FFO for REITs, else EPS)", fy1: "EPS FY1 (Default)", fy2: "EPS (Default)", concept: "auto" },
  { key: "FFO", label: "FFO / share", fy1: "FFO FY1", fy2: "FFO FY2", concept: "ffo_ps", fy0: "FFO FY0" },
  { key: "AFFO", label: "AFFO / share", fy1: "AFFO FY1", fy2: "AFFO FY2", concept: "affo_ps", fy0: "AFFO FY0" },
  { key: "EPS", label: "EPS", fy1: "EPS FY1", fy2: "EPS FY2", concept: "eps", nq: "EPS (consensus NQ)", fy0: "EPS FY0" },
  { key: "EPRA", label: "EPRA EPS", fy1: "EPRA Earnings per share (consensus FY1)", fy2: "EPRA Earnings per share (consensus FY2)" },
  { key: "Sales", label: "Revenue", fy1: "Sales FY1", fy2: "Sales FY2", concept: "revenue", nq: "Sales (consensus NQ)", fy0: "Sales (FY0)" },
  { key: "EBITDA", label: "EBITDA", fy1: "EBITDA FY1", fy2: "EBITDA FY2", concept: "ebitda", nq: "EBITDA (consensus NQ)", fy0: "EBITDA (FY0)" },
  { key: "OpInc", label: "Operating income", fy1: "Operating Income (consensus FY1)", fy2: "Operating Income (consensus FY2)" },
  { key: "FCF", label: "Free cash flow", fy1: "Free cash flow (consensus FY1)", fy2: "Free cash flow (consensus FY2)" },
  { key: "DPS", label: "Dividend / share", fy1: "Dividend per share (consensus FY1)", fy2: "Dividend per share (consensus FY2)", concept: "dps" },
  { key: "NAV", label: "NAV / share", fy1: "NAV per share (consensus FY1)", fy2: "NAV per share (consensus FY2)" },
  { key: "BV", label: "Book value", fy1: "Book value (consensus FY1)", fy2: "Book value (consensus FY2)" },
];
/** The metrics the reported basis can read (those with a fundamentals concept). */
export const REPORTED_SURPRISE_METRICS = SURPRISE_METRICS.filter((m) => !!m.concept);
export interface SurpriseConfig { basis: SurpriseBasis; metric: string; bars: number }
export const DEFAULT_SURPRISE: SurpriseConfig = { basis: "revision", metric: "FFO", bars: 3 };
export const surpriseMetricDef = (key: string): SurpriseMetricDef | undefined => SURPRISE_METRICS.find((m) => m.key === key);
/** Cache / spec key of a surprise config. */
export const surpriseKey = (c?: SurpriseConfig | null): string => {
  const s = { ...DEFAULT_SURPRISE, ...(c ?? {}) };
  return s.basis === "fmp" ? "fmp" : s.basis === "reported" ? `rep|${s.metric}` : `rev|${s.metric}|${s.bars}`;
};
/** Short label for table headers / alert text. */
export function surpriseLabel(c?: SurpriseConfig | null): string {
  const s = { ...DEFAULT_SURPRISE, ...(c ?? {}) };
  if (s.basis === "fmp") return "EPS beat (FMP)";
  const d = surpriseMetricDef(s.metric);
  const name = d ? (d.key === "auto" ? "Default" : d.label) : s.metric;
  if (s.basis === "reported") return `Reported ${name} vs Street`;
  return `${name} FY1 revision +${s.bars}d`;
}
export const RUNUP_WINDOWS = [5, 10, 20] as const;
export type RunUpBars = (typeof RUNUP_WINDOWS)[number];

// ── The page's settings (pages/eventlab/EarningsFamily.tsx) ──
export type Pool = "off" | "subsector" | "sector" | "scope";
export type Surprise = "any" | "beat" | "miss";

/** The primary-horizon menu, in trading days. */
export const HORIZON_CHOICES = [5, 7, 10, 14, 20, 30, 60];
/** The look-back menu, in years (0 = all). */
export const YEARS_CHOICES = [0, 3, 5, 10] as const;
export const POOLS: readonly Pool[] = ["off", "subsector", "sector", "scope"];
export const SURPRISES: readonly Surprise[] = ["any", "beat", "miss"];
export const SURPRISE_BASES: readonly SurpriseBasis[] = ["revision", "reported", "fmp"];
/** The fields' floors, as their inputs clamp them. */
export const EARNINGS_MINS = { band: 0.5, minN: 3, lastDays: 1, surpriseMin: 0 } as const;

export interface EarningsSettings {
  band: number;
  years: number;
  primaryH: number;
  minN: number;
  runUpOn: boolean; runUpBars: RunUpBars; runUpLo: number; runUpHi: number;
  driftOn: boolean; driftBars: number; driftLo: number; driftHi: number;
  surprise: Surprise;
  /** Surprise basis: Street FY1 revision on the workbook consensus (metric + bars) or FMP's GAAP EPS beat. */
  surpriseBasis: SurpriseBasis; surpriseMetric: string; surpriseBars: number;
  /** With a surprise sign: only prints with |surprise| ≥ this many %. */
  surpriseMin: number;
  pool: Pool;
  lastDays: number;
  upcoming: boolean;
  asOf: string;
  /** Pair screen: rows on leg A's prints, or on either leg's (reporter always on top). */
  pairPrints: "a" | "either";
}
export const EARNINGS_DEFAULTS: EarningsSettings = {
  band: 2, years: 0, primaryH: 14, minN: 10,
  runUpOn: false, runUpBars: 10, runUpLo: 3, runUpHi: 100,
  driftOn: false, driftBars: 5, driftLo: -100, driftHi: -2,
  surprise: "any", surpriseBasis: DEFAULT_SURPRISE.basis, surpriseMetric: DEFAULT_SURPRISE.metric, surpriseBars: DEFAULT_SURPRISE.bars, surpriseMin: 0,
  pool: "off", lastDays: 5, upcoming: false, asOf: "", pairPrints: "a",
};
export const surpriseCfgOf = (s: EarningsSettings): SurpriseConfig => ({ basis: s.surpriseBasis, metric: s.surpriseMetric, bars: s.surpriseBars });
/** The surprise basis picked: the reported basis reads only the metrics with a fundamentals concept ("auto" otherwise). */
export const withSurpriseBasis = (s: EarningsSettings, b: SurpriseBasis): EarningsSettings => ({ ...s, surpriseBasis: b, surpriseMetric: b === "reported" && !REPORTED_SURPRISE_METRICS.some((m) => m.key === s.surpriseMetric) ? "auto" : s.surpriseMetric });

/** A screen row's subject: a name, or a pair's ratio with its legs. */
export interface EarningsSubject { ticker: string; legA?: string; legB?: string; name?: string; subsector?: string; sector?: string }
/** A pair set's subjects: each pair's ratio, and with "either" its reverse too (the reporter on top). */
export function pairSubjects(pairs: readonly string[], legs: readonly string[], pairPrints: EarningsSettings["pairPrints"]): EarningsSubject[] {
  const legSet = new Set(legs);
  const out: Array<EarningsSubject & { name: string; subsector: string }> = [];
  for (const p of pairs) {
    const ab = splitPairKey(p, legSet);
    if (!ab) continue;
    out.push({ ticker: p, legA: ab[0], legB: ab[1], name: "Pair ratio", subsector: "Pair" });
    if (pairPrints === "either") out.push({ ticker: `${ab[1]}/${ab[0]}`, legA: ab[1], legB: ab[0], name: "Pair ratio", subsector: "Pair" });
  }
  return out;
}

/** The Screen view's "Alert me" name. */
export const earningsReactionScreenName = (n: number, pairMode: boolean, primaryH: number): string => `Earnings reaction · ${n} ${pairMode ? "pairs" : "names"} · ${primaryH}d`;

/** The Screen view's "Alert me": the subjects in scope and the settings; price only for single names. */
export function earningsReactionScreenSpec(subjects: readonly EarningsSubject[], pairMode: boolean, settings: EarningsSettings, measureIsPrice: boolean): { error: string } | { spec: Record<string, unknown> & { tickers: string[] }; summary: string } {
  const sCfg = surpriseCfgOf(settings);
  const sLabel = surpriseLabel(sCfg);
  if (!subjects.length) return { error: "Nothing in scope — pick a universe or basket first." };
  if (settings.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
  if (!pairMode && !measureIsPrice) return { error: "The nightly alert posts Follow / Fade verdicts, which are price-only — set Measure back to Price to create it." };
  return {
    spec: { tickers: subjects.map((t) => t.ticker), pairs: pairMode, groups: Object.fromEntries(subjects.map((t) => [t.ticker, String((t as any).subsector ?? (t as any).sector ?? "")])), band: settings.band, years: settings.years, primaryH: settings.primaryH, minN: settings.minN, pool: pairMode ? "off" : settings.pool, lastDays: settings.lastDays, surprise: settings.surprise, surpriseMin: settings.surpriseMin, surpriseCfg: sCfg, runUp: settings.runUpOn ? { bars: settings.runUpBars, lo: settings.runUpLo, hi: settings.runUpHi } : null },
    summary: `Every night: for the ${subjects.length} ${pairMode ? "pairs whose top leg" : "names that"} reported in the last ${settings.lastDays} trading days, match past prints within ±${settings.band} pp of the reaction${settings.surprise !== "any" ? ` with a ${settings.surprise === "beat" ? "positive" : "negative"} ${sLabel}${settings.surpriseMin > 0 ? ` of ≥ ${settings.surpriseMin}%` : ""}` : ""} and post the ones whose ${settings.primaryH}-day history says Follow or Fade (n ≥ ${settings.minN}).`,
  };
}

/** The menus' words. */
export const POOL_LABEL: Record<Pool, string> = { off: "Off", subsector: "Sub-sector", sector: "Sector", scope: "Whole scope" };
export const SURPRISE_BASIS_LABEL: Record<SurpriseBasis, string> = { revision: "Street revision (workbook consensus)", reported: "Reported actual vs Street (uploaded fundamentals)", fmp: "EPS beat (FMP GAAP)" };
export const surpriseSignLabel = (s: Surprise, basis: SurpriseBasis): string => (s === "any" ? "Any sign" : s === "beat" ? (basis === "revision" ? "Raised" : "Beat") : basis === "revision" ? "Cut" : "Miss");
