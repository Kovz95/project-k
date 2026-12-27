// The Valuation Screener's Attribution tab (components/valuation/AttributionScreenerTab.tsx): its states, fields,
// measures and presets (moved from lib/attributionBacktest and lib/attributionScreen as they stood; each re-exports
// its own), the tab's opening values and menus, and what its "Alert me" saves. The tab's state starts here, and a
// screen made off the page (the connector's `research_screen`) builds the same spec. Types and another defaults
// module only are imported.
import type { AlertUniverse } from "@shared/alerts";
import type { BasisMode, BasisPeriod } from "@/lib/attributionDefaults";
import type { FwdStats, StudyParams } from "@/lib/attributionScreen";

export type AttrState =
  | "rev-rally" | "rerate-rally" | "compression"
  | "derate-selloff" | "rev-selloff" | "mixed";

export const ATTR_STATES: AttrState[] = [
  "rev-rally", "compression", "rerate-rally", "derate-selloff", "rev-selloff", "mixed",
];

export const ATTR_STATE_LABELS: Record<AttrState, { label: string; thesis: string }> = {
  "rev-rally":      { label: "Revision-led rally",   thesis: "revisions ↑ dominant — momentum thesis (long)" },
  "compression":    { label: "Compression",          thesis: "multiple ↓ against revisions ↑ — cheapening thesis (long)" },
  "rerate-rally":   { label: "Pure re-rate rally",   thesis: "multiple ↑ dominant, estimates flat — fade thesis (short)" },
  "derate-selloff": { label: "De-rate selloff",      thesis: "multiple ↓ dominant — no prior; data decides" },
  "rev-selloff":    { label: "Revision-led selloff", thesis: "revisions ↓ dominant — momentum thesis (short)" },
  "mixed":          { label: "Mixed",                thesis: "no dominant driver" },
};

// ── Public types ─────────────────────────────────────────────────────────────

export type AttrField =
  | "tot" | "mult" | "est" | "multShare"
  | "multPct" | "estPct" | "levelPct"
  | "multVsPeers" | "estVsPeers";

// `label` = the short name in the condition builder / rule text; `header` = the
// Screen table header (docs/plain-english-headers-plan.md C3), which also feeds the
// column-filter label; `help` = the hover definition. Conditions persist by `key`.
export const ATTR_FIELDS: { key: AttrField; label: string; header: string; unit: "%" | "pctile" | "share"; help: string }[] = [
  { key: "tot", label: "Price move", header: "Price move (log %)", unit: "%", help: "Price change over the window, in log % (ln of last ÷ start close × 100). Equals Re-rating + Revisions exactly." },
  { key: "mult", label: "Re-rating", header: "Re-rating (log %)", unit: "%", help: "Change in the valuation multiple over the window, in log %. Positive = the multiple expanded." },
  { key: "est", label: "Revisions", header: "Revisions (log %)", unit: "%", help: "Change in the consensus estimate over the window, in log %. Positive = estimates raised." },
  { key: "multShare", label: "% from re-rating", header: "% from re-rating", unit: "share", help: "Share of the move that came from the multiple: |Re-rating| ÷ (|Re-rating| + |Revisions|), 0–100. 100 = all from the multiple." },
  { key: "multPct", label: "Re-rating vs own 5Y", header: "Re-rating vs own 5Y (0–100)", unit: "pctile", help: "This window's re-rating ranked against the name's own trailing 5 years (0 = its biggest de-rating, 100 = its biggest re-rating)." },
  { key: "estPct", label: "Revisions vs own 5Y", header: "Revisions vs own 5Y (0–100)", unit: "pctile", help: "This window's estimate revision ranked against the name's own trailing 5 years (0 = its biggest cut, 100 = its biggest raise)." },
  { key: "levelPct", label: "Multiple richness", header: "Multiple richness (0–100)", unit: "pctile", help: "Where the multiple itself sits in its own trailing 5 years (0 = cheapest, 100 = most expensive)." },
  { key: "multVsPeers", label: "Re-rating vs peers", header: "Re-rating vs peers (pp)", unit: "%", help: "Re-rating minus the median re-rating of the other names in its group on the same date, in log-% points." },
  { key: "estVsPeers", label: "Revisions vs peers", header: "Revisions vs peers (pp)", unit: "%", help: "Estimate revision minus the median revision of the other names in its group on the same date, in log-% points." },
];
export type AttrMeasure = "abs" | "peers" | "scope" | "drift";
export const ATTR_MEASURES: { key: AttrMeasure; label: string; help: string }[] = [
  { key: "peers", label: "vs Peers", help: "Forward return minus an equal-weight index of the other names in the same group" },
  { key: "scope", label: "vs Scope", help: "Forward return minus an equal-weight index of every other name in the scope" },
  { key: "drift", label: "vs own drift", help: "Forward return minus the name's own average return over the same number of days (full history)" },
  { key: "abs", label: "Absolute", help: "Raw forward price return" },
];

