// Universe › Global's choices (pages/GlobalUniverseExplorer.tsx), moved out of the page on 2026-12-26 as they stood,
// so the MCP connector's page run (global_universe) offers the page's own. Pure: no imports.

/** The page's opening choices: the largest companies first, every report. */
export const GLOBAL_DEFAULTS = { sort: { key: "marketCapMM", dir: "desc" as "asc" | "desc" }, reportedOnly: false, reportedWithinDays: 14 };
/** "Reported in the last" choices (0 = any report on record). */
export const REPORTED_WITHIN_DAYS = [7, 14, 30, 90, 0];
