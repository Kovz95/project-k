// Daily Ranks' size limit and the absolute reading's words (moved from lib/dailyRank.ts as they stood, which re-exports
// them): pure, so the connector reads them without loading Pair Rank and the engine.

/** Above this, past days are filled in weekly and the 10-year test covers fewer months. */
export const LARGE_NAMES = 200;

export type Reading = "up" | "leanUp" | "flat" | "leanDown" | "down";
export const READING_LABEL: Record<Reading, string> = { up: "Up", leanUp: "Lean up", flat: "Flat", leanDown: "Lean down", down: "Down" };
export const readingOf = (a: number): Reading => (a >= 50 ? "up" : a >= 20 ? "leanUp" : a > -20 ? "flat" : a > -50 ? "leanDown" : "down");
