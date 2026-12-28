// MTF Setups' Run scan (pages/MTFSetups.tsx handleRun), moved as it stood: each target's bundle (the page's ambient one
// where it has it), loaded a few ahead while the engine scans in turn, each symbol's best rows kept in a multi-symbol run,
// the names that had no data, and the note the page shows; and the Net bias over the active setups. The page calls it;
// so does the screens' worker for the connector (server/alerts/pageRuns.ts research-mtf-setups).
import { buildMtfBundle, buildPairMtfBundle, buildMetricMtfBundle, primeDailyMetrics, type MtfBundle } from "@/lib/mtfData";
import { runMtfScan, type MtfScanResult, type MtfSettings, type MtfSetupRow } from "@/lib/mtfEngine";
import { RUN_LANES } from "@/lib/boundedRun";
import type { ScanScope, ScanTarget } from "@/lib/mtfDefaults";

/** In multi-symbol runs keep only each symbol's best rows (by hit rate). */
export const PER_SYMBOL_KEEP = 300;
/** Past 100 symbols the per-symbol keep shrinks so the run holds about this many
 *  rows. Every symbol still gets its best rows. */
export const MAX_KEPT_ROWS = 30000;
export const MIN_PER_SYMBOL_KEEP = 20;
export const perSymbolKeep = (symbols: number) => Math.max(MIN_PER_SYMBOL_KEEP, Math.min(PER_SYMBOL_KEEP, Math.floor(MAX_KEPT_ROWS / symbols)));

export interface MtfRunOpts {
  settings: MtfSettings;
  scope: ScanScope;
  /** The page's ambient bundle (Single and Pair scopes), reused when there's no as-of date; null = load it. */
  bundle: MtfBundle | null;
  /** "As of": the bars up to this date; "" = today. */
  asOf: string;
  /** Conditions on a metric (P15): single names only. */
  metricSel: string | null;
  cancelRef: { current: boolean };
  setProgressLabel?: (label: string) => void;
  setProgress?: (p: { done: number; total: number }) => void;
}

/** The scan over the targets: what the page shows (its scan, skipped names and note). */
export async function runMtfTargets(scanTargets: ScanTarget[], o: MtfRunOpts): Promise<{ scan: MtfScanResult; skipped: { ticker: string; reason: string }[]; note: string | null }> {
  const { settings, scope, bundle, asOf, metricSel, cancelRef } = o;
  const setProgressLabel = o.setProgressLabel ?? (() => {});
  const setProgress = o.setProgress ?? (() => {});
    const multi = scanTargets.length > 1;
    const keep = perSymbolKeep(scanTargets.length);
    // Only an Hourly base reads hourly bars.
    const loadOpts = { skipHourly: multi && settings.baseTf !== "H" };
    // A metric run over many names batch-loads the metric once (P15).
    if (metricSel && multi) await primeDailyMetrics(scanTargets.filter((t) => t.kind === "ticker").map((t) => (t as any).ticker), metricSel);
    const load = (t: ScanTarget): Promise<MtfBundle> => t.kind === "ticker"
      ? scope === "single" && bundle && !asOf ? Promise.resolve(bundle) : metricSel ? buildMetricMtfBundle(t.ticker, metricSel, asOf || undefined) : buildMtfBundle(t.ticker, asOf || undefined, loadOpts)
      : scope === "pair" && bundle && !asOf ? Promise.resolve(bundle) : buildPairMtfBundle(t.a, t.b, asOf || undefined, loadOpts);
    // The engine is CPU work, so symbols run in turn while the next few load.
    const loading = new Map<number, Promise<MtfBundle | string>>();
    let nextLoad = 0;
    const qualified: MtfSetupRow[] = [];
    let combosEvaluated = 0;
    let baseBars = 0;
    let spanYears = 0;
    const failed: { ticker: string; reason: string }[] = [];
    {
      for (let i = 0; i < scanTargets.length && !cancelRef.current; i++) {
        while (nextLoad < scanTargets.length && nextLoad < i + RUN_LANES) {
          loading.set(nextLoad, load(scanTargets[nextLoad]).catch((e) => String(e?.message ?? e)));
          nextLoad++;
        }
        const t = scanTargets[i];
        const label = t.kind === "ticker" ? t.ticker : `${t.a}/${t.b}`;
        setProgressLabel(multi ? `${label} (${i + 1}/${scanTargets.length})` : label);
        const b = await loading.get(i)!;
        loading.delete(i);
        if (typeof b === "string") {
          failed.push({ ticker: label, reason: b });
          continue;
        }
        // runMtfScan itself falls back to the Daily base per bundle when a
        // symbol has no usable hourly data.
        const res = await runMtfScan({
          bundle: b,
          settings,
          onProgress: (done, total) => setProgress({ done, total }),
          cancelRef,
        });
        combosEvaluated += res.combosEvaluated;
        baseBars = Math.max(baseBars, res.baseBars);
        spanYears = Math.max(spanYears, res.spanYears);
        qualified.push(
          ...(multi
            ? [...res.qualified].sort((x, y) => y.hitRate - x.hitRate).slice(0, keep)
            : res.qualified),
        );
      }
      const notes: string[] = [];
      if (failed.length) notes.push(`${failed.length} symbol${failed.length > 1 ? "s" : ""} skipped (no data)`);
      if (multi) notes.push(`kept each symbol's top ${keep} by hit rate`);
      return { scan: { qualified, combosEvaluated, baseBars, spanYears }, skipped: failed, note: notes.length ? notes.join(" · ") : null };
    }
}

/** Net bias: active qualified setups, sign × (win−0.5) × confidence(N). */
export function mtfNetBias(qualified: MtfSetupRow[] | null | undefined) {
    const active = (qualified ?? []).filter((r) => r.activeNow);
    let score = 0;
    let longs = 0;
    let shorts = 0;
    for (const r of active) {
      const s = (r.direction === "long" ? 1 : -1) * (r.winRate - 0.5) * Math.min(1, r.occurrences / 20);
      score += s;
      if (r.direction === "long") longs++;
      else shorts++;
    }
    return { score, longs, shorts, label: Math.abs(score) < 0.1 ? "Mixed" : score > 0 ? "Long" : "Short" };
}
