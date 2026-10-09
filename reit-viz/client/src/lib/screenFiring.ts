// "Screen this config" firing info — the helpers every optimizer page with a
// Screen run carried as an identical copy (Slow Stoch, HARSI, TVA, ROC, …),
// shared now by those pages and their nightly alerts.
// (RSI Regime and Oscillators keep the same functions in their engine files.)

export type FiringInfo = {
  barsAgo: number | null;
  lastDate: string | null;
  signals: { date: string; direction: "up" | "down" }[];
};
export type FiringFilter = "all" | "today" | "recent";
export const MAX_HANDOFF_SIGNALS = 300;

export function buildFiringInfo(sigs: { index: number; direction: string }[], dates: string[]): FiringInfo {
  const sorted = [...sigs].filter((s) => s.index >= 0 && s.index < dates.length).sort((a, b) => a.index - b.index);
  const last = sorted[sorted.length - 1];
  const dir = (d: string): "up" | "down" => (d === "buy" || d === "long" || d === "up" ? "up" : "down");
  return {
    barsAgo: last ? dates.length - 1 - last.index : null,
    lastDate: last ? dates[last.index] ?? null : null,
    signals: sorted.slice(-MAX_HANDOFF_SIGNALS).map((s) => ({ date: dates[s.index], direction: dir(s.direction) })).filter((s) => !!s.date),
  };
}

export function firingMatches(info: FiringInfo | undefined, arrowToday: boolean, filter: FiringFilter, bars: number): boolean {
  if (filter === "all") return true;
  if (!info) return arrowToday; // no Screen data for this row → fall back to the Live/Current Signal column
  if (info.barsAgo === null) return false;
  return filter === "today" ? info.barsAgo === 0 : info.barsAgo <= Math.max(0, bars);
}
