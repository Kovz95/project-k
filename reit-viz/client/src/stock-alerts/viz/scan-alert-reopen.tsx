// A nightly scan alert's Inbox card (or its "open" on Nightly Screens) reopens the Scanner with the scan it saved
// (reit-viz/docs/scan-to-alerts-plan.md): the card stashes the alert's config under SCANNER_PRESET_KEY
// (lib/alerts stashAlertApply), and this puts it back into the Scanner's settings once, when the page opens.
import * as React from "react";
import { useSetAtom } from "jotai";
import { toast } from "sonner";
import { takeAlertApply } from "@/lib/alerts";
import {
  scannerCombinationLogicAtom,
  scannerConditionsAtom,
  scannerEnableMixedTimeframeAtom,
  scannerFiltersAtom,
  scannerInterGroupLogicAtom,
  scannerLoadedNameAtom,
  scannerLookbackDaysAtom,
  scannerLookbackInputAtom,
  scannerPairModeAtom,
  scannerPairSourceAtom,
  scannerPortfolioIdAtom,
  scannerRatioGroupTickersAtom,
  scannerSymbolListAtom,
  scannerTimeframeAtom,
  scannerTimeframeGroupsAtom,
  scannerUniverseKeyAtom,
  scannerUniverseSourceAtom,
  type ScannerLastScan,
  type ScannerTimeframe,
} from "@/stock-alerts/lib/store/scanner";
import { freshGroups } from "./scanner-templates";

export const SCANNER_PRESET_KEY = "stock-alerts-scanner";

/** What a nightly scan alert saves as its config. */
export interface ScanAlertConfig {
  label: string;
  editor: ScannerLastScan["editor"];
}

export function ScanAlertReopen() {
  const set = {
    conditions: useSetAtom(scannerConditionsAtom),
    combinationLogic: useSetAtom(scannerCombinationLogicAtom),
    mixed: useSetAtom(scannerEnableMixedTimeframeAtom),
    groups: useSetAtom(scannerTimeframeGroupsAtom),
    groupLogic: useSetAtom(scannerInterGroupLogicAtom),
    timeframe: useSetAtom(scannerTimeframeAtom),
    filters: useSetAtom(scannerFiltersAtom),
    portfolioId: useSetAtom(scannerPortfolioIdAtom),
    lookback: useSetAtom(scannerLookbackDaysAtom),
    lookbackInput: useSetAtom(scannerLookbackInputAtom),
    pairMode: useSetAtom(scannerPairModeAtom),
    pairSource: useSetAtom(scannerPairSourceAtom),
    groupTickers: useSetAtom(scannerRatioGroupTickersAtom),
    universeSource: useSetAtom(scannerUniverseSourceAtom),
    symbolList: useSetAtom(scannerSymbolListAtom),
    universeKey: useSetAtom(scannerUniverseKeyAtom),
    loaded: useSetAtom(scannerLoadedNameAtom),
  };
  const setRef = React.useRef(set);
  React.useEffect(() => {
    const p = takeAlertApply(SCANNER_PRESET_KEY);
    const c = p?.config as ScanAlertConfig | undefined;
    const e = c?.editor;
    if (!e || !Array.isArray(e.conditions)) return;
    const s = setRef.current;
    const conditions = [...e.conditions];
    const groups = freshGroups(e.timeframeGroups ?? []);
    s.conditions(conditions);
    s.combinationLogic(e.combinationLogic || "AND");
    s.mixed(!!e.enableMixedTimeframe);
    s.groups(groups);
    s.groupLogic(e.interGroupLogic === "OR" ? "OR" : "AND");
    s.timeframe(e.timeframe as ScannerTimeframe);
    s.filters(e.filters);
    s.portfolioId(e.portfolioId || "All");
    s.lookback(e.lookbackDays ?? 0);
    s.lookbackInput(String(e.lookbackDays ?? 0));
    s.pairMode(!!e.pairMode);
    s.pairSource(e.pairSource === "portfolio" ? "portfolio" : "group");
    s.groupTickers(e.ratioGroupTickers ?? "");
    s.universeSource(e.universeSource ?? "filters");
    s.symbolList(e.symbolList ?? "");
    s.universeKey(e.universeKey ?? "");
    s.loaded({
      name: c.label,
      conditions,
      groups,
      timeframe: e.timeframe,
      mixed: !!e.enableMixedTimeframe,
      combinationLogic: e.combinationLogic || "AND",
      interGroupLogic: e.interGroupLogic === "OR" ? "OR" : "AND",
    });
    toast.success("Loaded the nightly scan alert's scan", { description: `${c.label}. Press Run Scan to see who passes now.` });
  }, []);
  return null;
}
