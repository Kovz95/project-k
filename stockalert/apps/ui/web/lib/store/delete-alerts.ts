"use client";

import { atom } from "jotai";
import { type AlertFiltersState, defaultAlertFilters } from "@/lib/alert-filters";
import { type AlertSort, DEFAULT_ALERT_SORT } from "@/lib/alert-sort";

export type DeleteProgress = {
  completed: number;
  total: number;
};

export const deleteAlertsFiltersAtom = atom<AlertFiltersState>(defaultAlertFilters);
export const deleteAlertsSelectedAtom = atom<Set<string>>(new Set<string>());
export const deleteAlertsPageAtom = atom<number>(1);
/** Column sort for the delete list, kept for the session. */
export const deleteAlertsSortAtom = atom<AlertSort>(DEFAULT_ALERT_SORT);
export const deleteAlertsConfirmOpenAtom = atom<boolean>(false);
export const deleteAlertsIsDeletingAtom = atom<boolean>(false);
export const deleteAlertsIsSelectingAllAtom = atom<boolean>(false);
export const deleteAlertsProgressAtom = atom<DeleteProgress | null>(null);
