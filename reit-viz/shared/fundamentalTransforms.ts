/**
 * Derived fundamental series (docs/fundamentals-parser-plan.md).
 *
 * A parsed fundamentals row is stored on the daily axis as "<base> (Q)" /
 * "<base> (FY)", one point per reported period stamped on its report date,
 * next to ONE companion series per cadence, "__fiscal_period_end (Q|FY)",
 * holding each print's CALENDAR period end as YYYYMMDD. The transforms below
 * compare a print with the print whose period end is exactly N months earlier
 * (found through the companion), so a missing or restated quarter yields no
 * value rather than a wrong comparison, and off-calendar fiscal years need
 * no special case.
 *
 * Grammar — the name IS the API, resolved identically by the client and the
 * server:
 *     "<base> (Q|FY) <QoQ|YoY|2Y> <%|Δpts|Δbps>"
 *     e.g. "Revenue (Q) YoY %", "NOI margin (Q) YoY Δbps", "Net debt (FY) 2Y Δpts"
 * plus the trailing-twelve-month operator on quarterly FLOW rows
 * (docs/fundamentals-integration-plan.md, Phase B):
 *     "<base> (Q) TTM"                         sum of the 4 prints whose period
 *                                              ends span exactly 12 months
 *     "<base> (Q) TTM <QoQ|YoY|2Y> <%|Δpts|Δbps>"   a comparator on that sum
 */

export type Cadence = "Q" | "FY";
export type Comparator = "QoQ" | "YoY" | "2Y";
export type TransformOutput = "%" | "Δpts" | "Δbps";

export const COMPARATORS: Comparator[] = ["QoQ", "YoY", "2Y"];
export const TRANSFORM_OUTPUTS: TransformOutput[] = ["%", "Δpts", "Δbps"];
export const COMPANION_PREFIX = "__fiscal_period_end";

export const companionSeriesName = (cadence: Cadence): string => `${COMPANION_PREFIX} (${cadence})`;

const CADENCE_RE = /^(.*) \((Q|FY)\)$/;
const TRANSFORM_RE = /^(.*) \((Q|FY)\)( TTM)?(?: (QoQ|YoY|2Y) (%|Δpts|Δbps))?$/;
export const TTM_SUFFIX = " TTM";

/** Months back for each comparator (the same for Q and FY series). */
export const COMPARATOR_MONTHS: Record<Comparator, number> = { QoQ: 3, YoY: 12, "2Y": 24 };

export interface ParsedTransform {
  /** stored base series, e.g. "Revenue (Q)" */
  base: string;
  /** base name without the cadence suffix, e.g. "Revenue" */
  root: string;
  cadence: Cadence;
  /** true when the series is the trailing-twelve-month sum of the base (quarterly only) */
  ttm: boolean;
  /** null for the plain TTM sum ("<base> (Q) TTM") */
  comparator: Comparator | null;
  output: TransformOutput | null;
}

/** "<root> (Q|FY)" → { root, cadence } for a stored fundamental name, else null. */
export function parseFundamentalName(name: string): { root: string; cadence: Cadence } | null {
  const m = CADENCE_RE.exec(name);
  return m ? { root: m[1], cadence: m[2] as Cadence } : null;
}

export function parseTransformName(name: string): ParsedTransform | null {
  const m = TRANSFORM_RE.exec(name);
  if (!m) return null;
  const cadence = m[2] as Cadence;
  const ttm = !!m[3];
  const comparator = (m[4] as Comparator | undefined) ?? null;
  if (!ttm && !comparator) return null; // the plain base is not a transform
  if (ttm && cadence !== "Q") return null; // TTM sums quarters
  if (cadence === "FY" && comparator === "QoQ") return null; // not offered on annual series
  return { base: `${m[1]} (${cadence})`, root: m[1], cadence, ttm, comparator, output: (m[5] as TransformOutput | undefined) ?? null };
}

export function transformName(base: string, comparator: Comparator, output: TransformOutput, ttm = false): string {
  return `${base}${ttm ? TTM_SUFFIX : ""} ${comparator} ${output}`;
}

/** "<base> (Q)" → "<base> (Q) TTM" */
export const ttmName = (base: string): string => `${base}${TTM_SUFFIX}`;

export const isTransformName = (name: string): boolean => parseTransformName(name) !== null;

