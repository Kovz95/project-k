// The Long/Short Book's correlation run (pages/Book.tsx): what to correlate (the book's names against its scope's,
// the pool), the window in bars, the loads (lib/bookCorrLoad) and the kernel (lib/bookCorr). Moved here as it stood
// so the connector's run (server/alerts/pageRuns.ts, research-book-matrix) reads the Book with the page's code.
import { sinceForWindow } from "@/lib/yahooBars";
import { getDates } from "@/lib/dataService";
import { RATIO_HISTORY_DAYS } from "@/lib/bookRatios";
import { dayToIso, isoToDay, type BookCorrResult } from "@/lib/bookCorr";
import { ensureSeries, runBookCorr, seriesFor, type LoadReport, type SeriesCache } from "@/lib/bookCorrLoad";
import { scopeSymbolOf } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";
import type { BookFreq, BookPosition } from "@/lib/bookStore";

/** Past this many names the page waits for Run instead of recomputing on every change. */
export const BOOK_AUTO_MAX = 600;
/** The "most correlated pairs in scope" list is skipped past this many names (pairs grow with the square). */
export const BOOK_PAIRS_MAX = 800;

/** The pool each book name is ranked against: the scope's names, then the book's own. */
export function bookCandidates(members: ScopeRow[], bookSyms: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of members) {
    const s = scopeSymbolOf(r);
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  for (const s of bookSyms) if (!seen.has(s)) { seen.add(s); out.push(s); }
  return out;
}

/** The names the kernel reads in full: the book's, and a looked-up symbol. */
export function bookFocus(bookSyms: string[], lookup: string): string[] {
  const f = [...bookSyms];
  if (lookup && !f.includes(lookup)) f.push(lookup);
  return f;
}

/** The window in bars: the page's days, or a fifth of them in weeks (8 at least). */
export const bookWindowBars = (windowDays: number, freq: BookFreq): number => (freq === "weekly" ? Math.max(8, Math.round(windowDays / 5)) : windowDays);
/** Neighbours the kernel keeps per name. */
export const bookKernelK = (topK: number, bookNames: number): number => Math.min(60, Math.max(10, topK) + bookNames);
/** The earliest day a position was added ("9999-12-31" when none says). */
export const bookEarliestAt = (vLongs: BookPosition[], vShorts: BookPosition[]): string => [...vLongs, ...vShorts].reduce((m, p) => (p.at && p.at < m ? p.at : m), "9999-12-31");

export interface BookRunArgs { focus: string[]; candidates: string[]; bars: number; freq: BookFreq; k: number; earliest: string; asOf: string; find: boolean }

/** Load what the cache lacks and run the kernel. null when the run went stale (`stale`, or the signal aborted) after
 *  the loads. `onPhase` is each phase's start, `onProgress` each load's tick. */
export async function bookCorrRun(run: BookRunArgs, o: {
  workbookSet: Set<string>;
  cache: SeriesCache;
  signal?: AbortSignal;
  onPhase?: (p: { done: number; total: number; phase: string }) => void;
  onProgress?: (done: number, total: number) => void;
  stale?: () => boolean;
}): Promise<{ report: LoadReport; result: BookCorrResult } | null> {
  const { focus: focusL, candidates: candL, bars, freq: fq, k, earliest, asOf: asOfKey, find } = run;
  const days = fq === "weekly" ? bars * 5 : bars;
  // The window ends where most names' data ends (lib/bookCorr), or on the as-of date:
  // start the loads early enough to cover a window ending there.
  const axis = await getDates().catch(() => [] as string[]);
  const wbEnd = axis.length ? Date.parse(`${axis[axis.length - 1]}T00:00:00Z`) : NaN;
  const liveEnd = Number.isFinite(wbEnd) ? Math.min(Date.now(), wbEnd) : Date.now();
  const end = asOfKey ? Math.min(Date.parse(`${asOfKey}T00:00:00Z`), Date.now()) : liveEnd;
  const candSince = sinceForWindow(days, 0, end);
  const addedSince = earliest < "9999" ? dayToIso(isoToDay(earliest) - 14) : candSince;
  // Book names also load the history the Matrix's ratio charts judge (lib/bookRatios).
  const ratioSince = sinceForWindow(RATIO_HISTORY_DAYS, 0, end);
  const focusSince = [addedSince, candSince, ratioSince].sort()[0];
  const poolSince = find ? [candSince, ratioSince].sort()[0] : candSince;
  const focusSet = new Set(focusL);
  const reqs = [
    ...focusL.map((sym) => ({ sym, workbook: o.workbookSet.has(sym), since: focusSince })),
    ...candL.filter((s) => !focusSet.has(s)).map((sym) => ({ sym, workbook: o.workbookSet.has(sym), since: poolSince })),
  ];
  o.onPhase?.({ done: 0, total: reqs.length, phase: "Loading prices" });
  const rep = await ensureSeries(reqs, o.cache, {
    signal: o.signal,
    onProgress: (done, total) => o.onProgress?.(done, total),
  });
  if (o.stale?.() || o.signal?.aborted) return null;
  o.onPhase?.({ done: 0, total: 0, phase: "Correlating" });
  const r = await runBookCorr({
    series: seriesFor([...focusL, ...candL], o.cache, asOfKey ? isoToDay(asOfKey) : undefined),
    focus: focusL,
    candidates: candL,
    window: bars,
    freq: fq,
    topK: k,
    pairsMaxNames: BOOK_PAIRS_MAX,
    pairsTop: 10,
  });
  return { report: rep, result: r };
}
