// What the optimizer pages' "Screen this config" share when it is saved as a nightly screen: how recent a signal
// has to be, and the line the save dialog shows. No imports: the server reads this too.

/** A page's firing filter: every row, the names firing on the latest bar, or within a count of bars. */
export type ScreenFiringFilter = "all" | "today" | "recent";

/** A saved screen never keeps "all": it is saved as "fired recently". */
export const savedFiringFilter = (f: ScreenFiringFilter): "today" | "recent" => (f === "all" ? "recent" : f);

/** The line the save dialog shows for a screen of one configuration. */
export const firingScreenSummary = (names: number, label: string, firingFilter: ScreenFiringFilter, firingBars: number): string =>
  `Every night: check ${names} name${names === 1 ? "" : "s"} for ${label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`;
