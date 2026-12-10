// Weekly Ranks call history — dated calls, the call log, and what is known about
// one pair over time. docs/weekly-ranks-history-plan.md §0–§2.
//
// PURE but for "today", which is the date in the app's time zone (lib/timeZone);
// it runs standalone under `npx tsx scripts/test-rank-history.ts`.
//
// Vocabulary: a PIN is a strict call `a ▸ b` (a ranks above b); a TIE is `a ≈ b`.
// Every call carries meta { at, note } while it is live, and every add / remove
// is appended to the list's call log, so a retracted call is still on record.

import { dayInZone } from "@/lib/timeFormat";
import { currentTimeZone } from "@/lib/timeZone";

export interface CallMeta {
  /** ISO datetime the call was made. */
  at: string;
  note?: string;
}

export type CallSrc = "row" | "duel" | "import" | "book";

export interface CallEvent {
  at: string;
  kind: "pin" | "tie";
  /** pin: a ▸ b. tie: unordered. */
  a: string;
  b: string;
  op: "add" | "remove";
  /** row / duel = made on the page; import = Pair Rank hand-off; book = the call
   *  went because one of its names left the book. */
  src?: CallSrc;
  note?: string;
}

export interface HistSnapshot {
  id: string;
  name: string;
  /** YYYY-MM-DD the ranking is dated (local date; earlier than savedAt when backdated). */
  date: string;
  order: string[];
  pins: Array<[string, string]>;
  ties?: Array<[string, string]>;
  savedAt?: string;
  backdated?: boolean;
  pinMeta?: Record<string, CallMeta>;
  tieMeta?: Record<string, CallMeta>;
}

/** Newest events kept per list. */
export const LOG_CAP = 5000;

export function pinKey(a: string, b: string): string { return `${a}>${b}`; }
export function tieKey(a: string, b: string): string { return a < b ? `${a}≈${b}` : `${b}≈${a}`; }

/** Calendar date (YYYY-MM-DD) of a Date in the app's time zone — never the UTC date. */
export function localDate(d: Date = new Date()): string {
  return dayInZone(d, currentTimeZone());
}

/** Local calendar date of an ISO datetime ("" when unparseable). */
export function dateOfAt(at: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const d = new Date(at);
  return isNaN(d.getTime()) ? "" : localDate(d);
}

/** Snapshots in date order (savedAt breaks a same-day tie; stable otherwise). */
export function sortSnapshots<T extends HistSnapshot>(snaps: T[]): T[] {
  return snaps
    .map((s, i) => ({ s, i }))
    .sort((x, y) => x.s.date.localeCompare(y.s.date) || (x.s.savedAt ?? "").localeCompare(y.s.savedAt ?? "") || x.i - y.i)
    .map((x) => x.s);
}

const sameTie = (x: [string, string], a: string, b: string) => (x[0] === a && x[1] === b) || (x[0] === b && x[1] === a);

/** The date a snapshot proves its CALLS existed by. A backdated snapshot dates its
 *  order to the past, but its calls are copies of the live calls when it was
 *  saved — so they only count from the save day, never the backdated date. */
export function callEvidenceDate(s: HistSnapshot): string {
  if (s.backdated && s.savedAt) return dateOfAt(s.savedAt) || s.date;
  return s.date;
}

/** Earliest snapshot evidence date that holds this call, or null. */
export function firstSeenIn(snapshots: HistSnapshot[], kind: "pin" | "tie", a: string, b: string): string | null {
  let best: string | null = null;
  for (const s of snapshots) {
    const has = kind === "pin"
      ? (s.pins ?? []).some(([x, y]) => x === a && y === b)
      : (s.ties ?? []).some((t) => sameTie(t, a, b));
    const d = callEvidenceDate(s);
    if (has && (best == null || d < best)) best = d;
  }
  return best;
}

