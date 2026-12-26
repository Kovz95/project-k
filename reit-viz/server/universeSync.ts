// The Global Universe, kept in step with the alert app's price database
// (docs/universe-sync-plan.md §5.3). The alert database decides which companies
// exist; the mode's static file (client/public/data/global-universe*.json,
// FactSet screen of 2026-06-16) keeps supplying viz's own fields.
//
//   - A file row finds its alert listing through the shared FactSet → FMP rule
//     (shared/alertSymbols fdsToAlertSymbols) and carries it as `alertSymbol`.
//   - A file row whose listing is gone (delisted and retired there, or never
//     listed) gets `listed: false`. The client leaves it out of every list but
//     keeps it for lookups, so tags, baskets and overrides on it still resolve.
//     A row FMP has no listing for (Bucharest, Zagreb, Sofia, Ljubljana, two more)
//     is marked `fmp: false`.
//   - Once the copy of the store has synced (docs/one-price-source-plan.md step 8
//     part 3), a row or listing it has no bars for (those `fmp: false` rows, and
//     the ~467 listings FMP doesn't carry) gets `listed: false, prices: false`:
//     out of every list, kept for lookups, its prices "no prices: FMP has none".
//     Before the copy's first sync (and outside production) the file is in charge
//     and nothing is left out for want of prices.
//   - An alert stock listing no file row matches (Korea, a later manual listing)
//     is added from its stock_metadata row, `source: "alert"`.
//
// With the alert stack unreachable (or answering with an implausibly short list)
// the file is served as it stands: nothing is hidden on a bad read.

import fs from "fs";
import path from "path";
import { fdsToAlertSymbols, fdsOnFmp } from "@shared/alertSymbols";
import { FUTURE_ASSET_TYPE } from "@shared/futures";
import type { DataMode } from "./dataMode";

export interface UniverseRow {
  ticker: string;
  fdsTicker?: string;
  name?: string;
  nation?: string;
  exchange?: string;
  economy?: string;
  sector?: string;
  subsector?: string;
  industryGroup?: string;
  industry?: string;
  subindustry?: string;
  price?: number | null;
  marketCapMM?: number | null;
  salesMM?: number | null;
  adv?: number | null;
  dollarVolMM?: number | null;
  peFy2?: number | null;
  alertSymbol?: string | null;
  listed?: boolean;
  fmp?: boolean;
  /** false: the store has no prices for it (step 8 part 3): left out of lists like `listed: false`. */
  prices?: boolean;
  source?: "alert";
  [k: string]: unknown;
}

export interface AlertListing {
  symbol: string;
  name: string;
  exchange: string;
  country: string;
  isin: string;
  assetType: string;
  rbicsEconomy: string;
  rbicsSector: string;
  rbicsSubsector: string;
  rbicsIndustryGroup: string;
  rbicsIndustry: string;
  rbicsSubindustry: string;
  closingPrice?: number;
  marketValue?: number;
  sales?: number;
  avgDailyVolume?: number;
  /** Quote currency from FMP's profile ("USD"; minor units "GBp", "ZAc", "ILA"), read by the alert worker weekly
   *  (stock_metadata.currency). Missing until it has. */
  currency?: string;
}

export interface UniverseSyncStats {
  /** Rows in the mode's file. */
  fileRows: number;
  /** File rows matched to an alert listing. */
  matched: number;
  /** File rows left out: no alert listing (delisted, or not in the alert app). */
  hidden: { ticker: string; listing: string; alertSymbol: string; name: string; nation: string }[];
  /** File rows FMP has no prices for, kept. */
  notOnFmp: { ticker: string; listing: string; name: string; nation: string }[];
  /** Alert stock listings added (no file row). */
  added: number;
  addedByCountry: Record<string, number>;
  /** Alert listings of every kind, and the ETFs left out (the Global Universe holds companies). */
  alertListings: number;
  alertEtfs: number;
  /** File rows matched to a listing whose name or nation differs (first 50 of each). */
  drift: { name: number; nation: number; samples: { ticker: string; alertSymbol: string; field: string; file: string; alert: string }[] };
  /** Rows and listings left out because the store has no prices for them (step 8 part 3), once the copy has synced. */
  noPrices?: number;
}

