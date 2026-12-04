// Ported from stockalert/apps/ui/web/app/scanner/_components/conditionValues.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";

/**
 * The scanner returns the latest value of every indicator operand in the scan
 * as ONE display string, built server-side by `formatOperandValues`:
 *
 *   "<label>=<number>, <label>=<number>, …"
 *
 * where <label> is `expr.OperandLabel`, e.g. `rsi(14)`, `macd(12,26,9)` or, for
 * keyword-param operands, `ind_response_ratio(history=1250, input=harsi_rsi(14))`.
 * Labels can therefore contain ", " and "=" themselves, but only inside
 * parentheses / brackets, so we split on ", " at bracket depth 0 and take the
 * LAST "=" of each part (the value is a bare number and never contains one).
 */

export type ConditionValue = { label: string; value: number };

export function parseConditionValues(s: string | undefined | null): ConditionValue[] {
  if (!s) return [];
  const out: ConditionValue[] = [];
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
    else if (c === "," && depth === 0 && s[i + 1] === " ") {
      parts.push(s.slice(start, i));
      start = i + 2;
      i++;
    }
  }
  parts.push(s.slice(start));
  for (const part of parts) {
    const eq = part.lastIndexOf("=");
    if (eq <= 0) continue;
    const label = part.slice(0, eq).trim();
    const value = Number(part.slice(eq + 1).trim());
    if (!label || !Number.isFinite(value)) continue;
    out.push({ label, value });
  }
  return out;
}

// Parsed per match object, once.
const cache = new WeakMap<ScanMatch, Record<string, number>>();

/** `{ label: value }` for one match (memoised per match object). */
export function matchConditionValues(m: ScanMatch): Record<string, number> {
  let rec = cache.get(m);
  if (!rec) {
    rec = {};
    for (const { label, value } of parseConditionValues(m.conditionValues)) {
      // First occurrence wins if a label somehow repeats.
      if (!(label in rec)) rec[label] = value;
    }
    cache.set(m, rec);
  }
  return rec;
}

/** Every distinct value label across a result set, in first-seen order. */
export function conditionValueLabels(matches: ScanMatch[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    for (const label of Object.keys(matchConditionValues(m))) {
      if (!seen.has(label)) {
        seen.add(label);
        out.push(label);
      }
    }
  }
  return out;
}

/** Column id for a value label (namespaced so it can't collide with a field). */
export const valueColumnId = (label: string) => `cv:${label}`;

/**
 * Compact header text: the function name plus its positional/keyword args,
 * with the verbose keyword form of nested inputs shortened, e.g.
 *   ind_response_ratio(history=1250, input=harsi_rsi(14)) → ind_response_ratio(harsi_rsi(14), 1250)
 * Falls back to the label unchanged when it isn't in the keyword form.
 */
export function shortValueLabel(label: string): string {
  const m = /^([a-z0-9_]+)\((.*)\)$/i.exec(label);
  if (!m) return label;
  const name = m[1];
  const args = m[2];
  if (!args.includes("=")) return label;
  // Split keyword args at depth 0.
  const kv: Record<string, string> = {};
  let depth = 0;
  let start = 0;
  const pieces: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      pieces.push(args.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(args.slice(start));
  for (const p of pieces) {
    const eq = p.indexOf("=");
    if (eq > 0) kv[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
  }
  const ordered: string[] = [];
  if (kv.input) ordered.push(kv.input);
  for (const k of ["history", "reversal", "period", "length"]) {
    if (kv[k] !== undefined) ordered.push(kv[k]);
  }
  for (const k of Object.keys(kv)) {
    if (k === "input" || ["history", "reversal", "period", "length"].includes(k)) continue;
    ordered.push(`${k}=${kv[k]}`);
  }
  return `${name}(${ordered.join(", ")})`;
}