export interface AttrClause { field: AttrField; op: "gte" | "lte"; value: number }
export interface AttrCondition { clauses: AttrClause[]; states: AttrState[] }

// ── Presets (shared by the Screen quick-screens and the Study builder) ───────

export interface AttrPreset { key: string; label: string; blurb: string; cond: AttrCondition }

export const ATTR_PRESETS: AttrPreset[] = [
  { key: "compression", label: "Compression",
    blurb: "Estimates up, multiple down by more: the stock cheapened while fundamentals improved (long setup)",
    cond: { states: ["compression"], clauses: [{ field: "est", op: "gte", value: 1 }] } },
  { key: "hollow", label: "Hollow rally",
    blurb: "Up 5%+ with 80%+ of it from the multiple and estimates flat or down: price ran ahead of fundamentals (fade setup)",
    cond: { states: [], clauses: [{ field: "tot", op: "gte", value: 5 }, { field: "multShare", op: "gte", value: 80 }, { field: "est", op: "lte", value: 0.5 }] } },
  { key: "revmom", label: "Revision momentum",
    blurb: "Estimates up 2%+ and at least 2 points more than peers: analysts are chasing the name upward",
    cond: { states: [], clauses: [{ field: "est", op: "gte", value: 2 }, { field: "estVsPeers", op: "gte", value: 2 }] } },
  { key: "revsell", label: "Revision-led selloff",
    blurb: "Price down mostly because estimates were cut 2%+ (momentum short)",
    cond: { states: ["rev-selloff"], clauses: [{ field: "est", op: "lte", value: -2 }] } },
  { key: "xderate", label: "Extreme de-rating",
    blurb: "Worst 5% re-rating in its own 5-year history while estimates held up (mean-reversion long)",
    cond: { states: [], clauses: [{ field: "multPct", op: "lte", value: 5 }, { field: "est", op: "gte", value: -1 }] } },
  { key: "xrerate", label: "Extreme re-rating",
    blurb: "Top 5% re-rating in its own 5-year history without estimate support (mean-reversion short)",
    cond: { states: [], clauses: [{ field: "multPct", op: "gte", value: 95 }, { field: "est", op: "lte", value: 1 }] } },
  { key: "peerlag", label: "Lagging peers",
    blurb: "Estimates kept pace with peers but the multiple lagged them by 5+ points (pair / catch-up candidate)",
    cond: { states: [], clauses: [{ field: "estVsPeers", op: "gte", value: 0 }, { field: "multVsPeers", op: "lte", value: -5 }] } },
  { key: "cheapimp", label: "Cheap + improving",
    blurb: "Multiple in the cheapest 20% of its 5-year range while estimates are rising",
    cond: { states: [], clauses: [{ field: "levelPct", op: "lte", value: 20 }, { field: "est", op: "gte", value: 1 }] } },
];

// ── The tab ──────────────────────────────────────────────────────────────────

/** The window a move is split over, and the horizon a state is judged at, in trading days. */
export const ATTR_SCREEN_WINDOWS = [
  { days: 21, label: "1M" }, { days: 63, label: "3M" }, { days: 126, label: "6M" }, { days: 252, label: "1Y" },
];
export const ATTR_SCREEN_HORIZONS = [
  { days: 21, label: "1M" }, { days: 63, label: "3M" }, { days: 126, label: "6M" }, { days: 252, label: "1Y" },
];
/** How far back a name's own history is read. */
export const ATTR_SCREEN_LOOKBACKS = [
  { key: "5y", label: "5Y", years: 5 }, { key: "10y", label: "10Y", years: 10 }, { key: "all", label: "All", years: null as number | null },
];

export const ATTR_SCREEN_DEFAULTS = {
  basisMode: "auto" as BasisMode, basisPeriod: "FY2" as BasisPeriod, windowDays: 63, threshold: 0.6, horizon: 63, measure: "peers" as AttrMeasure,
  lookback: "all", groupField: "subindustry", cond: ATTR_PRESETS[0].cond, condLabel: ATTR_PRESETS[0].label,
};
/** The first day of a look-back's history ("" = every bar), counted back from today. Moved from the tab as it stood. */
export function attrLookbackStart(key: string): string {
  const lb = ATTR_SCREEN_LOOKBACKS.find((l) => l.key === key);
  if (!lb || lb.years == null) return "";
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - lb.years);
  return d.toISOString().slice(0, 10);
}