export interface LiveUniverse {
  mode: DataMode;
  builtAt: string;
  /** "live" = joined with the alert listings; "file" = the alert stack didn't answer. */
  basis: "live" | "file";
  error?: string;
  records: UniverseRow[];
  stats: UniverseSyncStats | null;
}

const TTL_MS = 30 * 60 * 1000;
/** Fewer alert listings than this is a broken read, not a universe (prod: ~11k). */
const MIN_LISTINGS = 5000;

export const globalUniverseFileName = (mode: DataMode): string =>
  mode === "factset" ? "global-universe.factset.json" : "global-universe.json";

const fileCache = new Map<string, { records: UniverseRow[]; meta: Record<string, unknown> }>();

/** The mode's static file, from wherever this build keeps it. */
export function loadUniverseFile(mode: DataMode): { records: UniverseRow[]; meta: Record<string, unknown> } {
  const name = globalUniverseFileName(mode);
  const hit = fileCache.get(name);
  if (hit) return hit;
  const candidates = [
    path.join(process.cwd(), "dist", "public", "data", name),
    path.join(process.cwd(), "public", "data", name),
    path.join(process.cwd(), "client", "public", "data", name),
    path.join(process.cwd(), "client", "dist", "data", name),
  ];
  for (const fp of candidates) {
    try {
      const raw = JSON.parse(fs.readFileSync(fp, "utf-8"));
      const records: UniverseRow[] = Array.isArray(raw) ? raw : raw.records;
      if (Array.isArray(records) && records.length > 0) {
        const meta = Array.isArray(raw) ? {} : Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "records"));
        const out = { records, meta };
        fileCache.set(name, out);
        return out;
      }
    } catch {
      /* next candidate */
    }
  }
  return { records: [], meta: {} };
}

// Names compare without case, punctuation or the company-form word (Ltd/Limited, Inc., Corp.).
const FORM_WORDS: [RegExp, string][] = [[/\bpublic limited company\b/g, "plc"], [/\blimited\b/g, "ltd"], [/\bincorporated\b/g, "inc"], [/\bcorporation\b/g, "corp"], [/\bcompany\b/g, "co"]];
const norm = (s: unknown) => FORM_WORDS.reduce((v, [re, to]) => v.replace(re, to), String(s ?? "").toLowerCase()).replace(/[^a-z0-9]/g, "");

/** Join the file with the alert listings (pure; exported for tests). `priced` (step 8 part 3): whether the
 *  store has prices for an alert symbol; a row or listing without them leaves the lists (`listed: false, prices: false`). */
