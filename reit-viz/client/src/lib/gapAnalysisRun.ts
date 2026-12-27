// Gap Analysis's Run (/gap-analysis) and the filter its tabs share, moved out of pages/GapAnalysis.tsx as they
// stood. The page calls them with its worker pool as the detector; the connector's run
// (server/alerts/research.ts, research-gap-evaluate) calls them with the engine's own detectGaps.
import { GAP_CONDITIONS, benchGapDirs, summarize, type GapEvent, type GapOpts, type GapBars, type GapSummary, type NameMeta } from "@/lib/gapAnalysis";
import { GAP_HORIZONS, GAP_MAX_EVENTS, type GapSettings, type GapViewSettings } from "@/lib/gapAnalysisDefaults";
import { loadGapBars } from "@/lib/gapBars";
import { forEachBounded } from "@/lib/boundedRun";
import { getDateRangeFromPreset, dateRangeAsOf } from "@/lib/datePresets";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export interface GapRun { events: GapEvent[]; metas: NameMeta[]; skipped: Array<{ ticker: string; reason: string }>; truncated: boolean }

/** Every gap of every target on the run's settings: each target's bars, its gaps (through `detect`), and what was
 *  skipped with why. A run past GAP_MAX_EVENTS stops collecting and says so. A failure outside the targets (the
 *  benchmark's bars) throws after `out` holds what was collected, as the page's try / finally kept it. */
export async function gapAnalysisRun(a: {
  targets: Array<{ ticker: string; name: string }>;
  s: Pick<GapSettings, "freq" | "type" | "minPct" | "minAtr" | "datePreset" | "asOf" | "hourlyMode" | "pairFill" | "includeExDiv" | "bench">;
  detect: (sym: string, bars: GapBars, opts: GapOpts) => Promise<GapEvent[] | null | undefined>;
  lanes: number;
  onProgress?: (done: number, total: number) => void;
  cancel: { current: boolean };
  out: GapRun;
}): Promise<void> {
  const { targets, s, out } = a;
  const collected = out.events, metaOut = out.metas, skip = out.skipped;
  const fromDate = s.datePreset === "all" ? undefined : isoDay(dateRangeAsOf(getDateRangeFromPreset(s.datePreset), s.asOf || undefined).start);
  let bench: Record<string, number> | undefined;
  const benchSym = s.bench.trim().toUpperCase();
  if (benchSym) {
    const b = await loadGapBars(benchSym, s.freq, { asOf: s.asOf || undefined, pairFill: s.pairFill });
    if ("bars" in b) bench = benchGapDirs(b.bars, s.type);
  }
  const opts: GapOpts = {
    type: s.type, minPct: s.minPct, minAtr: s.minAtr, hourlyMode: s.hourlyMode, includeExDiv: s.includeExDiv,
    horizons: GAP_HORIZONS[s.freq], fromDate, bench,
  };
  let done = 0;
  await forEachBounded(targets, async (item) => {
    try {
      const r = await loadGapBars(item.ticker, s.freq, { asOf: s.asOf || undefined, pairFill: s.pairFill });
      if ("skip" in r) { skip.push({ ticker: item.ticker, reason: r.skip }); return; }
      const sym = r.meta.sym;
      const evs = (await a.detect(sym, r.bars, opts)) ?? [];
      metaOut.push({ ...r.meta, name: item.name || sym });
      if (collected.length + evs.length > GAP_MAX_EVENTS) { out.truncated = true; a.cancel.current = true; return; }
      for (const e of evs) collected.push(e);
    } catch (err: any) {
      skip.push({ ticker: item.ticker, reason: err?.message || "error" });
    } finally {
      a.onProgress?.(++done, targets.length);
    }
  }, { lanes: a.lanes, isCancelled: () => a.cancel.current });
}

/** The Summary tab's three columns: every gap, the gaps up and the gaps down, each summarized. Moved out of
 *  components/gapAnalysis/GapViews.tsx SummaryView as it stood. */
export function gapSummaryGroups(events: GapEvent[], horizons: number[]): Array<{ key: "all" | "up" | "down"; label: string; s: GapSummary; evs: GapEvent[] }> {
  return [
    { key: "all", label: "All gaps", s: summarize(events, horizons), evs: events },
    { key: "up", label: "▲ Up", s: summarize(events.filter((e) => e.dir === "up"), horizons), evs: events.filter((e) => e.dir === "up") },
    { key: "down", label: "▼ Down", s: summarize(events.filter((e) => e.dir === "down"), horizons), evs: events.filter((e) => e.dir === "down") },
  ];
}

/** The gaps the tabs read: the run's, less what the view's direction and earnings filters, a picked name and a
 *  picked condition bucket leave out. */
export function filterGapEvents(events: GapEvent[], v: Pick<GapViewSettings, "dir" | "earnings">, symFilter: string | null, cond: { key: string; bucket: string } | null): GapEvent[] {
  const def = cond ? GAP_CONDITIONS.find((c) => c.key === cond.key) : null;
  return events.filter((e) => {
    if (v.dir !== "both" && e.dir !== v.dir) return false;
    if (v.earnings === "only" && !e.earnings) return false;
    if (v.earnings === "exclude" && e.earnings) return false;
    if (symFilter && e.sym !== symFilter) return false;
    if (def && def.bucket(e) !== cond!.bucket) return false;
    return true;
  });
}
