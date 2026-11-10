// Shared state for an optimizer's "Universe ranking" panel
// (components/MaPairRankingPanel + lib/maPairRanking.rankConfigs).
//
// - clear() when a run starts; finish(rows) when it completes: ranks the LIVE
//   rows (persisted rows keep only each name's top configs) and stores the
//   small ranking under `storageKey` so it survives reloads.
// - `view` is what to render: the stored ranking when it matches the loaded
//   run (or no rows came back), else a fallback ranked from the loaded rows,
//   flagged as partial.
import { useCallback, useMemo, useState } from "react";
import { rankConfigs, type MaPairRanking, type RankEntry } from "@/lib/maPairRanking";

export interface UniverseRankingView {
  ranking: MaPairRanking;
  note?: string;
  /** False when the run's rows aren't loaded (Screen hand-offs need them). */
  hasRows: boolean;
}

export function useUniverseRanking(opts: {
  storageKey: string;
  results: any[];
  running: boolean;
  extract: (row: any) => RankEntry[];
  /** Free-text run descriptor stored with the ranking (e.g. the signal type). */
  signalType?: string;
  tickerOf?: (row: any) => string;
  /** Note shown when ranking from loaded (slimmed) rows. */
  partialNote?: string;
  keep?: number;
}) {
  const { storageKey, results, running, extract, signalType = "", tickerOf, keep = 300 } = opts;
  const [stored, setStoredState] = useState<MaPairRanking | null>(() => {
    try { const raw = localStorage.getItem(storageKey); return raw ? (JSON.parse(raw) as MaPairRanking) : null; } catch { return null; }
  });
  const setStored = useCallback((r: MaPairRanking | null) => {
    setStoredState(r);
    try { if (r) localStorage.setItem(storageKey, JSON.stringify(r)); else localStorage.removeItem(storageKey); } catch { /* quota */ }
  }, [storageKey]);

  const clear = useCallback(() => setStored(null), [setStored]);
  const finish = useCallback((rows: any[]) => {
    const live = (rows ?? []).filter(Boolean);
    if (live.length < 2) { setStored(null); return; }
    try { setStored(rankConfigs(live, extract, { signalType, keep, tickerOf })); } catch { /* ranking is optional */ }
  }, [extract, signalType, keep, tickerOf, setStored]);

  const view = useMemo((): UniverseRankingView | null => {
    if (running) return null;
    if (results.length < 2) return stored ? { ranking: stored, hasRows: false, note: "last run's ranking (its result rows aren't loaded, so Screen is off)" } : null;
    if (stored && stored.nNames === results.length) return { ranking: stored, hasRows: true };
    // Fewer rows than the stored run covered = a subset is loaded (a Screen
    // re-run, or an aborted run): keep the full-run ranking rather than
    // re-ranking the subset as if it were the universe.
    if (stored && results.length < stored.nNames)
      return { ranking: stored, hasRows: false, note: "universe ranking from the last full run (the table below shows a subset, so Screen is off here)" };
    try {
      const r = rankConfigs(results, extract, { signalType, keep, tickerOf });
      if (r.nNames < 2) return null;
      return { ranking: r, hasRows: true, note: opts.partialNote ?? "from the saved run (each name's top configs only): re-run for the full ranking" };
    } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, results, stored, extract, signalType, keep, tickerOf]);

  return { view, clear, finish };
}
