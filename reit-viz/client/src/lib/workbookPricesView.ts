// Data Management's "Workbook names' prices" panel's rules (docs/one-price-source-plan.md step 6), moved from
// components/WorkbookPricesPanel.tsx as they stood, so the panel and the connector's data_health read one answer of
// GET /api/workbook-prices one way.

export type WorkbookPriceFlag =
  | { kind: "units"; ratio: number }
  | { kind: "scale"; ratio: number }
  | { kind: "step"; date: string; before: number; after: number; split?: string }
  | { kind: "stops"; side: "charts" | "alert"; last: string };
export type WorkbookPriceUse = "store" | "workbook";

export interface WorkbookPriceCheck {
  symbol: string | null;
  factor: number;
  shared: number;
  over1: number;
  worst?: { date: string; pct: number };
  flags: WorkbookPriceFlag[];
  listed?: boolean;
  decision?: WorkbookPriceUse;
  use: WorkbookPriceUse;
  why?: string[];
  rebuilt?: boolean;
  /** A step's two levels (server/workbookPrices.ts): its valuations stay at the workbook's level on each side. */
  level?: { date: string; before: number; after: number };
}

export interface WorkbookPricesAnswer {
  on: boolean;
  at: string | null;
  workbook: { on: boolean; synced: boolean; checkedAt: string; names: Record<string, WorkbookPriceCheck>; rebuilt: number; days: number; kept: number } | null;
  decisions: Record<string, { use: WorkbookPriceUse; at: string }>;
  lastRun: { at: string; ok: boolean; message: string } | null;
}

/** A disagreement FMP's prices can't be used through: keep the workbook's, or fix the workbook. */
// server/workbookPrices.ts lastingFlags: another scale (unless a step explains it) or the store's bars ending.
export const lasting = (c: WorkbookPriceCheck) =>
  !c.symbol || !c.shared || c.flags.some((f) => f.kind === "stops" && f.side === "alert")
  || (c.flags.some((f) => f.kind === "scale") && !c.flags.some((f) => f.kind === "step"));

/** The checked names by ticker, and the two lists the panel shows: held on the workbook's prices, and on FMP's. */
export function workbookPriceNames(wb: WorkbookPricesAnswer["workbook"]) {
  const names = Object.entries(wb?.names ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const held = names.filter(([, c]) => c.use === "workbook");
  const onStore = names.filter(([, c]) => c.use === "store");
  return { names, held, onStore };
}

/** The Units column: the factor the workbook's prices are read at against the store's. */
export const unitsLabel = (factor: number) => (factor === 1 ? "same" : factor === 100 ? "×100 (pence)" : "÷100");

/** The "Your decision" column, before its time. */
export const decisionLabel = (c: WorkbookPriceCheck) =>
  c.decision === "workbook" ? "workbook's prices" : c.decision === "store" ? "FMP's (not possible: see why)" : "—";

/** The "Drawn on" column. */
export const drawnOnLabel = (c: WorkbookPriceCheck, on: boolean) =>
  c.rebuilt ? "FMP's prices" : on ? "the workbook's (not rebuilt this run)" : "the workbook's (switch off)";
