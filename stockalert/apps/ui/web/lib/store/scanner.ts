"use client";

import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { ScanMatch } from "../../../../../gen/ts/price/v1/price";
import {
  defaultStockDatabaseFilters,
  type StockDatabaseFiltersState,
} from "@/app/database/stock/_components";
import type { TimeframeGroup } from "@/app/alerts/add/_components/types";

const SCANNER_PRESETS_KEY = "scanner_presets";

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
  savedAt: string;
};

function isSavedPresetArray(value: unknown): value is SavedPreset[] {
  return Array.isArray(value) && value.every(
    (item) =>
      item &&
      typeof item === "object" &&
      typeof item.name === "string" &&
      Array.isArray(item.conditions) &&
      typeof item.combinationLogic === "string" &&
      typeof item.timeframe === "string" &&
      typeof item.enableMixedTimeframe === "boolean" &&
      Array.isArray(item.timeframeGroups) &&
      (item.interGroupLogic === "AND" || item.interGroupLogic === "OR") &&
      typeof item.filters === "object" &&
      typeof item.portfolioId === "string" &&
      typeof item.lookbackDays === "number" &&
      typeof item.savedAt === "string"
  );
}

function normalizeSavedPreset(value: unknown): SavedPreset | null {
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
    savedAt: item.savedAt,
  };
}

const validatedPresetsStorage = {
  getItem: (key: string, initialValue: SavedPreset[]): SavedPreset[] => {
    if (typeof window === "undefined") return initialValue;
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return initialValue;
      const value = JSON.parse(raw) as unknown;
      if (isSavedPresetArray(value)) return value;
      if (!Array.isArray(value)) return initialValue;
      const normalized = value
        .map(normalizeSavedPreset)
        .filter((preset): preset is SavedPreset => preset !== null);
      return normalized.length > 0 ? normalized : initialValue;
    } catch {
      return initialValue;
    }
  },
  setItem: (key: string, value: SavedPreset[]) => {
    if (typeof window === "undefined") return;
    localStorage.setItem(key, JSON.stringify(value));
  },
  removeItem: (key: string) => {
    if (typeof window === "undefined") return;
    localStorage.removeItem(key);
  },
};

// ─── Filter & portfolio ─────────────────────────────────────────────────────
export const scannerFiltersAtom = atom<StockDatabaseFiltersState>(defaultStockDatabaseFilters);
export const scannerPortfolioIdAtom = atom<string>("All");

// ─── Conditions ──────────────────────────────────────────────────────────────
export const scannerConditionsAtom = atom<string[]>([]);
export const scannerCombinationLogicAtom = atom<string>("AND");
export const scannerEnableMixedTimeframeAtom = atom<boolean>(false);
export const scannerTimeframeGroupsAtom = atom<TimeframeGroup[]>([]);
export const scannerInterGroupLogicAtom = atom<"AND" | "OR">("AND");

// ─── Scan params ─────────────────────────────────────────────────────────────
export const scannerTimeframeAtom = atom<ScannerTimeframe>("1d");
export const scannerLookbackDaysAtom = atom<number>(0);
export const scannerLookbackInputAtom = atom<string>("0");

// ─── Scan results (ephemeral) ─────────────────────────────────────────────────
export const scannerResultsAtom = atom<ScanMatch[] | null>(null);
/**
 * Snapshot of the conditions + timeframe that produced the current results,
 * captured when a scan starts. Used to (a) chart a clicked result against exactly
 * the indicators that were scanned and (b) create alerts from the matches with
 * the exact conditions that ran — not whatever the builder holds now.
 * conditions is empty for mixed-timeframe scans (chart shows candles only; the
 * scan→alert bridge gates mixed scans off `mixed`).
 */
export const scannerLastScanAtom = atom<{
  conditions: string[];
  combinationLogic: string;
  timeframe: ScannerTimeframe;
  mixed: boolean;
} | null>(null);
export const scannerScanningAtom = atom<boolean>(false);
export const scannerScanErrorAtom = atom<string | null>(null);
export const scannerScanProgressAtom = atom<{
  batch: number;
  totalBatches: number;
} | null>(null);

// ─── Presets ─────────────────────────────────────────────────────────────────
export const scannerPresetNameAtom = atom<string>("");
export const scannerSelectedPresetAtom = atom<string>("");
export const scannerPresetsAtom = atomWithStorage<SavedPreset[]>(
  SCANNER_PRESETS_KEY,
  [],
  validatedPresetsStorage,
  { getOnInit: true }
);
