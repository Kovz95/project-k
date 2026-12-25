// The Lists page and the list pickers (docs/valuation-alerts-and-lists-plan.md, L4): the pure parts. A list is viz's
// saved list (or one of the Book's three, or an auto basket), as `GET /api/lists?book=1&auto=1` answers it: the members in viz's spellings, and
// each member's alert symbol worked out on the server by the one rule. What the alert pages send the alert engine is
// still alert symbols: a picker's list reaches them as `PickedList.tickers` / `.pairs`, shaped as the portfolio the
// page read before (`portfolioId` is the list's id, which is also its id in the alert app's copy).
import { isAutoListId, normalizePair, type ListKind, type ListPair, type SavedList, type ListImported } from "@shared/lists";
import { BOOK_KEYS, basketIdOfKey, basketKey, isBookKey } from "@/lib/rankingsModel";

export interface MemberSymbol { ticker: string; symbol: string | null; tried?: string }
export interface ListSymbols {
  members: MemberSymbol[];
  pairs: { a: MemberSymbol; b: MemberSymbol }[];
  inAlertApp: number;
  of: number;
}
export type ListView = SavedList & { symbols?: ListSymbols | null };
export interface ListsAnswer { lists: ListView[]; book?: ListView[]; auto?: ListView[]; autoError?: string | null; symbolsError?: string | null }

/** A list as an alert page's picker uses it: its alert symbols, as the old portfolio filters read a portfolio. */
export interface PickedList {
  /** The list's id: a saved list's, `book:all` / `book:long` / `book:short`, or an auto basket's (`auto:…`). */
  portfolioId: string;
  /** Its Universe picker key: `basket:<id>` (an auto basket's too), or the Book's key. */
  key: string;
  name: string;
  kind: ListKind;
  /** Members with an alert symbol, as alert symbols. */
  tickers: string[];
  /** Pairs whose two legs both have one, leg order kept. */
  pairs: { ticker1: string; ticker2: string }[];
  /** All members, in viz's spellings, and how many. */
  names: string[];
  members: number;
  /** Members (and pair legs) without an alert symbol. */
  missing: MemberSymbol[];
  /** The data mode a saved list was made in (the picker marks the other mode's, as it does a basket). */
  dataMode?: string;
}

export const isBookListId = (id: string): boolean => (BOOK_KEYS as readonly string[]).includes(id);

/** A list's Universe picker key. */
export const listKey = (id: string): string => (isBookListId(id) ? id : basketKey(id));

/** The list id a Universe picker key names, or null (no list: "All", an auto basket's key is still a basket id). */
export function listIdOfKey(key: string): string | null {
  if (isBookKey(key)) return key;
  return basketIdOfKey(key);
}

/** A list as the pickers use it. Without symbols (the alert app didn't answer) it has none to send. */
export function pickedList(l: ListView): PickedList {
  const s = l.symbols ?? null;
  const symOf = new Map((s?.members ?? []).map((m) => [m.ticker, m.symbol]));
  for (const p of s?.pairs ?? []) { symOf.set(p.a.ticker, p.a.symbol); symOf.set(p.b.ticker, p.b.symbol); }
  const tickers = [...new Set((s?.members ?? []).map((m) => m.symbol).filter((x): x is string => !!x))];
  const pairs: PickedList["pairs"] = [];
  for (const p of s?.pairs ?? []) if (p.a.symbol && p.b.symbol) pairs.push({ ticker1: p.a.symbol, ticker2: p.b.symbol });
  const missing = new Map<string, MemberSymbol>();
  for (const m of [...(s?.members ?? []), ...(s?.pairs ?? []).flatMap((p) => [p.a, p.b])]) if (!m.symbol) missing.set(m.ticker, m);
  return {
    portfolioId: l.id,
    key: listKey(l.id),
    name: l.name,
    kind: l.kind === "book" ? "book" : l.kind === "auto" && isAutoListId(l.id) ? "auto" : "list",
    tickers,
    pairs,
    names: l.tickers,
    members: l.tickers.length,
    missing: [...missing.values()],
    ...(typeof l.dataMode === "string" ? { dataMode: l.dataMode } : {}),
  };
}

/** Every list a picker offers: the Book's three first, then the saved lists by name, then the auto baskets. */
export function pickedLists(a: ListsAnswer | undefined): PickedList[] {
  if (!a) return [];
  const saved = [...a.lists].sort((x, y) => x.name.localeCompare(y.name));
  return [...(a.book ?? []), ...saved, ...(a.auto ?? [])].map(pickedList);
}

/** An auto basket's group on the Lists page: the name's prefix ("Auto Sect: Office" → "Auto Sect"). */
export const autoGroupOf = (name: string): string => name.split(":")[0].trim();

/** The name an auto basket is listed by under its group's heading ("Auto Sect: Office" → "Office"). */
export const autoShortName = (name: string): string => name.replace(/^Auto [^:]+:\s*/, "");

/** "12 of 14 in the alert app" (members and pair legs), or why it isn't known. */
export function inAlertAppText(s: ListSymbols | null | undefined): string {
  if (!s) return "alert symbols unknown: the alert app didn't answer";
  return `${s.inAlertApp} of ${s.of} in the alert app`;
}

