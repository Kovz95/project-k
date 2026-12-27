// The Book's positions as the Book's store reads any stored value (moved from lib/bookStore.ts as it stood), so the
// connector reads the Book's sides as the pages do. `today` is the day a position without one was added (the store's
// bookToday, in the browser's zone).
export interface BookPosition {
  /** Upper-case symbol (workbook ticker, Global price symbol or any Yahoo symbol). */
  t: string;
  /** Size in % of capital; null = not set. */
  w: number | null;
  note: string;
  /** Date added (local YYYY-MM-DD) — the since-added return starts at that day's close. */
  at: string;
}

export function normPositions(v: unknown, today: () => string): BookPosition[] {
  if (!Array.isArray(v)) return [];
  const out: BookPosition[] = [];
  const seen = new Set<string>();
  for (const p of v as any[]) {
    const t = String(p?.t ?? "").trim().toUpperCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const w = Number(p?.w);
    out.push({
      t,
      w: p?.w === null || p?.w === undefined || p?.w === "" || !Number.isFinite(w) ? null : w,
      note: typeof p?.note === "string" ? p.note : "",
      at: typeof p?.at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.at) ? p.at : today(),
    });
  }
  return out;
}

/** A stored Book's longs and shorts: a name sits on one side only (long, when stored on both). */
export function bookSides(v: any, today: () => string): { longs: BookPosition[]; shorts: BookPosition[] } {
  const longs = normPositions(v.longs, today);
  const longSet = new Set(longs.map((p) => p.t));
  return { longs, shorts: normPositions(v.shorts, today).filter((p) => !longSet.has(p.t)) }; // a name sits on one side only
}
