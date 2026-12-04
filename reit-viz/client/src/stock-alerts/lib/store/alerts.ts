// Ported from stockalert/apps/ui/web/lib/store/alerts.ts (the Next UI, deleted in P8 Step 5).
import { atom } from "jotai";
import {
  type AlertFiltersState,
  defaultAlertFilters,
} from "@/stock-alerts/lib/alert-filters";
import { type AlertSort, DEFAULT_ALERT_SORT } from "@/stock-alerts/lib/alert-sort";

export const ALERTS_KEY = ["alerts"] as const;
export const DEFAULT_ALERTS_PAGE_SIZE = 20;

/** 1-based current page for the alerts list */
export const alertsPageAtom = atom(1);

/** Page size for the alerts list */
export const alertsPageSizeAtom = atom(DEFAULT_ALERTS_PAGE_SIZE);

/** Full filter state for the /alerts list (shared shape with the delete page). */
export const alertsFiltersAtom = atom<AlertFiltersState>(defaultAlertFilters);

/** Column sort for the /alerts list, kept for the session. */
export const alertsSortAtom = atom<AlertSort>(DEFAULT_ALERT_SORT);
