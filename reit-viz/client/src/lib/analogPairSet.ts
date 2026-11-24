// Analogs on a pair: which other pairs "Across peers" and "Rank the group" run on.
// The page's pair is A ÷ B; a group supplies the other names. Pure.
export type PairSetMode = "vsB" | "aVs" | "all";

export interface PairLeg { a: string; b: string; label: string }

export const PAIR_SET_MODES: PairSetMode[] = ["vsB", "aVs", "all"];

export function pairSetLabel(mode: PairSetMode, a: string, b: string): string {
  return mode === "vsB" ? `each name ÷ ${b}` : mode === "aVs" ? `${a} ÷ each name` : "every pair in the group";
}

export const normalizePairSet = (v: unknown): PairSetMode => (v === "vsB" || v === "aVs" || v === "all" ? v : "all");

const pair = (a: string, b: string): PairLeg => ({ a, b, label: `${a}/${b}` });

/** The pairs for a mode, in the group's order.
 *  - vsB: every name ÷ B (keeps the page's second leg).
 *  - aVs: A ÷ every name (keeps the first leg: which hedge for A).
 *  - all: every unordered pair of the group, first-listed name on top. One
 *    direction is enough: B ÷ A is A ÷ B upside down, so a ranking's bottom is
 *    the other direction's top.
 *  `excludeAnchor` drops A/B (either way up), for peers, which are the OTHERS. */
export function pairSetOf(mode: PairSetMode, a: string, b: string, members: string[], excludeAnchor: boolean): PairLeg[] {
  const A = a.toUpperCase(), B = b.toUpperCase();
  const names = [...new Set(members.map((m) => m.toUpperCase()).filter(Boolean))];
  const isAnchor = (x: string, y: string) => (x === A && y === B) || (x === B && y === A);
  const out: PairLeg[] = [];
  if (mode === "vsB") for (const x of names) { if (x !== B && !(excludeAnchor && x === A)) out.push(pair(x, B)); }
  else if (mode === "aVs") for (const x of names) { if (x !== A && !(excludeAnchor && x === B)) out.push(pair(A, x)); }
  else {
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      if (excludeAnchor && isAnchor(names[i], names[j])) continue;
      // The anchor keeps the page's orientation, so its row reads like the study above.
      out.push(names[i] === B && names[j] === A ? pair(A, B) : pair(names[i], names[j]));
    }
  }
  return out;
}

/** Every leg the pairs need, once. */
export const legsOf = (pairs: PairLeg[]): string[] => [...new Set(pairs.flatMap((p) => [p.a, p.b]))];

export interface LegSpec { id: string; label: string; inWorkbook: boolean }

/** How to load each leg: a group member as the group lists it (workbook id or
 *  Yahoo symbol); a page leg outside the group by whether the workbook has it. */
export function legSpecs(pairs: PairLeg[], members: LegSpec[], workbook: Set<string>): LegSpec[] {
  const byLabel = new Map(members.map((x) => [x.label.toUpperCase(), x]));
  return legsOf(pairs).map((l) => {
    const m = byLabel.get(l);
    return m ? { ...m, label: l } : { id: l, label: l, inWorkbook: workbook.has(l) };
  });
}

/** "ADC/O" → ["ADC", "O"]. */
export function splitPair(label: string): [string, string] | null {
  const i = label.indexOf("/");
  return i > 0 && i < label.length - 1 ? [label.slice(0, i), label.slice(i + 1)] : null;
}
