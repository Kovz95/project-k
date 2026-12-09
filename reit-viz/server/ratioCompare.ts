/**
 * Bloomberg valuation ratios: where they come from on an upload, and the
 * "Compare only" dry run.
 *
 * The upload's "Valuation ratios" choice is passed to parse_bloomberg.py as
 * BBG_RATIO_SOURCE: "workbook" = the sheet's ratio columns win (missing ones
 * computed), "computed" = every ratio rebuilt from price / EV and its inputs.
 * The parser reports per-ticker agreement with the sheet's own columns
 * (ratioReport.compare); compareRatiosWithLive adds the agreement with the data
 * already live in the app, for a workbook whose ratio columns were removed.
 */
import fs from "fs";
import path from "path";
import { rleDecode, type RleArray } from "./realign";
import { yieldToLoop } from "./dataWriteLock";
import { readExtensionState, readOverlay } from "./priceExtension";
import { restoreCells } from "./priceOverlay";

export type RatioSource = "workbook" | "computed";
/** Per ratio, per ticker: dates compared, median |a ÷ b − 1|, share within 0.5%. */
export type RatioAgreement = Record<string, Record<string, { n: number; median: number; within: number }>>;
export interface RatioReport {
  mode: RatioSource;
  /** Tickers where a ratio couldn't be computed (inputs missing) and the sheet's column was kept. */
  tickers: Record<string, { fallback: string[] }>;
  /** Computed vs the workbook's own ratio columns. */
  compare: RatioAgreement;
  /** Computed vs the data live in the app before this upload (Compare only). */
  vsLive?: RatioAgreement;
}

export function toRatioSource(v: unknown): RatioSource {
  return v === "computed" ? "computed" : "workbook";
}

/** Metric names the ratio switch covers (mirrors RATIO_NAMES in parse_bloomberg.py). */
export function isRatioMetric(name: string): boolean {
  return /^(P\/|EV\/|FCF\/P |Dividend Yield \(|PEG ratio$|P \/ Tangible book value)/.test(name);
}

function agreement(a: (number | null)[], b: (number | null)[]) {
  const diffs: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x != null && y != null && y !== 0) diffs.push(Math.abs(x / y - 1));
  }
  if (!diffs.length) return null;
  diffs.sort((p, q) => p - q);
  return {
    n: diffs.length,
    median: Math.round(diffs[diffs.length >> 1] * 1e6) / 1e6,
    within: Math.round((diffs.filter((d) => d <= 0.005).length / diffs.length) * 1e4) / 1e4,
  };
}

/** Ratios in a freshly parsed output dir vs the live dataset, on shared dates. The live side is the
 *  last workbook's own values: without the days the price update added, and with the workbook's
 *  values back on the rows it overlaid, or the report would compare the new sheet with our sums. */
export async function compareRatiosWithLive(parsedDir: string, parsedDates: string[], dataDir: string): Promise<RatioAgreement> {
  const out: RatioAgreement = {};
  let liveDates: string[] = [];
  try { liveDates = JSON.parse(fs.readFileSync(path.join(dataDir, "dates.json"), "utf8")); } catch { return out; }
  const ext = readExtensionState(dataDir), cells = readOverlay(dataDir)?.cells ?? {};
  if (ext.state === "extended" && ext.workbookLen && liveDates.length === ext.totalLen) liveDates = liveDates.slice(0, ext.workbookLen);
  const liveIdx = new Map(liveDates.map((d, i) => [d, i] as const));
  const parsedTickerDir = path.join(parsedDir, "tickers");
  if (!fs.existsSync(parsedTickerDir)) return out;
  for (const f of fs.readdirSync(parsedTickerDir)) {
    if (!f.endsWith(".json")) continue;
    const livePath = path.join(dataDir, "tickers", f);
    if (!fs.existsSync(livePath)) continue;
    await yieldToLoop();
    const ticker = f.slice(0, -5);
    let parsed: Record<string, RleArray>, live: Record<string, RleArray>;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(parsedTickerDir, f), "utf8"));
      live = JSON.parse(fs.readFileSync(livePath, "utf8"));
    } catch { continue; }
    for (const name of Object.keys(parsed)) {
      if (!isRatioMetric(name) || !live[name]) continue;
      const a = rleDecode(parsed[name], parsedDates.length);
      const liveDense = rleDecode(live[name], liveDates.length);
      restoreCells({ [name]: liveDense }, liveIdx, cells[ticker] ?? []);
      const b = parsedDates.map((d) => { const i = liveIdx.get(d); return i == null ? null : liveDense[i]; });
      const ag = agreement(a, b);
      if (ag) (out[name] ??= {})[ticker] = ag;
    }
  }
  return out;
}
