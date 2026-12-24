// The valuation series an alert can read (docs/valuation-alerts-and-lists-plan.md, V3), for Add Alert's and the
// Scanner's Valuation category and Open in Charts: which keys a symbol's workbook name holds, labelled as viz names
// them, and the workbook ticker Charts draws them for. Callable through the bridge as
// POST /api/sa/valuation-actions/<fn> (./index.ts); the pure part is ./valuation-keys.ts.
import fs from "fs";
import path from "path";
import { getActiveMode, modeDataDir } from "../../dataMode";
import { workbookStoreSymbols } from "../../bars";
import { readValuationState } from "../../valuationInputs";
import {
  NOT_SYNCED_REASON,
  answerFor,
  buildValuationIndex,
  unionKeys,
  type ValuationIndex,
  type ValuationKeysAnswer,
  type WorkbookValuationKey,
} from "./valuation-keys";

export type { ValuationKeyOffer, ValuationKeysAnswer, WorkbookValuationKey } from "./valuation-keys";

/** Read again after this, or when the axis or the price update moved. */
const KEEP_MS = 10 * 60_000;
let cached: { dir: string; stamp: string; at: number; index: ValuationIndex } | null = null;

function stampOf(dir: string): string {
  const mt = (f: string) => { try { return String(fs.statSync(path.join(dir, f)).mtimeMs); } catch { return "-"; } };
  return [mt("dates.json"), mt("tickers"), mt("price-extension.json")].join("|");
}

/** The active mode's workbook names, by alert symbol, or null before the copy of the store has synced. */
function workbookIndex(): { dir: string; index: ValuationIndex } | null {
  const dir = modeDataDir(getActiveMode());
  const stamp = stampOf(dir);
  if (cached && cached.dir === dir && cached.stamp === stamp && Date.now() - cached.at < KEEP_MS) return cached;
  const tdir = path.join(dir, "tickers");
  let tickers: string[] = [];
  try { tickers = fs.readdirSync(tdir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { /* none */ }
  const store = workbookStoreSymbols(tickers);
  if (!store.synced) return null;
  const files: { ticker: string; series: Record<string, unknown> }[] = [];
  for (const t of tickers) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(tdir, `${t}.json`), "utf8"));
      if (raw && typeof raw === "object") files.push({ ticker: t, series: raw });
    } catch { /* unreadable: no keys */ }
  }
  const index = buildValuationIndex(files, (t) => store.symbols.get(t) ?? null);
  cached = { dir, stamp, at: Date.now(), index };
  return cached;
}

/** The keys a symbol's workbook name holds (`{ key, label, kind }`, label = viz's series name), its workbook ticker,
 *  and why there are none. */
export async function getValuationKeys(symbol: string): Promise<ValuationKeysAnswer> {
  if (typeof symbol !== "string") throw new Error("symbol must be a string");
  const w = workbookIndex();
  if (!w) return { symbol: symbol.trim().toUpperCase(), ticker: null, keys: [], reason: NOT_SYNCED_REASON };
  const sent = readValuationState(w.dir).sent;
  return answerFor(w.index, symbol, (s) => s in sent);
}

export interface WorkbookValuations {
  /** Workbook names with a series an alert can read. */
  names: number;
  /** Every key any of them holds, most held first. */
  keys: WorkbookValuationKey[];
  /** Their alert symbols (the Scanner's "the workbook's names"). */
  symbols: string[];
  reason?: string;
}

/** Every workbook name's keys at once (the Scanner, which scans many names). */
export async function getWorkbookValuations(): Promise<WorkbookValuations> {
  const w = workbookIndex();
  if (!w) return { names: 0, keys: [], symbols: [], reason: NOT_SYNCED_REASON };
  return { names: w.index.names, keys: unionKeys(w.index), symbols: [...w.index.bySymbol.keys()].sort() };
}
