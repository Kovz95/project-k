// Pair Rank — judges derived from the Universal Screener signal catalog.
//
// Any single-mode catalog signal that needs only a close series can act as a
// judge on the A/B ratio: its most recent LONG firing votes +, its most recent
// SHORT firing votes −, each decayed by bars since firing. Kept out of
// lib/pairRank.ts so the pure kernel stays import-free; both the worker and
// the page's inline fallback build the same extra-judge map from here.
import { UNIVERSAL_SIGNAL_CATALOG, type CatalogSignal, type SeriesBundle } from "@/lib/universalSignalCatalog";
import type { JudgeDef } from "@/lib/pairRank";

export const CATALOG_JUDGE_PREFIX = "catalog:";

/** Catalog signals usable as ratio judges (close-only, single mode, not costly).
 *  Close-only "event" signals (52-week break, capitulation, down-streak,
 *  drawdown extreme, channel break) qualify since composite plan C5; the ones
 *  that need OHLC / volume stay out — a pair has no bar of its own. */
export function catalogJudgeCandidates(): CatalogSignal[] {
  return UNIVERSAL_SIGNAL_CATALOG.filter(
    (s) => s.mode === "single" && !s.costly && !s.requires.ohlc && !s.requires.volume && !s.requires.valuation
      && s.family !== "fundamental",
  );
}

function makeJudge(sig: CatalogSignal): JudgeDef {
  const preset = sig.paramPresets[0];
  return {
    id: CATALOG_JUDGE_PREFIX + sig.id,
    label: sig.label,
    family: "catalog",
    describe: `Screener signal "${sig.label}" on the A/B ratio — last long fire votes +, last short fire votes −, decayed (τ bars).`,
    defaults: { tau: 10 },
    score(x, p) {
      const n = x.length;
      const closes = new Array<number>(n);
      for (let i = 0; i < n; i++) closes[i] = Math.exp(x[i]);
      const dates = new Array<string>(n).fill("");
      const bundle: SeriesBundle = { subject: "pair", dates, closes };
      const params = preset?.params ?? {};
      const decay = (idx: number[]) => {
        if (!idx.length) return 0;
        const last = idx[idx.length - 1];
        return Math.exp(-(n - 1 - last) / p.tau);
      };
      let longFires: number[] = [], shortFires: number[] = [];
      try { if (sig.directions.includes("long")) longFires = sig.detect(bundle, params, "long"); } catch { /* signal self-gates */ }
      try { if (sig.directions.includes("short")) shortFires = sig.detect(bundle, params, "short"); } catch { /* signal self-gates */ }
      const L = decay(longFires), S = decay(shortFires);
      const lastL = longFires.length ? n - 1 - longFires[longFires.length - 1] : null;
      const lastS = shortFires.length ? n - 1 - shortFires[shortFires.length - 1] : null;
      return {
        s: L - S,
        conf: 1,
        why: `long fire ${lastL === null ? "never" : lastL + "b ago"} · short fire ${lastS === null ? "never" : lastS + "b ago"}`,
      };
    },
  };
}

let cache: Record<string, JudgeDef> | null = null;

/** id → JudgeDef for every catalog-derived judge (memoised). */
export function catalogJudges(): Record<string, JudgeDef> {
  if (cache) return cache;
  const out: Record<string, JudgeDef> = {};
  for (const sig of catalogJudgeCandidates()) { const j = makeJudge(sig); out[j.id] = j; }
  cache = out;
  return out;
}