/** Why a member has no alert symbol. */
export function whyNotInAlertApp(m: MemberSymbol, imported?: ListImported): string {
  const asStored = imported?.asStored?.includes(m.ticker) ? "kept as the portfolio stored it; " : "";
  return `${asStored}no listing in the alert app${m.tried && m.tried !== m.ticker ? ` (looked for ${m.tried})` : ""}`;
}

/** Names typed into a box: split on commas, spaces and lines, upper-cased, repeats and names already there dropped. */
export function parseMembers(text: string, have: readonly string[] = []): string[] {
  const seen = new Set(have.map((t) => t.trim().toUpperCase()));
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const t = raw.trim().toUpperCase();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}

/** A pair added, legs in the order given. An error says why it wasn't. */
export function addPair(pairs: readonly ListPair[], a: string, b: string): { pairs: ListPair[]; error: string | null } {
  const p = normalizePair({ a, b });
  if (!p) return { pairs: [...pairs], error: "a pair needs two different names" };
  if (pairs.some((x) => x.a === p.a && x.b === p.b)) return { pairs: [...pairs], error: `${p.a} / ${p.b} is there already` };
  return { pairs: [...pairs, p], error: null };
}

export function removePair(pairs: readonly ListPair[], i: number): ListPair[] {
  return pairs.filter((_, j) => j !== i);
}

/** A list's name: not empty, and no other list has it (the Baskets page finds a basket by its name). */
export function nameProblem(name: string, lists: readonly { id: string; name: string }[], selfId: string | null): string | null {
  const n = name.trim();
  if (!n) return "a list needs a name";
  if (lists.some((l) => l.id !== selfId && l.name.trim().toLowerCase() === n.toLowerCase())) return `another list is called "${n}"`;
  return null;
}

/** A new list as `POST /api/lists` takes it: a basket's defaults (as the Baskets page makes one), no pairs, Discord off. */
export function newList(id: string, name: string, now: number): SavedList {
  return {
    id,
    name: name.trim(),
    tickers: [],
    pairs: [],
    alerts: { enabled: false },
    kind: "list",
    createdAt: now,
    updatedAt: now,
    weighting: "market_cap",
    rebalance: "monthly",
    customWeights: {},
    volLookback: 60,
  };
}

/** What `POST /api/lists` is sent for an edited list: the stored list with the change, never its symbols. */
export function listBody(l: ListView, change: Partial<Pick<SavedList, "name" | "tickers" | "pairs">>, now: number): SavedList {
  const { symbols: _symbols, ...stored } = l;
  return { ...stored, ...change, updatedAt: now } as SavedList;
}

// ── The import's dry run (L3), as the page and the check print it ──────────────────────────────────────────────

export interface SpellingCounts { viz: number; charts: number; stored: number; noListing: number }
export interface ImportCounts {
  dryRun?: boolean;
  portfolios: number;
  holdings: number;
  pairs: number;
  holdingsBy: SpellingCounts;
  legsBy: SpellingCounts;
  copy: { same: number; respelled: number; leftOut: number };
  alreadyInViz: number;
  notImportedClash: number;
  toImport: number;
  renamed: number;
  pairsDropped: number;
  webhooksSet: number;
}

const by = (s: SpellingCounts | undefined) =>
  s ? `${s.viz} in viz's spelling, ${s.charts} in Charts', ${s.stored} kept as stored (a listing), ${s.noListing} without a listing` : "?";

/** The dry run's counts as lines of text: counts only, never a name. */
export function importCountLines(c: ImportCounts): string[] {
  const lines = [
    `${c.portfolios} of the alert app's own portfolios: ${c.holdings} holdings, ${c.pairs} pairs, ${c.webhooksSet} with a webhook (it stays in the alert app).`,
    `Holdings: ${by(c.holdingsBy)}.`,
    `Pair legs: ${by(c.legsBy)}.`,
    `The alert app will then hold ${c.copy.same} as stored, ${c.copy.respelled} as another listing, and leave out ${c.copy.leftOut} without one.`,
    `${c.toImport} to import${c.renamed ? `, ${c.renamed} renamed because a list has the name` : ""}${c.pairsDropped ? `, ${c.pairsDropped} pairs dropped (not two names)` : ""}.`,
  ];
  if (c.alreadyInViz) lines.push(`${c.alreadyInViz} imported before: skipped (and handed over again).`);
  if (c.notImportedClash) lines.push(`${c.notImportedClash} share an id with a list viz made: left alone.`);
  return lines;
}

// ── Lists that look the same (L3) ───────────────────────────────────────────────────────────────────────────────

export interface SimilarPair { imported: string; other: string; shared: number; overlap: number }

/** "18 of 20 names (90%)": the overlap as the review shows it. */
export function overlapText(p: SimilarPair, smaller: number): string {
  return `${p.shared} of ${smaller} names (${Math.round(p.overlap * 100)}%)`;
}

// ── Direction Ranks ─────────────────────────────────────────────────────────────────────────────────────────────

/** Each list's pairs as Direction's "in my lists" marks: `A/B` (viz's spellings, leg order kept) → the lists' names. */
export function listPairMarks(lists: readonly { name: string; pairs: readonly ListPair[] }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const l of lists) for (const p of l.pairs) {
    const k = `${p.a}/${p.b}`;
    const names = out.get(k) ?? [];
    if (!names.includes(l.name)) names.push(l.name);
    out.set(k, names);
  }
  return out;
}