export function joinUniverse(fileRows: UniverseRow[], listings: AlertListing[], mode: DataMode, priced?: ((alertSymbol: string) => boolean) | null): { records: UniverseRow[]; stats: UniverseSyncStats } {
  const bySymbol = new Map<string, AlertListing>();
  for (const l of listings) bySymbol.set(l.symbol.toUpperCase(), l);
  const used = new Set<string>();
  const records: UniverseRow[] = [];
  const stats: UniverseSyncStats = {
    fileRows: fileRows.length, matched: 0, hidden: [], notOnFmp: [], added: 0, addedByCountry: {},
    alertListings: listings.length, alertEtfs: listings.filter((l) => l.assetType === "ETF").length,
    drift: { name: 0, nation: 0, samples: [] },
    ...(priced ? { noPrices: 0 } : {}),
  };
  const unpriced = (r: UniverseRow): UniverseRow => {
    stats.noPrices = (stats.noPrices ?? 0) + 1;
    return { ...r, listed: false, prices: false };
  };
  for (const r of fileRows) {
    const code = String(r.fdsTicker || r.ticker || "");
    const cands = fdsToAlertSymbols(code);
    const hit = cands.find((s) => bySymbol.has(s) && !used.has(s));
    if (hit) {
      used.add(hit);
      stats.matched++;
      records.push(priced && !priced(hit) ? unpriced({ ...r, alertSymbol: hit }) : { ...r, alertSymbol: hit });
      const l = bySymbol.get(hit)!;
      for (const [field, a, b] of [["name", r.name, l.name], ["nation", r.nation, l.country]] as const) {
        if (!a || !b || norm(a) === norm(b)) continue;
        stats.drift[field]++;
        if (stats.drift.samples.length < 50) stats.drift.samples.push({ ticker: r.ticker, alertSymbol: hit, field, file: String(a), alert: String(b) });
      }
      continue;
    }
    const listing = String(r.fdsTicker || r.ticker);
    if (!fdsOnFmp(code)) {
      stats.notOnFmp.push({ ticker: r.ticker, listing, name: String(r.name ?? ""), nation: String(r.nation ?? "") });
      records.push(priced ? unpriced({ ...r, alertSymbol: null, fmp: false }) : { ...r, alertSymbol: null, fmp: false });
      continue;
    }
    stats.hidden.push({ ticker: r.ticker, listing, alertSymbol: cands[0] ?? "", name: String(r.name ?? ""), nation: String(r.nation ?? "") });
    records.push({ ...r, alertSymbol: null, listed: false });
  }
  // Alert stock listings no file row took. In Bloomberg mode the file's
  // classification is BICS, so an added name's RBICS levels would read as BICS:
  // it goes in unclassified until a Bloomberg workbook covers it.
  const rbics = mode === "factset";
  for (const l of listings) {
    const sym = l.symbol.toUpperCase();
    if (used.has(sym) || l.assetType === "ETF" || l.assetType === FUTURE_ASSET_TYPE) continue; // companies only
    const price = l.closingPrice ?? null;
    const adv = l.avgDailyVolume ?? null;
    const add = (r: UniverseRow) => records.push(priced && !priced(sym) ? unpriced(r) : r);
    add({
      ticker: sym,
      name: l.name || sym,
      nation: l.country || "",
      exchange: l.exchange || "",
      economy: rbics ? l.rbicsEconomy : "",
      sector: rbics ? l.rbicsSector : "",
      subsector: rbics ? l.rbicsSubsector : "",
      industryGroup: rbics ? l.rbicsIndustryGroup : "",
      industry: rbics ? l.rbicsIndustry : "",
      subindustry: rbics ? l.rbicsSubindustry : "",
      price,
      marketCapMM: l.marketValue ?? null,
      salesMM: l.sales ?? null,
      adv,
      dollarVolMM: price != null && adv != null ? Math.round(price * adv * 1e4) / 1e4 : null,
      peFy2: null,
      alertSymbol: sym,
      source: "alert",
    });
    stats.added++;
    const c = l.country || "?";
    stats.addedByCountry[c] = (stats.addedByCountry[c] ?? 0) + 1;
  }
  return { records, stats };
}

// ── the alert listings, through the alert stack's PriceService ──────────────

let listingsCache: { at: number; rows: AlertListing[]; currency: Map<string, string> } | null = null;
let listingsLoading: Promise<AlertListing[]> | null = null;

/** The alert database's listings (cached 30 minutes): the store's symbol search reads them. */
export const currentListings = (): Promise<AlertListing[]> => alertListings();

async function alertListings(force = false): Promise<AlertListing[]> {
  if (!force && listingsCache && Date.now() - listingsCache.at < TTL_MS) return listingsCache.rows;
  listingsLoading ??= (async () => {
    const { priceClient } = await import("./stockAlerts/channel");
    const res = await priceClient.getFullStockMetadata({});
    const rows: AlertListing[] = (res.items ?? []).map((i: any) => ({
      symbol: String(i.symbol ?? ""),
      name: String(i.name ?? ""),
      exchange: String(i.exchange ?? ""),
      country: String(i.country ?? ""),
      isin: String(i.isin ?? ""),
      assetType: String(i.assetType ?? ""),
      rbicsEconomy: String(i.rbicsEconomy ?? ""),
      rbicsSector: String(i.rbicsSector ?? ""),
      rbicsSubsector: String(i.rbicsSubsector ?? ""),
      rbicsIndustryGroup: String(i.rbicsIndustryGroup ?? ""),
      rbicsIndustry: String(i.rbicsIndustry ?? ""),
      rbicsSubindustry: String(i.rbicsSubindustry ?? ""),
      closingPrice: num(i.closingPrice),
      marketValue: num(i.marketValue),
      sales: num(i.sales),
      avgDailyVolume: num(i.avgDailyVolume),
      currency: i.currency ? String(i.currency) : undefined,
    })).filter((l) => l.symbol);
    if (rows.length < MIN_LISTINGS) throw new Error(`the alert database answered with ${rows.length} listings`);
    listingsCache = { at: Date.now(), rows, currency: new Map(rows.filter((l) => l.currency).map((l) => [l.symbol, l.currency!])) };
    return rows;
  })().finally(() => {
    listingsLoading = null;
  });
  return listingsLoading;
}

