// Hand-written from call-site inference
// useGlobalUniverse is used in GlobalUniverseExplorer.tsx, Baskets.tsx, LevelsAndTrendlines.tsx

import { useState, useEffect, useMemo } from "react";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { useReclassificationOverrides, loadOverrides } from "@/lib/reclassificationOverrides";
import { effectiveGlobalRows } from "@/lib/classOverrideApply";
import { getTickersRaw, getTickersRawCacheSync } from "@/lib/dataService";
import { setTagGlobalIndex } from "@/lib/tickerTagsCore";

export interface GlobalRecord {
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
  /** The alert listing this row joins (server/universeSync.ts), when it has one. */
  alertSymbol?: string | null;
  /** false: the alert database no longer lists it (delisted). */
  listed?: boolean;
  /** false: FMP has no prices for it (viz prices it from Yahoo). */
  fmp?: boolean;
  /** "alert": a listing no file row covers, added from the alert database. */
  source?: "alert";
  [key: string]: any;
}

interface GlobalUniverseState {
  records: GlobalRecord[];
  metas: GlobalRecord[];
  loading: boolean;
  error: string | null;
  /** Rows the user excluded, kept so a basket holding one can leave it out. */
  hidden?: GlobalRecord[];
  /** Rows the alert database no longer lists (delisted; docs/universe-sync-plan.md):
   *  out of every list, kept so a basket or tag holding one still names it. */
  delisted?: GlobalRecord[];
  /** The file as loaded, WITHOUT reclassification overrides (the "clear to revert" baseline). */
  rawRecords?: GlobalRecord[];
  /** The raw workbook rows used to tell workbook names apart (override keys, baselines). */
  rawWorkbook?: { ticker: string; [k: string]: any }[];
}

let _cache: GlobalRecord[] | null = null;
let _inFlight: Promise<GlobalRecord[]> | null = null;

/** How the loaded universe was built: joined with the alert app's listings
 *  ("live", server/universeSync.ts) or the static file alone. */
export interface GlobalUniverseSyncInfo {
  basis: "live" | "file";
  builtAt?: string;
  error?: string;
  stats?: {
    fileRows: number;
    matched: number;
    hidden: number;
    notOnFmp: number;
    /** With Yahoo off (step 8 part 3): rows and listings left out because the store has no prices for them. */
    noPrices?: number;
    added: number;
    addedByCountry: Record<string, number>;
    alertListings: number;
    alertEtfs: number;
  } | null;
}
let _syncInfo: GlobalUniverseSyncInfo = { basis: "file" };
export function getGlobalUniverseSyncInfo(): GlobalUniverseSyncInfo {
  return _syncInfo;
}

/** A row the alert database no longer lists: kept for lookups, left out of lists. */
export const isDelistedGlobal = (r: GlobalRecord): boolean => r?.listed === false;

export async function loadGlobalRecords(): Promise<GlobalRecord[]> {
  if (_cache) return _cache;
  if (_inFlight) return _inFlight;

  // Production serves the global universe as a static file (/data/global-universe.json);
  // the reconstructed dev server exposes /api/global-universe. Try the static file first,
  // fall back to the API. Guard against the SPA index.html being returned for a missing
  // route (which would otherwise blow up as "Unexpected token '<'" in JSON.parse).
  const tryFetch = async (url: string, live = false): Promise<GlobalRecord[] | null> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const text = await res.text();
      if (!text || text.trimStart().startsWith("<")) return null; // HTML, not JSON
      const data = JSON.parse(text);
      const recs: GlobalRecord[] = Array.isArray(data) ? data : (data.records ?? data.tickers ?? []);
      if (live) {
        if (!recs.length) return null;
        _syncInfo = { basis: data.basis === "live" ? "live" : "file", builtAt: data.builtAt, error: data.error, stats: data.stats ?? null };
      }
      // A Bloomberg build carries BICS levels: tag rows so classification
      // controls use Bloomberg's level names (classTaxonomy isBics).
      if (!Array.isArray(data) && data.source === "bloomberg") {
        for (const r of recs as any[]) r.classSource ??= "bloomberg-bics";
      }
      return recs;
    } catch {
      return null;
    }
  };

  _inFlight = (async () => {
    // One file per data mode (lib/dataModeBoot.ts): the Bloomberg BICS build
    // or the FactSet one — never the other mode's classifications.
    const file = BOOT_DATA_MODE === "factset" ? "global-universe.factset.json" : "global-universe.json";
    // Joined with the alert app's listings first (server/universeSync.ts): the
    // file's rows plus the alert database's stock listings, and `listed: false`
    // on rows it dropped. The static file is the fallback (an older server).
    const records =
      (await tryFetch(`/api/global-universe/live?mode=${BOOT_DATA_MODE}`, true)) ??
      (await tryFetch(`/data/${file}`)) ??
      (await tryFetch("/api/global-universe")) ??
      [];
    // Don't cache an empty result: a transient fetch failure would otherwise
    // permanently blank geo/global data for the whole session.
    _cache = records.length > 0 ? records : null;
    // Tag columns key a company by its Global row id (lib/tickerTagsCore).
    if (records.length > 0) setTagGlobalIndex(records);
    _inFlight = null;
    return records;
  })();

  return _inFlight;
}

