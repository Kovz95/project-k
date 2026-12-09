// App-wide warning when the REIT workbook data is out of date. Workbook prices,
// estimates and multiples only change when a new REITS.xlsm is uploaded (no
// server job refreshes them), so a missed upload otherwise goes unnoticed —
// every page keeps working on data that silently stops at the last upload.
//
// Reads /api/data/status through react-query: uploads call
// queryClient.invalidateQueries(), so the banner clears itself after one.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";

/** Window event that opens the Data Management dialog (handled in DataManager). */
export const OPEN_DATA_MANAGER_EVENT = "reit-viz:open-data-manager";

/** Calendar days past the last data date before warning (covers a weekend + holiday). */
const STALE_DAYS = 7;
/** A dismissal lasts this long, per last-data-date. */
const DISMISS_MS = 3 * 24 * 60 * 60 * 1000;
/** Below this share of names extended, the daily price update has gone wrong. */
const MIN_EXTENDED_SHARE = 0.8;
const DISMISS_KEY = "reit-viz:stale-data-dismissed";

interface DataStatus {
  tickers: number;
  dates: number;
  lastDate: string | null;
  /** Last date of the workbook itself (lastDate runs past it when prices are extended). */
  workbookLastDate?: string | null;
  /** Last Yahoo-extended price date, or null when prices end with the workbook. */
  pricesExtendedThrough?: string | null;
  /** How many names the Yahoo extension reached. */
  pricesExtendedNames?: number | null;
  /** Names it couldn't reach (not counting hidden ones); Series Health says why. */
  pricesSkippedNames?: number;
  lastUpdated: string;
}

function readDismissal(): { lastDate: string; at: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISS_KEY) || "null");
    return v && typeof v.lastDate === "string" && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

export function daysSince(date: string, now = new Date()): number {
  const d = new Date(`${date.slice(0, 10)}T00:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - d.getTime()) / 86_400_000);
}

export default function StaleDataBanner() {
  const { data } = useQuery<DataStatus | null>({
    queryKey: ["/api/data/status", "stale-banner"],
    queryFn: async () => {
      const r = await fetch("/api/data/status");
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
      const j = await r.json();
      return j && typeof j.tickers === "number" ? j : null;
    },
    staleTime: 10 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const [dismissal, setDismissal] = useState(readDismissal);

  // With the Yahoo price extension, estimates are "as of" the workbook date
  // while prices run on — age the banner off the workbook date.
  const lastDate = data?.workbookLastDate ?? data?.lastDate;
  const pricesThrough = data?.pricesExtendedThrough ?? null;
  if (!lastDate) return null;
  const age = daysSince(lastDate);
  // Most names left behind: their prices silently end with the workbook, whatever its age.
  const extendedNames = data?.pricesExtendedNames ?? null;
  const leftBehind = pricesThrough && extendedNames != null && data && extendedNames < data.tickers * MIN_EXTENDED_SHARE ? data.tickers - extendedNames : 0;
  const skippedNames = data?.pricesSkippedNames ?? 0;
  if (!(age > STALE_DAYS) && !leftBehind) return null;
  const dismissId = leftBehind ? `${lastDate}|prices` : lastDate;
  if (dismissal && dismissal.lastDate === dismissId && Date.now() - dismissal.at < DISMISS_MS) return null;

  const uploaded = data?.lastUpdated ? new Date(data.lastUpdated) : null;
  const uploadedLabel = uploaded && !Number.isNaN(uploaded.getTime())
    ? uploaded.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : null;

  const dismiss = () => {
    const v = { lastDate: dismissId, at: Date.now() };
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(v)); } catch { /* private mode */ }
    setDismissal(v);
  };

  return (
    <div
      className="flex items-center gap-2 px-3 py-1 text-[11px] font-mono bg-amber-500/10 border-b border-amber-500/30 text-amber-200 flex-shrink-0"
      role="status"
      data-testid="stale-data-banner"
    >
      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
      <span className="truncate">
        REIT workbook data ends <b>{lastDate}</b> — {age} days old
        {uploadedLabel ? ` (last upload ${uploadedLabel})` : ""}.{" "}
        {leftBehind ? (
          <span data-testid="stale-data-left-behind">The daily price update reached only <b>{extendedNames} of {data!.tickers}</b> names (through {pricesThrough}): the other {leftBehind} stop at {lastDate}.</span>
        ) : pricesThrough ? (
          <>Prices, P/x multiples and yields are extended through <b>{pricesThrough}</b>; estimates stay as of the workbook until a new REITS.xlsm is uploaded.{skippedNames > 0 && <span data-testid="stale-data-skipped"> {skippedNames} name{skippedNames === 1 ? "" : "s"} couldn&apos;t be updated (Series Health says why).</span>}</>
        ) : (
          <>Prices, estimates and multiples for workbook tickers stop there until a new REITS.xlsm is uploaded.</>
        )}
      </span>
      <div className="flex-1" />
      <button
        onClick={() => window.dispatchEvent(new Event(OPEN_DATA_MANAGER_EVENT))}
        className="px-2 py-0.5 rounded border border-amber-500/50 bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 whitespace-nowrap"
        data-testid="stale-data-upload"
      >
        Upload workbook…
      </button>
      <button
        onClick={dismiss}
        className="p-0.5 rounded hover:bg-amber-500/20 text-amber-300 dark:text-amber-300/80"
        title="Hide for 3 days (it returns if the data is still stale)"
        aria-label="Dismiss"
        data-testid="stale-data-dismiss"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
