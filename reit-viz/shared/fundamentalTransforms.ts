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
 */

export type Cadence = "Q" | "FY";
export type Comparator = "QoQ" | "YoY" | "2Y";
export type TransformOutput = "%" | "Δpts" | "Δbps";

export const COMPARATORS: Comparator[] = ["QoQ", "YoY", "2Y"];
export const TRANSFORM_OUTPUTS: TransformOutput[] = ["%", "Δpts", "Δbps"];
export const COMPANION_PREFIX = "__fiscal_period_end";

export const companionSeriesName = (cadence: Cadence): string => `${COMPANION_PREFIX} (${cadence})`;

const CADENCE_RE = /^(.*) \((Q|FY)\)$/;
const TRANSFORM_RE = /^(.*) \((Q|FY)\) (QoQ|YoY|2Y) (%|Δpts|Δbps)$/;

/** Months back for each comparator (the same for Q and FY series). */
export const COMPARATOR_MONTHS: Record<Comparator, number> = { QoQ: 3, YoY: 12, "2Y": 24 };

export interface ParsedTransform {
  /** stored base series, e.g. "Revenue (Q)" */
  base: string;
  /** base name without the cadence suffix, e.g. "Revenue" */
  root: string;
  cadence: Cadence;
  comparator: Comparator;
  output: TransformOutput;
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
  const comparator = m[3] as Comparator;
  if (cadence === "FY" && comparator === "QoQ") return null; // not offered on annual series
  return { base: `${m[1]} (${cadence})`, root: m[1], cadence, comparator, output: m[4] as TransformOutput };
}

export function transformName(base: string, comparator: Comparator, output: TransformOutput): string {
  return `${base} ${comparator} ${output}`;
}

export const isTransformName = (name: string): boolean => parseTransformName(name) !== null;

/** All transform variants offered for a stored base (QoQ only on quarterly). */
export function transformVariants(base: string): string[] {
  const p = parseFundamentalName(base);
  if (!p) return [];
  const comps = p.cadence === "Q" ? COMPARATORS : COMPARATORS.filter((c) => c !== "QoQ");
  const out: string[] = [];
  for (const c of comps) for (const o of TRANSFORM_OUTPUTS) out.push(transformName(base, c, o));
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
