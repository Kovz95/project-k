// Long/Short Book history (docs/book-redesign-plan.md §4): saved snapshots and the
// automatic change log, and the book as it stood on any date.
//
// Pure (no imports): the store (lib/bookStore.ts) keeps the log and the snapshots;
// scripts/test-book-history.ts tests this file.
//
// Log entries are ABSOLUTE ("set this position" / "remove this name"), so replaying a
// day's entries on top of a snapshot taken that same day gives the same end-of-day book,
// and only the last entry per (day, name) matters.

export type HistSide = "long" | "short";

export interface HistPosition {
  t: string;
  w: number | null;
  note: string;
  at: string;
}

export interface BookLogEntry {
  /** Local date of the edit (YYYY-MM-DD). */
  d: string;
  /** Epoch ms of the edit (orders entries within a day). */
  ts: number;
  op: "set" | "remove";
  t: string;
  side?: HistSide;
  w?: number | null;
  note?: string;
  at?: string;
}

export interface BookSnapshot {
  id: string;
  /** The date the snapshot stands for (local YYYY-MM-DD; may be backdated). */
  date: string;
  savedAt: number;
  note: string;
  longs: HistPosition[];
  shorts: HistPosition[];
  window: number;
  freq: "daily" | "weekly";
  topK: number;
}

export interface HistBook {
  longs: HistPosition[];
  shorts: HistPosition[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const up = (s: unknown) => String(s ?? "").trim().toUpperCase();
/** Most entries kept (oldest dropped first). Years of daily edits fit well under this. */
export const LOG_MAX = 20000;

function posKey(p: HistPosition, side: HistSide): string {
  return JSON.stringify([side, p.w ?? null, p.note ?? "", p.at ?? ""]);
}

function sideMap(b: HistBook): Map<string, { side: HistSide; p: HistPosition }> {
  const m = new Map<string, { side: HistSide; p: HistPosition }>();
  for (const p of b.longs) m.set(p.t, { side: "long", p });
  for (const p of b.shorts) if (!m.has(p.t)) m.set(p.t, { side: "short", p });
  return m;
}

/** The log entries that turn `prev` into `next` (one per changed name). */
export function diffBook(prev: HistBook, next: HistBook, d: string, ts: number): BookLogEntry[] {
  const a = sideMap(prev), b = sideMap(next);
  const out: BookLogEntry[] = [];
  for (const [t, { side, p }] of b) {
    const old = a.get(t);
    if (old && posKey(old.p, old.side) === posKey(p, side)) continue;
    out.push({ d, ts, op: "set", t, side, w: p.w ?? null, note: p.note ?? "", at: p.at });
  }
  for (const t of a.keys()) if (!b.has(t)) out.push({ d, ts, op: "remove", t });
  return out;
}

/** Entries that record a book with no history yet: each position on its added date. */
export function seedLog(b: HistBook, today: string, ts: number): BookLogEntry[] {
  const out: BookLogEntry[] = [];
  for (const [t, { side, p }] of sideMap(b)) {
    const d = ISO.test(p.at) && p.at <= today ? p.at : today;
    out.push({ d, ts, op: "set", t, side, w: p.w ?? null, note: p.note ?? "", at: p.at });
  }
  return out.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
}

/** Append entries; an earlier entry for the same name on the same day is replaced. */
export function appendLog(log: BookLogEntry[], add: BookLogEntry[]): BookLogEntry[] {
  if (!add.length) return log;
  const drop = new Set(add.map((e) => `${e.d}|${e.t}`));
  const kept = log.filter((e) => !drop.has(`${e.d}|${e.t}`));
  const out = [...kept, ...add];
  return out.length > LOG_MAX ? out.slice(out.length - LOG_MAX) : out;
}

/** Keep only well-formed entries (stored data is never trusted). */
export function normalizeLog(v: unknown): BookLogEntry[] {
  if (!Array.isArray(v)) return [];
  const out: BookLogEntry[] = [];
  for (const e of v as any[]) {
    const t = up(e?.t);
    if (!t || !ISO.test(String(e?.d ?? "")) || (e?.op !== "set" && e?.op !== "remove")) continue;
    if (e.op === "remove") { out.push({ d: e.d, ts: Number(e.ts) || 0, op: "remove", t }); continue; }
    if (e.side !== "long" && e.side !== "short") continue;
    const w = Number(e.w);
    out.push({
      d: e.d, ts: Number(e.ts) || 0, op: "set", t, side: e.side,
      w: e.w === null || e.w === undefined || e.w === "" || !Number.isFinite(w) ? null : w,
      note: typeof e.note === "string" ? e.note : "",
      at: ISO.test(String(e.at ?? "")) ? e.at : e.d,
    });
  }
  return out;
}

function normPositions(v: unknown): HistPosition[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: HistPosition[] = [];
  for (const p of v as any[]) {
    const t = up(p?.t);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const w = Number(p?.w);
    out.push({
      t,
      w: p?.w === null || p?.w === undefined || p?.w === "" || !Number.isFinite(w) ? null : w,
      note: typeof p?.note === "string" ? p.note : "",
      at: ISO.test(String(p?.at ?? "")) ? p.at : "",
    });
  }
  return out;
}

export function normalizeSnapshots(v: unknown): BookSnapshot[] {
  if (!Array.isArray(v)) return [];
  const out: BookSnapshot[] = [];
  const ids = new Set<string>();
  for (const s of v as any[]) {
    const id = typeof s?.id === "string" && s.id ? s.id : "";
    if (!id || ids.has(id) || !ISO.test(String(s?.date ?? ""))) continue;
    ids.add(id);
    const longs = normPositions(s.longs);
    const longSet = new Set(longs.map((p) => p.t));
    out.push({
      id,
      date: s.date,
      savedAt: Number(s.savedAt) || 0,
      note: typeof s.note === "string" ? s.note.slice(0, 500) : "",
      longs,
      shorts: normPositions(s.shorts).filter((p) => !longSet.has(p.t)),
      window: Number(s.window) || 252,
      freq: s.freq === "weekly" ? "weekly" : "daily",
      topK: Number(s.topK) || 5,
    });
  }
  return sortSnapshots(out);
}

/** Newest date first; same date → newest save first. */
export function sortSnapshots(list: BookSnapshot[]): BookSnapshot[] {
  return [...list].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.savedAt - a.savedAt));
}

