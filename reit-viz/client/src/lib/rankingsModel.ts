// Weekly Ranks rankings: the data model and the migration from the old per-mode
// lists (docs/weekly-ranks-rebuild-plan.md §1.3–§1.4).
//
// A ranking is the order, calls, ties, notes, log, snapshots and automatic history
// ATTACHED TO A SOURCE: a basket (`basket:<id>`, saved or auto) or the Long/Short Book
// (`book:all` / `book:long` / `book:short`). Membership is never stored here: the
// page reconciles `order` against the source's current members.
//
// PURE and dependency-free (relative + type-only imports) so
// scripts/test-rank-trends.ts runs it under tsx.
import type { CallEvent, CallMeta, CallSrc, HistSnapshot } from "./rankHistory";
import { appendLog, noteLastAdd, pinKey, tieKey } from "./rankCalls";
import { pairKey } from "./convictionGraph";
import { normalizeHistory, recordPoint, thinHistory, type RankPoint } from "./rankTrends";

export type BookKey = "book:all" | "book:long" | "book:short";
export const BOOK_KEYS: readonly BookKey[] = ["book:all", "book:long", "book:short"];
export const BOOK_KEY_LABEL: Record<BookKey, string> = {
  "book:all": "Long/Short Book",
  "book:long": "Long/Short Book · Longs",
  "book:short": "Long/Short Book · Shorts",
};
export const isBookKey = (k: string): k is BookKey => (BOOK_KEYS as readonly string[]).includes(k);
export const basketKey = (id: string): string => `basket:${id}`;
export const basketIdOfKey = (k: string): string | null => (k.startsWith("basket:") ? k.slice(7) : null);

export interface Ranking {
  /** Display name as of the last save (the basket's name, or the Book's). Lets other
   *  pages (Pair Rank) and a detached ranking show a name without the basket. */
  label: string;
  order: string[];
  pins: Array<[string, string]>;
  ties: Array<[string, string]>;
  pinMeta: Record<string, CallMeta>;
  tieMeta: Record<string, CallMeta>;
  log: CallEvent[];
  snapshots: HistSnapshot[];
  compareId: string;
  /** Provenance note (a Pair Rank hand-off). */
  note?: string;
  /** Automatic history: one point per day the order changed (lib/rankTrends). */
  history: RankPoint[];
  updatedAt?: string;
}

export interface RankingsBlob {
  v: 2;
  /** The source the page last showed. */
  activeKey: string;
  rankings: Record<string, Ranking>;
  /** Old list id → ranking key, so saved workspaces and Pair Rank picks still resolve. */
  legacyIds?: Record<string, string>;
  /** ISO time each data mode's old lists were folded in (once per mode). */
  migrated?: { bloomberg?: string; factset?: string };
}

export const emptyBlob = (): RankingsBlob => ({ v: 2, activeKey: "", rankings: {} });

export function emptyRanking(label = ""): Ranking {
  return { label, order: [], pins: [], ties: [], pinMeta: {}, tieMeta: {}, log: [], snapshots: [], compareId: "", history: [] };
}

// ── The Weekly Ranks page's working ranking (pages/WeeklyRanks.tsx), moved as it stood: what the page loads, how it
// follows the source's names, how a whole order is put in, and what it saves. The page and the server's tools share it.

/** What the page edits of one ranking. */
export interface RankingWorking {
  order: string[];
  pins: Array<[string, string]>;
  ties: Array<[string, string]>;
  pinMeta: Record<string, CallMeta>;
  tieMeta: Record<string, CallMeta>;
  log: CallEvent[];
  snapshots: HistSnapshot[];
  compareId: string;
  note: string;
}

/** The page's loadRankingIntoWorking: a ranking's fields, or an empty ranking's. */
export function workingOf(r: Ranking | undefined): RankingWorking {
  const x = r ?? emptyRanking();
  return { order: x.order, pins: x.pins, ties: x.ties, pinMeta: x.pinMeta, tieMeta: x.tieMeta, log: x.log, snapshots: x.snapshots, compareId: x.compareId, note: x.note ?? "" };
}

/** The order against the source's members: existing ranks kept, newcomers appended (a "to place" tail), names that
 *  left dropped. The same array when nothing changes. */
