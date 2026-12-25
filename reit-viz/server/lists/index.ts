// Saved lists (docs/valuation-alerts-and-lists-plan.md, L1): baskets.json in the shared data folder, which the deploy's
// backup covers. Two doors onto the one file:
//   /api/baskets  as it always answered, for the basket readers; a basket saved here keeps the list's own fields;
//   /api/lists    the lists with their own fields (pairs, Discord on/off, kind) and each member's alert symbol.
// The alert app's copy of the lists and the webhook (kept there, never here) are ./copy.ts (L2): each write here
// calls `onChange`, which writes the copy a few seconds later.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { asList, isAutoListId, keepListFields, listFieldsOf, type SavedList } from "@shared/lists";

export function listsFile(sharedDir: string): string {
  return path.join(sharedDir, "baskets.json");
}

/** What is stored, as stored (a missing or unreadable file is no lists). */
export function readStored(file: string): Record<string, unknown>[] {
  try {
    if (!fs.existsSync(file)) return [];
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(j) ? j.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
}

/** What is stored, as stored; unlike `readStored`, a file that is there but can't be read throws. For the writes that
 *  read the whole file first (the import and the merge, L3): they must not take a broken file for no lists. */
export function readStoredStrict(file: string): Record<string, unknown>[] {
  if (!fs.existsSync(file)) return [];
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(j)) throw new Error("the lists file isn't a list");
  return j.filter((x) => x && typeof x === "object");
}

/** Written whole, through a file beside it: a reader never sees half a file. */
export function writeStored(file: string, list: unknown[]): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, file);
}

/** Upsert one basket (`POST /api/baskets`'s body, a whole basket): the stored list's own fields it doesn't carry are
 *  kept. `dataMode` as before: kept on edits; baskets from before data modes are Bloomberg; new ones the active mode. */
export function saveBasket(file: string, body: Record<string, unknown>, activeMode: string, isMode: (m: unknown) => boolean): Record<string, unknown> {
  const list = readStored(file);
  const idx = list.findIndex((x) => x.id === body.id);
  const b = keepListFields(idx >= 0 ? list[idx] : undefined, { ...body });
  if (!isMode(b.dataMode)) b.dataMode = idx >= 0 ? (isMode(list[idx]?.dataMode) ? list[idx].dataMode : "bloomberg") : activeMode;
  if (idx >= 0) list[idx] = b;
  else list.push(b);
  writeStored(file, list);
  return b;
}

/** Upsert one list (`POST /api/lists`): the body's basket fields as `saveBasket` takes them, and its own fields
 *  checked (pairs of two different names, alerts on or off, kind). Fields the body doesn't carry are kept. */
export function saveList(file: string, body: Record<string, unknown>, activeMode: string, isMode: (m: unknown) => boolean): SavedList {
  const own = listFieldsOf(body);
  const next: Record<string, unknown> = { ...body };
  delete next.symbols; // GET /api/lists' answer, never stored
  if ("pairs" in body) next.pairs = own.pairs;
  if ("alerts" in body) next.alerts = own.alerts;
  if ("kind" in body) next.kind = own.kind;
  const stored = saveBasket(file, next, activeMode, isMode);
  return asList(stored)!;
}

/** A saved list's Discord switch alone (the Lists page, L4): the rest of the list is left as stored. False when there
 *  is no such list. */
export function setListAlerts(file: string, id: string, enabled: boolean): boolean {
  const list = readStored(file);
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  list[idx] = { ...list[idx], alerts: { enabled }, updatedAt: Date.now() };
  writeStored(file, list);
  return true;
}

export function deleteList(file: string, id: string): boolean {
  const list = readStored(file);
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  writeStored(file, next);
  return true;
}

// ── Alert symbols ──────────────────────────────────────────────────────────────────────────────────────────────

export interface MemberSymbol { ticker: string; symbol: string | null; tried?: string }
export interface ListSymbols {
  members: MemberSymbol[];
  pairs: { a: MemberSymbol; b: MemberSymbol }[];
  /** "12 of 14 in the alert app": members (and pair legs) with a listing there, of all of them. */
  inAlertApp: number;
  of: number;
}

/** Each member's and pair leg's alert symbol by the one rule (`alertSymbolFor`), or null with the spelling tried. */
export function symbolsOf(list: SavedList, symbolFor: (t: string) => { symbol: string | null; tried: string }): ListSymbols {
  const memo = new Map<string, MemberSymbol>();
  const one = (t: string): MemberSymbol => {
    const ticker = t.trim().toUpperCase();
    let m = memo.get(ticker);
    if (!m) {
      const r = symbolFor(ticker);
      m = r.symbol ? { ticker, symbol: r.symbol } : { ticker, symbol: null, tried: r.tried };
      memo.set(ticker, m);
    }
    return m;
  };
  const members = [...new Set(list.tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))].map(one);
  const pairs = list.pairs.map((p) => ({ a: one(p.a), b: one(p.b) }));
  const all = [...memo.values()];
  return { members, pairs, inAlertApp: all.filter((m) => m.symbol).length, of: all.length };
}

