// The Fundamentals tear sheet's "Alert me" (the nightly screen `fundamentals-print`, server/alerts/adapters.ts): every
// company with uploaded fundamentals, a hit the night a new quarter or fiscal year prints. Moved out of
// components/FundamentalsTearSheet.tsx as it stood, so that the connector's nightly screen (server/mcp/pageScreens.ts)
// saves the page's own. It loads nothing.

/** Its name on Nightly Screens, as the tear sheet's "Alert me" offers it. */
export const FUNDAMENTAL_PRINTS_NAME = "Fundamental prints";

/** The spec it saves, and what its dialog says of it (`coveredCount`: the companies with fundamentals today). */
export const fundamentalPrintsScreen = (coveredCount: number) => ({
  spec: { scope: "all", windowDays: 7 },
  summary: `Every company with uploaded fundamentals (${coveredCount} today, new uploads included): a hit the night a new quarter or fiscal year prints, with the headline reported numbers and their YoY.`,
});