export function reconciledOrder(prev: string[], members: string[]): string[] {
  const uniq = [...new Set(members)];
  const memberSet = new Set(uniq);
  const kept = prev.filter((t) => memberSet.has(t));
  const keptSet = new Set(kept);
  const next = [...kept, ...uniq.filter((t) => !keptSet.has(t))];
  if (next.length === prev.length && next.every((t, i) => t === prev[i])) return prev;
  return next;
}

/** The calls with a name no longer among the source's members. */
export function callsOutside(pins: Array<[string, string]>, ties: Array<[string, string]>, members: string[]): { pins: Array<[string, string]>; ties: Array<[string, string]> } {
  const memberSet = new Set(members);
  return {
    pins: pins.filter(([a, b]) => !(memberSet.has(a) && memberSet.has(b))),
    ties: ties.filter(([a, b]) => !(memberSet.has(a) && memberSet.has(b))),
  };
}

// The page's dropCalls, a field at a time (the page applies each to its own state): the calls' keys, each list and
// meta without them (the same object when nothing goes), and the log's removals with each call's note.
export function goneCallKeys(gonePins: Array<[string, string]>, goneTies: Array<[string, string]>): { pk: Set<string>; tk: Set<string> } {
  return { pk: new Set(gonePins.map(([a, b]) => pinKey(a, b))), tk: new Set(goneTies.map(([a, b]) => tieKey(a, b))) };
}
export function pinsWithout(p: Array<[string, string]>, pk: Set<string>): Array<[string, string]> {
  const n = p.filter(([a, b]) => !pk.has(pinKey(a, b))); return n.length === p.length ? p : n;
}
export function tiesWithout(t: Array<[string, string]>, tk: Set<string>): Array<[string, string]> {
  const n = t.filter(([a, b]) => !tk.has(tieKey(a, b))); return n.length === t.length ? t : n;
}
export function metaWithout(m: Record<string, CallMeta>, keys: Set<string>): Record<string, CallMeta> {
  if (![...keys].some((k) => k in m)) return m; const n = { ...m }; keys.forEach((k) => delete n[k]); return n;
}
export function removalEvents(gonePins: Array<[string, string]>, goneTies: Array<[string, string]>, pm: Record<string, CallMeta>, tm: Record<string, CallMeta>, src: CallSrc, at: string): CallEvent[] {
  return [
    ...gonePins.map(([a, b]) => ({ at, kind: "pin" as const, a, b, op: "remove" as const, src, note: pm[pinKey(a, b)]?.note })),
    ...goneTies.map(([a, b]) => ({ at, kind: "tie" as const, a, b, op: "remove" as const, src, note: tm[tieKey(a, b)]?.note })),
  ];
}

/** dropCalls on a working ranking at once (the server's tools): the calls taken out with their meta, each logged as
 *  removed from `src`. */
export function withoutCalls<W extends Pick<RankingWorking, "pins" | "ties" | "pinMeta" | "tieMeta" | "log">>(w: W, gonePins: Array<[string, string]>, goneTies: Array<[string, string]>, src: CallSrc, at: string): W {
  if (!gonePins.length && !goneTies.length) return w;
  const { pk, tk } = goneCallKeys(gonePins, goneTies);
  return {
    ...w, pins: pinsWithout(w.pins, pk), ties: tiesWithout(w.ties, tk), pinMeta: metaWithout(w.pinMeta, pk), tieMeta: metaWithout(w.tieMeta, tk),
    log: appendLog(w.log, ...removalEvents(gonePins, goneTies, w.pinMeta, w.tieMeta, src, at)),
  };
}

// The page's calls (addPin, addTie, delTie, setCallNote), a field at a time as the page applies them: whether a call
// would be new, each list with it, its logged add, delTie's matches and a call's meta with its note.
export const pinIsNew = (pins: Array<[string, string]>, winner: string, loser: string): boolean => !(winner === loser || pins.some(([a, b]) => a === winner && b === loser));
export const pinsWith = (p: Array<[string, string]>, winner: string, loser: string): Array<[string, string]> => (p.some(([a, b]) => a === winner && b === loser) ? p : [...p, [winner, loser]]);
export const tieIsNew = (ties: Array<[string, string]>, a: string, b: string): boolean => !(a === b || ties.some(([x, y]) => pairKey(x, y) === pairKey(a, b)));
export const tiesWith = (t: Array<[string, string]>, a: string, b: string): Array<[string, string]> => (t.some(([x, y]) => pairKey(x, y) === pairKey(a, b)) ? t : [...t, [a, b]]);
export const callAdded = (kind: "pin" | "tie", a: string, b: string, src: CallSrc, at: string): CallEvent => ({ at, kind, a, b, op: "add", src });
export const tiesOf = (ties: Array<[string, string]>, a: string, b: string): Array<[string, string]> => ties.filter(([x, y]) => pairKey(x, y) === pairKey(a, b));
/** A live call's note set or cleared (`txt` trimmed): a legacy call has no stamp, and the note alone is fine. */
export function metaWithNote(m: Record<string, CallMeta>, k: string, txt: string): Record<string, CallMeta> {
  const cur = m[k] ?? { at: "" };
  return { ...m, [k]: { ...cur, note: txt || undefined } };
}

