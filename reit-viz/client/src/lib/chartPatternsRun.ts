// Charts' Patterns panel (components/PatternsPanel.tsx): what a pane finds, moved from components/ChartPane.tsx as it
// stood, so the pane and the connector's run (server/alerts/pageRuns.ts, `chart_patterns`) read one code. The pane's
// candles as the detector reads them, then the detection on the panel's settings: the patterns found, the most
// relevant five, and the two key ones Charts' "Main lines only" draws.
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { detectChartPatterns, rankRelevance } from "@/lib/detectChartPatterns";
import { selectKeyPatterns } from "@/lib/keyTechnicals";
import type { PatternSettings } from "@/lib/patternSettings";

export interface PatternCandle { time: string; open: number; high: number; low: number; close: number }

/** The pane's candles as the detector reads them. A pane without candles (Correlation / Wall / value-metric panes) gives
 *  its price line's closes. */
export function patternBarsOf(ohlcData: unknown, paneSeries: readonly any[]): PatternCandle[] {
    if (!Array.isArray(ohlcData) || ohlcData.length === 0) {
      // Close-only fallback (Correlation / Wall / value-metric panes): the
      // geometric detector runs on closes with open = high = low = close.
      const primary =
        paneSeries.find((s: any) => s?.metric === "close" || s?.metric === "ratio") ??
        paneSeries.find((s: any) => Array.isArray(s?.data) && s.data.length > 0);
      return ((Array.isArray(primary?.data) ? primary!.data : []) as any[])
        .filter((d) => d && typeof d.time === "string" && typeof d.value === "number" && Number.isFinite(d.value))
        .map((d) => ({ time: d.time as string, open: d.value as number, high: d.value as number, low: d.value as number, close: d.value as number }));
    }
    return (ohlcData as any[])
      .filter((b) => b && typeof b.time === "string")
      .map((b) => ({ time: b.time as string, open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close) }));
}

/** What a pane finds on its candles with the panel's settings: `patterns` (drawn: the key two in main-lines mode),
 *  `relevant` (the most relevant five), `bars` (what the detector read), `detected` (how many it found). */
export function detectPanePatterns(patternBars: PatternCandle[], s: PatternSettings, o: { keyLinesOnly: boolean; keyLb: number }) {
    const { keyLinesOnly, keyLb } = o;
    const empty = { patterns: [] as ReturnType<typeof detectChartPatterns>, relevant: [] as any[], bars: patternBars, detected: 0 };
    if (!s.enabled) return empty;
    // Resample to the selected timeframe before detection. The downsampled bars
    // keep real daily dates (each bucket's last trading day), so pattern lines
    // drawn by time land correctly on the daily chart.
    let detectionBars = patternBars;
    const tf = s.timeframe;
    if ((tf === "weekly" || tf === "monthly") && patternBars.length > 0) {
      try {
        const ds = weeklyDownsample(
          {
            dates: patternBars.map((b) => b.time),
            closes: patternBars.map((b) => b.close),
            adjCloses: patternBars.map((b) => b.close),
            highs: patternBars.map((b) => b.high),
            lows: patternBars.map((b) => b.low),
            opens: patternBars.map((b) => b.open),
          },
          tf,
        );
        detectionBars = ds.dates.map((d: string, i: number) => ({
          time: d, open: ds.opens[i], high: ds.highs[i], low: ds.lows[i], close: ds.closes[i],
        }));
      } catch { detectionBars = patternBars; }
    }
    if (detectionBars.length < 40) return { ...empty, bars: detectionBars };
    let patterns: ReturnType<typeof detectChartPatterns> = [];
    try {
      patterns = detectChartPatterns(detectionBars, {
        sensitivity: s.sensitivity, lookbackBars: s.lookbackBars, maxPatterns: s.maxPatterns, perPattern: s.perPattern,
      });
    } catch { patterns = []; }
    const relevant = s.showMostRelevant
      ? rankRelevance(patterns, detectionBars, s.lookbackBars).slice(0, 5).map((p) => ({
          id: `${p.key}-${p.endIdx}`,
          label: p.label,
          direction: p.direction,
          relevance: p.relevance ?? 0,
          components: p.components ?? { confidence: 0, recency: 0, proximity: 0 },
        }))
      : [];
    // Main-lines mode: only the 2 key patterns (recent, best first) are drawn.
    // `detected` keeps the full count so the panel badge doesn't read
    // "0 detected" above a most-relevant list of patterns that were found.
    const detected = patterns.length;
    if (keyLinesOnly) {
      patterns = selectKeyPatterns(patterns, detectionBars.map((b) => b.close), { lookbackBars: keyLb }).map((x) => x.pattern);
    }
    return { patterns, relevant, bars: detectionBars, detected };
}
