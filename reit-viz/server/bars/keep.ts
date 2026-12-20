// Names the copy doesn't hold (docs/one-price-source-plan.md step 8 part 2). When the Yahoo hub misses a name, the
// store is asked to keep it (PriceService.KeepDailyBars, apps/grpc/price_service/keep_daily.go) under the name's FMP
// spellings, most likely first:
//   - held: the store has its bars under a spelling the copy didn't map (`GC=F` → `GCUSD`);
//   - pending → kept: a name FMP's quote knows, recorded in the alert database's kept_series and filled by the worker
//     (its whole history since 2003, weeks, months, dividends; refreshed every session after);
//   - none: a listing FMP has no bars for (the 467 the backfill found empty), a name FMP doesn't know, or one it
//     quotes without history;
//   - unasked: FMP couldn't be asked just now.
// A held or kept name syncs the copy and the hub answers it from there; resolveHeld finds it by the spelling kept
// (keptSymbolOf). Until part 3 the rest get Yahoo, as before.
//
// Asks are batched (one call for the names a page or a job misses together), and each outcome is remembered, in
// BARS_DIR/kept.json for the lasting ones: the spelling of a held or kept name for good, `none` for a day, so a
// name is asked about about once a day at most. The async readers wait for a new name's fill (up to WAIT_S); the
// cached reader only starts the ask.
import fs from "fs";
import path from "path";
import { toAlertTicker } from "../../shared/alertSymbols";

export type KeepStatus = "held" | "kept" | "pending" | "none" | "unasked";
export interface KeepAnswer { name: string; status: KeepStatus; symbol?: string; exchange?: string; reason?: string }
export interface KeepAsk { name: string; spellings: string[] }
/** PriceService.KeepDailyBars. */
export type KeepCall = (asks: KeepAsk[], waitSeconds: number) => Promise<KeepAnswer[]>;

export interface Remembered { status: KeepStatus; symbol?: string; reason?: string; at: number }
export interface KeepStats {
  /** Names asked about since the server started, and the calls that carried them. */
  asked: number;
  calls: number;
  failedCalls: number;
  /** Answers since the server started, by status. */
  answers: Record<KeepStatus, number>;
  /** Names remembered now, by status. */
  remembered: Record<KeepStatus, number>;
}

/** How long an outcome is remembered: a held or kept name's spelling for good; a name without bars a day (the store
 *  asks FMP again after a week, an unknown one after a day); a pending one until its fill can be looked at again. */
export const REMEMBER_MS: Record<KeepStatus, number> = {
  held: Infinity, kept: Infinity, none: 24 * 3600_000, pending: 2 * 60_000, unasked: 10 * 60_000,
};
/** How long the async readers wait for a new name's first fill (the worker looks every 5 s; a whole history is two
 *  FMP requests), then for the copy's sync. */
export const WAIT_S = 30;
export const SYNC_WAIT_MS = 20_000;
const BATCH_MS = 25;
const RESYNC_MS = 60_000;
const BATCH_MAX = 500;
const FILE_VERSION = 1;

interface Waiter { ask: KeepAsk; wait: boolean; resolve: (a: KeepAnswer | null) => void }

export interface KeeperOptions {
  /** BARS_DIR/kept.json. */
  file: string;
  call: KeepCall;
  /** Syncs the copy (index.ts' run("sync")). */
  sync: () => Promise<unknown>;
  /** Whether the copy holds a store symbol. */
  holds: (symbol: string) => boolean;
  /** Whether asking is on: the switch is on and the copy has synced. */
  active: () => boolean;
  now?: () => number;
}