/** All transform variants offered for a stored base (QoQ only on quarterly). */
export function transformVariants(base: string): string[] {
  const p = parseFundamentalName(base);
  if (!p) return [];
  const comps = p.cadence === "Q" ? COMPARATORS : COMPARATORS.filter((c) => c !== "QoQ");
  const out: string[] = [];
  for (const c of comps) for (const o of TRANSFORM_OUTPUTS) out.push(transformName(base, c, o));
  if (p.cadence === "Q") out.push(...ttmVariants(base));
  return out;
}

/** The TTM variants of a quarterly base: the sum itself and its YoY % (pickers
 *  offer them only for flow rows — lib/metricCatalog ttmEligible — but the
 *  names resolve for any quarterly base). */
export function ttmVariants(base: string): string[] {
  const p = parseFundamentalName(base);
  if (!p || p.cadence !== "Q") return [];
  return [ttmName(base), transformName(base, "YoY", "%", true)];
}

/**
 * Trailing-twelve-month sum: at each print whose period ends at E, the sum of
 * the prints ending at E, E−3m, E−6m and E−9m (found through the companion);
 * a missing quarter gives no value rather than a 3-quarter sum.
 */
export function computeTTM(basePairs: [number, number][], periodPairs: [number, number][]): [number, number][] {
  const endAtIdx = new Map<number, number>();
  for (const [idx, end] of periodPairs) endAtIdx.set(idx, end);
  const valueByEnd = new Map<number, number>();
  const prints: { idx: number; end: number }[] = [];
  for (const [idx, value] of basePairs) {
    const end = endAtIdx.get(idx);
    if (end === undefined || !Number.isFinite(value)) continue;
    valueByEnd.set(end, value);
    prints.push({ idx, end });
  }
  const out: [number, number][] = [];
  for (const p of prints) {
    let sum = 0, ok = true;
    for (const back of [0, 3, 6, 9]) {
      const v = valueByEnd.get(shiftPeriodEnd(p.end, back));
      if (v === undefined) { ok = false; break; }
      sum += v;
    }
    if (ok) out.push([p.idx, sum]);
  }
  return out;
}

/** YYYYMMDD → the same month-end key shifted back `months` months. Period ends
 *  are month ends, so the day is re-derived from the target month. */
export function shiftPeriodEnd(yyyymmdd: number, months: number): number {
  const y = Math.floor(yyyymmdd / 10000);
  const m = Math.floor((yyyymmdd % 10000) / 100);
  let total = y * 12 + (m - 1) - months;
  const ty = Math.floor(total / 12), tm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return ty * 10000 + tm * 100 + lastDay;
}

/**
 * Compute a transform from the base's stored pairs and the companion's pairs
 * (both sorted [dateIdx, value]). `baseIsPercent` = the base is a percent-unit
 * row stored as a fraction, so Δpts is in percentage points (×100).
 * Output values: "%" in percent, "Δpts" in display units, "Δbps" = Δpts × 100.
 */
export function computeTransform(
  basePairs: [number, number][],
  periodPairs: [number, number][],
  comparator: Comparator,
  output: TransformOutput,
  baseIsPercent: boolean,
): [number, number][] {
  const endAtIdx = new Map<number, number>();
  for (const [idx, end] of periodPairs) endAtIdx.set(idx, end);
  // A period end can be stamped on an index that holds no value for this base
  // (the row was blank that quarter): only prints with a value take part.
  const valueByEnd = new Map<number, number>();
  const prints: { idx: number; value: number; end: number }[] = [];
  for (const [idx, value] of basePairs) {
    const end = endAtIdx.get(idx);
    if (end === undefined || !Number.isFinite(value)) continue;
    valueByEnd.set(end, value);
    prints.push({ idx, value, end });
  }
  const months = COMPARATOR_MONTHS[comparator];
  const ptsMult = baseIsPercent ? 100 : 1;
  const out: [number, number][] = [];
  for (const p of prints) {
    const b = valueByEnd.get(shiftPeriodEnd(p.end, months));
    if (b === undefined) continue;
    let v: number;
    if (output === "%") {
      if (!(b > 0)) continue; // a sign flip or zero base is not a growth rate
      v = (p.value / b - 1) * 100;
    } else {
      v = (p.value - b) * ptsMult;
      if (output === "Δbps") v *= 100;
    }
    if (Number.isFinite(v)) out.push([p.idx, v]);
  }
  return out;
}
