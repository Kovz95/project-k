// What the optimizer pages' "Screen this config" share when it is saved as a nightly screen: how recent a signal
// has to be, and the line the save dialog shows. No imports: the server reads this too.

/** A page's firing filter: every row, the names firing on the latest bar, or within a count of bars. */
export type ScreenFiringFilter = "all" | "today" | "recent";

/** A saved screen never keeps "all": it is saved as "fired recently". */
export const savedFiringFilter = (f: ScreenFiringFilter): "today" | "recent" => (f === "all" ? "recent" : f);

/** The line the save dialog shows for a screen of one configuration. */
export const firingScreenSummary = (names: number, label: string, firingFilter: ScreenFiringFilter, firingBars: number): string =>
  `Every night: check ${names} name${names === 1 ? "" : "s"} for ${label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`;

/** What the Evaluate tabs' Screen saves (Momentum, Combo, Z-Score): the names, one configuration and its name, the
 *  page's run settings, and the firing window. The nightly screens read this one shape (server/alerts/adapters.ts
 *  evalScreenAdapter). `range` is lib/alerts alertRange's answer. */
export function evalScreenSpec(a: {
  tickers: string[]; cfg: unknown; label: string; range: { datePreset: string; rollingEnd: boolean }; settings: unknown;
  metric?: unknown; firingMode: ScreenFiringFilter; firingN: number;
}) {
  return {
    tickers: a.tickers, cfg: a.cfg, label: a.label, ...a.range,
    settings: a.settings,
    ...(a.metric ? { metric: a.metric } : {}),
    firingMode: savedFiringFilter(a.firingMode), firingN: a.firingN,
  };
}
