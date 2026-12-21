// Open tabs pick up the nightly price update (docs/live-valuation-plan.md P4).
//
// The server adds each finished session's close at 22:15 UTC, or ~2 minutes
// after an upload from any computer. A tab open across that kept the old prices
// until it was reloaded, while its as-of chips already named the new day. When
// the data's version changes this drops every cached copy, refetches what the
// page on screen shows (Charts keeps its panes and zoom), and says so. Finished
// runs keep what they were built from until they are run again; nothing reloads
// by itself, which would lose the user's work.
import { createElement, useSyncExternalStore } from "react";
import { toast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { isUploadBusy } from "@/lib/dataMode";
import { clearAllCaches, hasInjectedData } from "@/lib/dataService";
import { pageDataVersion, readDataVersion, setPageDataVersion, type DataVersion } from "@/lib/dataCaches";
import { isKiosk } from "@/lib/kiosk";
import { isPhoneApp } from "@/lib/phoneApp";
import { isInboxPopout } from "@/lib/popout";
import { queryClient } from "@/lib/queryClient";

let rev = 0;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };

/** Goes up each time the stored data changed under an open page: put it in the
 *  dependencies of an effect that loads series itself (react-query pages don't need it). */
export const useDataRev = (): number => useSyncExternalStore(subscribe, () => rev);

/** What a check does: nothing (the same data, a write in progress (null), an older
 *  server (""), or the other data mode, which reloads the page itself), remember the
 *  version (none was read when the page opened), refresh without a message (the page
 *  opened during a rebuild), or refresh and say so. */
export function refreshStep(page: DataVersion | null, now: DataVersion | null, mode: string): "none" | "remember" | "silent" | "refresh" {
  if (!now?.stamp || now.mode !== mode || now.stamp === page?.stamp) return "none";
  return !page || page.stamp === "" ? "remember" : page.stamp === null ? "silent" : "refresh";
}

/** The message's two lines. */
export function refreshMessage(page: DataVersion, now: DataVersion): { title: string; description: string } {
  const day = (d: string | null) => (d ? d.slice(5) : "?");
  const title = page.workbookLastDate !== now.workbookLastDate
    ? `New workbook data, to ${day(now.workbookLastDate)}${now.pricesThrough ? ` (prices to ${day(now.pricesThrough)})` : ""}`
    : now.pricesThrough && now.pricesThrough !== page.pricesThrough
      ? `Prices updated to the ${day(now.pricesThrough)} close`
      : "Prices were corrected";
  return { title, description: "This page has refreshed. Results you already ran keep the earlier prices until you run them again." };
}

let checking = false;
async function check(): Promise<void> {
  if (checking || document.visibilityState !== "visible" || isUploadBusy() || hasInjectedData()) return;
  checking = true;
  try {
    const page = await pageDataVersion();
    const now = await readDataVersion();
    const step = refreshStep(page, now, BOOT_DATA_MODE);
    if (step === "none" || isUploadBusy()) return;
    setPageDataVersion(now!);
    if (step === "remember") return;
    clearAllCaches();
    rev++;
    for (const fn of [...subs]) fn();
    void queryClient.invalidateQueries();
    if (!isKiosk && step === "refresh") {
      toast({
        ...refreshMessage(page!, now!),
        duration: 60_000,
        action: createElement(ToastAction, { altText: "Reload the page", onClick: () => window.location.reload(), "data-testid": "data-refresh-reload" } as any, "Reload") as any,
      });
    }
  } finally {
    checking = false;
  }
}

/** The open page computes again from what it has: its own loads (useDataRev) and react-query's, nothing dropped and
 *  nothing said. For an indicator engine that came on after the first render (main.tsx): what the page computed before
 *  it had no indicators, as there is no TypeScript behind them (one-indicator-library step 8). */
export function recomputeOpenPage(): void {
  rev++;
  for (const fn of [...subs]) fn();
  void queryClient.invalidateQueries();
}

/** Check when the tab is shown, and every few minutes while it is. */
export function startDataRefreshWatch(intervalMs = 5 * 60_000): void {
  if (isPhoneApp || isInboxPopout) return; // no workbook data on these
  void pageDataVersion();
  document.addEventListener("visibilitychange", () => void check());
  window.addEventListener("focus", () => void check());
  setInterval(() => void check(), intervalMs);
}
