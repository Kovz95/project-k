"use client";

import { atom } from "jotai";
import {
  type AlertFiltersState,
  defaultAlertFilters,
} from "@/lib/alert-filters";

export const ALERTS_KEY = ["alerts"] as const;
export const DEFAULT_ALERTS_PAGE_SIZE = 20;

/** 1-based current page for the alerts list */
export const alertsPageAtom = atom(1);

/** Page size for the alerts list */
export const alertsPageSizeAtom = atom(DEFAULT_ALERTS_PAGE_SIZE);

/** Full filter state for the /alerts list (shared shape with the delete page). */
export const alertsFiltersAtom = atom<AlertFiltersState>(defaultAlertFilters);
