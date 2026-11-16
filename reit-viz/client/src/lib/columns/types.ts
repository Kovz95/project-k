// Column catalogs (docs/plain-english-headers-plan.md §1.2). One catalog per table
// surface feeds the <th> text, its hover definition (Hinted), the column-filter
// label and the section glossary. Pilot: lib/vrrColumns.ts.
//
// Rules:
//   • `key` is the persisted sort/filter key — NEVER derive it from header text.
//   • Headers are plain English, may wrap to 2 lines, and carry their unit and
//     horizon ("Fwd 3M % up", "Half-life (days)").
//   • CSV policy (§1.5, decided 2026-11-16): CSV export headers stay the machine
//     headers they are today; only the screen changes. Use `csv` to pin one if a
//     catalog starts driving an export.
import type { Hint } from "@/lib/hints/types";

export type ColUnit = "%" | "pp" | "x" | "σ" | "0–100" | "$M" | "days" | "bars" | "log %";

export interface ColHelp { does: string; read?: string; note?: string }

export interface ColumnDef<Ctx = void> {
  key: string;
  header: string | ((ctx: Ctx) => string);
  /** Column-filter popover / chip label; defaults to the header. */
  filterLabel?: string | ((ctx: Ctx) => string);
  /** Pinned CSV header (see CSV policy above). */
  csv?: string;
  unit?: ColUnit;
  section?: string;
  help: ColHelp | ((ctx: Ctx) => ColHelp);
}

export function headerOf<Ctx>(def: ColumnDef<Ctx>, ctx: Ctx): string {
  return typeof def.header === "function" ? def.header(ctx) : def.header;
}
export function filterLabelOf<Ctx>(def: ColumnDef<Ctx>, ctx: Ctx): string {
  const f = def.filterLabel;
  return f === undefined ? headerOf(def, ctx) : typeof f === "function" ? f(ctx) : f;
}
export function helpOf<Ctx>(def: ColumnDef<Ctx>, ctx: Ctx): Hint {
  return typeof def.help === "function" ? def.help(ctx) : def.help;
}

/** Lookup helper: `col(CATALOG, "hitRate")` throws on a typo at module load, not at render. */
export function catalogIndex<Ctx>(defs: ColumnDef<Ctx>[]): Record<string, ColumnDef<Ctx>> {
  const out: Record<string, ColumnDef<Ctx>> = {};
  for (const d of defs) {
    if (out[d.key]) throw new Error(`duplicate column key ${d.key}`);
    out[d.key] = d;
  }
  return out;
}

/** Explainer rows for a HintExplainer glossary of (a section of) a catalog. */
export function explainerRows<Ctx>(defs: ColumnDef<Ctx>[], ctx: Ctx) {
  return defs.map((d) => {
    const h = helpOf(d, ctx);
    return { label: headerOf(d, ctx), does: h.does, reads: h.read };
  });
}