export interface CallDate {
  /** YYYY-MM-DD, or null when nothing dates the call. */
  date: string | null;
  /** true = not stamped when made; `date` is the first snapshot that holds it ("by <date>"). */
  inferred: boolean;
}

/** When a live call was made: its meta stamp, else the first snapshot holding it. */
export function callDate(kind: "pin" | "tie", a: string, b: string, meta: CallMeta | undefined, snapshots: HistSnapshot[]): CallDate {
  if (meta?.at) { const d = dateOfAt(meta.at); if (d) return { date: d, inferred: false }; }
  const seen = firstSeenIn(snapshots, kind, a, b);
  return { date: seen, inferred: seen != null };
}

/** Append an event, keeping the newest LOG_CAP. */
export function appendLog(log: CallEvent[], ...evs: CallEvent[]): CallEvent[] {
  const next = [...log, ...evs];
  return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
}

/** Drop the most recent `add` of this call (duel Undo: the mis-click never happened). */
export function dropLastAdd(log: CallEvent[], kind: "pin" | "tie", a: string, b: string): CallEvent[] {
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e.op !== "add" || e.kind !== kind) continue;
    const match = kind === "pin" ? e.a === a && e.b === b : sameTie([e.a, e.b], a, b);
    if (match) return [...log.slice(0, i), ...log.slice(i + 1)];
  }
  return log;
}

/** Set the note on the latest `add` of this call (so the log keeps the reason). */
export function noteLastAdd(log: CallEvent[], kind: "pin" | "tie", a: string, b: string, note: string): CallEvent[] {
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e.op !== "add" || e.kind !== kind) continue;
    const match = kind === "pin" ? e.a === a && e.b === b : sameTie([e.a, e.b], a, b);
    if (match) {
      const next = log.slice();
      next[i] = { ...e, note: note || undefined };
      return next;
    }
  }
  return log;
}

/** Events in time order (stable for equal stamps). */
function chronological(log: CallEvent[]): CallEvent[] {
  return log.map((e, i) => ({ e, i })).sort((x, y) => x.e.at.localeCompare(y.e.at) || x.i - y.i).map((x) => x.e);
}

export interface CallInstance {
  a: string;
  b: string;
  /** YYYY-MM-DD the call was made (or first known to hold). */
  date: string;
  /** log = stamped when made; meta = stamped live call with no log entry; snapshot = first snapshot holding it. */
  source: "log" | "meta" | "snapshot";
  live: boolean;
  /** YYYY-MM-DD it was retracted / dropped, when known. */
  endedOn?: string;
  note?: string;
}

/**
 * Every strict call worth scoring, one instance per time it was made:
 *  1. each logged `add` opens an instance; the next `remove` of it closes it;
 *  2. a live pin with no open logged instance → one instance dated by its meta,
 *     else the first snapshot that holds it (legacy calls, imports);
 *  3. a pin seen in a snapshot with no instance dated on/before that snapshot →
 *     one instance dated at that snapshot (calls retracted before logging began).
 * A pin re-made after a retraction is a new instance. Ties are not scored.
 * `undated` counts live pins nothing can date (never in a snapshot, no meta).
 */
