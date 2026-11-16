// Performance › Regimes column catalog (docs/plain-english-headers-plan.md §D7).
// ONE source for the header text, hover definition and column-filter label of the
// Regimes main grid (during / after / cross), the Rank table and the corner cells.
// The per-state section row above the grid names the state and the basis, so the
// leaf headers stay short. Sort / filter keys (`c<k><stat>`, spread, luck, rank*)
// and CSV headers are unchanged; only display text comes from here.
import type { Hint } from "@/lib/hints/types";
import { G } from "@/lib/columns/glossary";

export interface RegimeColCtx {
  /** "after" = forward returns from each new spell's start; else while in the state. */
  after: boolean;
  /** Horizon label without the "+", e.g. "1M" (after mode). */
  h: string;
  /** vs-subindustry basis. */
  rel: boolean;
  /** Outcome metric (docs/metric-expansion-plan.md M2); omitted = price (the old text). */
  metric?: string;
  /** Its change unit: "%" (price / % change), "bp" / "pp" (level change of a percent metric), "" (own units). */
  unit?: "%" | "bp" | "pp" | "";
}

const isM = (c: RegimeColCtx) => !!c.metric;
/** Level outcome: changes are summed in the metric's unit (not compounded %). */
const isLvl = (c: RegimeColCtx) => isM(c) && (c.unit ?? "%") !== "%";
const uOf = (c: RegimeColCtx) => (isM(c) ? c.unit ?? "%" : "%");
/** "Avg month in state %" on price; "(bp)" / "(chg)" on a level metric. */
const withU = (base: string, c: RegimeColCtx) => { const u = uOf(c); return u === "%" ? `${base} %` : `${base} (${u || "chg"})`; };
/** Difference unit: pp for % changes, else the level unit. */
const diffU = (c: RegimeColCtx) => { const u = uOf(c); return u === "%" ? "pp" : u || "chg"; };
const ret = (c: RegimeColCtx) => (isM(c) ? `change in ${c.metric}` : "return");

const basisNote = (rel: boolean, c?: RegimeColCtx) => rel
  ? (c && isM(c) ? `vs Subind basis: the name's ${ret(c)} minus the self-excluded subindustry peer mean on the same days.` : "vs Subind basis: the name's return minus the self-excluded subindustry peer mean on the same days.")
  : (c && isM(c) ? `Absolute basis: the name's own ${ret(c)}${isLvl(c) ? " (level changes added up, not compounded)" : ""}.` : "Absolute basis: the name's own return.");

/** Stat keys: during = Ann / Avg / Med / Win / Ep; after = Avg / Med / Win / N / Edge. */
export function regimeStatHeader(s: string, c: RegimeColCtx): string {
  const { after, h } = c;
  if (after) {
    switch (s) {
      case "Avg": return withU(`Avg ${h} after start`, c);
      case "Med": return withU(`Median ${h} after start`, c);
      case "Win": return `% starts up after ${h}`;
      case "N": return "Starts";
      case "Edge": return `${G.vsBaseline("any day", h)} (${diffU(c)})`;
    }
  } else {
    switch (s) {
      case "Ann": return isLvl(c) ? `Per year (${uOf(c) || "chg"})` : "Annualised %";
      case "Avg": return withU("Avg month in state", c);
      case "Med": return withU("Median month in state", c);
      case "Win": return "% months up";
      case "Ep": return "Spells";
    }
  }
  return s;
}

export function regimeStatHint(s: string, ctx: RegimeColCtx): Hint {
  const { after, h, rel } = ctx;
  const note = s === "Ep" || s === "N" ? undefined : basisNote(rel, ctx);
  if (isM(ctx)) {
    const r = ret(ctx);
    if (after) {
      switch (s) {
        case "Avg": return { does: `Average ${r} over the ${h} after each start of this state (from the first value of the new spell).`, read: "Starts close together overlap, so read Starts before the average.", note };
        case "Med": return { does: `Median ${r} over the ${h} after a start of this state.`, read: "The typical start, not dragged around by one big one.", note };
        case "Win": return { does: `Share of this state's starts after which ${ctx.metric} rose over the next ${h}${rel ? " (vs the subindustry)" : ""}.`, read: "Counts starts, not 21-day blocks.", note };
        case "N": break;
        case "Edge": return { does: `Average ${h} ${r} after a start minus the average ${h} ${r} from ANY day (same horizon, same basis).`, read: `Positive = ${ctx.metric} rose more after starts of this state than from a random day. In ${diffU(ctx) === "pp" ? "percentage points" : diffU(ctx)}.`, note };
      }
    } else {
      switch (s) {
        case "Ann": return isLvl(ctx)
          ? { does: `Average daily ${r} on days that started in this state, × 252: how far ${ctx.metric} moves in a year spent in this state.`, read: "Level changes are added up (a yield or spread), not compounded.", note }
          : { does: `Annualised ${r} on days that started in this state${rel ? " (mean daily excess over the subindustry × 252)" : ""}.`, note };
        case "Avg": return { does: `Mean ${r} over 21-trading-day blocks (≈ a month) inside this state's spells.`, note };
        case "Med": return { does: `Median ${r} over 21-trading-day blocks inside this state's spells.`, read: "The typical month, not dragged around by one big one.", note };
        case "Win": return { does: `Share of those 21-trading-day blocks in which ${ctx.metric} rose${rel ? " more than its subindustry peers" : ""}.`, note };
        case "Ep": break;
      }
    }
  }
  if (after) {
    switch (s) {
      case "Avg": return { does: `Average return over the ${h} after each start of this state (from the first close of the new spell).`, read: "Starts close together overlap, so read Starts before the average.", note };
      case "Med": return { does: `Median return over the ${h} after a start of this state.`, read: "The typical start, not dragged around by one big one.", note };
      case "Win": return { does: `Share of this state's starts followed by a positive ${h} return${rel ? " (vs the subindustry)" : ""}.`, read: "Counts starts, not 21-day blocks.", note };
      case "N": return { does: `Starts of this state whose full ${h} horizon is inside the data (later starts are still running).`, read: "Small samples are noisy; faded cells have too few." };
      case "Edge": return { does: `Average ${h} return after a start minus the average ${h} return from ANY day (same horizon, same basis).`, read: "Positive = starts of this state were better than a random entry day. In percentage points.", note };
    }
  } else {
    switch (s) {
      case "Ann": return { does: `Annualised return on days that started in this state${rel ? " (mean daily excess over the subindustry × 252)" : ""}.`, note };
      case "Avg": return { does: "Mean return of 21-trading-day blocks (≈ a month) inside this state's spells.", note };
      case "Med": return { does: "Median return of 21-trading-day blocks inside this state's spells.", read: "The typical month, not dragged around by one big one.", note };
      case "Win": return { does: `Share of those 21-trading-day blocks that were positive${rel ? " (vs the subindustry)" : ""}.`, note };
      case "Ep": return { does: "Separate spells of this state inside the name's history.", read: "The independent evidence: days within one spell are not independent. Faded cells have too few." };
    }
  }
  return { does: s };
}

