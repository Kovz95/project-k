// Shared Validate tables (docs/plain-english-headers-plan.md P1.1). Two shapes cover
// every walk-forward Validate block in the app:
//
//   <ValidateTable>   a list of tests, one row each, rows of mixed units. Each row
//                     names its unit (rank corr. vs % return), which fixes the old
//                     "Mean holds IC on some rows and % on others" problem.
//   <RankCorrTable>   rows = scores / components / horizons, columns = rank corr.,
//                     its t, % periods > 0, top − bottom spread and its t, optionally
//                     repeated per horizon (each header then carries its horizon so no
//                     two headers in one table read the same).
//
// Every header is plain English with an instant hover definition (ColHead → Hinted,
// data-col for probes). Row data-testids are supplied by the caller and unchanged.
import * as React from "react";
import { ColHead } from "@/components/ColHead";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { cn } from "@/lib/utils";

const isNum = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const f = (v: number | null | undefined, d = 2) => (isNum(v) ? v.toFixed(d) : "—");
const sp = (v: number | null | undefined, d = 2) => (isNum(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const sharePct = (v: number | null | undefined) => (isNum(v) ? `${v.toFixed(0)}%` : "—");
const tBold = (t: number | null | undefined) => (isNum(t) && Math.abs(t) >= 2 ? "font-bold" : "");

/** Column header cell for a Validate table. */
function VTh({ col, label, hint, align = "right", className }: { col: string; label: React.ReactNode; hint: Hint | string; align?: "left" | "right"; className?: string }) {
  return (
    <th className={cn("pr-2 align-bottom font-normal whitespace-normal", align === "right" ? "text-right" : "text-left", className)} data-col={col}>
      <ColHead col={col} label={label} hint={hint} align={align} hintId={`val-col-${col}`} />
    </th>
  );
}

/** Plain `<th>` with a wrapping plain-English label + hover definition, for the
 *  (non-sortable) rank tables that sit next to a Validate block. */
export function HintTh({ col, label, hint, align = "right", className, hintId }: { col: string; label: React.ReactNode; hint: Hint | string; align?: "left" | "right" | "center"; className?: string; hintId?: string }) {
  return (
    <th className={cn("px-1.5 align-bottom font-normal whitespace-normal", align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left", className)} data-col={col}>
      <ColHead col={col} label={label} hint={hint} align={align} hintId={hintId} />
    </th>
  );
}

// ─── Test list ───────────────────────────────────────────────────────────────

export type ValUnit = "corr" | "%" | "log %";
const UNIT_LABEL: Record<ValUnit, string> = { corr: "rank corr.", "%": "% return", "log %": "log % return" };

export interface ValTestRow {
  /** Row data-testid (kept from the old tables). */
  testId: string;
  test: React.ReactNode;
  unit: ValUnit;
  /** Optional unit qualifier, e.g. "per 21d" → "% return per 21d". */
  unitNote?: string;
  mean: number | null | undefined;
  t: number | null | undefined;
  /** Share of periods > 0, as 0–100. */
  pctPos?: number | null;
  perPeriod?: number | null;
  n?: number | null;
  what?: React.ReactNode;
  bold?: boolean;
}

export interface ValidateTableProps {
  testId: string;
  rows: ValTestRow[];
  /** Period noun, plural ("months", "rebalances"). Default "months". */
  periods?: string;
  /** Show the "% {periods} > 0" column. */
  showPctPos?: boolean;
  /** Per-period count column, e.g. { label: "Pairs per month", thing: "pairs" }. */
  perPeriod?: { label: string; hint: string };
  /** Sample-size column, e.g. { label: "Month-ends", hint: "…" }. */
  n?: { label: string; hint: string };
  /** t-stat qualifier in the hover, e.g. "Newey–West on the monthly series". */
  tNote?: string;
  whatLabel?: string;
  className?: string;
}

export function ValidateTable({ testId, rows, periods = "months", showPctPos, perPeriod, n, tNote, whatLabel = "What it asks", className }: ValidateTableProps) {
  return (
    <table className={cn("text-[11px]", className)} data-testid={testId}>
      <thead className="text-muted-foreground"><tr>
        <VTh col="test" label="Test" align="left" className="pr-3" hint="The question this row asks of the ranking (or a control it is compared with)." />
        <VTh col="avg" label="Avg" hint={{ does: "Average of this row's measure across the test periods.", read: "The Unit column says what it is: a rank correlation (−1 to +1, unitless) or a return in %." }} />
        <VTh col="unit" label="Unit" align="left" hint="What the Avg is measured in: rank corr. (Spearman, −1 to +1) or % return over the horizon." />
        <VTh col="t" label={G.tStat} hint={GH.tStat(tNote)} />
        {showPctPos && <VTh col="pct-pos" label={`% ${periods} > 0`} hint={{ does: `Share of ${periods} in which this row's value was above zero.`, read: "Consistency: 50% = coin flip." }} />}
        {perPeriod && <VTh col="per-period" label={perPeriod.label} hint={perPeriod.hint} />}
        {n && <VTh col="n" label={n.label} hint={n.hint} />}
        <VTh col="what" label={whatLabel} align="left" hint="Plain-English reading of the test." />
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.testId} className={cn("border-t border-border/40", r.bold && "font-semibold")} data-testid={r.testId}>
            <td className="pr-3 py-0.5">{r.test}</td>
            <td className="pr-2 text-right font-mono">{r.unit === "corr" ? f(r.mean, 3) : sp(r.mean)}</td>
            <td className="pr-2 text-muted-foreground whitespace-nowrap">{UNIT_LABEL[r.unit]}{r.unitNote ? ` ${r.unitNote}` : ""}</td>
            <td className={cn("pr-2 text-right font-mono", tBold(r.t))}>{f(r.t)}</td>
            {showPctPos && <td className="pr-2 text-right font-mono">{sharePct(r.pctPos)}</td>}
            {perPeriod && <td className="pr-2 text-right font-mono">{isNum(r.perPeriod) ? r.perPeriod.toFixed(0) : "—"}</td>}
            {n && <td className="pr-2 text-right font-mono">{isNum(r.n) ? r.n : "—"}</td>}
            <td className="text-[10px] text-muted-foreground">{r.what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── Rank-correlation grid ───────────────────────────────────────────────────

export type RCStat = "ic" | "icT" | "icPos" | "spread" | "spreadT";

export interface RCCell {
  ic?: number | null;
  icT?: number | null;
  /** Share of periods with rank corr. > 0, as 0–100. */
  icPos?: number | null;
  /** Top − bottom spread, in %. */
  spread?: number | null;
  spreadT?: number | null;
}

export interface RCRow {
  testId: string;
  label: React.ReactNode;
  /** One cell per horizon group (same order as `horizons`). */
  cells: RCCell[];
  /** Values for `extra` columns, same order. */
  extra?: React.ReactNode[];
  note?: React.ReactNode;
  bold?: boolean;
  className?: string;
}

export interface RankCorrTableProps {
  testId: string;
  rows: RCRow[];
  /** First-column header + hover. */
  rowHeader: { label: string; hint: string };
  /** Horizon label per group. A single group with `inHeader: false` keeps headers short. */
  horizons: string[];
  /** Put the horizon into the headers even with one group (default: only with several). */
  horizonInHeader?: boolean;
  stats: RCStat[];
  bucket?: "half" | "third" | "fifth";
  /** Plural period noun for "% … rank corr. > 0" ("months", "rebalances", "dates"). */
  periods?: string;
  extra?: Array<{ col: string; label: string; hint: Hint | string }>;
  noteLabel?: string;
  className?: string;
  /** Unit of the spread (default "%"): a metric's level change reads in "bp" / "pp" / "" (own units). */
  spreadUnit?: "%" | "bp" | "pp" | "";
}

export function RankCorrTable({ testId, rows, rowHeader, horizons, horizonInHeader, stats, bucket = "fifth", periods = "months", extra = [], noteLabel, className, spreadUnit = "%" }: RankCorrTableProps) {
  const many = horizons.length > 1 || !!horizonInHeader;
  const spU = (v: number | null | undefined) => (spreadUnit === "%" ? sp(v) : isNum(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(spreadUnit === "bp" ? 1 : 2)}${spreadUnit}` : "—");
  const spLbl = spreadUnit === "%" ? "%" : `(${spreadUnit || "chg"})`;
  const head = (stat: RCStat, h: string) => {
    const hh = many ? h : undefined;
    const col = `${stat}${many ? `-${h}` : ""}`;
    switch (stat) {
      case "ic": return <VTh key={col} col={col} label={G.rankCorr(hh)} hint={GH.rankCorr(h)} />;
      case "icT": return <VTh key={col} col={col} label={G.rankCorrT(hh)} hint={GH.rankCorrT(h)} />;
      case "icPos": return <VTh key={col} col={col} label={G.pctNounIcPos(periods, hh)} hint={GH.pctNounIcPos(periods)} />;
      case "spread": return <VTh key={col} col={col} label={`${G.topMinusBottomOf(bucket, hh)} ${spLbl}`} hint={GH.topMinusBottomOf(bucket, h)} />;
      case "spreadT": return <VTh key={col} col={col} label={G.spreadT(hh)} hint={GH.spreadT()} />;
    }
  };
  const cell = (stat: RCStat, c: RCCell | undefined, k: string) => {
    switch (stat) {
      case "ic": return <td key={k} className="pr-2 text-right font-mono">{f(c?.ic, 3)}</td>;
      case "icT": return <td key={k} className={cn("pr-2 text-right font-mono", tBold(c?.icT))}>{f(c?.icT)}</td>;
      case "icPos": return <td key={k} className="pr-2 text-right font-mono">{sharePct(c?.icPos)}</td>;
      case "spread": return <td key={k} className="pr-2 text-right font-mono">{spU(c?.spread)}</td>;
      case "spreadT": return <td key={k} className={cn("pr-2 text-right font-mono", tBold(c?.spreadT))}>{f(c?.spreadT)}</td>;
    }
  };
  return (
    <table className={cn("text-[11px]", className)} data-testid={testId}>
      <thead className="text-muted-foreground"><tr>
        <VTh col="row" label={rowHeader.label} hint={rowHeader.hint} align="left" className="pr-3" />
        {horizons.map((h) => stats.map((s) => head(s, h)))}
        {extra.map((e) => <VTh key={e.col} col={e.col} label={e.label} hint={e.hint} />)}
        {noteLabel && <VTh col="note" label={noteLabel} align="left" hint="Plain-English reading of the row." />}
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.testId} className={cn("border-t border-border/40", r.bold && "font-semibold", r.className)} data-testid={r.testId}>
            <td className="pr-3 py-0.5">{r.label}</td>
            {horizons.map((h, hi) => stats.map((s) => cell(s, r.cells[hi], `${h}-${s}`)))}
            {extra.map((e, k) => <td key={e.col} className="pr-2 text-right font-mono">{r.extra?.[k]}</td>)}
            {noteLabel && <td className="text-[10px] text-muted-foreground">{r.note}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
