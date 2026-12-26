// The Fundamental Drivers page (/fundamental-drivers): its settings → the kernel's config, the reaction's label, and the
// table's columns and sort values, moved from pages/eventlab/DriversFamily.tsx as they stood, so the page and the
// connector's run (server/alerts/pageRuns.ts, `fundamental_drivers`) read one code. The kernel and loader are
// lib/fundamentalDrivers.
import { DRIVER_HORIZON_LABELS, DRIVER_MEASURE_LABELS, type DriverCfg, type DriverHorizon, type DriverMeasure } from "@/lib/driverChoices";
import type { DriverRow } from "@/lib/fundamentalDrivers";

/** The page's settings as the kernel reads them. On a metric the open gap (price opens) and the excess vs a benchmark
 *  (a price move) don't apply. */
export function driversCfgOf(s: { measure: DriverMeasure | "best"; horizon: DriverHorizon; excess: boolean; control: boolean; minN: number; view: "ticker" | "group"; yIsM: boolean }): { cfg: DriverCfg; effHorizon: DriverHorizon; effExcess: boolean } {
  const { measure, horizon, excess, control, minN, view, yIsM } = s;
  const effHorizon: DriverHorizon = yIsM && horizon === "gap" ? "react" : horizon;
  const effExcess = excess && !yIsM;
  return { cfg: { measure, horizon: effHorizon, excess: effExcess, control, minN, pooled: view === "group" }, effHorizon, effExcess };
}

/** What the reaction is measured as (the table's y). */
export const driversYLabel = (runM: { metric: string } | null, effHorizon: DriverHorizon, effExcess: boolean, benchmark: string): string =>
  runM ? `${runM.metric} change to ${DRIVER_HORIZON_LABELS[effHorizon]}` : `${DRIVER_HORIZON_LABELS[effHorizon]}${effExcess ? ` excess vs ${benchmark}` : ""}`;

/** The table's columns: each one's value a row (the page adds the headers, lib/driversColumns). */
export const DRIVER_COLUMNS: Array<{ key: string; type: "text" | "cat" | "num"; get: (r: DriverRow) => any }> = [
  { key: "label", type: "text", get: (r) => r.label },
  { key: "group", type: "cat", get: (r) => r.group },
  { key: "measure", type: "cat", get: (r) => DRIVER_MEASURE_LABELS[r.measure] },
  { key: "names", type: "num", get: (r) => r.names },
  { key: "n", type: "num", get: (r) => r.n },
  { key: "sign", type: "cat", get: (r) => (r.slope == null ? "—" : r.slope > 0 ? "▲ up" : "▼ down") },
  { key: "slope", type: "num", get: (r) => r.slope },
  { key: "r", type: "num", get: (r) => r.r },
  { key: "r2", type: "num", get: (r) => r.r2 },
  { key: "t", type: "num", get: (r) => r.t },
  { key: "abst", type: "num", get: (r) => (r.t == null ? null : Math.abs(r.t)) },
  { key: "rho", type: "num", get: (r) => r.rho },
  { key: "hit", type: "num", get: (r) => (r.hit == null ? null : r.hit * 100) },
  { key: "partialR", type: "num", get: (r) => r.partialR },
  { key: "latestX", type: "num", get: (r) => r.latest?.x ?? null },
  { key: "latestZ", type: "num", get: (r) => r.latest?.z ?? null },
  { key: "implied", type: "num", get: (r) => r.latest?.implied ?? null },
];

/** A row's value in a column, as the table sorts on it. */
export const driverSortValue = (r: DriverRow, k: string) => { const c = DRIVER_COLUMNS.find((x) => x.key === k); const v = c ? c.get(r) : null; return typeof v === "number" || typeof v === "string" || v == null ? (v as any) : String(v); };
