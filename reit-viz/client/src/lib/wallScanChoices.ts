// The Walls page's scan panel (components/wall/WallScanPanel.tsx): its kinds and their labels, its fields' limits and
// history menu, the hits it shows, and its "Alert me" (kind wall-scan), moved as they stood. Pure (types only from
// lib/wallScan), so the connector (server/mcp/pageScreens.ts, pageTools.ts) reads them on the server's own thread.
import type { WallScanHit, WallScanKind, WallScanOptions } from "@/lib/wallScan";

export const WALL_SCAN_KIND_LABEL: Record<WallScanKind, string> = { pattern: "Pattern", "tl-near": "At trendline", "tl-break": "Trendline break", "sr-break": "S/R break", "tl-intact": "Intact trendline", "sr-intact": "Intact S/R", "macdsr-break": "MACD S/R break", "macdsr-intact": "Intact MACD S/R" };
/** The panel's kinds as it opens: every one shown. */
export const WALL_SCAN_KINDS_ON: Record<WallScanKind, boolean> = { pattern: true, "tl-near": true, "tl-break": true, "sr-break": true, "tl-intact": true, "sr-intact": true, "macdsr-break": true, "macdsr-intact": true };
export type WallScanDir = "all" | "bull" | "bear";
export type WallScanSeriesMode = "tile" | "close";
/** The panel's number fields' limits (its clamp, [lo, hi]). */
export const WALL_SCAN_BOUNDS = { recentBars: [1, 500], sensitivity: [0, 100], nearPct: [0.1, 20] } as const satisfies Partial<Record<keyof WallScanOptions, readonly [number, number]>>;
/** The panel's history menu: trading days the detectors see (0 = all). */
export const WALL_SCAN_HISTORY = [
  { bars: 252, label: "1 year" }, { bars: 504, label: "2 years" }, { bars: 756, label: "3 years" }, { bars: 1260, label: "5 years" }, { bars: 0, label: "all" },
] as const;

/** The hits the panel lists: the kinds ticked, one side or both. */
export const wallScanShown = (hits: readonly WallScanHit[] | null, kinds: Record<WallScanKind, boolean>, dir: WallScanDir): WallScanHit[] => (hits ?? []).filter((h) =>
    kinds[h.kind] && (dir === "all" || (dir === "bull" ? h.direction > 0 : h.direction < 0)));

/** The panel's "Alert me": its name, the address its Inbox cards open (the wall), and its spec. */
export const wallScanScreenName = (wallName: string) => `${wallName} · wall scan`;
export const wallScanRoute = (wallId: string) => `/wall/${encodeURIComponent(wallId)}/1`;
export function wallScanScreenSpec(wallId: string, opts: WallScanOptions, seriesMode: WallScanSeriesMode, kinds: Record<WallScanKind, boolean>, dir: WallScanDir): { error: string } | { spec: { wallId: string; opts: WallScanOptions; seriesMode: WallScanSeriesMode; kinds: Record<WallScanKind, boolean>; dir: WallScanDir }; summary: string } {
  return (!opts.patterns && !opts.trendlines && opts.levels === false)
    ? { error: "Turn on patterns, trendlines or S/R levels first." }
    : {
        spec: { wallId, opts, seriesMode, kinds, dir },
        summary: `Every night: scan this wall's names (as the wall is then — it follows edits) for new pattern breakouts, trendline touches/breaks and S/R breaks within ${opts.recentBars} bars${dir === "all" ? "" : `, ${dir === "bull" ? "bullish" : "bearish"} only`}.`,
      };
}
