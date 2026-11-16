// Universal Screener results-table column catalog (docs/plain-english-headers-plan.md §E1).
// ONE source for the <th> text and the column-filter labels. Hover text lives in
// lib/hints/universalScreener.ts (`uhs-col-*`, the existing control-hint ids) so
// the page's HintExplainer and probes keep reading it there. Keys are the
// persisted `universal-screener` sort / filter keys and never change.
// No CSV on this page.
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, filterLabelOf, helpOf } from "@/lib/columns/types";
import { G } from "@/lib/columns/glossary";
import { UHS_HINTS } from "@/lib/hints/universalScreener";
import type { Hint } from "@/lib/hints/types";

export interface UhsColCtx {
  /** Horizon label the library was scored at ("1M", "3M"). */
  h: string;
}

const hint = (id: string) => UHS_HINTS[id] as Hint;

const DEFS: (ColumnDef<UhsColCtx> & { hintId: string })[] = [
  { key: "subject", hintId: "uhs-col-subject", header: "Subject", help: () => hint("uhs-col-subject") },
  { key: "family", hintId: "uhs-col-family", header: "Family", help: () => hint("uhs-col-family") },
  { key: "signal", hintId: "uhs-col-signal", header: "Signal", help: () => hint("uhs-col-signal") },
  { key: "direction", hintId: "uhs-col-direction", header: "Trade", help: () => hint("uhs-col-direction") },
  { key: "hitRate", hintId: "uhs-col-hit", unit: "%", header: (c) => G.hitTarget(c.h), help: () => hint("uhs-col-hit") },
  { key: "winRate", hintId: "uhs-col-win", unit: "%", header: (c) => G.rightSign(c.h), help: () => hint("uhs-col-win") },
  { key: "avgReturn", hintId: "uhs-col-avg", unit: "%", header: (c) => `Avg return ${c.h} %`, help: () => hint("uhs-col-avg") },
  { key: "medianReturn", hintId: "uhs-col-med", unit: "%", header: (c) => `Median return ${c.h} %`, help: () => hint("uhs-col-med") },
  { key: "occurrences", hintId: "uhs-col-occ", header: "Signals tested", help: () => hint("uhs-col-occ") },
  { key: "freqPerYear", hintId: "uhs-col-freq", header: "Signals / yr", help: () => hint("uhs-col-freq") },
  { key: "lastSignalDate", hintId: "uhs-col-last", header: "Last fired", help: () => hint("uhs-col-last") },
  { key: "firing", hintId: "uhs-col-firing", header: G.liveNow, help: () => hint("uhs-col-firing") },
];

export const UHS_COLS = catalogIndex(DEFS);

export function uhsHead(key: string, ctx: UhsColCtx): { label: string; filterLabel: string; hint: Hint; hintId: string } {
  const def = UHS_COLS[key] as (typeof DEFS)[number] | undefined;
  if (!def) throw new Error(`universalScreenerColumns: unknown key ${key}`);
  return { label: headerOf(def, ctx), filterLabel: filterLabelOf(def, ctx), hint: helpOf(def, ctx), hintId: def.hintId };
}

/** Row labels of the expanded per-horizon grid. */
export const UHS_EXPANDED_ROWS = {
  hit: { label: G.hitTarget(), hintId: "uhs-col-hit" },
  avg: { label: "Avg return %", hintId: "uhs-col-avg" },
  t: { label: G.tStat, hint: { does: "t‑statistic of the mean end-of-horizon return (mean ÷ standard error) at each horizon.", read: "|t| ≥ 2 is the usual bar for 'probably not luck'; few signals make it noisy." } as Hint },
} as const;