/** A listing's quote currency by alert symbol, from the cached listings: undefined when unknown, or before the
 *  listings were first read (a read is then started). For the price hub's store answers (server/bars/hub.ts). */
export function listingCurrency(symbol: string): string | undefined {
  if (!listingsCache || Date.now() - listingsCache.at >= TTL_MS) void alertListings().catch(() => {});
  return listingsCache?.currency.get(symbol);
}

function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

// ── the joined universe, per mode ───────────────────────────────────────────

const live = new Map<DataMode, { at: number; value: LiveUniverse; json?: string; pricedOn?: boolean }>();

// Step 8 part 3: server/bars installs the rule. It gives a test of whether the store has prices for an alert symbol
// once the copy has synced, else null; the join is built again when that changes.
let pricedRule: (() => ((alertSymbol: string) => boolean) | null) | null = null;
export function setUniversePricedRule(rule: (() => ((alertSymbol: string) => boolean) | null) | null): void {
  pricedRule = rule;
}
const building = new Map<DataMode, Promise<LiveUniverse>>();

/** The mode's live Global Universe (rebuilt at most every 30 minutes). */
export async function liveGlobalUniverse(mode: DataMode, force = false): Promise<LiveUniverse> {
  const priced = pricedRule?.() ?? null;
  const hit0 = live.get(mode);
  const hit = hit0 && !!hit0.pricedOn === !!priced ? hit0 : undefined;
  if (!force && hit && hit.value.basis === "live" && Date.now() - hit.at < TTL_MS) return hit.value;
  // A file-basis answer (alert stack down) is retried after a minute, not 30.
  if (!force && hit && hit.value.basis === "file" && Date.now() - hit.at < 60_000) return hit.value;
  let p = building.get(mode);
  if (!p) {
    p = (async (): Promise<LiveUniverse> => {
      const file = loadUniverseFile(mode);
      try {
        const listings = await alertListings(force);
        const { records, stats } = joinUniverse(file.records, listings, mode, priced);
        return { mode, builtAt: new Date().toISOString(), basis: "live", records, stats };
      } catch (e: any) {
        const error = e?.message ?? String(e);
        console.warn(`[universe-sync] serving the ${mode} file as it stands: ${error}`);
        return { mode, builtAt: new Date().toISOString(), basis: "file", error, records: file.records, stats: null };
      }
    })().then((value) => {
      live.set(mode, { at: Date.now(), value, pricedOn: !!priced });
      if (value.basis === "live" && value.stats) {
        const s = value.stats;
        console.log(`[universe-sync] ${mode}: ${s.matched}/${s.fileRows} file rows listed, ${s.hidden.length} hidden, ${s.notOnFmp.length} not on FMP, ${s.added} added from the alert database${s.noPrices != null ? `, ${s.noPrices} without prices` : ""}`);
      }
      return value;
    }).finally(() => building.delete(mode));
    building.set(mode, p);
  }
  return p;
}

/** The last joined universe of a mode, if one was built (sync, for loaders that can't wait). */
export function liveGlobalUniverseSync(mode: DataMode): LiveUniverse | null {
  return live.get(mode)?.value ?? null;
}

/** The serialized answer for GET /api/global-universe/live, built once per join. */
export async function liveGlobalUniverseJson(mode: DataMode): Promise<string> {
  const value = await liveGlobalUniverse(mode);
  const entry = live.get(mode);
  if (entry && entry.value === value && entry.json) return entry.json;
  const { records, stats, ...meta } = value;
  const file = loadUniverseFile(mode).meta;
  const json = JSON.stringify({
    ...file,
    ...meta,
    count: records.length,
    stats: stats ? { ...stats, hidden: stats.hidden.length, notOnFmp: stats.notOnFmp.length, drift: { name: stats.drift.name, nation: stats.drift.nation } } : null,
    records,
  });
  if (entry && entry.value === value) entry.json = json;
  return json;
}

