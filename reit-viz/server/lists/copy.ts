// The alert app's copy of viz's lists (docs/valuation-alerts-and-lists-plan.md, L2). The alert database keeps every
// saved list, the Book as three lists (book:all, book:long, book:short), and the auto baskets (kind "auto", built on
// the server: ./auto.ts) in its portfolio tables, which the worker's
// Discord fan-out, the Inbox's portfolio rules, Breadth and Direction Ranks read. viz owns the lists; this writes the copy:
//   - each member as its alert symbol (`alertSymbolFor` on the listings); a member or pair leg without a listing is left
//     out of the copy and counted, never invented;
//   - a digest per list (sha1 of id, name, Discord on/off, kind, the sorted symbols and the pairs in order), which the
//     alert app keeps beside the list: GetListDigests against our own says which lists differ;
//   - `sync` sends only those (AlertService.ReplaceLists, `complete`, the unchanged ids as `keepIds`), so a viz list that
//     is gone is deleted there (its webhook kept 30 days under the id). It runs a few seconds after a list, basket or
//     the Book is saved or deleted, a minute after start, and every 15 minutes: a missed write heals on the next one.
//   - The webhook is set through the alert app (`setWebhook`) and never kept or shown here: only whether one is set.
// Log lines carry counts and reasons only: the deploy prints viz's log tail in a public log.
import crypto from "crypto";
import fs from "fs";
import type { Express } from "express";
import { ClientError, Status } from "nice-grpc-common";
import { asList, isAutoListId, type ListKind, type ListPair, type SavedList } from "@shared/lists";

export const BOOK_PREF_KEY = "reit-viz:book";
/** The Book's lists' Discord switches (L4, the Lists page): { "book:all": true, … }; off unless set. */
export const BOOK_SWITCH_KEY = "reit-viz:book-lists";
/** The Book's lists in the alert app: ids and names fixed, members from the pref. */
export const BOOK_LISTS = [
  { id: "book:all", name: "Book", side: "all" },
  { id: "book:long", name: "Book: longs", side: "long" },
  { id: "book:short", name: "Book: shorts", side: "short" },
] as const;

export const COPY_DEBOUNCE_MS = 5_000;
export const COPY_START_DELAY_MS = 60_000;
export const COPY_EVERY_MS = 15 * 60_000;

/** A list as the alert app gets it. */
export interface CopiedList {
  id: string;
  name: string;
  enabled: boolean;
  kind: ListKind;
  /** Alert symbols, each once, in the list's order. */
  tickers: string[];
  pairs: ListPair[];
  digest: string;
}

export interface CopyBuild {
  lists: CopiedList[];
  members: number;
  pairs: number;
  /** Members and pairs (a leg) without a listing in the alert app, left out of the copy. */
  leftOut: { members: number; pairs: number };
  /** How many of the lists are auto baskets; and why they couldn't be built, when they couldn't (the copy then keeps
   *  the alert app's auto lists as they are). */
  auto: number;
  autoError?: string;
}

/** One row of GetListDigests. */
export interface DigestRow { id: string; digest: string; source: string; members: number; pairs: number; webhookSet: boolean }

/** What the copy needs of AlertService (alertClient in production, a fake in tests). */
export interface ListsClient {
  replaceLists(req: { lists: CopiedList[]; complete: boolean; keepIds: string[] }): Promise<{
    written: number; deleted: number; webhooksKept: number; webhooksRestored: number; refused: { id: string; reason: string }[];
  }>;
  getListDigests(req: Record<string, never>): Promise<{ lists: DigestRow[]; portfolioWritesRefused: boolean; webhooksKept: number }>;
  setListWebhook(req: { id: string; url: string }): Promise<{ webhookSet: boolean }>;
}

// ── The copy ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A list's digest: the same lists give the same digest whatever order their members are in. */
export function listDigest(l: Pick<CopiedList, "id" | "name" | "enabled" | "kind" | "tickers" | "pairs">): string {
  const body = JSON.stringify([l.id, l.name, l.enabled, l.kind, [...new Set(l.tickers)].sort(), l.pairs.map((p) => [p.a, p.b])]);
  return crypto.createHash("sha1").update(body).digest("hex");
}