/** The calls on a working ranking at once (the server's tools), as the page's handlers make them. false when the call
 *  isn't new (the page's addPin and addTie answer false). */
export function withPin<W extends Pick<RankingWorking, "pins" | "pinMeta" | "log">>(w: W, winner: string, loser: string, src: CallSrc, at: string): W | false {
  if (!pinIsNew(w.pins, winner, loser)) return false;
  return { ...w, pins: pinsWith(w.pins, winner, loser), pinMeta: { ...w.pinMeta, [pinKey(winner, loser)]: { at } }, log: appendLog(w.log, callAdded("pin", winner, loser, src, at)) };
}
export function withTie<W extends Pick<RankingWorking, "ties" | "tieMeta" | "log">>(w: W, a: string, b: string, src: CallSrc, at: string): W | false {
  if (!tieIsNew(w.ties, a, b)) return false;
  return { ...w, ties: tiesWith(w.ties, a, b), tieMeta: { ...w.tieMeta, [tieKey(a, b)]: { at } }, log: appendLog(w.log, callAdded("tie", a, b, src, at)) };
}
/** setCallNote: the note on the live call and on its latest logged add. */
export function withCallNote<W extends Pick<RankingWorking, "pinMeta" | "tieMeta" | "log">>(w: W, kind: "pin" | "tie", a: string, b: string, note: string): W {
  const k = kind === "pin" ? pinKey(a, b) : tieKey(a, b);
  const txt = note.trim();
  return { ...w, ...(kind === "pin" ? { pinMeta: metaWithNote(w.pinMeta, k, txt) } : { tieMeta: metaWithNote(w.tieMeta, k, txt) }), log: noteLastAdd(w.log, kind, a, b, txt) };
}

/** History › Load this order: `first`'s names still in `order` go first in its order, the rest after in theirs. */
export function orderWithFirst(first: string[], order: string[]): string[] {
  const inList = new Set(order);
  // Names no longer in the list can't be ranked; names added since go to the tail.
  const kept = first.filter((t) => inList.has(t));
  const keptSet = new Set(kept);
  return [...kept, ...order.filter((t) => !keptSet.has(t))];
}

/** What the page saves for a ranking from its working state: today's order recorded in the automatic history, the
 *  label kept when the source has none. null when it is the stored one already (nothing to save). */
export function mirroredRanking(prev: Ranking | undefined, w: RankingWorking, label: string, today: string, now: string): Ranking | null {
  const base = prev ?? emptyRanking(label);
  const history = thinHistory(recordPoint(base.history, today, w.order), today);
  const next: Ranking = { ...base, label: label || base.label, order: w.order, pins: w.pins, ties: w.ties, pinMeta: w.pinMeta, tieMeta: w.tieMeta, log: w.log, snapshots: w.snapshots, compareId: w.compareId, history };
  if (w.note) next.note = w.note; else delete next.note;
  const sig = (r: Ranking) => JSON.stringify({ ...r, updatedAt: undefined });
  if (prev && sig(prev) === sig(next)) return null;
  return { ...next, updatedAt: now };
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const pairArr = (v: unknown): Array<[string, string]> =>
  Array.isArray(v) ? v.filter((p): p is [string, string] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string").map(([a, b]) => [a, b]) : [];
const obj = <T,>(v: unknown): Record<string, T> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {});

export function normalizeRanking(v: unknown): Ranking | null {
  if (!v || typeof v !== "object") return null;
  const r = v as any;
  return {
    label: typeof r.label === "string" ? r.label : "",
    order: strArr(r.order),
    pins: pairArr(r.pins),
    ties: pairArr(r.ties),
    pinMeta: obj<CallMeta>(r.pinMeta),
    tieMeta: obj<CallMeta>(r.tieMeta),
    log: Array.isArray(r.log) ? r.log : [],
    snapshots: Array.isArray(r.snapshots) ? r.snapshots.filter((s: any) => s && typeof s.id === "string" && Array.isArray(s.order)) : [],
    compareId: typeof r.compareId === "string" ? r.compareId : "",
    ...(typeof r.note === "string" && r.note ? { note: r.note } : {}),
    history: normalizeHistory(r.history),
    ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}),
  };
}