// ── The Study tab ("Study this setup") ───────────────────────────────────────

/** The Study tab's opening values: bars before a name can trigger again, and only the day a condition turns true. */
export const ATTR_STUDY_DEFAULTS = { cooldown: 21, edgeOnly: true };
/** The most events a study returns in its event list (the newest). */
export const ATTR_STUDY_MAX_EVENTS = 3000;
/** The horizons a study reads: 1M, 3M and 6M, and the tab's own horizon. */
export const attrStudyHorizons = (horizon: number): number[] => [...new Set([21, 63, 126, horizon])].sort((a, b) => a - b);
/** What the tab's "Run study" asks its engine (lib/attributionScreen computeStudy). */
export function attrStudyParams(a: { windowDays: number; threshold: number; cond: AttrCondition; horizons: number[]; cooldown: number; edgeOnly: boolean; startDate: string }): StudyParams {
  return {
    window: a.windowDays, shareThreshold: a.threshold, cond: a.cond, horizons: a.horizons,
    cooldown: a.cooldown, edgeOnly: a.edgeOnly, startDate: a.startDate, maxEvents: ATTR_STUDY_MAX_EVENTS,
  };
}
/** The study's headline verdict, from the events' statistics at one horizon and the all-days baseline's. Moved from
 *  the tab as it stood. */
export function attrStudyVerdict(s: FwdStats | null, base: FwdStats | null): { label: string; cls: string; help: string } {
  if (!s || s.n < 20) return { label: "Too few events", cls: "text-muted-foreground border-border", help: "Fewer than 20 events at this horizon" };
  const t = s.tClust;
  const edge = s.mean - (base?.mean ?? 0);
  if (t != null && Math.abs(t) >= 2) {
    return edge > 0
      ? { label: "Bullish edge", cls: "text-emerald-300 border-emerald-500/50 bg-emerald-500/10", help: "Event mean beats the baseline with a month-clustered |t| ≥ 2" }
      : { label: "Bearish edge", cls: "text-rose-300 border-rose-500/50 bg-rose-500/10", help: "Event mean trails the baseline with a month-clustered |t| ≥ 2" };
  }
  if (t != null && Math.abs(t) >= 1.5) {
    return { label: edge > 0 ? "Weak bullish" : "Weak bearish", cls: "text-amber-300 border-amber-500/50 bg-amber-500/10", help: "Month-clustered |t| between 1.5 and 2: suggestive, not reliable" };
  }
  return { label: "No reliable edge", cls: "text-muted-foreground border-border bg-muted/20", help: "Month-clustered |t| < 1.5 vs the baseline" };
}

/** A hit is a name that entered a state within this many bars. */
export const ATTR_SCREEN_ENTER_DAYS = 5;

/** The screen's name on a saved alert, after "Attribution · ". */
export const attrScreenLabel = (condLabel: string) => condLabel || "state entries";

/** What the tab's "Alert me" saves (server/alerts/adapters.ts attributionScreener reads it). `universe`: a plain
 *  basket scope follows the basket; anything else keeps today's names. */
export function attrScreenSpec(a: {
  targets: string[]; universe: AlertUniverse; groupField: string; basisMode: BasisMode; basisPeriod: BasisPeriod; windowDays: number; threshold: number; horizon: number;
  measure: AttrMeasure; lookback: string; cond: AttrCondition;
}) {
  return {
    targets: a.targets, universe: a.universe,
    groupField: a.groupField, basisMode: a.basisMode, basisPeriod: a.basisPeriod, windowDays: a.windowDays, threshold: a.threshold, horizon: a.horizon, measure: a.measure,
    lookbackYears: ATTR_SCREEN_LOOKBACKS.find((l) => l.key === a.lookback)?.years ?? null,
    cond: a.cond, enterDays: ATTR_SCREEN_ENTER_DAYS,
  };
}
/** The line under "Alert me". */
export const attrScreenSummary = (names: number, cond: AttrCondition) =>
  `Every night: screen these ${names} names and report the ones that ENTERED ${cond.states.length ? cond.states.map((s) => ATTR_STATE_LABELS[s]?.label ?? s).join(" / ") : "any state"}${cond.clauses.length ? " (matching the condition's clauses)" : ""} in the last 5 days.`;