/** Column-filter label: names the state, since the filter chip has no section row. */
export function regimeStatFilterLabel(stateName: string, s: string, ctx: RegimeColCtx): string {
  const count = s === "Ep" || s === "N";
  return `${stateName} · ${regimeStatHeader(s, ctx)}${count || !ctx.rel ? "" : " (vs subind)"}`;
}

// ── Gap between the first two states ─────────────────────────────────────────
export function gapHeader(c: RegimeColCtx): string {
  return c.after ? `Gap after ${c.h} (${diffU(c)})` : `Gap (${diffU(c)}/yr)`;
}
export function gapHint(a: string, b: string, ctx: RegimeColCtx): Hint {
  if (isM(ctx)) {
    const r = ret(ctx);
    return ctx.after
      ? { does: `Average ${ctx.h} ${r} after a start of ${a} minus after a start of ${b}.`, read: `Positive = ${ctx.metric} rose more after the first state started.`, note: basisNote(ctx.rel, ctx) }
      : { does: `${isLvl(ctx) ? "Per-year" : "Annualised"} ${r} in ${a} minus in ${b}.`, read: `Positive = ${ctx.metric} rose more (or fell less) in the first state.`, note: basisNote(ctx.rel, ctx) };
  }
  return ctx.after
    ? { does: `Average ${ctx.h} return after a start of ${a} minus after a start of ${b}.`, read: "Positive = the name did better after the first state started.", note: basisNote(ctx.rel) }
    : { does: `Annualised return in ${a} minus annualised return in ${b}.`, read: "Positive = the name did better in the first state.", note: basisNote(ctx.rel) };
}
export function gapFilterLabel(a: string, b: string, ctx: RegimeColCtx): string {
  return `${a} − ${b} ${gapHeader(ctx)}${ctx.rel ? " (vs subind)" : ""}`;
}

export const LUCK_HEADER = "Chance of gap";
export const LUCK_HINT: Hint = {
  does: "Share of time-shifted copies of the regime series that produce a gap at least this wide (two-sided).",
  read: "Low = unlikely to be luck; under 0.05 is unusual, but with ~100 names on screen some will be by chance.",
  note: "Shifting keeps the regimes' run lengths and the returns' own clustering.",
};
export const LUCK_FILTER_LABEL = `${LUCK_HEADER} (share of time-shifted regimes with a gap this wide)`;

// ── Rank table (today's state) ───────────────────────────────────────────────
export const RANK_POS = { header: "Rank", hint: { does: "Position in the current sort." } as Hint };
export const RANK_SCORE = {
  header: "Regime score",
  hint: { does: "t-stat of this name's 21-day block returns in today's state, shrunk by √(n / (n + 5)).", read: "Higher = did better in this state before. Run Validate before trusting it." } as Hint,
};
export const RANK_AVG = {
  header: "Avg month in today's state %",
  hint: { does: "Average 21-trading-day block return in today's state." } as Hint,
};
/** RANK_AVG with the outcome metric's unit (price = RANK_AVG). */
export function rankAvgCol(c?: Pick<RegimeColCtx, "metric" | "unit">): { header: string; hint: Hint } {
  if (!c?.metric) return RANK_AVG;
  const ctx = { after: false, h: "", rel: false, ...c } as RegimeColCtx;
  return { header: withU("Avg month in today's state", ctx), hint: { does: `Average 21-trading-day block ${ret(ctx)} in today's state.` } };
}
/** RANK_SCORE hover on a metric: the t-stat is of the metric's block changes. */
export function rankScoreHint(c?: Pick<RegimeColCtx, "metric">): Hint {
  return c?.metric
    ? { does: `t-stat of this name's 21-day block changes in ${c.metric} in today's state, shrunk by √(n / (n + 5)).`, read: `Higher = ${c.metric} rose more in this state before. Run Validate before trusting it.` }
    : RANK_SCORE.hint;
}
export const RANK_BLOCKS = {
  header: "Months in today's state",
  hint: { does: "Full 21-trading-day blocks in today's state (3 needed for a score)." } as Hint,
};

// ── Corner cells ─────────────────────────────────────────────────────────────
export const MATRIX_CORNER = "Regime A (rows) × Regime B (cols)";
export const sensCorner = (row: string, col: string) => `${row} (rows) × ${col} (cols)`;
