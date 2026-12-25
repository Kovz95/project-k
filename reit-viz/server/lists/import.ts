// Importing the alert app's portfolios as viz's lists (docs/valuation-alerts-and-lists-plan.md, L3). Once, server-side,
// behind the login: POST /api/lists/import-portfolios { dryRun } (GET answers the dry run).
//   - Each of the alert app's own portfolios (source 'alert') becomes a list with its id (Inbox portfolio rules,
//     Direction Ranks groups and nightly scan alerts name portfolio ids), name and Discord on/off, its holdings and its
//     pairs (legs as stored) in viz's spellings: the Global Universe's join read backwards (the row whose `alertSymbol`
//     is the holding), else Charts' spelling (`toChartSymbol`), else as stored. A spelling counts only if the one rule
//     (`alertSymbolFor`, which the copy sends) reads it back to the stored symbol, so the copy writes the portfolio's
//     holdings as they were. Kept as stored: a symbol the alert app has no listing for ("no listing"; the copy leaves
//     it out, as it does any member without one), or a listing no viz spelling reads back to.
//   - The webhook stays in the alert database: AlertService.AdoptPortfolios makes the imported rows viz's (source 'viz',
//     webhook kept) in one transaction, and turns the old portfolio writes off once none of the alert app's own is left.
//   - Order, so a failure halfway loses nothing: viz's lists are written first (baskets.json, with the copy held off),
//     then the rows are adopted, then the copy writes them. A re-run skips the ids viz has (counted) and adopts them
//     again; an id viz has that it didn't import is never adopted.
//   - The dry run answers counts only. Nothing here logs or answers a name, a symbol or a webhook.
import type { Express } from "express";
import { toChartSymbol } from "@shared/alertSymbols";
import { asList, isImported, type ListImported, type ListPair, type SavedList } from "@shared/lists";
import { readStoredStrict, writeStored } from "./index";
import { reasonOf } from "./copy";

// ── The spelling rule ────────────────────────────────────────────────────────────────────────────────────────────

/** How a stored holding is spelled in viz: the Global Universe's ticker, Charts' spelling, or as stored (a listing no
 *  viz spelling reads back to, or no listing at all). */
export type Spelling = "viz" | "charts" | "stored" | "noListing";
export const SPELLINGS: readonly Spelling[] = ["viz", "charts", "stored", "noListing"];

export interface Spelled {
  ticker: string;
  how: Spelling;
  /** What the copy will send for it (the one rule on `ticker`): the stored symbol, another listing, or null (left out). */
  copiesAs: string | null;
}

export interface SpellingInputs {
  /** The alert app's listings: which stored symbols are listings, and each one's exchange and ISIN for Charts. */
  listings: { symbol: string; exchange?: string; isin?: string }[];
  /** The mode's Global Universe as joined with the listings (server/universeSync.ts): viz ticker and alert listing. */
  universe: { ticker: string; alertSymbol?: string | null }[];
  /** The one rule, viz ticker → alert symbol (`alertSymbolFor` on the listings), which the copy sends. */
  symbolFor: (vizTicker: string) => string | null;
}

const up = (s: unknown): string => (typeof s === "string" ? s.trim().toUpperCase() : "");

