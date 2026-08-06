"use client";

import { atom } from "jotai";
import { type AlertFiltersState, defaultAlertFilters } from "@/lib/alert-filters";

export type DeleteProgress = {
  completed: number;
  total: number;
};

export const deleteAlertsFiltersAtom = atom<AlertFiltersState>(defaultAlertFilters);
export const deleteAlertsSelectedAtom = atom<Set<string>>(new Set<string>());
export const deleteAlertsPageAtom = atom<number>(1);
export const deleteAlertsConfirmOpenAtom = atom<boolean>(false);
export const deleteAlertsIsDeletingAtom = atom<boolean>(false);
export const deleteAlertsIsSelectingAllAtom = atom<boolean>(false);
export const deleteAlertsProgressAtom = atom<DeleteProgress | null>(null);