const cleanTicker = (t: unknown): string => (typeof t === "string" ? t.trim().toUpperCase() : "");

/** The Book's three lists from the pref's value ({ longs, shorts: [{ t }] }); a missing Book is three empty lists.
 *  Each list's Discord switch from `switches` (the Lists page's; off unless set). */
export function bookLists(book: unknown, switches: Record<string, boolean> = {}): SavedList[] {
  const b = (book ?? {}) as { longs?: unknown; shorts?: unknown };
  const side = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((p) => cleanTicker((p as { t?: unknown })?.t)).filter(Boolean))];
  const longs = side(b.longs), shorts = side(b.shorts);
  const members = { all: [...new Set([...longs, ...shorts])], long: longs, short: shorts };
  return BOOK_LISTS.map((x) => ({ id: x.id, name: x.name, tickers: members[x.side], pairs: [], alerts: { enabled: switches[x.id] === true }, kind: "book" as const }));
}

export const isBookListId = (id: string): boolean => BOOK_LISTS.some((x) => x.id === id);

/** The switches' pref: anything unreadable is every switch off (no Discord), never an error. */
export function readBookSwitches(raw: string | undefined): Record<string, boolean> {
  try {
    const j = raw === undefined ? {} : JSON.parse(raw);
    const out: Record<string, boolean> = {};
    for (const x of BOOK_LISTS) if (j && typeof j === "object" && (j as Record<string, unknown>)[x.id] === true) out[x.id] = true;
    return out;
  } catch {
    return {};
  }
}

/** Every list as the alert app gets it: members and pair legs as alert symbols (`symbolFor`, null = no listing). The
 *  auto baskets (`auto`, ./auto.ts) come last. */
export function buildCopy(saved: SavedList[], book: unknown, symbolFor: (ticker: string) => string | null, bookSwitches: Record<string, boolean> = {}, auto: SavedList[] = []): CopyBuild {
  const out: CopyBuild = { lists: [], members: 0, pairs: 0, leftOut: { members: 0, pairs: 0 }, auto: 0 };
  const seenIds = new Set<string>();
  const mine = [...saved.filter((l) => !isAutoListId(l.id)), ...bookLists(book, bookSwitches), ...auto.filter((l) => l.kind === "auto" && isAutoListId(l.id))];
  for (const l of mine) {
    if (seenIds.has(l.id)) continue; // a saved list can't take a Book list's id
    seenIds.add(l.id);
    const tickers: string[] = [];
    for (const t of new Set(l.tickers.map(cleanTicker).filter(Boolean))) {
      const s = symbolFor(t);
      if (!s) out.leftOut.members++;
      else if (!tickers.includes(s)) tickers.push(s);
    }
    const pairs: ListPair[] = [];
    const seenPairs = new Set<string>();
    for (const p of l.pairs) {
      const a = symbolFor(cleanTicker(p.a)), b = symbolFor(cleanTicker(p.b));
      if (!a || !b || a === b) { out.leftOut.pairs++; continue; }
      if (seenPairs.has(`${a}|${b}`)) continue;
      seenPairs.add(`${a}|${b}`);
      pairs.push({ a, b });
    }
    const c = { id: l.id, name: l.name.trim(), enabled: l.alerts.enabled, kind: l.kind, tickers, pairs };
    out.lists.push({ ...c, digest: listDigest(c) });
    out.members += tickers.length;
    out.pairs += pairs.length;
    if (l.kind === "auto") out.auto++;
  }
  return out;
}

export interface CopyPlan {
  /** Lists to send: missing in the alert app, or with another digest there. */
  send: CopiedList[];
  /** The rest of ours, unchanged: a complete write leaves them. */
  keepIds: string[];
  /** Copied lists there that viz no longer has: the write deletes them. */
  deletes: number;
  /** Our ids held by one of the alert app's own portfolios (not sent: the import, L3, converts those). */
  clashes: number;
  differing: number;
}

/** `keepAuto`: the auto baskets couldn't be built this time, so the alert app's auto lists are kept as they are, not
 *  deleted as lists viz no longer has. */
