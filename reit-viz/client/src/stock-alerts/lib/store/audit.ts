// Ported from stockalert/apps/ui/web/lib/store/audit.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { atom } from "jotai";

export type AuditTab =
  | "overview"
  | "by-ticker"
  | "browse"
  | "evaluation-log"
  | "errors"
  | "failed-data";
export type SortDirection = "asc" | "desc";

/** Valid tab ids, for validating a `?tab=` URL param. */
export const AUDIT_TABS: readonly AuditTab[] = [
  "overview",
  "by-ticker",
  "browse",
  "evaluation-log",
  "errors",
  "failed-data",
] as const;

export const auditActiveTabAtom = atom<AuditTab>("overview");

/**
 * Ticker to seed the "By Ticker" tab with — set from a `?ticker=` URL param
 * (redirects from the old /alerts/history) or when drilling in from the Errors /
 * Browse tabs. Empty = no seed.
 */
export const auditByTickerSeedAtom = atom<string>("");
export const auditDaysAtom = atom<number>(7);
export const auditAlertIdFilterAtom = atom<string>("");
export const auditTickerFilterAtom = atom<string>("");
export const auditEvalTypeFilterAtom = atom<string>("All");
export const auditStatusFilterAtom = atom<string>("All");
export const auditLogPageAtom = atom<number>(1);
export const auditLogPageSizeAtom = atom<number>(50);
export const auditLogSortFieldAtom = atom<string>("timestamp");
export const auditLogSortDirectionAtom = atom<SortDirection>("desc");
export const auditSelectedAlertIdAtom = atom<string | null>(null);
export const auditDetailSheetOpenAtom = atom<boolean>(false);
export const auditClearDialogOpenAtom = atom<boolean>(false);
export const auditAutoRefreshAtom = atom<boolean>(false);