export interface AsOfBook extends HistBook {
  /** How it was built, for the banner. */
  basis: "snapshot" | "log" | "snapshot+log" | "none";
  /** The snapshot used as the base, if any. */
  snapshot: BookSnapshot | null;
  /** Logged changes replayed on top of the base. */
  changes: number;
  /** Earliest date any record covers ("" when there is none). */
  earliest: string;
}

/**
 * The book at the end of `date`: the newest snapshot dated on or before it, with the
 * logged changes after that snapshot's date (and up to `date`) replayed on top. With no
 * snapshot, the log alone from the start. Same-day log entries are replayed too: they're
 * absolute, so the end-of-day book comes out right either way.
 */
export function bookAsOf(date: string, snapshots: BookSnapshot[], log: BookLogEntry[]): AsOfBook {
  const sorted = sortSnapshots(snapshots);
  const earliest = [sorted.length ? sorted[sorted.length - 1].date : "", log.length ? log.reduce((m, e) => (e.d < m ? e.d : m), log[0].d) : ""]
    .filter(Boolean).sort()[0] ?? "";
  const base = sorted.find((s) => s.date <= date) ?? null;
  const m = new Map<string, { side: HistSide; p: HistPosition }>();
  if (base) {
    for (const p of base.longs) m.set(p.t, { side: "long", p: { ...p } });
    for (const p of base.shorts) if (!m.has(p.t)) m.set(p.t, { side: "short", p: { ...p } });
  }
  const from = base ? base.date : "";
  const entries = log
    .filter((e) => e.d <= date && (!base || e.d >= from))
    .sort((a, b) => (a.d !== b.d ? (a.d < b.d ? -1 : 1) : a.ts - b.ts));
  for (const e of entries) {
    if (e.op === "remove") m.delete(e.t);
    else m.set(e.t, { side: e.side!, p: { t: e.t, w: e.w ?? null, note: e.note ?? "", at: e.at ?? e.d } });
  }
  const longs: HistPosition[] = [], shorts: HistPosition[] = [];
  for (const { side, p } of m.values()) (side === "long" ? longs : shorts).push(p);
  const basis: AsOfBook["basis"] = base ? (entries.length ? "snapshot+log" : "snapshot") : entries.length ? "log" : "none";
  return { longs, shorts, basis, snapshot: base, changes: entries.length, earliest };
}