export function planCopy(mine: CopiedList[], theirs: DigestRow[], opts: { keepAuto?: boolean } = {}): CopyPlan {
  const there = new Map(theirs.map((r) => [r.id, r]));
  const ours = new Set(mine.map((l) => l.id));
  const plan: CopyPlan = { send: [], keepIds: [], deletes: 0, clashes: 0, differing: 0 };
  for (const l of mine) {
    const r = there.get(l.id);
    if (r && r.source !== "viz") plan.clashes++;
    else if (!r || r.digest !== l.digest) plan.send.push(l);
    else plan.keepIds.push(l.id);
  }
  for (const r of theirs) {
    if (r.source !== "viz" || ours.has(r.id)) continue;
    if (opts.keepAuto && isAutoListId(r.id)) plan.keepIds.push(r.id);
    else plan.deletes++;
  }
  plan.differing = plan.send.length + plan.deletes;
  return plan;
}

/** The saved lists as stored. Unlike `readStored`, a file that is there but can't be read throws: the copy must not
 *  take that for "no lists" and delete every list in the alert app. */
export function readListsStrict(file: string): SavedList[] {
  if (!fs.existsSync(file)) return [];
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(j)) throw new Error("the lists file isn't a list");
  return j.map(asList).filter((l): l is SavedList => !!l);
}

/** The Book's pref: undefined = no Book; there but not JSON throws (as a broken lists file does). */
export function readBookStrict(raw: string | undefined): unknown {
  if (raw === undefined) return null;
  try { return JSON.parse(raw); } catch { throw new Error("the Book's pref isn't JSON"); }
}

// ── The job ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface CopyDeps {
  file: () => string;
  readPref: (key: string) => string | undefined;
  /** The alert app's listings (`alertSymbols()`), and the one rule. Rejects when it doesn't answer. */
  knownSymbols: () => Promise<Set<string>>;
  symbolFor: (ticker: string, known: Set<string>) => { symbol: string | null; tried: string };
  client: ListsClient;
  /** The auto baskets as lists (./auto.ts, with their Discord switches). Rejects when they can't be built. */
  auto?: () => Promise<SavedList[]>;
  log?: (line: string) => void;
  now?: () => number;
}

export interface WriteResult {
  at: string;
  ok: boolean;
  /** Why it failed: a gRPC code and its message, or the build's reason. No names. */
  error?: string;
  sent?: number;
  written?: number;
  deleted?: number;
  refused?: number;
  refusedReasons?: string[];
  webhooksKept?: number;
  webhooksRestored?: number;
}