/**
 * The global universe WITH reclassification overrides (docs/global-classification-edit-plan.md
 * §2.2), for callers outside React (walls, saved scopes), less the rows the alert database no
 * longer lists. loadGlobalRecords stays raw: geo / ADV / symbol lookups read every row.
 */
export async function loadEffectiveGlobalRecords(): Promise<GlobalRecord[]> {
  const [records, workbook] = await Promise.all([loadGlobalRecords(), getTickersRaw().catch(() => [] as any[])]);
  return effectiveGlobalRows(records.filter((r) => !isDelistedGlobal(r)), workbook as any[], loadOverrides());
}

/** Raw workbook rows for the override layer (cached by dataService; loaded once). */
function useRawWorkbookRows(): { ticker: string; [k: string]: any }[] {
  const [rows, setRows] = useState<any[]>(() => (getTickersRawCacheSync() as any[]) ?? []);
  useEffect(() => {
    if (rows.length) return;
    let cancelled = false;
    getTickersRaw().then((t) => { if (!cancelled && t?.length) setRows(t as any[]); }).catch(() => {});
    return () => { cancelled = true; };
  }, [rows.length]);
  return rows;
}

/** The rows shown, and the ones hidden through the trash / Exclusions panel (`excluded`: upper-case tickers). */
export function splitHidden<T extends { ticker: string }>(effective: T[], excluded: Set<string>): { records: T[]; hidden: T[] } {
  const records = effective.filter((r) => !excluded.has(String(r.ticker).toUpperCase()));
  const hidden = effective.filter((r) => excluded.has(String(r.ticker).toUpperCase()));
  return { records, hidden };
}

