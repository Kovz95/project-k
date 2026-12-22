// Your HARSI pullback from the server (POST /api/harsi-setup, server/harsiSetup.ts), as the Book's judge reads it: a
// tile of charts with Pair Rank's shape (a score, a confidence and the reasons per chart), so the grid, the whole book
// and the finder take it as they take any judge (lib/bookRatios, docs/long-short-candidates-plan.md §14.2).
import { apiRequest } from "@/lib/queryClient";
import { formatCalendarDay } from "@/lib/timeFormat";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import type { ChunkResult } from "./pairRank";
import { PART_KEYS, setupScore, setupWords, type SetupReading, type SetupSide } from "./harsiSetup";

export interface HarsiAnswer {
  reading: SetupReading | null;
  bars: number;
  error?: string;
}

/** Charts per request (the server takes up to 3,000). */
export const HARSI_BATCH = 1000;

/** The server's answers for `charts` (["A"] a name's own, ["A", "B"] A ÷ B), in order. `asOf` cuts every chart at
 *  that day. */
export async function fetchHarsi(charts: string[][], asOf?: string, opts: { onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean } = {}): Promise<HarsiAnswer[] | null> {
  const out: HarsiAnswer[] = [];
  for (let i = 0; i < charts.length; i += HARSI_BATCH) {
    if (opts.isCancelled?.()) return null;
    const part = charts.slice(i, i + HARSI_BATCH);
    const r = await apiRequest("POST", "/api/harsi-setup", { charts: part, ...(asOf ? { asOf } : {}) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !Array.isArray(j.answers)) throw new Error(j?.error ?? `the HARSI setup answered ${r.status}`);
    out.push(...j.answers);
    opts.onProgress?.(out.length, charts.length);
  }
  return out;
}

/** Every long ÷ every short, row-major: tilePayload's order (pair p = long ⌊p ÷ S⌋ over short p mod S). */
export function gridCharts(longs: readonly string[], shorts: readonly string[]): [string, string][] {
  return longs.flatMap((l) => shorts.map((s) => [l, s] as [string, string]));
}

/** A chart's reasons, written for it going up (numerator ahead) or down, whichever side has more of the setup. */
export function harsiWhy(chart: readonly string[], ans: HarsiAnswer | undefined): string {
  const name = chart.join(" ÷ ");
  if (!ans?.reading) return `${name}: no HARSI reading (${ans?.error ?? "no answer"}).`;
  const r = ans.reading;
  const side: SetupSide = r.long.met >= r.short.met ? "long" : "short";
  const x = side === "long" ? r.long : r.short;
  const way = chart.length === 2 ? (side === "long" ? `going up (${chart[0]} ahead)` : `going down (${chart[1]} ahead)`) : side === "long" ? "a long" : "a short";
  const head = x.setup
    ? `In your HARSI pullback setup for ${name} ${way}`
    : `${x.met} of ${PART_KEYS.length} parts of your HARSI pullback setup for ${name} ${way}`;
  return [`${head}: the week to ${formatCalendarDay(r.week)}, the day ${formatCalendarDay(r.day)}.`, ...setupWords(r, side)].join("\n");
}

/** The answers as a judged tile, chart p in the order asked. A chart without a reading has no confidence (unclear). */
export function harsiTile(charts: readonly (readonly string[])[], answers: readonly (HarsiAnswer | undefined)[]): ChunkResult {
  const n = charts.length;
  const s = new Float32Array(n), conf = new Float32Array(n), bars = new Int32Array(n);
  const whys: string[] = [];
  for (let p = 0; p < n; p++) {
    const a = answers[p];
    const sc = setupScore(a?.reading ?? null);
    s[p] = sc === sc ? sc : 0;
    conf[p] = a?.reading ? 1 : 0;
    bars[p] = a?.bars ?? 0;
    whys.push(harsiWhy(charts[p], a));
  }
  return { start: 0, s, conf, parts: new Float32Array(0), whys, bars };
}

/** Opens the chart on Charts (a new tab) as the setup reads it: "HARSI (alert version)" daily and weekly, and the 10-
 *  and 20-week EMAs. ["A"] the name, ["A", "B"] the ratio A ÷ B. */
export function openHarsiOnCharts(chart: readonly string[], source = "Long/Short Book"): void {
  const [a, b] = chart.map((t) => t.toUpperCase());
  const harsi = { rsiLength: 14, smoothing: 1, maType: 1, maPeriod: 9, ob: 20 };
  sendConfigToCharts({
    ticker: a,
    ...(b ? { series: { kind: "ratio" as const, a, b, metric: "close" } } : {}),
    label: `Your HARSI pullback · ${b ? `${a}/${b}` : a}`,
    source,
    indicators: [
      { kind: "registry", id: "harsialert", params: harsi },
      { kind: "registry", id: "harsialert", params: harsi, freq: "weekly" },
      { kind: "ma", maType: "ema", period: 10, freq: "weekly" },
      { kind: "ma", maType: "ema", period: 20, freq: "weekly" },
    ],
  }, { newWindow: true });
}
