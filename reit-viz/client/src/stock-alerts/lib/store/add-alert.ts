// Ported from stockalert/apps/ui/web/lib/store/add-alert.ts (the Next UI, deleted in P8 Step 5).
import { atom } from "jotai";
import {
  emptyIndustryFilters,
  emptyEtfFilters,
  type ConditionEntry,
  type IndustryFilters,
  type EtfFilters,
  type AssetType,
  type TimeframeGroup,
} from "@/stock-alerts/app/alerts/add/_components/types";
import { DEFAULT_TIMEFRAME, DEFAULT_COUNTRY } from "@/stock-alerts/app/alerts/add/_components/constants";

export type BulkProgress = {
  creating: boolean;
  created: number;
  skipped: number;
  failed: number;
  total: number;
};

// ─── Basic settings ───────────────────────────────────────────────────────────
export const addAlertNameAtom = atom<string>("");
export const addAlertTimeframeAtom = atom<string>(DEFAULT_TIMEFRAME);
export const addAlertExchangesAtom = atom<string[]>([]);
export const addAlertCountryAtom = atom<string>(DEFAULT_COUNTRY);
export const addAlertAssetTypeAtom = atom<AssetType>("All");
// Alert once per setup (alerts.trigger_on_change): fire only on the bar the
// conditions first become true. The pullback preset switches it on.
export const addAlertTriggerOnChangeAtom = atom<boolean>(false);
// At most once a day (alerts.repeat_within_day, stored the other way round): an hourly alert's box, ticked
// unless the alert may fire again within the day (viz/once-a-day/once-a-day.ts).
export const addAlertOncePerDayAtom = atom<boolean>(true);

// ─── Filters ─────────────────────────────────────────────────────────────────
export const addAlertIndustryFiltersAtom = atom<IndustryFilters>(emptyIndustryFilters);
export const addAlertEtfFiltersAtom = atom<EtfFilters>(emptyEtfFilters);

// ─── Ticker / ratio ───────────────────────────────────────────────────────────
export const addAlertIsRatioAtom = atom<boolean>(false);
export const addAlertTickerAtom = atom<string>("");
export const addAlertStockNameAtom = atom<string>("");
export const addAlertTicker1Atom = atom<string>("");
export const addAlertTicker2Atom = atom<string>("");
export const addAlertStockName1Atom = atom<string>("");
export const addAlertStockName2Atom = atom<string>("");
export const addAlertPortfolioFilterIdAtom = atom<string>("");
// Ratio group: create ratio alerts for every unordered pair (a/b, not b/a) in a
// set of tickers, instead of a single ticker1/ticker2 pair.
export const addAlertRatioGroupModeAtom = atom<boolean>(false);
export const addAlertRatioGroupTickersAtom = atom<string>("");

// ─── Conditions ───────────────────────────────────────────────────────────────
export const addAlertConditionsAtom = atom<ConditionEntry[]>([]);
export const addAlertCombinationLogicAtom = atom<"AND" | "OR">("AND");

// ─── Multi / mixed timeframe ──────────────────────────────────────────────────
export const addAlertEnableMultiTimeframeAtom = atom<boolean>(false);
export const addAlertComparisonTimeframeAtom = atom<string>("1wk");
export const addAlertEnableMixedTimeframeAtom = atom<boolean>(false);
export const timeframeGroupsAtom = atom<TimeframeGroup[]>([]);
export const interGroupLogicAtom = atom<"AND" | "OR">("AND");

// ─── UI-only state ────────────────────────────────────────────────────────────
export const addAlertBulkModeAtom = atom<boolean>(false);
export const addAlertBulkTickersTextAtom = atom<string>("");
export const addAlertApplyToFilteredAtom = atom<boolean>(false);
export const addAlertFilteredSymbolCountAtom = atom<number>(0);
export const addAlertBulkProgressAtom = atom<BulkProgress | null>(null);
