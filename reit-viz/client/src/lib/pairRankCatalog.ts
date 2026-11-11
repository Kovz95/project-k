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
    (s) => s.mode === "single" && !s.costly && !s.needsRealDates && !s.requires.ohlc && !s.requires.volume && !s.requires.valuation
      && s.family !== "fundamental",
  );
}

/** The signal's numeric params of one preset (strings stay fixed from preset 0). */
export function catalogPresetParams(sig: CatalogSignal, idx = 0): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(sig.paramPresets[idx]?.params ?? {})) if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  return out;
}

/** The catalog signal behind a `catalog:` judge id. */
export function catalogSignalOf(judgeId: string): CatalogSignal | undefined {
  if (!judgeId.startsWith(CATALOG_JUDGE_PREFIX)) return undefined;
  const id = judgeId.slice(CATALOG_JUDGE_PREFIX.length);
  return UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === id);
}

// Synthetic weekday dates for the ratio bundle (the aligned pair series carries none).
let dateMemo: string[] = [];
function judgeDates(n: number): string[] {
  if (dateMemo.length < n) {
    const out: string[] = []; const d0 = Date.UTC(1990, 0, 1);
    for (let day = 0; out.length < Math.max(n, 4096); day++) { const dt = new Date(d0 + day * 86400000); const w = dt.getUTCDay(); if (w !== 0 && w !== 6) out.push(dt.toISOString().slice(0, 10)); }
    dateMemo = out;
  }
  return dateMemo.slice(0, n);
}

function makeJudge(sig: CatalogSignal): JudgeDef {
  const preset = sig.paramPresets[0];
  return {
    id: CATALOG_JUDGE_PREFIX + sig.id,
    label: sig.label,
    family: "catalog",
    describe: `Screener signal "${sig.label}" on the A/B ratio — last long fire votes +, last short fire votes −, decayed (τ bars).`,
    // Every numeric signal param is editable (builder plan §3.4); defaults = the first preset, as before.
    defaults: { tau: 10, ...catalogPresetParams(sig, 0) },
    score(x, p) {
      const n = x.length;
      const closes = new Array<number>(n);
      for (let i = 0; i < n; i++) closes[i] = Math.exp(x[i]);
      // Unique dates: signals that align by date (alignToBars) collapsed every
      // bar onto one key when these were all "" — and never fired.
      const dates = judgeDates(n);
      const bundle: SeriesBundle = { subject: "pair", dates, closes };
      const params: Record<string, number | string> = { ...(preset?.params ?? {}) };
      for (const [k, v] of Object.entries(p)) if (k !== "tau" && typeof v === "number" && Number.isFinite(v)) params[k] = v;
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