/** A failure's reason for logs and the status: the gRPC code and message (they hold no names), cut short. */
export function reasonOf(e: unknown): string {
  if (e instanceof ClientError) return `${Status[e.code] ?? e.code}: ${e.details}`.slice(0, 200);
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

export class ListsCopy {
  lastCheck: { at: string; ok: boolean; differing?: number; error?: string } | null = null;
  lastWrite: WriteResult | null = null;
  failing = false;
  private failures = 0;
  private clashes = 0;
  private autoError: string | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private debounce: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];

  constructor(private deps: CopyDeps) {}

  private stamp(): string { return new Date(this.deps.now?.() ?? Date.now()).toISOString(); }
  private log(line: string): void { (this.deps.log ?? console.log)(`[lists-copy] ${line}`); }

  /** What we'd send: every list, the Book's three and the auto baskets. */
  async build(): Promise<CopyBuild> {
    const saved = readListsStrict(this.deps.file());
    const book = readBookStrict(this.deps.readPref(BOOK_PREF_KEY));
    const switches = readBookSwitches(this.deps.readPref(BOOK_SWITCH_KEY));
    const known = await this.deps.knownSymbols();
    let auto: SavedList[] = [], autoError: string | undefined;
    if (this.deps.auto) {
      try { auto = await this.deps.auto(); } catch (e) { autoError = reasonOf(e); }
    }
    const built = buildCopy(saved, book, (t) => this.deps.symbolFor(t, known).symbol, switches, auto);
    return autoError ? { ...built, autoError } : built;
  }

  /** Compare with the alert app's digests and write what differs. One at a time: a call while one runs runs after. */
  sync(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      try {
        do { this.again = false; await this.syncOnce(); } while (this.again);
      } finally { this.running = null; }
    })();
    return this.running;
  }

  /** Runs `fn` with no write of the copy under way, nor starting until it ends (the import, L3: a write planned before
   *  it adopted a portfolio would delete that portfolio, now viz's, as a list viz doesn't have). A sync asked for
   *  meanwhile runs after. */
  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    while (this.running) await this.running;
    const work = fn();
    this.running = work.then(() => undefined, () => undefined);
    try {
      return await work;
    } finally {
      this.running = null;
      if (this.again) { this.again = false; void this.sync(); }
    }
  }

  private async syncOnce(): Promise<void> {
    const at = this.stamp();
    let lists = 0;
    try {
      const built = await this.build();
      lists = built.lists.length;
      const theirs = await this.deps.client.getListDigests({});
      const plan = planCopy(built.lists, theirs.lists, { keepAuto: !!built.autoError });
      if (built.autoError !== this.autoError && built.autoError) this.log(`the auto baskets weren't built (${built.autoError}): the alert app's are kept as they are`);
      this.autoError = built.autoError;
      this.lastCheck = { at, ok: true, differing: plan.differing };
      if (plan.differing > 0) {
        const r = await this.deps.client.replaceLists({ lists: plan.send, complete: true, keepIds: plan.keepIds });
        const reasons = [...new Set(r.refused.map((x) => x.reason))];
        this.lastWrite = {
          at, ok: true, sent: plan.send.length, written: r.written, deleted: r.deleted, refused: r.refused.length,
          refusedReasons: reasons, webhooksKept: r.webhooksKept, webhooksRestored: r.webhooksRestored,
        };
        this.log(`wrote ${r.written} of ${lists} lists, deleted ${r.deleted}` +
          (r.refused.length ? `, refused ${r.refused.length} (${reasons.join("; ")})` : "") +
          (r.webhooksKept ? `, ${r.webhooksKept} webhooks kept for 30 days` : "") +
          (r.webhooksRestored ? `, ${r.webhooksRestored} webhooks given back` : ""));
      } else if (this.lastWrite && !this.lastWrite.ok) {
        // Back after a failure with nothing left to write: the last write's result is that.
        this.lastWrite = { at, ok: true, sent: 0, written: 0, deleted: 0, refused: 0 };
      }
      if (plan.clashes !== this.clashes && plan.clashes > 0) this.log(`${plan.clashes} lists share an id with an alert-app portfolio: not sent`);
      this.clashes = plan.clashes;
      if (this.failing) this.log(`the alert app answers again (after ${this.failures} failed tries)`);
      this.failing = false;
      this.failures = 0;
    } catch (e) {
      const error = reasonOf(e);
      this.lastCheck = { at, ok: false, error };
      this.lastWrite = { at, ok: false, error };
      this.failures++;
      // Once per outage: the next tick (or save) tries again.
      if (!this.failing) this.log(`not written (${error}): ${lists || "the"} lists wait for the next try, every 15 minutes`);
      this.failing = true;
    }
  }

  /** A list, basket or the Book changed: write a few seconds after the last change. */
  soon(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => { this.debounce = null; void this.sync(); }, COPY_DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  /** A minute after start, then every 15 minutes. */
  start(): void {
    const first = setTimeout(() => void this.sync(), COPY_START_DELAY_MS);
    const every = setInterval(() => void this.sync(), COPY_EVERY_MS);
    first.unref?.(); every.unref?.();
    this.timers.push(first, every);
  }

  stop(): void {
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    this.timers = [];
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }

  /** Counts only, both sides, read now: never a name, a symbol or a webhook. */
  async status(on: boolean) {
    const out: Record<string, unknown> = { on, lastCheck: this.lastCheck, lastWrite: this.lastWrite };
    let built: CopyBuild;
    try { built = await this.build(); } catch (e) { return { ...out, viz: null, alert: null, differing: null, error: reasonOf(e) }; }
    out.viz = { lists: built.lists.length, members: built.members, pairs: built.pairs, leftOut: built.leftOut, auto: built.auto, autoError: built.autoError ?? null };
    try {
      const d = await this.deps.client.getListDigests({});
      const copied = d.lists.filter((r) => r.source === "viz");
      const own = d.lists.filter((r) => r.source !== "viz");
      const plan = planCopy(built.lists, d.lists, { keepAuto: !!built.autoError });
      return {
        ...out,
        alert: {
          lists: copied.length,
          auto: copied.filter((r) => isAutoListId(r.id)).length,
          members: copied.reduce((a, r) => a + r.members, 0),
          pairs: copied.reduce((a, r) => a + r.pairs, 0),
          webhooksSet: copied.filter((r) => r.webhookSet).length,
          webhooksKept: d.webhooksKept,
          portfolios: own.length,
          portfolioWebhooksSet: own.filter((r) => r.webhookSet).length,
          portfolioWritesRefused: d.portfolioWritesRefused,
        },
        differing: plan.differing,
        clashes: plan.clashes,
        error: null,
      };
    } catch (e) {
      return { ...out, alert: null, differing: null, error: reasonOf(e) };
    }
  }

  /** Set or clear one list's webhook in the alert app. A list viz has that isn't there yet is written first. */
  async setWebhook(id: string, url: string): Promise<{ webhookSet: boolean }> {
    try {
      return await this.deps.client.setListWebhook({ id, url });
    } catch (e) {
      if (!(e instanceof ClientError && e.code === Status.NOT_FOUND)) throw e;
      const ours = (await this.build()).lists.some((l) => l.id === id);
      if (!ours) throw e;
      await this.sync();
      return await this.deps.client.setListWebhook({ id, url });
    }
  }
}