export function useGlobalUniverse(): GlobalUniverseState {
  const [state, setState] = useState<GlobalUniverseState>({
    records: [],
    metas: [],
    loading: true,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;

    loadGlobalRecords()
      .then((all) => {
        if (!cancelled) {
          const records = all.filter((r) => !isDelistedGlobal(r));
          const delisted = all.filter(isDelistedGlobal);
          setState({ records, metas: records, loading: false, error: null, delisted });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState((prev) => ({
            ...prev,
            loading: false,
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Tickers hidden via the Global Universe trash / Exclusions panel are filtered
  // out of the records every consumer reads (explorer grid, pair-combo, optimizer
  // "Global" mode, screeners) — fulfilling the trash action's promise.
  const excluded = useExcludedTickers("global");
  // Reclassifications from EITHER tab (one store): workbook names show the workbook's
  // effective classification, global-only names their own override by row id.
  const overrides = useReclassificationOverrides();
  const rawWorkbook = useRawWorkbookRows();
  const effective = useMemo(
    () => effectiveGlobalRows(state.records, rawWorkbook, overrides),
    [state.records, rawWorkbook, overrides],
  );
  return useMemo(() => {
    // rawRecords keeps delisted rows: an override on one is still a row's, not an orphan.
    const rawRecords = state.delisted?.length ? [...state.records, ...state.delisted] : state.records;
    const base = { ...state, rawRecords, rawWorkbook };
    if (excluded.size === 0) return { ...base, records: effective, metas: effective };
    const { records, hidden } = splitHidden(effective, excluded);
    return { ...base, records, metas: records, hidden };
  }, [state, excluded, effective, rawWorkbook]);
}

// Per-ticker liquidity info ($ ADV) looked up by symbol. Sourced from the same
// global-universe dataset, which carries price / avg-daily share volume (adv) /
// avg-daily dollar volume (dollarVolMM) for ~9.4k names.
export interface AdvInfo {
  price?: number | null;
  /** Average daily share volume, in millions of shares. */
  adv?: number | null;
  /** Average daily dollar volume (= price × adv), in $ millions. This is "$ ADV". */
  dollarVolMM?: number | null;
}

/**
 * Returns a ticker → liquidity map keyed by UPPER-cased symbol, built from the
 * global-universe dataset. Used to enrich the workbook universe (which has no
 * volume of its own) with $ ADV. Reads the raw cache directly — deliberately
 * NOT filtered by global exclusions, since this is a metadata lookup, not a
 * universe.
 */
export function useGlobalAdvMap(): { advMap: Map<string, AdvInfo>; loading: boolean } {
  const [advMap, setAdvMap] = useState<Map<string, AdvInfo>>(() => new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadGlobalRecords()
      .then((records) => {
        if (cancelled) return;
        const m = new Map<string, AdvInfo>();
        // Pass 1: index by primary ticker (first record wins). Pass 2: fill in
        // FactSet regional tickers (fdsTicker, e.g. "SGRO-GB") as a fallback, so
        // workbooks that carry the -GB/-XX FactSet symbol still resolve — those
        // names' primary `ticker` is an opaque SEDOL-like code. Plain-ticker
        // matches keep priority.
        for (const r of records) {
          const k = String(r.ticker).toUpperCase();
          if (!m.has(k)) m.set(k, { price: r.price, adv: r.adv, dollarVolMM: r.dollarVolMM });
        }
        for (const r of records) {
          if (!r.fdsTicker) continue;
          const k = String(r.fdsTicker).toUpperCase();
          if (!m.has(k)) m.set(k, { price: r.price, adv: r.adv, dollarVolMM: r.dollarVolMM });
        }
        setAdvMap(m);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { advMap, loading };
}

// Per-ticker geography / listing info (nation + stock exchange) looked up by
// symbol. Sourced from the same global-universe dataset, which carries `nation`
// and `exchange` for ~9.4k names. Used to enrich the workbook universe (which
// has no nation/exchange of its own).
export interface GeoInfo {
  nation?: string | null;
  exchange?: string | null;
}

/**
 * Returns a ticker → geo (nation + exchange) map keyed by UPPER-cased symbol,
 * built from the global-universe dataset. Reads the raw cache directly —
 * deliberately NOT filtered by global exclusions, since this is a metadata
 * lookup, not a universe (mirrors useGlobalAdvMap).
 */
export function useGlobalGeoMap(): { geoMap: Map<string, GeoInfo>; loading: boolean } {
  const [geoMap, setGeoMap] = useState<Map<string, GeoInfo>>(() => new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadGlobalRecords()
      .then((records) => {
        if (cancelled) return;
        const m = new Map<string, GeoInfo>();
        // Pass 1: index by primary ticker (first record wins). Pass 2: fill in
        // FactSet regional tickers (fdsTicker, e.g. "SGRO-GB") as a fallback, so
        // workbooks that carry the -GB/-XX FactSet symbol still resolve nation +
        // exchange — those names' primary `ticker` is an opaque SEDOL-like code.
        // Plain-ticker matches keep priority.
        for (const r of records) {
          const k = String(r.ticker).toUpperCase();
          if (!m.has(k)) m.set(k, { nation: r.nation ?? null, exchange: r.exchange ?? null });
        }
        for (const r of records) {
          if (!r.fdsTicker) continue;
          const k = String(r.fdsTicker).toUpperCase();
          if (!m.has(k)) m.set(k, { nation: r.nation ?? null, exchange: r.exchange ?? null });
        }
        setGeoMap(m);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { geoMap, loading };
}

// Named export alias for destructured import `{ u as useGlobalUniverse }`
export { useGlobalUniverse as u };