export class Keeper {
  private names = new Map<string, Remembered>();
  private batch: Waiter[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = new Map<string, Promise<boolean>>();
  private synced = new Map<string, number>();
  private queued = new Map<string, Waiter>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private counts = { asked: 0, calls: 0, failedCalls: 0, answers: { held: 0, kept: 0, pending: 0, none: 0, unasked: 0 } as Record<KeepStatus, number> };
  private now: () => number;

  constructor(private o: KeeperOptions) {
    this.now = o.now ?? Date.now;
    this.load();
  }

  /** The store symbol a name (asked as viz spells it, or as the hub resolved it) was found or kept under. */
  symbolOf(name: string): string | null {
    const r = this.names.get(key(name));
    return r && (r.status === "held" || r.status === "kept") && r.symbol ? r.symbol : null;
  }

  /** What is remembered about a name, while it is remembered. */
  remembered(name: string): Remembered | null {
    const r = this.names.get(key(name));
    return r && this.now() - r.at < REMEMBER_MS[r.status] ? r : null;
  }

  /** Asks the store to keep a name the copy missed; true when the copy now holds it (the hub can answer). */
  keep(name: string, spellings: string[], wait: boolean): Promise<boolean> {
    const k = key(name);
    if (!k || !this.o.active()) return Promise.resolve(false);
    const r = this.remembered(k);
    const running = this.inflight.get(k);
    if (running) {
      // A reader that waits joins an ask still queued: the call waits for it too.
      const queued = this.queued.get(k);
      if (queued && wait) queued.wait = true;
      return running;
    }
    let p: Promise<boolean>;
    if (r) {
      if (r.status !== "held" && r.status !== "kept") return Promise.resolve(false);
      if (r.symbol && this.o.holds(r.symbol)) return Promise.resolve(true);
      // The copy lacks a name the store holds (its sync hasn't run since): sync, at most once a minute a name.
      if (this.now() - (this.synced.get(k) ?? 0) < RESYNC_MS) return Promise.resolve(false);
      this.synced.set(k, this.now());
      p = this.syncFor(r.symbol!);
    } else {
      p = this.ask({ name: k, spellings: spellings.map(key).filter(Boolean) }, wait);
    }
    p = p.finally(() => this.inflight.delete(k));
    this.inflight.set(k, p);
    return p;
  }

  private async ask(ask: KeepAsk, wait: boolean): Promise<boolean> {
    if (!ask.spellings.length) return false;
    const a = await new Promise<KeepAnswer | null>((resolve) => {
      const w = { ask, wait, resolve };
      this.batch.push(w);
      this.queued.set(ask.name, w);
      if (this.batch.length >= BATCH_MAX) this.flush();
      else this.timer ??= setTimeout(() => this.flush(), BATCH_MS);
    });
    if (!a || !a.symbol || (a.status !== "held" && a.status !== "kept")) return false;
    this.synced.set(ask.name, this.now());
    return this.syncFor(a.symbol);
  }

  /** Syncs the copy (waiting at most SYNC_WAIT_MS) unless it holds the symbol already. */
  private async syncFor(symbol: string): Promise<boolean> {
    if (this.o.holds(symbol)) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.o.sync().catch(() => undefined),
      new Promise((res) => { timer = setTimeout(res, SYNC_WAIT_MS); }),
    ]).finally(() => clearTimeout(timer));
    return this.o.holds(symbol);
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const waiters = this.batch.splice(0, BATCH_MAX);
    if (!waiters.length) return;
    for (const w of waiters) this.queued.delete(w.ask.name);
    if (this.batch.length) this.timer = setTimeout(() => this.flush(), BATCH_MS);
    const waitSeconds = waiters.some((w) => w.wait) ? WAIT_S : 0;
    this.counts.asked += waiters.length;
    this.counts.calls++;
    this.o.call(waiters.map((w) => w.ask), waitSeconds).then(
      (answers) => {
        const at = this.now();
        waiters.forEach((w, i) => {
          const a = answers[i];
          if (!a || a.name !== w.ask.name) return w.resolve(null);
          this.counts.answers[a.status] = (this.counts.answers[a.status] ?? 0) + 1;
          this.names.set(w.ask.name, { status: a.status, ...(a.symbol ? { symbol: a.symbol } : {}), ...(a.reason ? { reason: a.reason } : {}), at });
          w.resolve(a);
        });
        this.saveSoon();
      },
      () => {
        this.counts.failedCalls++;
        for (const w of waiters) w.resolve(null);
      },
    );
  }

  stats(): KeepStats {
    const remembered: Record<KeepStatus, number> = { held: 0, kept: 0, pending: 0, none: 0, unasked: 0 };
    for (const [n] of this.names) {
      const r = this.remembered(n);
      if (r) remembered[r.status]++;
    }
    return { asked: this.counts.asked, calls: this.counts.calls, failedCalls: this.counts.failedCalls, answers: { ...this.counts.answers }, remembered };
  }

  /** Every name remembered now (Data Management's list; the app is behind its login). */
  list(): Array<Remembered & { name: string }> {
    return [...this.names.keys()].flatMap((name) => {
      const r = this.remembered(name);
      return r ? [{ name, ...r }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  private load(): void {
    try {
      const j = JSON.parse(fs.readFileSync(this.o.file, "utf8"));
      if (j?.version !== FILE_VERSION) return;
      for (const [n, r] of Object.entries(j.names ?? {}) as Array<[string, Remembered]>) {
        if (r && typeof r.at === "number" && r.status in REMEMBER_MS) this.names.set(n, r);
      }
    } catch { /* none yet */ }
  }

  private saveSoon(): void {
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 2_000);
    this.saveTimer.unref?.();
  }

  /** Writes the lasting outcomes (held, kept, none). */
  save(): void {
    const names: Record<string, Remembered> = {};
    for (const [n, r] of this.names) if ((r.status === "held" || r.status === "kept" || r.status === "none") && this.remembered(n)) names[n] = r;
    try {
      fs.mkdirSync(path.dirname(this.o.file), { recursive: true });
      const tmp = `${this.o.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, names }));
      fs.renameSync(tmp, this.o.file);
    } catch { /* the next answer writes it again */ }
  }
}

const key = (s: string): string => String(s ?? "").trim().toUpperCase();

/** The spellings FMP may hold a name under, most likely first: an index as it is (`^FTSE`), a future as its commodity
 *  against the dollar (`GC=F` → `GCUSD`), an FX rate either way round, a crypto without its dash, a listing as the
 *  alert database spells it (shared/alertSymbols.ts) and as it is. */
export function fmpCandidates(sym: string): string[] {
  const s = key(sym);
  let m: RegExpExecArray | null;
  if ((m = /^([A-Z]{3})([A-Z]{3})=X$/.exec(s))) return [m[1] + m[2], m[2] + m[1]];
  if ((m = /^([A-Z]{3})=X$/.exec(s))) return [`USD${m[1]}`, `${m[1]}USD`];
  if ((m = /^([A-Z0-9]+)=F$/.exec(s))) return [`${m[1]}USD`];
  if ((m = /^([A-Z0-9]{2,6})-USD$/.exec(s))) return [`${m[1]}USD`];
  return [...new Set([toAlertTicker(s), s])];
}

/** The FMP spellings to ask under, most likely first: `more`'s (a universe row's alert symbol, a FactSet code's alert
 *  symbols, Yahoo's spellings of it, each as FMP spells it), then the name's own (`GC=F` → `GCUSD`). An FX rate is
 *  asked only the way it is written: the store keeps a rate one way, and the hub inverts the other. Nothing with "="
 *  (Yahoo's futures and FX), which FMP never spells so. */
export function keepSpellings(own: string[], more: string[], isFx: boolean): string[] {
  const all = isFx ? own.slice(0, 1) : [...more, ...own];
  return [...new Set(all.map(key).filter((s) => s && !s.includes("=")))].slice(0, 8);
}

let active: Keeper | null = null;
/** index.ts installs the keeper (and null in tests). */
export function setKeeper(k: Keeper | null): void {
  active = k;
}
export const keeper = (): Keeper | null => active;
/** The store symbol a name was found or kept under (resolveHeld reads it). */
export const keptSymbolOf = (name: string): string | null => (active ? active.symbolOf(name) : null);
