// Ported from stockalert/apps/ui/web/lib/store/scanner.ts (the Next UI, deleted in P8 Step 5).
import { atom } from "jotai";
import type { ScanMatch } from "../../../../../server/stockAlerts/gen/price/v1/price";
import type { StockDatabaseFiltersState } from "@/stock-alerts/app/database/stock/_components";
import type { TimeframeGroup } from "@/stock-alerts/app/alerts/add/_components/types";
import type { ScanQuestion, ScanUniverse } from "@/stock-alerts/viz/scan-alerts";
import { SCANNER_OPENS } from "@/stock-alerts/lib/scanner-preset";

/**
 * localStorage key the scanner used to persist presets in before they moved to
 * server-side storage (PriceService). Kept only so the one-time migration in the
 * preset UI can read and clear any presets left in a user's browser.
 */
export const LEGACY_SCANNER_PRESETS_KEY = "scanner_presets";

export type ScannerTimeframe = "1h" | "1d" | "1wk" | "1mo";

export type SavedPreset = {
  name: string;
  conditions: string[];
  combinationLogic: string;
  timeframe: string;
  enableMixedTimeframe: boolean;
  timeframeGroups: TimeframeGroup[];
  interGroupLogic: "AND" | "OR";
  filters: StockDatabaseFiltersState;
  portfolioId: string;
  lookbackDays: number;
  // Pair-mode state (optional — presets saved before pair mode existed omit these).
  pairMode?: boolean;
  pairSource?: ScannerPairSource;
  ratioGroupTickers?: string;
  // Single-symbol universe state (optional).
  universeSource?: ScannerUniverseSource;
  symbolList?: string;
  /** universeSource "universe": the Book, a basket or a tag (a UniversePicker key). */
  universeKey?: string;
  savedAt: string;
};

/**
 * Best-effort parse of a legacy localStorage preset value into a SavedPreset,
 * used only by the one-time migration to server-side storage. Fills fields that
 * older presets may not have carried.
 */
export function normalizeSavedPreset(value: unknown): SavedPreset | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<SavedPreset>;
  if (
    typeof item.name !== "string" ||
    !Array.isArray(item.conditions) ||
    typeof item.combinationLogic !== "string" ||
    typeof item.timeframe !== "string" ||
    !item.filters ||
    typeof item.filters !== "object" ||
    typeof item.portfolioId !== "string" ||
    typeof item.lookbackDays !== "number" ||
    typeof item.savedAt !== "string"
  ) {
    return null;
  }

  return {
    name: item.name,
    conditions: item.conditions.filter((condition): condition is string => typeof condition === "string"),
    combinationLogic: item.combinationLogic,
    timeframe: item.timeframe,
    enableMixedTimeframe: item.enableMixedTimeframe ?? false,
    timeframeGroups: Array.isArray(item.timeframeGroups) ? item.timeframeGroups : [],
    interGroupLogic: item.interGroupLogic === "OR" ? "OR" : "AND",
    filters: item.filters as StockDatabaseFiltersState,
    portfolioId: item.portfolioId,
    lookbackDays: item.lookbackDays,
    pairMode: item.pairMode ?? false,
    pairSource: item.pairSource === "portfolio" ? "portfolio" : "group",
    ratioGroupTickers: typeof item.ratioGroupTickers === "string" ? item.ratioGroupTickers : "",
    universeSource: item.universeSource === "symbols" ? "symbols" : "filters",
    symbolList: typeof item.symbolList === "string" ? item.symbolList : "",
    savedAt: item.savedAt,
  };
}

// ─── Filter & portfolio ─────────────────────────────────────────────────────
// The first values a preset keeps are lib/scanner-preset.ts SCANNER_OPENS (the connector saves presets from them).
export const scannerFiltersAtom = atom<StockDatabaseFiltersState>(SCANNER_OPENS.filters);
export const scannerPortfolioIdAtom = atom<string>(SCANNER_OPENS.portfolioId);

// ─── Conditions ──────────────────────────────────────────────────────────────
export const scannerConditionsAtom = atom<string[]>(SCANNER_OPENS.conditions);
export const scannerCombinationLogicAtom = atom<string>(SCANNER_OPENS.combinationLogic);
export const scannerEnableMixedTimeframeAtom = atom<boolean>(SCANNER_OPENS.enableMixedTimeframe);
export const scannerTimeframeGroupsAtom = atom<TimeframeGroup[]>(SCANNER_OPENS.timeframeGroups);
export const scannerInterGroupLogicAtom = atom<"AND" | "OR">(SCANNER_OPENS.interGroupLogic);

