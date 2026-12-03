// Ported from stockalert/apps/ui/web/lib/store/price-database.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { atom } from "jotai";
import type { PriceRowData } from "@/stock-alerts/actions/price-database-actions";
import {
  defaultFilters,
  type PriceFiltersState,
} from "@/stock-alerts/app/price-database/_components";

/** Filter state for the price database page (sidebar). */
export const priceDatabaseFiltersAtom = atom<PriceFiltersState>(
  defaultFilters(null, null)
);

/** Loaded price data (result of Load Data). */
export const priceDatabaseLoadedDataAtom = atom<PriceRowData[]>([]);

/**
 * Metadata about the last successful load: how many rows came back, the row cap
 * used (to detect silent truncation), and the exact filters that produced it (to
 * detect "filters changed since last load"). Null until the first load.
 */
export type PriceLoadMeta = {
  rowCount: number;
  cap: number;
  truncated: boolean;
  loadedFilters: PriceFiltersState;
};
export const priceDatabaseLoadMetaAtom = atom<PriceLoadMeta | null>(null);