export function normalizeBlob(v: unknown): RankingsBlob {
  const b = (v && typeof v === "object" ? v : {}) as any;
  const rankings: Record<string, Ranking> = {};
  for (const [k, r] of Object.entries(obj<unknown>(b.rankings))) {
    const n = normalizeRanking(r);
    if (n) rankings[k] = n;
  }
  const out: RankingsBlob = { v: 2, activeKey: typeof b.activeKey === "string" ? b.activeKey : "", rankings };
  const legacy = obj<string>(b.legacyIds);
  if (Object.keys(legacy).length) out.legacyIds = Object.fromEntries(Object.entries(legacy).filter(([, x]) => typeof x === "string"));
  const m = obj<string>(b.migrated);
  if (typeof m.bloomberg === "string" || typeof m.factset === "string") {
    out.migrated = {
      ...(typeof m.bloomberg === "string" ? { bloomberg: m.bloomberg } : {}),
      ...(typeof m.factset === "string" ? { factset: m.factset } : {}),
    };
  }
  return out;
}

/** True when a ranking holds anything worth keeping beyond an empty order. */
export function rankingHasContent(r: Ranking): boolean {
  return r.order.length > 0 || r.pins.length > 0 || r.ties.length > 0 || r.snapshots.length > 0 || r.log.length > 0;
}

/** A free basket name: `base`, else `base (ranked)`, `base (ranked 2)`… */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  const b = base.trim() || "Ranked names";
  if (!taken.has(b)) return b;
  for (let k = 1; ; k++) {
    const name = k === 1 ? `${b} (ranked)` : `${b} (ranked ${k})`;
    if (!taken.has(name)) return name;
  }
}

// ── Migration from the old per-mode lists ──────────────────────────────────

export interface LegacyList {
  id: string;
  name: string;
  order?: string[];
  pins?: Array<[string, string]>;
  ties?: Array<[string, string]>;
  extras?: string[];
  removed?: string[];
  basketId?: string;
  compareId?: string;
  snapshots?: HistSnapshot[];
  note?: string;
  pinMeta?: Record<string, CallMeta>;
  tieMeta?: Record<string, CallMeta>;
  log?: CallEvent[];
}

export interface BasketLite {
  id: string;
  name: string;
  tickers: string[];
  /** True for derived auto baskets (read-only, mode-specific). */
  auto?: boolean;
}

export interface BasketToCreate {
  id: string;
  name: string;
  tickers: string[];
  /** The data mode the list came from (the new basket is tagged with it). */
  dataMode: "bloomberg" | "factset";
}

export interface MigrationResult {
  blob: RankingsBlob;
  create: BasketToCreate[];
  /** One line per list, for the console / probes. */
  report: string[];
}

/** What makes two migrated lists the same ranking (the FactSet copy of a Bloomberg list). */
const contentSig = (r: Pick<Ranking, "order" | "pins" | "ties" | "snapshots" | "log">): string =>
  JSON.stringify([r.order, r.pins, r.ties, r.snapshots.map((s) => [s.id, s.date, s.order]), r.log.length]);

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  const s = new Set(a.map((t) => t.toUpperCase()));
  return b.every((t) => s.has(t.toUpperCase()));
};

/**
 * Fold one data mode's lists into the rankings blob. Lossless: every list's order,
 * calls, ties, notes, log and snapshots carry over unchanged.
 *  - A list on a saved basket whose hand adds / removals no longer change anything
 *    attaches to that basket.
 *  - Otherwise (hand-edited, an auto basket, no basket, a deleted basket) a saved
 *    basket is created holding the list's ranked names (its order),
 *    under the list's name (or a free variant of it). A saved basket with that exact
 *    name AND the same names is reused, so a second run never duplicates it.
 *  - A list whose content matches a ranking already migrated (the FactSet copy of a
 *    Bloomberg list) maps onto that ranking instead of becoming a second one.
 *  - Empty lists are skipped.
 */