// ── the sync report: what the check (scripts/universe-sync-check.mjs) reads ─

export interface UniverseSyncReport {
  mode: DataMode;
  builtAt: string;
  basis: "live" | "file";
  error?: string;
  stats: UniverseSyncStats | null;
  /** Alert stock listings with no daily bar at all, by exchange (FMP doesn't price them). */
  neverPriced: { count: number; byExchange: Record<string, number>; symbols: { symbol: string; name: string; exchange: string }[] };
  /** Alert stock listings whose newest daily bar is more than 5 trading days old. */
  stale: { count: number; byExchange: Record<string, number>; samples: { symbol: string; lastBar: string; daysOld: number }[] };
}

/** The live join plus each listing's price state. Reads only; a few seconds. */
export async function universeSyncReport(mode: DataMode): Promise<UniverseSyncReport> {
  const u = await liveGlobalUniverse(mode, true);
  const base = { mode, builtAt: u.builtAt, basis: u.basis, error: u.error, stats: u.stats };
  const empty = { count: 0, byExchange: {}, symbols: [] as UniverseSyncReport["neverPriced"]["symbols"] };
  if (u.basis !== "live" || !listingsCache) return { ...base, neverPriced: empty, stale: { count: 0, byExchange: {}, samples: [] } };
  const { priceClient } = await import("./stockAlerts/channel");
  const { Timeframe, DayFilter } = await import("./stockAlerts/gen/price/v1/price");
  // The stale scan names the tickers whose newest bar is behind; every other
  // listing either has a bar in the last 10 days or has none at all. LoadPriceData
  // answers at most 50,000 rows (price_service), so ask 3,000 tickers at a time
  // (≤ 10 bars each) and refuse an answer that reached the cap.
  const since = new Date(Date.now() - 10 * 86400_000);
  const staleScan = await priceClient.scanStaleDaily({ limit: 0 });
  const staleBy = new Map((staleScan.rows ?? []).map((r: any) => [String(r.ticker).toUpperCase(), r] as const));
  const ask = listingsCache.rows.filter((l) => l.assetType !== "ETF" && !staleBy.has(l.symbol.toUpperCase())).map((l) => l.symbol);
  const fresh = new Set<string>();
  const ROW_CAP = 50_000;
  for (let i = 0; i < ask.length; i += 3000) {
    const res = await priceClient.loadPriceData({ timeframe: Timeframe.TIMEFRAME_DAILY, tickers: ask.slice(i, i + 3000), startDate: since, maxRows: ROW_CAP, dayFilter: DayFilter.DAY_FILTER_ALL });
    const rows = res.rows ?? [];
    if (rows.length >= ROW_CAP) throw new Error(`price read hit its ${ROW_CAP}-row cap: the never-priced count would be wrong`);
    for (const r of rows as any[]) fresh.add(String(r.ticker).toUpperCase());
  }
  const never: UniverseSyncReport["neverPriced"]["symbols"] = [];
  const neverBy: Record<string, number> = {};
  const staleRows: UniverseSyncReport["stale"]["samples"] = [];
  const staleExBy: Record<string, number> = {};
  for (const l of listingsCache.rows) {
    if (l.assetType === "ETF") continue;
    const sym = l.symbol.toUpperCase();
    const st = staleBy.get(sym);
    if (st) {
      if ((st.daysOld ?? 0) > 7) {
        staleRows.push({ symbol: sym, lastBar: st.lastUpdate ? new Date(st.lastUpdate).toISOString().slice(0, 10) : "", daysOld: st.daysOld ?? 0 });
        staleExBy[l.exchange || "?"] = (staleExBy[l.exchange || "?"] ?? 0) + 1;
      }
      continue;
    }
    if (fresh.has(sym)) continue;
    never.push({ symbol: sym, name: l.name, exchange: l.exchange });
    neverBy[l.exchange || "?"] = (neverBy[l.exchange || "?"] ?? 0) + 1;
  }
  staleRows.sort((a, b) => b.daysOld - a.daysOld);
  return {
    ...base,
    neverPriced: { count: never.length, byExchange: neverBy, symbols: never },
    stale: { count: staleRows.length, byExchange: staleExBy, samples: staleRows.slice(0, 100) },
  };
}