export function callInstances(
  log: CallEvent[],
  snapshots: HistSnapshot[],
  pins: Array<[string, string]>,
  pinMeta: Record<string, CallMeta>,
): { instances: CallInstance[]; undated: number } {
  const live = new Set(pins.map(([a, b]) => pinKey(a, b)));
  const out: CallInstance[] = [];
  const open = new Map<string, CallInstance>();
  const orphanRemoves = new Map<string, string[]>(); // pin removed with no open logged instance
  for (const e of chronological(log)) {
    if (e.kind !== "pin") continue;
    const k = pinKey(e.a, e.b);
    const d = dateOfAt(e.at);
    if (!d) continue;
    if (e.op === "add") {
      if (open.has(k)) continue; // duplicate add while open
      const inst: CallInstance = { a: e.a, b: e.b, date: d, source: "log", live: false, note: e.note };
      open.set(k, inst);
      out.push(inst);
    } else {
      const inst = open.get(k);
      if (inst) { inst.endedOn = d; if (e.note && !inst.note) inst.note = e.note; open.delete(k); }
      else (orphanRemoves.get(k) ?? orphanRemoves.set(k, []).get(k)!).push(d);
    }
  }
  for (const [k, inst] of open) inst.live = live.has(k);

  let undated = 0;
  for (const [a, b] of pins) {
    const k = pinKey(a, b);
    if (open.has(k)) continue;
    const meta = pinMeta[k];
    const cd = callDate("pin", a, b, meta, snapshots);
    if (!cd.date) { undated++; continue; }
    out.push({ a, b, date: cd.date, source: cd.inferred ? "snapshot" : "meta", live: true, note: meta?.note });
  }

  const seenPins = new Map<string, { a: string; b: string; date: string; note?: string }>();
  for (const s of snapshots) {
    const sd = callEvidenceDate(s);
    for (const [a, b] of s.pins ?? []) {
      const k = pinKey(a, b);
      const cur = seenPins.get(k);
      if (!cur || sd < cur.date) seenPins.set(k, { a, b, date: sd, note: s.pinMeta?.[k]?.note });
    }
  }
  for (const [k, sp] of seenPins) {
    const mine = out.filter((i) => i.a === sp.a && i.b === sp.b);
    if (mine.some((i) => i.date <= sp.date)) continue;
    const ended = (orphanRemoves.get(k) ?? []).filter((d) => d >= sp.date).sort()[0];
    // A live pin with no logged history and no recorded removal has been held
    // since the snapshot: the snapshot is earlier evidence than its stamp, so the
    // live instance takes the snapshot's date instead of gaining a dead twin.
    const held = mine.length === 1 && mine[0].source !== "log" && mine[0].live && !ended;
    if (held) { mine[0].date = sp.date; mine[0].source = "snapshot"; continue; }
    out.push({ a: sp.a, b: sp.b, date: sp.date, source: "snapshot", live: false, endedOn: ended, note: sp.note });
  }

  out.sort((x, y) => x.date.localeCompare(y.date) || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  return { instances: out, undated };
}

export interface PairSnapshotRank {
  id: string;
  name: string;
  date: string;
  rankA: number | null;
  rankB: number | null;
  /** That snapshot's direct calls between the two (e.g. "a>b", "b>a", "tie"). */
  call: "a>b" | "b>a" | "tie" | null;
}

export interface PairHistory {
  /** Logged events between the two names, newest first. */
  events: CallEvent[];
  /** Every snapshot, newest first, with where each name stood. */
  snapshots: PairSnapshotRank[];
}

/** Everything on record about one pair: logged calls and per-snapshot ranks. */
export function pairHistory(a: string, b: string, log: CallEvent[], snapshots: HistSnapshot[]): PairHistory {
  const events = chronological(log)
    .filter((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))
    .reverse();
  const snaps = sortSnapshots(snapshots).reverse().map((s) => {
    const ia = s.order.indexOf(a);
    const ib = s.order.indexOf(b);
    const pins = s.pins ?? [];
    const call: PairSnapshotRank["call"] = pins.some(([x, y]) => x === a && y === b) ? "a>b"
      : pins.some(([x, y]) => x === b && y === a) ? "b>a"
      : (s.ties ?? []).some((t) => sameTie(t, a, b)) ? "tie" : null;
    return { id: s.id, name: s.name, date: s.date, rankA: ia < 0 ? null : ia + 1, rankB: ib < 0 ? null : ib + 1, call };
  });
  return { events, snapshots: snaps };
}

/** The latest snapshot dated on or before `date` (null when none). */
export function snapshotAsOf<T extends HistSnapshot>(snapshots: T[], date: string): T | null {
  const sorted = sortSnapshots(snapshots);
  let hit: T | null = null;
  for (const s of sorted) if (s.date <= date) hit = s;
  return hit;
}