export function spellingRule(inp: SpellingInputs): (stored: string) => Spelled {
  const listing = new Map(inp.listings.map((l) => [up(l.symbol), l] as const));
  const vizOf = new Map<string, string>();
  for (const r of inp.universe) {
    const a = up(r.alertSymbol), t = up(r.ticker);
    if (a && t && !vizOf.has(a)) vizOf.set(a, t);
  }
  return (raw) => {
    const s = up(raw);
    const v = vizOf.get(s);
    if (v && inp.symbolFor(v) === s) return { ticker: v, how: "viz", copiesAs: s };
    const l = listing.get(s);
    if (l) {
      const c = toChartSymbol(s, l.exchange ?? "", l.isin ?? "");
      if (c.kind === "symbol" && inp.symbolFor(c.symbol) === s) return { ticker: c.symbol, how: "charts", copiesAs: s };
      return { ticker: s, how: "stored", copiesAs: inp.symbolFor(s) };
    }
    return { ticker: s, how: "noListing", copiesAs: inp.symbolFor(s) };
  };
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** One of the alert app's own portfolios, as the import reads it: never its webhook, only whether one is set. */
export interface AlertPortfolio {
  id: string;
  name: string;
  enabled: boolean;
  tickers: string[];
  /** As stored (ticker1, ticker2). */
  pairs: ListPair[];
  webhookSet: boolean;
}

/** ListPortfolios' rows joined with GetListDigests' sources: the alert app's own portfolios only (the copied lists are
 *  viz's already). The webhook is read as "set or not" from the digests and dropped here. */
export function alertPortfoliosFrom(
  rows: { portfolioId?: string; name?: string; enabled?: boolean; tickers?: string[]; pairs?: { ticker1?: string; ticker2?: string }[] }[],
  digests: { id: string; source: string; webhookSet: boolean }[],
): AlertPortfolio[] {
  const d = new Map(digests.map((x) => [x.id, x]));
  const out: AlertPortfolio[] = [];
  for (const r of rows) {
    const id = String(r.portfolioId ?? "").trim();
    const g = d.get(id);
    if (!id || !g || g.source === "viz") continue;
    out.push({
      id,
      name: String(r.name ?? "").trim() || id,
      enabled: r.enabled !== false,
      tickers: (r.tickers ?? []).map(up).filter(Boolean),
      pairs: (r.pairs ?? []).map((p) => ({ a: up(p.ticker1), b: up(p.ticker2) })).filter((p) => p.a && p.b),
      webhookSet: g.webhookSet,
    });
  }
  return out;
}

export interface ImportCounts {
  /** The alert app's own portfolios, their holdings and pairs. */
  portfolios: number;
  holdings: number;
  pairs: number;
  /** How each holding, and each pair leg, is spelled in viz. */
  holdingsBy: Record<Spelling, number>;
  legsBy: Record<Spelling, number>;
  /** What the copy will send for the holdings and legs: the stored symbol, another listing, or nothing. */
  copy: { same: number; respelled: number; leftOut: number };
  /** Ids viz has already (skipped): imported before, and one viz didn't import (never adopted). */
  alreadyInViz: number;
  notImportedClash: number;
  toImport: number;
  /** Named "<name> (portfolio)": a saved list has the name. */
  renamed: number;
  /** Pairs whose two legs became one viz name (dropped). */
  pairsDropped: number;
  webhooksSet: number;
}

export interface ImportPlan {
  /** The new lists, as stored. */
  lists: SavedList[];
  /** Every imported portfolio's id viz will have: the new ones, and the ones an earlier run imported. */
  adoptIds: string[];
  counts: ImportCounts;
}

const zero = (): Record<Spelling, number> => ({ viz: 0, charts: 0, stored: 0, noListing: 0 });

/** A free name: the portfolio's, else "<name> (portfolio)", "<name> (portfolio 2)", … (names stay unique: the Baskets
 *  page upserts by name). */
function freeName(name: string, taken: Set<string>): string {
  const key = (s: string) => s.trim().toLowerCase();
  let n = name;
  for (let i = 1; taken.has(key(n)); i++) n = i === 1 ? `${name} (portfolio)` : `${name} (portfolio ${i})`;
  taken.add(key(n));
  return n;
}

export function planImport(
  portfolios: AlertPortfolio[],
  saved: SavedList[],
  spell: (stored: string) => Spelled,
  opts: { now: number; activeMode: string },
): ImportPlan {
  const counts: ImportCounts = {
    portfolios: portfolios.length, holdings: 0, pairs: 0, holdingsBy: zero(), legsBy: zero(),
    copy: { same: 0, respelled: 0, leftOut: 0 }, alreadyInViz: 0, notImportedClash: 0, toImport: 0, renamed: 0,
    pairsDropped: 0, webhooksSet: 0,
  };
  const byId = new Map(saved.map((l) => [l.id, l]));
  const taken = new Set(saved.map((l) => l.name.trim().toLowerCase()));
  const lists: SavedList[] = [];
  const adoptIds: string[] = [];
  const at = new Date(opts.now).toISOString();
  for (const p of portfolios) {
    counts.holdings += p.tickers.length;
    counts.pairs += p.pairs.length;
    if (p.webhookSet) counts.webhooksSet++;
    const asStored: string[] = [];
    const one = (s: string, by: Record<Spelling, number>): string => {
      const r = spell(s);
      by[r.how]++;
      if (r.copiesAs === null) counts.copy.leftOut++;
      else if (r.copiesAs === up(s)) counts.copy.same++;
      else counts.copy.respelled++;
      if ((r.how === "stored" || r.how === "noListing") && !asStored.includes(r.ticker)) asStored.push(r.ticker);
      return r.ticker;
    };
    const tickers = [...new Set(p.tickers.map((t) => one(t, counts.holdingsBy)))];
    const pairs: ListPair[] = [];
    const seen = new Set<string>();
    for (const x of p.pairs) {
      const a = one(x.a, counts.legsBy), b = one(x.b, counts.legsBy);
      if (a === b) { counts.pairsDropped++; continue; }
      if (seen.has(`${a}|${b}`)) continue;
      seen.add(`${a}|${b}`);
      pairs.push({ a, b });
    }
    const have = byId.get(p.id);
    if (have) {
      // Imported before (a re-run after a failure, or after the alert side's half): skipped, adopted again. A list
      // viz has under this id that it didn't import is left alone, and so is the portfolio.
      if (isImported(have)) { counts.alreadyInViz++; adoptIds.push(p.id); }
      else counts.notImportedClash++;
      continue;
    }
    const name = freeName(p.name, taken);
    if (name !== p.name) counts.renamed++;
    const imported: ListImported = { from: "portfolio", at, asStored, keepApart: [] };
    lists.push({
      id: p.id, name, tickers, pairs, alerts: { enabled: p.enabled }, kind: "list",
      createdAt: opts.now, updatedAt: opts.now, weighting: "market_cap", rebalance: "monthly", customWeights: {},
      volLookback: 60, dataMode: opts.activeMode, imported,
    });
    adoptIds.push(p.id);
    counts.toImport++;
  }
  return { lists, adoptIds, counts };
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AdoptResult { adopted: number; already: number; missing: number; alertLeft: number; portfolioWritesRefused: boolean }

export interface ImportDeps {
  file: () => string;
  activeMode: () => string;
  /** The alert app's own portfolios (`alertPortfoliosFrom`). Rejects when it doesn't answer. */
  portfolios: () => Promise<AlertPortfolio[]>;
  /** The spelling rule on the listings and the joined Global Universe. Rejects when either can't be read. */
  spelling: () => Promise<(stored: string) => Spelled>;
  /** AlertService.AdoptPortfolios. */
  adopt: (ids: string[]) => Promise<AdoptResult>;
  /** Holds the copy off while the lists are written and adopted (ListsCopy.exclusive). `fn` must not wait for a sync. */
  exclusive: <T>(fn: () => Promise<T>) => Promise<T>;
  /** After the import: write the copy now (ListsCopy.sync), where the copy is on. */
  afterImport?: () => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
}

export interface ImportResult extends ImportCounts {
  dryRun: boolean;
  /** Lists written to viz this run. */
  written?: number;
  adopt?: AdoptResult;
  /** The alert app's copy after the import: "written", "off", or why it wasn't written now. */
  copyNow?: string;
}

/** The import, or its dry run (counts only). Throws with a reason (no names) when a side can't be read or written;
 *  `err.written` says how many lists were written before an adopt failed. */
export async function runImport(deps: ImportDeps, dryRun: boolean): Promise<ImportResult> {
  const log = (line: string) => (deps.log ?? console.log)(`[lists-import] ${line}`);
  const plan = async () => {
    const portfolios = await deps.portfolios();
    const spell = await deps.spelling();
    const saved = readStoredStrict(deps.file()).map(asList).filter((l): l is SavedList => !!l);
    return planImport(portfolios, saved, spell, { now: deps.now?.() ?? Date.now(), activeMode: deps.activeMode() });
  };
  if (dryRun) return { dryRun: true, ...(await plan()).counts };

  const out = await deps.exclusive(async () => {
    const p = await plan();
    // viz's lists first, read and written in one go (no wait between): a save through /api/baskets can't fall between.
    const stored = readStoredStrict(deps.file());
    const have = new Set(stored.map((x) => x.id));
    const add = p.lists.filter((l) => !have.has(l.id));
    if (add.length) writeStored(deps.file(), [...stored, ...add]);
    log(`${add.length} lists written of ${p.counts.portfolios} portfolios (${p.counts.alreadyInViz} imported before)`);
    let adopt: AdoptResult;
    try {
      adopt = await deps.adopt(p.adoptIds);
    } catch (e) {
      const err = new Error(`the lists are written, but the alert app didn't take them over (${reasonOf(e)}): run the import again`) as Error & { written?: number };
      err.written = add.length;
      throw err;
    }
    log(`${adopt.adopted} portfolios are viz's lists now (${adopt.already} were), ${adopt.alertLeft} left; old writes ${adopt.portfolioWritesRefused ? "refused" : "still allowed"}`);
    return { dryRun: false, ...p.counts, written: add.length, adopt };
  });
  let copyNow = "off";
  if (deps.afterImport) {
    try { await deps.afterImport(); copyNow = "written"; } catch (e) { copyNow = `not written now (${reasonOf(e)}): the next 15-minute check writes it`; }
  }
  return { ...out, copyNow };
}

export interface ImportRouteDeps extends ImportDeps {
  /** A list was written (merge, keep both): the copy is written soon after. */
  onChange?: () => void;
}

export function registerListImportRoutes(app: Express, deps: ImportRouteDeps): void {
  const answer = async (dryRun: boolean, res: import("express").Response) => {
    try {
      const r = await runImport(deps, dryRun);
      res.json(r);
    } catch (e) {
      const written = (e as { written?: number })?.written;
      res.status(502).json({ error: reasonOf(e), ...(written !== undefined ? { written } : {}) });
    }
  };
  // The dry run: counts only.
  app.get("/api/lists/import-portfolios", (_req, res) => void answer(true, res));
  app.post("/api/lists/import-portfolios", (req, res) => {
    const dryRun = req.body?.dryRun;
    if (typeof dryRun !== "boolean") return res.status(400).json({ error: "send { dryRun: true } for the counts, { dryRun: false } to import" });
    void answer(dryRun, res);
  });
}
