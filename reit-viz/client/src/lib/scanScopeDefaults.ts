// What the scanner pages share off the page (Gap Fill, Fibonacci, …): the date presets their menus offer and the
// saved form of "exactly these names" in a group scope. Pure: the connector reads it on the server's own thread.

/** The scanners' date presets (lib/datePresets DATE_PRESETS' keys, held to them by a test). */
export const SCAN_DATE_PRESETS = ["3m", "6m", "1y", "2y", "3y", "5y", "10y"] as const;

/** A group scope (lib/useGroupScope serialize) that is these names and nothing else: a blank start, no group
 *  picked, each name typed. Restoring it (lib/groupScope savedScopeFields, applyScope) gives those names back. */
export const typedNamesScope = (names: string[]) => ({
  source: "workbook" as const, filters: {}, nations: [] as string[], exchanges: [] as string[], manual: names, limit: null, start: "blank" as const,
});
/** A group scope that is every workbook name: nothing picked, nothing typed, and "nothing picked" means everything. */
export const wholeWorkbookScope = () => ({
  source: "workbook" as const, filters: {}, nations: [] as string[], exchanges: [] as string[], manual: [] as string[], limit: null, start: "all" as const,
});
