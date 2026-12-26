/**
 * Concept map of the parsed fundamentals (docs/fundamentals-integration-plan.md,
 * Phase A): which row of each company stands for each cross-company concept
 * (shared/fundamentalConcepts.ts), so "Reported · FFO per share (Q)" resolves
 * per ticker.
 *
 *   data/fundamentals-concepts.json   manual overrides: "<T> · <row>" → concept id,
 *                                     or null = "never map this row"
 *
 * The map itself is derived (overrides > the sheet's `Concept` column > name
 * heuristics) and stored inside metric-catalog.json by buildCatalog, so one
 * read of the catalog gives the client everything.
 */
import fs from "fs";
import path from "path";
import { resolveConceptMap, isConceptId, type ConceptMap } from "@shared/fundamentalConcepts";
import type { PeriodTable } from "./store";

export interface ConceptOverrides {
  /** "<TICKER> · <row>" → concept id, or null (excluded from every concept) */
  overrides: Record<string, string | null>;
  updatedAt: string;
}

export const conceptsFile = (dataDir: string) => path.join(dataDir, "fundamentals-concepts.json");

export function readConceptOverrides(dataDir: string): ConceptOverrides {
  try {
    const j = JSON.parse(fs.readFileSync(conceptsFile(dataDir), "utf8"));
    return j && j.overrides && typeof j.overrides === "object" ? { overrides: j.overrides, updatedAt: j.updatedAt ?? "" } : { overrides: {}, updatedAt: "" };
  } catch { return { overrides: {}, updatedAt: "" }; }
}

/** Set (concept id), exclude (null) or clear (undefined → back to auto) one row's override. */
export function writeConceptOverride(dataDir: string, ticker: string, row: string, concept: string | null | undefined): ConceptOverrides {
  const cur = readConceptOverrides(dataDir);
  const key = `${ticker.toUpperCase()} · ${row}`;
  if (concept === undefined) delete cur.overrides[key];
  else if (concept === null) cur.overrides[key] = null;
  else if (isConceptId(concept)) {
    // one row per concept per company: drop an older claim of the same concept
    for (const [k, v] of Object.entries(cur.overrides)) if (v === concept && k.startsWith(`${ticker.toUpperCase()} · `)) delete cur.overrides[k];
    cur.overrides[key] = concept;
  } else throw new Error(`unknown concept '${concept}'`);
  cur.updatedAt = new Date().toISOString();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(conceptsFile(dataDir) + ".tmp", JSON.stringify(cur, null, 1));
  fs.renameSync(conceptsFile(dataDir) + ".tmp", conceptsFile(dataDir));
  return cur;
}

/** Rows of every table in sheet order with the stored unit and the sheet-tagged concept (if any). */
export function conceptRows(tables: PeriodTable[]): Record<string, { row: string; unit: string; concept?: string | null }[]> {
  const out: Record<string, { row: string; unit: string; concept?: string | null }[]> = {};
  for (const t of tables) {
    out[t.ticker] = t.order
      .filter((row) => t.metricMeta[row] && t.values[row])
      .map((row) => ({ row, unit: t.metricMeta[row].unit, concept: t.metricMeta[row].concept ?? null }));
  }
  return out;
}

/** The concept → row map of every company (overrides > sheet column > heuristics). */
export function buildConceptMap(dataDir: string, tables: PeriodTable[]): ConceptMap {
  return resolveConceptMap(conceptRows(tables), readConceptOverrides(dataDir).overrides);
}
