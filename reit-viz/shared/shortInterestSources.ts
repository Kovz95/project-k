// Short Interest's two sources (docs/finra-short-interest-plan.md) and the
// scans the tab makes (docs/finra-si-check-plan.md): shared so the server can
// keep exactly those scans warm (server/scanPrewarm.ts pinScans).

/** "workbook" = the uploaded workbook's Short Interest% (the default);
 *  "finra" = FINRA consolidated short interest (server/finraShortInterest.ts). */
export type SiSource = "workbook" | "finra";

export const SI_SOURCES: Record<SiSource, { label: string; level: string; d1W: string; d1M: string; d3M: string; d6M: string; dtc?: string; shares?: string }> = {
  workbook: { label: "Workbook", level: "Short Interest%", d1W: "SI Δ Last Report", d1M: "SI Δ 1M", d3M: "SI Δ 3M", d6M: "SI Δ 6M" },
  finra: {
    label: "FINRA", level: "Short Interest% (FINRA)", d1W: "SI Δ Last Report (FINRA)", d1M: "SI Δ 1M (FINRA)", d3M: "SI Δ 3M (FINRA)", d6M: "SI Δ 6M (FINRA)",
    dtc: "Days to Cover (FINRA)", shares: "Shares Short (FINRA)",
  },
};

export const isSiSource = (v: unknown): v is SiSource => v === "workbook" || v === "finra";

/** Every latest value the tab shows, both sources, in one fixed order: ONE
 *  /api/batch-metrics scan, so switching source needs no new scan (seven
 *  separate cold scans took 39 s on prod after a restart, the table empty). */
export const SI_LATEST_METRICS: readonly string[] = (["workbook", "finra"] as const).flatMap((s) => {
  const x = SI_SOURCES[s];
  return [x.level, x.d1W, x.d1M, x.d3M, x.d6M, ...(x.dtc ? [x.dtc] : []), ...(x.shares ? [x.shares] : [])];
});

/** The scans the tab makes, as the server's prewarm replays them (dateIdx -1 = the latest date). */
export const SI_PREWARM_SCANS: { method: "POST"; path: string; body: Record<string, unknown> }[] = [
  { method: "POST", path: "/api/batch-metrics", body: { metrics: [...SI_LATEST_METRICS], dateIdx: -1, avgDays: 0 } },
  ...(["workbook", "finra"] as const).map((s) => ({ method: "POST" as const, path: "/api/batch-series", body: { metrics: [SI_SOURCES[s].level] } })),
];
