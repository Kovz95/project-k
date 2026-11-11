// Live Signal Rank — per-stock compute (detection + walk-forward) shared by the
// worker and the inline fallback, plus the main-thread run over a universe.
import { UNIVERSAL_SIGNAL_CATALOG, signalsForBundle, type SeriesBundle, type SignalFamily } from "@/lib/universalSignalCatalog";
import { walkForward, type SRCand, type SRCfg, type SRTicker } from "@/lib/signalRank";

/** Families the rank uses: price/volume detectors only — all audited causal (scripts/audit-signal-causality.ts). */
export const SR_FAMILIES: SignalFamily[] = ["technical", "event"];
export function srSignalIds(includeCostly: boolean): string[] {
  return UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.mode === "single" && SR_FAMILIES.includes(s.family) && !s.requires.valuation && (includeCostly || !s.costly)).map((s) => s.id);
}

export function computeTicker(bundle: SeriesBundle, cfg: SRCfg, signalIds: string[]): SRTicker {
  const sigs = signalsForBundle(bundle, new Set(SR_FAMILIES), new Set(signalIds));
  const cands: SRCand[] = [];
  for (const sig of sigs) for (const preset of sig.paramPresets) for (const dir of sig.directions) {
    let idx: number[];
    try { idx = sig.detect(bundle, preset.params, dir); } catch { continue; }
    if (idx.length < cfg.minOcc) continue;
    cands.push({
      key: `${sig.id}|${preset.id}|${dir}`, label: `${sig.label} · ${preset.label}`, signalId: sig.id, dir: dir === "long" ? 1 : -1,
      idx: [...new Set(idx)].sort((a, b) => a - b),
    });
  }
  return walkForward(bundle.subject, bundle.dates, bundle.closes, cands, cfg);
}