// ── Routes ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ListRouteDeps {
  file: () => string;
  activeMode: () => string;
  isMode: (m: unknown) => boolean;
  /** The alert app's listings (`alertSymbols()`, 30-minute cache), and the one rule. Rejects when it doesn't answer. */
  knownSymbols: () => Promise<Set<string>>;
  symbolFor: (ticker: string, known: Set<string>) => { symbol: string | null; tried: string };
  /** A list was saved or deleted (through either door): the alert app's copy is written soon after (./copy.ts). */
  onChange?: () => void;
  /** The Book's three lists (L4): read-only here (members from the Book page), but each has a Discord switch. */
  book?: {
    lists: () => SavedList[];
    isBookId: (id: string) => boolean;
    setEnabled: (id: string, enabled: boolean) => void;
  };
  /** The auto baskets as lists (./auto.ts): read-only, each with a Discord switch. `lists` rejects when they can't be
   *  built. */
  auto?: {
    lists: () => Promise<SavedList[]>;
    setEnabled: (id: string, enabled: boolean) => void;
  };
}

const AUTO_ID_REFUSED = "an id starting auto: is an auto basket's: a saved list can't have one";

export function registerListRoutes(app: Express, deps: ListRouteDeps): void {
  // ── Baskets, as they always answered (shared across devices; the client owns name-uniqueness and ordering).
  app.get("/api/baskets", (_req, res) => {
    res.json({ baskets: readStored(deps.file()) });
  });
  // Upsert one basket by id (body = the full basket). Returns the stored basket.
  app.post("/api/baskets", (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!b || typeof b.id !== "string" || typeof b.name !== "string" || !Array.isArray(b.tickers)) {
      return res.status(400).json({ error: "invalid basket" });
    }
    if (isAutoListId(b.id)) return res.status(400).json({ error: AUTO_ID_REFUSED });
    res.json({ basket: saveBasket(deps.file(), b, deps.activeMode(), deps.isMode) });
    deps.onChange?.();
  });
  app.post("/api/baskets/:id/delete", (req, res) => {
    deleteList(deps.file(), String(req.params.id));
    res.json({});
    deps.onChange?.();
  });

  // ── Lists: every saved list with its own fields, and (unless ?symbols=0) each member's alert symbol. With ?book=1,
  // also the Book's three (`book`, kind "book"), read-only; with ?auto=1 the auto baskets (`auto`, kind "auto"),
  // read-only, or why they couldn't be built (`autoError`).
  app.get("/api/lists", async (req, res) => {
    const lists = readStored(deps.file()).map(asList).filter((l): l is SavedList => !!l && !isAutoListId(l.id));
    const book = req.query.book === "1" && deps.book ? deps.book.lists() : undefined;
    let auto: SavedList[] | undefined, autoError: string | null = null;
    if (req.query.auto === "1" && deps.auto) {
      try { auto = await deps.auto.lists(); } catch (e: any) { auto = []; autoError = `the auto baskets weren't built: ${e?.message ?? e}`; }
    }
    const extra = { ...(book ? { book } : {}), ...(auto ? { auto, autoError } : {}) };
    if (req.query.symbols === "0") return res.json({ lists, ...extra });
    let known: Set<string> | null = null, symbolsError: string | null = null;
    try { known = await deps.knownSymbols(); } catch (e: any) { symbolsError = `the alert app didn't answer: ${e?.message ?? e}`; }
    const withSymbols = (l: SavedList) => ({ ...l, symbols: known ? symbolsOf(l, (t) => deps.symbolFor(t, known!)) : null });
    res.json({
      lists: lists.map(withSymbols),
      ...(book ? { book: book.map(withSymbols) } : {}),
      ...(auto ? { auto: auto.map(withSymbols), autoError } : {}),
      symbolsError,
    });
  });
  // One list's Discord switch (a saved list's, one of the Book's three, or an auto basket's).
  app.post("/api/lists/:id/alerts", async (req, res) => {
    const id = String(req.params.id ?? "");
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") return res.status(400).json({ error: "send { enabled: true | false }" });
    if (isAutoListId(id)) {
      if (!deps.auto) return res.status(404).json({ error: "no such list" });
      let known: SavedList[];
      try { known = await deps.auto.lists(); } catch (e: any) { return res.status(503).json({ error: `the auto baskets weren't built: ${e?.message ?? e}` }); }
      if (!known.some((l) => l.id === id)) return res.status(404).json({ error: "no such list" });
      deps.auto.setEnabled(id, enabled);
    } else if (deps.book?.isBookId(id)) deps.book.setEnabled(id, enabled);
    else if (!setListAlerts(deps.file(), id, enabled)) return res.status(404).json({ error: "no such list" });
    res.json({ enabled });
    deps.onChange?.();
  });
  app.post("/api/lists", (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!b || typeof b.id !== "string" || !b.id || typeof b.name !== "string" || !Array.isArray(b.tickers)) {
      return res.status(400).json({ error: "a list needs an id, a name and its tickers" });
    }
    if ("pairs" in b && !Array.isArray(b.pairs)) return res.status(400).json({ error: "pairs must be a list of { a, b }" });
    if (isAutoListId(b.id)) return res.status(400).json({ error: AUTO_ID_REFUSED });
    res.json({ list: saveList(deps.file(), b, deps.activeMode(), deps.isMode) });
    deps.onChange?.();
  });
  app.post("/api/lists/:id/delete", (req, res) => {
    const deleted = deleteList(deps.file(), String(req.params.id));
    res.json({ deleted });
    if (deleted) deps.onChange?.();
  });
}