/** A snapshot of a book, as lib/bookStore's saveBookSnapshot makes one: its positions copied, with the page's window,
 *  frequency and top-K, and a note of at most 500 characters. */
export function bookSnapshotOf(b: HistBook & Pick<BookSnapshot, "window" | "freq" | "topK">, date: string, note: string, id: string, savedAt: number): BookSnapshot {
  return {
    id,
    date,
    savedAt,
    note: note.trim().slice(0, 500),
    longs: b.longs.map((p) => ({ ...p })),
    shorts: b.shorts.map((p) => ({ ...p })),
    window: b.window,
    freq: b.freq,
    topK: b.topK,
  };
}

/** A new snapshot's id (lib/bookStore saveBookSnapshot). */
export const bookSnapshotId = (now: number): string => `s_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Which book the Book page shows: the live one, a saved snapshot, or the book at the end of a day. */
export type BookViewing = { kind: "live" } | { kind: "snap"; id: string } | { kind: "date"; date: string };

export interface BookView {
  longs: HistPosition[];
  shorts: HistPosition[];
  asOf: string;
  snap: BookSnapshot | null;
  basis: "snapshot" | AsOfBook["basis"];
  changes: number;
  earliest: string;
}

/** The Book page's view of a snapshot or a day (pages/Book.tsx): null for the live book, and for a snapshot that has
 *  gone. A day is read from the stored log; with none yet, the current book stands in, each name from its added date. */
export function bookViewOf(viewing: BookViewing, snapshots: BookSnapshot[], storeBook: HistBook & { log?: BookLogEntry[] }, today: string): BookView | null {
  if (viewing.kind === "snap") {
    const s = snapshots.find((x) => x.id === viewing.id);
    if (s) return { longs: s.longs, shorts: s.shorts, asOf: s.date, snap: s as BookSnapshot | null, basis: "snapshot" as const, changes: 0, earliest: "" };
  }
  if (viewing.kind === "date") {
    const log = storeBook.log?.length ? storeBook.log : [];
    const live = { longs: storeBook.longs, shorts: storeBook.shorts };
    // With no log yet, the current book stands in (each name from its added date).
    const seeded = log.length ? log : live.longs.concat(live.shorts).map((p) => ({
      d: p.at && p.at <= today ? p.at : today, ts: 0, op: "set" as const, t: p.t,
      side: (live.longs.includes(p) ? "long" : "short") as HistSide, w: p.w, note: p.note, at: p.at,
    }));
    const b = bookAsOf(viewing.date, snapshots, seeded);
    return { longs: b.longs, shorts: b.shorts, asOf: viewing.date, snap: b.snapshot, basis: b.basis, changes: b.changes, earliest: b.earliest };
  }
  return null;
}

/** What changed from `then` to `now`: names added, removed and flipped. */
export function bookChanges(then: HistBook, now: HistBook): { added: { t: string; side: HistSide }[]; removed: { t: string; side: HistSide }[]; flipped: { t: string; from: HistSide; to: HistSide }[] } {
  const a = sideMap(then), b = sideMap(now);
  const added: { t: string; side: HistSide }[] = [], removed: { t: string; side: HistSide }[] = [], flipped: { t: string; from: HistSide; to: HistSide }[] = [];
  for (const [t, { side }] of b) {
    const o = a.get(t);
    if (!o) added.push({ t, side });
    else if (o.side !== side) flipped.push({ t, from: o.side, to: side });
  }
  for (const [t, { side }] of a) if (!b.has(t)) removed.push({ t, side });
  return { added, removed, flipped };
}
