// The valuation series an alert can read, per alert symbol (docs/valuation-alerts-and-lists-plan.md, V3): the pure
// part of valuation-actions.ts. Not listed in ./index.ts, so nothing here is callable from the browser.
//
// A workbook name's keys are the series in its ticker file that an alert can read (shared/valuationKeys.ts) and that
// hold a value, each labelled with viz's own series name; its alert symbol is the copy of the store's symbol for the
// viz ticker, as server/valuationInputs.ts sends it. Two viz names on one listing: the first (sorted) is the one sent,
// so it is the one answered for.
import { valuationKey, valuationKind, type ValuationKind } from "@shared/valuationKeys";

export interface ValuationKeyOffer {
  /** The engine's key: valuation(key='…'). */
  key: string;
  /** viz's series name ("P/FFO (FY1)"), the name Charts draws it under. */
  label: string;
  kind: ValuationKind;
}

export interface WorkbookValuationName {
  /** The viz ticker (its ticker file's name). */
  ticker: string;
  /** The alert database's spelling. */
  symbol: string;
  keys: ValuationKeyOffer[];
}

export interface ValuationIndex {
  bySymbol: Map<string, WorkbookValuationName>;
  /** Names with at least one series an alert can read. */
  names: number;
}

/** A stored series holds a value: some finite number in its run-length encoding ("~N" runs and nulls are gaps). */
export function holdsValue(enc: unknown): boolean {
  return Array.isArray(enc) && enc.some((v) => typeof v === "number" && Number.isFinite(v));
}

/** The keys one ticker file offers, by key: the first spelling (sorted) names it, as valuationInputs sends it. */
export function keysOfSeries(series: Record<string, unknown>): ValuationKeyOffer[] {
  const out: ValuationKeyOffer[] = [];
  const seen = new Set<string>();
  for (const name of Object.keys(series).sort()) {
    const key = valuationKey(name), kind = valuationKind(name);
    if (!key || !kind || seen.has(key)) continue;
    seen.add(key);
    if (holdsValue(series[name])) out.push({ key, label: name, kind });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** Every workbook name with keys, by alert symbol. `symbolOf` gives a viz ticker's store symbol, or null. */
export function buildValuationIndex(
  files: { ticker: string; series: Record<string, unknown> }[],
  symbolOf: (ticker: string) => string | null,
): ValuationIndex {
  const bySymbol = new Map<string, WorkbookValuationName>();
  let names = 0;
  for (const f of [...files].sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0))) {
    const keys = keysOfSeries(f.series);
    if (!keys.length) continue;
    names++;
    const symbol = symbolOf(f.ticker)?.trim().toUpperCase();
    if (!symbol || bySymbol.has(symbol)) continue;
    bySymbol.set(symbol, { ticker: f.ticker, symbol, keys });
  }
  return { bySymbol, names };
}

export interface ValuationKeysAnswer {
  symbol: string;
  /** The workbook ticker the symbol is, or null. */
  ticker: string | null;
  keys: ValuationKeyOffer[];
  /** Why there are none (or what to know about them). */
  reason?: string;
}

/** The note for a name that isn't a workbook name. */
export const notWorkbookReason = (names: number): string =>
  `valuations are the workbook's ${names > 0 ? `${names} ` : ""}names`;

export const NOT_SYNCED_REASON = "valuations aren't known yet: the copy of the alert price store hasn't finished its first sync";

/** What a symbol offers. `sent` says whether the alert app has the name's figures (valuation-inputs.json). */
export function answerFor(index: ValuationIndex, symbol: string, sent?: (symbol: string) => boolean): ValuationKeysAnswer {
  const s = String(symbol ?? "").trim().toUpperCase();
  const hit = s ? index.bySymbol.get(s) : undefined;
  if (!hit) return { symbol: s, ticker: null, keys: [], reason: notWorkbookReason(index.names) };
  if (sent && !sent(hit.symbol)) {
    return { symbol: s, ticker: hit.ticker, keys: hit.keys, reason: "the alert app doesn't have this name's figures yet: until it does, an alert on them reads no data" };
  }
  return { symbol: s, ticker: hit.ticker, keys: hit.keys };
}

export interface WorkbookValuationKey extends ValuationKeyOffer {
  /** How many workbook names hold it. */
  names: number;
}

/** Every key any workbook name offers, with how many hold it (the Scanner's list): most held first. */
export function unionKeys(index: ValuationIndex): WorkbookValuationKey[] {
  const by = new Map<string, WorkbookValuationKey>();
  for (const n of index.bySymbol.values()) {
    for (const k of n.keys) {
      const had = by.get(k.key);
      if (had) had.names++;
      else by.set(k.key, { ...k, names: 1 });
    }
  }
  return [...by.values()].sort((a, b) => b.names - a.names || a.label.localeCompare(b.label));
}