export function migrateLists(
  blobIn: RankingsBlob,
  lists: readonly LegacyList[],
  opts: {
    mode: "bloomberg" | "factset";
    baskets: readonly BasketLite[];
    /** The id the next new basket gets. */
    makeId: () => string;
    now: string;
    /** That mode's active list (becomes the active ranking if none is set). */
    legacyActiveId?: string;
  },
): MigrationResult {
  const blob: RankingsBlob = {
    ...blobIn,
    rankings: { ...blobIn.rankings },
    legacyIds: { ...(blobIn.legacyIds ?? {}) },
    migrated: { ...(blobIn.migrated ?? {}), [opts.mode]: opts.now },
  };
  const create: BasketToCreate[] = [];
  const report: string[] = [];
  const saved = opts.baskets.filter((b) => !b.auto);
  const takenNames = new Set(saved.map((b) => b.name));
  const sigToKey = new Map<string, string>();
  for (const [k, r] of Object.entries(blob.rankings)) sigToKey.set(contentSig(r), k);

  for (const l of lists) {
    if (!l || typeof l.id !== "string") continue;
    const r: Ranking = {
      label: String(l.name ?? "").trim() || "Ranked names",
      order: strArr(l.order),
      pins: pairArr(l.pins),
      ties: pairArr(l.ties),
      pinMeta: obj<CallMeta>(l.pinMeta),
      tieMeta: obj<CallMeta>(l.tieMeta),
      log: Array.isArray(l.log) ? l.log : [],
      snapshots: Array.isArray(l.snapshots) ? l.snapshots : [],
      compareId: typeof l.compareId === "string" ? l.compareId : "",
      ...(typeof l.note === "string" && l.note ? { note: l.note } : {}),
      history: [],
      updatedAt: opts.now,
    };
    if (!rankingHasContent(r)) { report.push(`skip empty list "${r.label}"`); continue; }
    const sig = contentSig(r);
    const dup = sigToKey.get(sig);
    if (dup) {
      blob.legacyIds![l.id] = dup;
      report.push(`"${r.label}" (${opts.mode}) is the same ranking as ${dup}: folded in`);
      continue;
    }
    const src = l.basketId ? opts.baskets.find((b) => b.id === l.basketId) : undefined;
    // Hand edits that still change anything: an added name the basket doesn't hold,
    // or a removed name it does. Stale ones (added since, removed since) don't count.
    const members = new Set((src?.tickers ?? []).map((t) => t.toUpperCase()));
    const handEdited = strArr(l.extras).some((t) => !members.has(t.toUpperCase())) || strArr(l.removed).some((t) => members.has(t.toUpperCase()));
    let key: string | null = null;
    // Only SAVED baskets are attached to: rankings are shared by both data modes, and
    // auto baskets are rebuilt per mode (an auto id may not exist in the other one).
    if (src && !src.auto && !handEdited && !blob.rankings[basketKey(src.id)]) {
      key = basketKey(src.id);
      r.label = src.name;
      report.push(`"${l.name}" → existing basket "${src.name}"`);
    } else {
      const reuse = saved.find((b) => b.name === r.label && sameSet(b.tickers, r.order) && !blob.rankings[basketKey(b.id)]);
      if (reuse) {
        key = basketKey(reuse.id);
        report.push(`"${l.name}" → saved basket "${reuse.name}" (same names, reused)`);
      } else {
        const name = uniqueName(r.label, takenNames);
        takenNames.add(name);
        const id = opts.makeId();
        create.push({ id, name, tickers: r.order.map((t) => t.toUpperCase()), dataMode: opts.mode });
        key = basketKey(id);
        r.label = name;
        report.push(`"${l.name}" → new saved basket "${name}" (${r.order.length} names)`);
      }
    }
    blob.rankings[key] = r;
    blob.legacyIds![l.id] = key;
    sigToKey.set(sig, key);
  }
  if (!blob.activeKey && opts.legacyActiveId && blob.legacyIds![opts.legacyActiveId]) blob.activeKey = blob.legacyIds![opts.legacyActiveId];
  if (!Object.keys(blob.legacyIds!).length) delete blob.legacyIds;
  return { blob, create, report };
}