let active: ListsCopy | null = null;

/** The running copy (null where it is off); `listsChanged` pokes it. */
export function setActiveCopy(c: ListsCopy | null): void { active = c; }
export function listsChanged(): void { active?.soon(); }

// ── Routes ───────────────────────────────────────────────────────────────────────────────────────────────────

const HTTP_FOR: Partial<Record<Status, number>> = {
  [Status.INVALID_ARGUMENT]: 400,
  [Status.NOT_FOUND]: 404,
  [Status.FAILED_PRECONDITION]: 409,
};

export function registerListCopyRoutes(app: Express, copy: ListsCopy, on: boolean, client?: Pick<ListsClient, "getListDigests">): void {
  // Counts only (verify-prod what=lists): lists, members and pairs on each side, how many differ, webhooks set.
  app.get("/api/lists/copy", async (_req, res) => {
    res.json(await copy.status(on));
  });
  // For the Lists page (L4): each copied list's row in the alert app (by viz's own id) and whether a webhook is set,
  // never the webhook; and how many of the alert app's own portfolios are left to import.
  app.get("/api/lists/alert-status", async (_req, res) => {
    if (!client) return res.json({ on, lists: {}, alertOwn: null, portfolioWritesRefused: null, error: "not wired" });
    try {
      const d = await client.getListDigests({});
      const lists: Record<string, { webhookSet: boolean; members: number; pairs: number }> = {};
      for (const r of d.lists) if (r.source === "viz") lists[r.id] = { webhookSet: r.webhookSet, members: r.members, pairs: r.pairs };
      res.json({ on, lists, alertOwn: d.lists.filter((r) => r.source !== "viz").length, portfolioWritesRefused: d.portfolioWritesRefused, error: null });
    } catch (e) {
      res.json({ on, lists: null, alertOwn: null, portfolioWritesRefused: null, error: `the alert app didn't answer: ${reasonOf(e)}` });
    }
  });
  // The webhook from the Lists page: kept in the alert app, never here. Answers only whether one is set.
  app.post("/api/lists/:id/webhook", async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const url = req.body?.url;
    if (!id || typeof url !== "string") return res.status(400).json({ error: "send { url } (\"\" clears it)" });
    try {
      const r = await copy.setWebhook(id, url);
      res.json({ webhookSet: r.webhookSet });
    } catch (e) {
      const code = e instanceof ClientError ? HTTP_FOR[e.code] : undefined;
      res.status(code ?? 502).json({ error: code ? (e as ClientError).details : `the alert app didn't answer: ${reasonOf(e)}` });
    }
  });
}