// ─── Scan mode ───────────────────────────────────────────────────────────────
// false = scan single symbols (the filtered universe); true = scan ratio pairs.
export const scannerPairModeAtom = atom<boolean>(SCANNER_OPENS.pairMode);

// Single-symbol universe source: "filters" = the sidebar filters + portfolio;
// "symbols" = an explicit ticker list (search-and-add or bulk paste);
// "universe" = one of viz's own lists, narrowed by the same filters.
export type ScannerUniverseSource = "filters" | "symbols" | "universe";
export const scannerUniverseKeyAtom = atom<string>(SCANNER_OPENS.universeKey);
export const scannerUniverseSourceAtom = atom<ScannerUniverseSource>(SCANNER_OPENS.universeSource);
// Free-text symbol list for the "symbols" universe source (comma/space/newline).
export const scannerSymbolListAtom = atom<string>(SCANNER_OPENS.symbolList);

// Where the pairs come from in pair mode: "group" = a ticker list expanded into
// all unordered pairs (mirrors the Add Alerts ratio-group); "portfolio" = the
// selected portfolio's saved pairs.
export type ScannerPairSource = "group" | "portfolio";
export const scannerPairSourceAtom = atom<ScannerPairSource>(SCANNER_OPENS.pairSource);
// Free-text ticker list for the ratio-group source (comma/space/newline).
export const scannerRatioGroupTickersAtom = atom<string>(SCANNER_OPENS.ratioGroupTickers);

// ─── Scan params ─────────────────────────────────────────────────────────────
export const scannerTimeframeAtom = atom<ScannerTimeframe>(SCANNER_OPENS.timeframe);
export const scannerLookbackDaysAtom = atom<number>(SCANNER_OPENS.lookbackDays);
export const scannerLookbackInputAtom = atom<string>("0");

// ─── Scan results (ephemeral) ─────────────────────────────────────────────────
export const scannerResultsAtom = atom<ScanMatch[] | null>(null);
/** The names (or pairs: ticker2 their second leg) the last scan couldn't check, with why (a workbook valuation on a
 *  name, or a pair's leg, that has none): neither a match nor a "no". */
export const scannerUncheckedAtom = atom<{ asked: number; pairs?: boolean; names: { ticker: string; ticker2?: string; reason: string }[] }>({ asked: 0, names: [] });
/**
 * Snapshot of the conditions + timeframe that produced the current results,
 * captured when a scan starts. Used to (a) chart a clicked result against exactly
 * the indicators that were scanned and (b) create alerts from the matches with
 * the exact conditions that ran — not whatever the builder holds now.
 * conditions is empty for mixed-timeframe scans (chart shows candles only; the
 * scan→alert bridge gates mixed scans off `mixed`).
 */
export type ScannerLastScan = ScanQuestion & {
  timeframe: ScannerTimeframe;
  /** Who was scanned, for "Create alerts…" (viz/scan-alerts.ts). */
  universe: ScanUniverse;
  /** The template or preset loaded, if the conditions are still its own. */
  label: string | null;
  /** The Scanner's settings, so a nightly scan alert's card can reopen this scan. */
  editor: Omit<SavedPreset, "name" | "savedAt">;
  /** Cancelled or failed part-way: the matches are from part of the list. */
  stoppedEarly: boolean;
};
export const scannerLastScanAtom = atom<ScannerLastScan | null>(null);
/** The template or preset last loaded, with the very arrays it set: the scan is still "its" scan while the
 *  editor holds those arrays (any edit makes new ones). */
export const scannerLoadedNameAtom = atom<{
  name: string;
  conditions: string[];
  groups: TimeframeGroup[];
  timeframe: string;
  mixed: boolean;
  combinationLogic: string;
  interGroupLogic: string;
} | null>(null);
export const scannerScanningAtom = atom<boolean>(false);
export const scannerScanErrorAtom = atom<string | null>(null);
export const scannerScanProgressAtom = atom<{
  batch: number;
  totalBatches: number;
} | null>(null);

// ─── Presets ─────────────────────────────────────────────────────────────────
// The preset collection itself now lives server-side (see useScannerPresets);
// these atoms hold only the transient UI state for the save/load controls.
export const scannerPresetNameAtom = atom<string>("");
export const scannerSelectedPresetAtom = atom<string>("");

// ─── Templates ─────────────────────────────────────────────────────────────
// Templates save only the scan conditions (+ timeframe + lookback), not filters
// / symbols / scan mode (see lib/scanner-template-types.ts). Collection lives
// server-side alongside presets; these atoms hold the transient save/load UI.
export const scannerTemplateNameAtom = atom<string>("");
export const scannerSelectedTemplateAtom = atom<string>("");
