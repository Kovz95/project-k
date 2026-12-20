// Gap Analysis control hints (docs/gap-analysis-plan.md). Engine: lib/gapAnalysis.ts;
// bars: lib/gapBars.ts. Horizons per bar size come from GAP_HORIZONS.
import { GAP_HORIZONS, DEFAULT_PCT_EDGES, DEFAULT_ATR_EDGES } from "@/lib/gapAnalysis";
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["gap-analysis", "gap-fill"],
  name: "Gap Analysis", prefix: "gapan",
  files: ["client/src/pages/GapAnalysis.tsx", "client/src/components/gapAnalysis/GapViews.tsx"],
};

const hz = (f: keyof typeof GAP_HORIZONS) => GAP_HORIZONS[f].join(" / ");
const CENSOR = "A gap only counts toward 'filled within N bars' once N bars have passed since it (or it filled sooner), so recent gaps don't drag the rate down.";

export const GAPAN_HINTS: HintCatalog = {
  // ── Tabs ──
  "gapan-tab-summary": { does: "Overall fill rates (same bar, within each horizon, ever), split up / down, and a chart of gaps per period with the fill rate.", note: CENSOR },
  "gapan-tab-thresholds": { does: "Fill rates by gap size bucket, the partial-fill ladder, and a curve of fill rate for gaps at least X big." },
  "gapan-tab-ttf": { does: "Cumulative share of gaps filled by bars elapsed (Kaplan–Meier), so still-open gaps count up to their age." },
  "gapan-tab-conditions": { does: "Fill rate by the technical state on the bar before each gap, with lift versus all gaps. Click a bucket to filter every tab." },
  "gapan-tab-log": { does: "Every gap as a row with its fill, adverse move, forward returns and indicator snapshot. Sortable, filterable, CSV." },
  "gapan-tab-names": { does: "One row per name or pair: how often its gaps fill, how fast, and its nearest still-open gap." },
  "gapan-tab-open": { does: "The Gap Fill screen: still-open daily full gaps now, each with the name's own historical fill odds for that size.", note: "Has its own scope, presets and nightly alert." },

  // ── Scope ──
  "gapan-scope-single": { does: "Analyse one symbol, or one A/B pair ratio. Any symbol FMP has prices for works." },
  "gapan-scope-universe": { does: "Analyse every name in the source, classification, geography and basket filters below. Global starts blank: add groups or typed names." },
  "gapan-scope-pairs": { does: "Analyse a typed list of A/B pair ratios." },
  "gapan-scope-combos": { does: "Analyse every unordered pair from a leg set (up to 32 legs, 496 pairs). A/B and B/A have the same gaps with the direction flipped, so each pair runs once." },
  "gapan-single": { does: "The symbol to analyse. Type A/B for a pair ratio; Enter runs." },
  "gapan-search": { does: "Narrow the universe to names whose ticker or company name contains this text." },
  "gapan-make-pairs": { does: "Turn the current universe list (basket, group or filters) into a pair-combo leg set and switch to Pair combos.", note: "Takes the first 32 names, the leg-set cap." },
  "gapan-pairs-text": { does: "Pairs to analyse, as A/B separated by spaces, commas or new lines." },

  // ── Detection ──
  "gapan-freq-hourly": { does: `Hourly bars (raw prices, about two years of history). Horizons ${hz("hourly")} hours.`, note: "Raw prices: ex-dividend drops look like gaps, so they're excluded unless you include them." },
  "gapan-freq-daily": { does: `Daily bars on adjusted prices. Horizons ${hz("daily")} days.` },
  "gapan-freq-weekly": { does: `Weekly bars built from adjusted daily; a week still forming is dropped. Horizons ${hz("weekly")} weeks.` },
  "gapan-freq-monthly": { does: `Monthly bars built from adjusted daily; a month still forming is dropped. Horizons ${hz("monthly")} months.` },
  "gapan-type-open": { does: "A gap is an open above (below) the prior close; it fills when price trades back to that close, possibly on the gap bar itself.", read: "The standard 'gap fill' statistic." },
  "gapan-type-full": { does: "A gap is a bar whose whole range clears the prior bar's high (low); it fills when a later bar trades back to that high (low).", read: "Rarer, bigger gaps; the Open gaps screen uses this definition." },
  "gapan-hourly-session": { does: "Only the first hourly bar of each session vs the prior session's last bar: the overnight gap, with fills timed by the hour." },
  "gapan-hourly-every": { does: "Every hourly bar against the bar before it, including gaps inside the session." },
  "gapan-min-pct": { does: "Ignore gaps smaller than this % of the fill level." },
  "gapan-min-atr": { does: "Ignore gaps smaller than this many ATR(14) units, measured on the bar before the gap. 0 = off.", read: "ATR units compare gaps fairly across quiet and volatile names." },
  "gapan-range": { does: "Report gaps from this far back. Indicators warm up on the full history, and fills are followed to the end of the data." },
  "gapan-asof": { does: "Replay as of this date: data after it is cut, so the page shows what it showed that day." },
  "gapan-asof-clear": { does: "Clear the as-of date and use the latest data." },
  "gapan-pairfill-close": { does: "Pair ratios: only the ratio's true prints count (each bar's open and close), so a fill means the ratio actually closed or opened through the level.", note: "Conservative: understates intrabar fills." },
  "gapan-pairfill-bound": { does: "Pair ratios: also count the best-case intrabar range (A's high ÷ B's low and A's low ÷ B's high).", note: "Optimistic: both extremes rarely happen at the same moment." },
  "gapan-exdiv": { does: "Keep hourly session gaps that coincide with an ex-dividend date (raw prices drop by the dividend)." },
  "gapan-bench": { does: "Symbol whose same-bar gap direction becomes the 'Benchmark gapped' condition. Empty = off." },
  "gapan-run": { does: "Load bars for every target and find, follow and snapshot each gap. Detection runs in background workers." },
  "gapan-cancel": { does: "Stop the run and keep what's finished." },

  // ── View filters ──
  "gapan-dir-both": { does: "Show up and down gaps." },
  "gapan-dir-up": { does: "Show only gaps up (open above the prior close / range above the prior high)." },
  "gapan-dir-down": { does: "Show only gaps down." },
  "gapan-earnings": { does: "Include, isolate or drop gaps where an earnings date falls between the two bars." },
  "gapan-h": { does: "The horizon used by the timeline, threshold curve, conditions and forward-return column.", note: CENSOR },
  "gapan-unit-pct": { does: "Bucket gaps by size in %." },
  "gapan-unit-atr": { does: "Bucket gaps by size in ATR(14) units from the bar before the gap." },
  "gapan-edges": { does: `Bucket boundaries, comma separated (default ${DEFAULT_PCT_EDGES.join(", ")} in %, ${DEFAULT_ATR_EDGES.join(", ")} in ATR).` },
  "gapan-split-dir": { does: "Show each size bucket separately for up and down gaps." },
  "gapan-by-size": { does: "Draw one time-to-fill curve per size bucket instead of all / up / down." },
  "gapan-sym-chip": { does: "Remove the single-name focus set from the By name tab." },
  "gapan-cond-chip": { does: "Remove the condition filter set from the Conditions tab." },

  // ── Views ──
  "gapan-log-csv": { does: "Download the gap log as shown (filters and sort applied)." },
  "gapan-log-chart": { does: "Open Charts on this symbol with the gap marked; single names also get the shaded gap zone." },
  "gapan-name-pick": { does: "Focus every tab on this name." },
};

registerHints(GAPAN_HINTS, undefined, HINT_PAGE);
