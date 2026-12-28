// The Scanner's saved presets (docs/mcp-full-app-plan.md A2): what the page opens on and what its "Save preset"
// saves, moved out of lib/store/scanner.ts and app/scanner/page.tsx as they stood, so the connector's
// save_scanner_preset sends the page's own object. Types and the filters' module only: the server reads it too.
import { defaultStockDatabaseFilters } from "@/stock-alerts/app/database/stock/_components/types";
import type { SavedPreset, ScannerPairSource, ScannerTimeframe, ScannerUniverseSource } from "@/stock-alerts/lib/store/scanner";

/** The page's state a preset keeps (each one of the Scanner's atoms). */
export type ScannerPresetState = {
  conditions: string[];
  combinationLogic: string;
  timeframe: ScannerTimeframe;
  enableMixedTimeframe: boolean;
  timeframeGroups: SavedPreset["timeframeGroups"];
  interGroupLogic: "AND" | "OR";
  filters: SavedPreset["filters"];
  portfolioId: string;
  lookbackDays: number;
  pairMode: boolean;
  pairSource: ScannerPairSource;
  ratioGroupTickers: string;
  universeSource: ScannerUniverseSource;
  symbolList: string;
  universeKey: string;
};

/** What the Scanner opens on: its atoms' first values (lib/store/scanner.ts starts each one here). */
export const SCANNER_OPENS: ScannerPresetState = {
  conditions: [],
  combinationLogic: "AND",
  timeframe: "1d",
  enableMixedTimeframe: false,
  timeframeGroups: [],
  interGroupLogic: "AND",
  filters: defaultStockDatabaseFilters,
  portfolioId: "All",
  lookbackDays: 0,
  pairMode: false,
  pairSource: "group",
  ratioGroupTickers: "",
  universeSource: "filters",
  symbolList: "",
  universeKey: "",
};

/** The page's "Save preset" (app/scanner/page.tsx handleSavePreset): the name trimmed, the page's state copied, and
 *  when it was saved. Nothing without a name. */
export function scannerPresetOf(presetName: string, st: ScannerPresetState, savedAt: string): SavedPreset | null {
  if (!presetName.trim()) return null;
  const preset: SavedPreset = {
    name: presetName.trim(),
    conditions: [...st.conditions],
    combinationLogic: st.combinationLogic,
    timeframe: st.timeframe,
    enableMixedTimeframe: st.enableMixedTimeframe,
    timeframeGroups: [...st.timeframeGroups],
    interGroupLogic: st.interGroupLogic,
    filters: { ...st.filters },
    portfolioId: st.portfolioId,
    lookbackDays: st.lookbackDays,
    pairMode: st.pairMode,
    pairSource: st.pairSource,
    ratioGroupTickers: st.ratioGroupTickers,
    universeSource: st.universeSource,
    symbolList: st.symbolList,
    universeKey: st.universeKey,
    savedAt,
  };
  return preset;
}
