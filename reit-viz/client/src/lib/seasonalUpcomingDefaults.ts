// Seasonal Patterns' Upcoming panel (Event Lab › Performance): its alert's reopen kind, its look-ahead menu and the
// state it opens with, moved as they stood out of pages/eventlab/PerfFamily.tsx so the connector
// (server/mcp/pageScreens.ts) reads them on the server's own thread. Pure.

/** presetKey of the seasonal-upcoming alert: Performance reopens on Seasonal Patterns with the panel's settings. */
export const SEASONAL_ALERT_KEY = "page:seasonal-upcoming";

export const LOOKAHEAD_OPTIONS = [
  { label: "2 weeks", days: 14 },
  { label: "30 days", days: 30 },
  { label: "60 days", days: 60 },
  { label: "90 days", days: 90 },
];

export type UpcomingSortKey = "starts" | "avg" | "median" | "win" | "n" | "t" | "ticker" | "status" | "name" | "dir" | "window" | "now" | "course" | "rest";
export type UpcomingDir = "all" | "bullish" | "bearish";
export const UPCOMING_DIRS: readonly UpcomingDir[] = ["all", "bullish", "bearish"];

/** The panel's controls as it opens (default order: active first, then soonest start). */
export const UPCOMING_DEFAULTS = {
  lookaheadDays: 30, collapsed: false, tall: false, dirFilter: "all" as UpcomingDir, search: "",
  sortKey: "starts" as UpcomingSortKey, sortAsc: true,
};
