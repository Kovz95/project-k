// FMP earnings-calendar symbol → internal ticker(s) index.
//
// FMP's calendar keys listings by exchange-suffix symbols (BKG.L, 2330.TW,
// BRK-B) — the same convention as Yahoo — while the app keys them by the
// workbook ticker (FactSet regional form, BKG-GB) or the Global Universe
// `ticker` (an opaque code for many non-US rows, with the FactSet form in
// `fdsTicker`). Matching on the pre-suffix base tied unrelated listings that
// share a base across markets (a workbook BKG-GB also claimed BKG.AX), and the
// workbook-only filter dropped every Global Universe name. This index maps
// each FMP symbol to the EXACT internal tickers it denotes.
import fs from "fs";
import path from "path";
import { yahooSymbolCandidates } from "./yahooPrices";
import { loadGlobalUniverseRecords, fetchSymbolFor } from "./advNightly";

/** FMP symbol variants for an internal symbol: primary first, then fallbacks
 *  for markets split across venues (TW/TWO, KS/KQ, NS/BO…). */
function fmpVariants(internal: string): { primary: string[]; fallback: string[] } {
  const sym = internal.toUpperCase();
  const cands = yahooSymbolCandidates(sym);
  const primary = [cands[0]];
  // Plain US symbols with a share-class dot: FMP uses the dash form (BRK-B).
  if (!/-[A-Z]{2}$/.test(sym) && sym.includes(".")) primary.push(sym.replace(/\./g, "-"));
  return { primary, fallback: cands.slice(1) };
}

let cached: { key: string; index: Map<string, string[]> } | null = null;

/**
 * Build (or reuse) the FMP-symbol → internal-tickers index over the workbook
 * universe (data/tickers.json) and the Global Universe. A fallback venue
 * suffix never claims a symbol that some name's PRIMARY suffix already maps
 * (e.g. an Irish name's ".L" fallback must not grab a London listing).
 */
export function earningsSymbolIndex(dataDir: string): Map<string, string[]> {
  const tickersPath = path.join(dataDir, "tickers.json");
  let mtime = 0;
  try { mtime = fs.statSync(tickersPath).mtimeMs; } catch { /* no workbook */ }
  const globalRecs = loadGlobalUniverseRecords();
  const key = `${tickersPath}|${mtime}|${globalRecs.length}`;
  if (cached && cached.key === key) return cached.index;

  // [internal ticker (client key), internal fetch symbol]
  const names: Array<[string, string]> = [];
  try {
    const metas = JSON.parse(fs.readFileSync(tickersPath, "utf-8"));
    for (const m of Array.isArray(metas) ? metas : []) {
      const tk = String(m?.ticker || "").toUpperCase();
      if (tk) names.push([tk, tk]);
    }
  } catch { /* no tickers file */ }
  for (const rec of globalRecs) {
    const tk = String(rec.ticker || "").toUpperCase();
    const sym = fetchSymbolFor(rec);
    if (tk && sym) names.push([tk, sym]);
  }

  const primary = new Map<string, Set<string>>();
  const fallback = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, s: string, tk: string) => {
    let set = m.get(s);
    if (!set) m.set(s, (set = new Set()));
    set.add(tk);
  };
  for (const [tk, sym] of names) {
    const v = fmpVariants(sym);
    for (const s of v.primary) add(primary, s, tk);
    for (const s of v.fallback) add(fallback, s, tk);
  }
  const index = new Map<string, string[]>();
  for (const [s, set] of primary) index.set(s, [...set]);
  for (const [s, set] of fallback) if (!index.has(s)) index.set(s, [...set]);
  cached = { key, index };
  return index;
}

/** Keep rows whose FMP symbol is a universe name, tagging each with the exact
 *  internal tickers (`tickers`) the client matches on. */
export function tagEarningsRows(rows: any[], dataDir: string): any[] {
  const index = earningsSymbolIndex(dataDir);
  if (index.size === 0) return rows;
  const out: any[] = [];
  for (const r of rows) {
    const tickers = index.get(String(r?.symbol ?? "").toUpperCase());
    if (tickers) out.push({ ...r, tickers });
  }
  return out;
}
