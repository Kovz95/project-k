// The app's in-memory copies of workbook prices and valuations, and the version
// of the data they were read from (docs/live-valuation-plan.md P4).
//
// A module that keeps price- or valuation-derived data for the session calls
// onDataCleared() once with how to drop it; clearAllCaches() (an upload) and
// lib/dataRefresh (the nightly price update) run them all.
// No imports: any module, in a page or a worker, can use it.
const clears = new Set<() => void>();

/** Run `fn` whenever the stored data changed. Returns the unsubscribe. */
export function onDataCleared(fn: () => void): () => void {
  clears.add(fn);
  return () => { clears.delete(fn); };
}

export function clearRegisteredCaches(): void {
  for (const fn of clears) { try { fn(); } catch { /* one cache can't stop the rest */ } }
}

/** What /api/data/status says about the data's version. */
export interface DataVersion {
  /** Changes when the stored data does; null while a write is rebuilding it; "" on an older server. */
  stamp: string | null;
  mode: string | null;
  workbookLastDate: string | null;
  pricesThrough: string | null;
}

export async function readDataVersion(): Promise<DataVersion | null> {
  try {
    const r = await fetch("/api/data/status", { cache: "no-store", signal: AbortSignal.timeout(10_000) }); // ticker loads wait for it
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    const j = await r.json();
    return {
      stamp: j?.dataStamp === undefined ? "" : j.dataStamp,
      mode: j?.mode ?? null,
      workbookLastDate: j?.workbookLastDate ?? null,
      pricesThrough: j?.pricesExtendedThrough ?? null,
    };
  } catch {
    return null;
  }
}

// The version this page's data was read from: the first read, then each change
// lib/dataRefresh finds.
let page: Promise<DataVersion | null> | null = null;
export const pageDataVersion = (): Promise<DataVersion | null> => (page ??= readDataVersion());
export const setPageDataVersion = (v: DataVersion): void => { page = Promise.resolve(v); };
