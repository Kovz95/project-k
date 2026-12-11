// MTF Setups control hints (docs/control-hints-plan.md, T4). Keyed by data-testid;
// templated testids (`mtf-scope-${s}`, `mtf-custom-leg-${i}`) are keyed per value
// or by their base. Numbers come from lib/mtfEngine (DEFAULT_MTF_SETTINGS,
// defaultsForBase, horizons) and the page's own caps.
import {
  DEFAULT_MTF_SETTINGS, defaultsForBase, horizonsForBase, DAILY_MTF_HORIZONS, HOURLY_MTF_HORIZONS, MONTHLY_MTF_HORIZONS,
} from "@/lib/mtfEngine";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["mtf-setups", "setups"],
  name: "MTF Setups", prefix: "mtf", files: ["client/src/pages/MTFSetups.tsx"],
};

const hz = (tf: "H" | "D" | "W" | "M") => horizonsForBase(tf).map((h) => h.label).join(" / ");
const HIT = "Hit% = share of entries whose favorable close-to-close excursion reached Target% within the horizon; Win% = share whose horizon return had the right sign.";
const NO_LOOKAHEAD = "Weekly and monthly legs use completed bars only, projected onto the base bars; the hourly feed is the last cached bar (≤ 20 min stale).";

export const MTF_HINTS: HintCatalog = {
  // ── Scope ─────────────────────────────────────────────────────────────────
  "mtf-scope-single": { does: "Scan one name; its bundle also feeds the Current setup grid and the custom combo tester." },
  "mtf-scope-universe": { does: "Scan every name in the source, classification, geo and basket filters that appear below. Global reaches any listed name; those have price and volume only.", note: "Multi-symbol runs keep each symbol's top 300 rows by hit rate, fewer past 100 symbols (never under 20)." },
  "mtf-scope-list": { does: "Scan an explicit ticker list you build with the picker below." },
  "mtf-scope-pair": {
    does: "Scan one A/B price ratio: every condition is evaluated on the ratio, so a setup is a relative call.",
    note: "Switching into a pair scope swaps the default Target% 3 → 1.5 (ratios move about half as much); a custom target is left alone. Per-bar ratio highs / lows are approximations (only stochastic-family legs read them).",
  },
  "mtf-scope-combos": { does: "Scan every A/B pair from a leg set, each as a ratio.", note: "Same 1.5 % default target as Pair." },

  // ── Base timeframe ────────────────────────────────────────────────────────
  "mtf-base-M": {
    does: "Entries and forward returns on monthly bars; daily / weekly legs cannot be used (coarser only).",
    read: `Horizons ${hz("M")}; defaults cooldown ${defaultsForBase("M").cooldownBars} bars, horizon ${defaultsForBase("M").horizonLabel}, min N ${defaultsForBase("M").minOccurrences}, floor ${defaultsForBase("M").freqFloorPerYear}/yr.`,
    note: "Monthly conjunctions are sparse (0.25–1 per year even on long histories), hence the lower floors.",
  },
  "mtf-base-W": {
    does: "Entries and forward returns on weekly bars; weekly and monthly conditions pair (coarser only), monthly legs read the last completed month.",
    read: `Horizons ${hz("W")}; defaults cooldown ${defaultsForBase("W").cooldownBars} bars, horizon ${defaultsForBase("W").horizonLabel}, min N ${defaultsForBase("W").minOccurrences}, floor ${defaultsForBase("W").freqFloorPerYear}/yr.`,
    note: "Backtests use completed weeks; the forming week only drives \"active now\".",
  },
  "mtf-base-D": {
    does: "Entries and forward returns on daily bars (the default); weekly and monthly legs are projected onto the days.",
    read: `Horizons ${hz("D")}; defaults cooldown ${defaultsForBase("D").cooldownBars} bars, horizon ${defaultsForBase("D").horizonLabel}, min N ${defaultsForBase("D").minOccurrences}, floor ${defaultsForBase("D").freqFloorPerYear}/yr.`,
  },
  "mtf-base-H": {
    does: "Entries and forward returns on 60-minute bars (≈ 7 per session), so hourly conditions become legs too.",
    read: `Horizons ${hz("H")}; defaults cooldown ${defaultsForBase("H").cooldownBars} bars, horizon ${defaultsForBase("H").horizonLabel}, min N ${defaultsForBase("H").minOccurrences}.`,
    note: "Disabled when the symbol has no usable 60m data; a multi-symbol run falls back to Daily per symbol. Hourly closes are unadjusted (small bias across ex-dividend dates).",
  },

  // ── Thresholds ────────────────────────────────────────────────────────────
  "mtf-target-pct": {
    does: "Favorable move, in %, an entry must reach within the horizon to count as a hit.",
    read: `Default ${DEFAULT_MTF_SETTINGS.targetPct} % (1.5 % on pair scopes). ` + HIT,
  },
  "mtf-min-n": {
    does: "Minimum accepted entries a combo needs (after cooldown) to qualify at all.",
    read: `Default ${DEFAULT_MTF_SETTINGS.minOccurrences} on daily / hourly, ${defaultsForBase("M").minOccurrences} on monthly. Fewer than ~20 entries makes the hit rate mostly luck.`,
  },
  "mtf-hit-threshold": {
    does: "A combo qualifies only when its hit rate at the chosen horizon is strictly above this.",
    read: `Default ${Math.round(DEFAULT_MTF_SETTINGS.hitRateThreshold * 100)} %. Combos must also fire at least the base's floor per year (2/yr daily, 0.25/yr monthly).`,
  },
  "mtf-horizon": {
    does: "Which forward horizon qualifies a setup and is shown in the table's Hit% / Win% / Avg / t columns.",
    read: `Daily ${DAILY_MTF_HORIZONS.map((h) => `${h.label} = ${h.bars} b`).join(", ")}; hourly ${HOURLY_MTF_HORIZONS.map((h) => `${h.label} = ${h.bars} b`).join(", ")}; monthly ${MONTHLY_MTF_HORIZONS.map((h) => `${h.label} = ${h.bars} b`).join(", ")}. Expanding a row shows every horizon.`,
  },
  "mtf-cooldown": {
    does: "Bars after an accepted entry during which further entries of the same combo are ignored, so one long-lived condition is not counted every bar.",
    read: `Default ${DEFAULT_MTF_SETTINGS.cooldownBars} daily, ${defaultsForBase("H").cooldownBars} hourly, ${defaultsForBase("M").cooldownBars} monthly bars.`,
  },
  "mtf-asof": {
    does: "Scan the bars up to this date — hourly, daily, weekly and monthly all cut there — so the table and the Current setup show what they showed that day.",
    read: "Empty = today. Click Latest to clear.",
    note: "A nightly alert runs on each night's data and refuses an as-of date.",
  },
  "mtf-asof-clear": { does: "Drop the as-of date and scan the latest bars again." },
  "mtf-deep-scan": {
    does: "Second pass: extend each qualified two-leg combo with every compatible third condition and keep the triples that also qualify.",
    read: "On by default. Seeded from the qualified pairs, so cost scales with what qualified rather than with all C(n,3) triples (~300k).",
  },
  "mtf-run": {
    does: "Scan every pair of conditions (then triples when Deep scan is on) across the symbols in scope, keep the combos that clear Min N, Hit% and the frequency floor, and list them by hit rate.",
    read: "Click again while running to cancel; rows found so far are kept. The Bias line sums the active qualified setups (sign × (win − 0.5) × min(1, N ÷ 20)).",
    note: NO_LOOKAHEAD,
  },
  "mtf-list-remove": { does: "Drop this ticker from the scan list." },
  "mtf-list-clear": { does: "Empty the scan list." },

  // ── Current setup / results ───────────────────────────────────────────────
  "mtf-grid-toggle": {
    does: "Show or hide the live grid: every condition's current ON / off state (with its value) on each timeframe for the scanned symbol.",
    note: "Collapsed by default; the grid is only computed while open. W / M cells may be a forming (partial) bar — the scan itself uses completed bars.",
  },
  "mtf-only-active": { does: "Keep only setups whose every leg is ON on the latest bar (the Now column)." },
  // Column definitions (docs/plain-english-headers-plan.md §E12). Click a header to sort.
  "mtf-col-symbol": { does: "The scanned ticker, or pair ratio (read A/B)." },
  "mtf-col-setup": { does: "The setup's legs: each leg is a condition on one timeframe, and all of them must be ON on the same bar for an entry." },
  "mtf-col-dir": { does: "The trade the setup implies: long = the combo preceded up moves, short = down moves." },
  "mtf-col-hit": { does: "Share of entries whose best move in the trade's direction reached Target % at any point within the horizon.", read: "Path-based: touching the target counts even if price later fell back." },
  "mtf-col-win": { does: "Share of entries whose return at the end of the horizon had the setup's sign (up for long, down for short)." },
  "mtf-col-avg": { does: "Average return per entry at the horizon, in %.", read: "Signed, not flipped for shorts: a good short shows a negative number." },
  "mtf-col-t": { does: "t-statistic of the horizon returns (mean ÷ standard error).", read: "|t| ≥ 2 is roughly significant, but entries overlap, so it overstates the evidence." },
  "mtf-col-n": { does: "Accepted entries (after the cooldown) over the scanned history." },
  "mtf-col-freq": { does: "Entries per year over the scanned history.", read: "Combos below the base timeframe's floor never qualify." },
  "mtf-col-last": { does: "Date (or hour) of the most recent entry." },
  "mtf-col-now": { does: "ON = every leg is true on the latest bar, so the setup is live now.", read: "Sorting puts live setups first." },
  "mtf-open-chart": {
    does: "Open the symbol on Charts with the setup's recent entries marked as vertical signal lines.",
    read: "Pairs open as the A/B ratio pane; hourly entries land as day markers.",
  },

  // ── Custom combo ──────────────────────────────────────────────────────────
  "mtf-custom-base": { does: "Entries and forward returns of the custom combo are evaluated on these bars; higher-timeframe legs are projected onto this axis." },
  "mtf-bookmark": { does: "Load this saved combo: switches to its symbol (and scope), fills the three legs and direction, and evaluates once the data is in." },
  "mtf-bookmark-del": { does: "Delete this bookmark from this browser." },
  "mtf-custom-leg": {
    does: "One condition of your combo, grouped by timeframe; all chosen legs must be ON together for an entry.",
    read: "Hourly legs are offered only on the Hourly base. One is enough; the second and third are optional.",
  },
  "mtf-custom-dir-long": { does: "Evaluate the combo as a long: hits and wins count up moves." },
  "mtf-custom-dir-short": { does: "Evaluate the combo as a short: hits and wins count down moves." },
  "mtf-custom-eval": {
    does: "Run the chosen legs through the same entry / cooldown / forward-return loop as the scan (no thresholds) and show Hit% / Win% / Avg / N per horizon plus a cumulative-return sparkline at the chosen horizon.",
    read: "The sparkline is a simple sum of per-entry returns, no compounding or overlap handling.",
  },
  "mtf-custom-save": { does: "Save the current legs, direction and symbol as a named bookmark (stored in this browser)." },
};

export const MTF_EXPLAINERS: ExplainerCatalog = {
  "mtf-scope": {
    title: "Scan scope",
    intro: "Each symbol is a full engine pass over every condition pair (and seeded triples), so run time grows with the group.",
    rows: [
      { label: "Single", does: "One ticker; also drives the Current setup grid and the combo tester.", reads: "Fastest; full result list." },
      { label: "Universe", does: "Source, class, geo and basket filters; every name.", reads: "Top 300 rows per symbol kept, fewer past 100 symbols." },
      { label: "Ticker list", does: "Hand-picked names.", reads: "Same caps as Universe." },
      { label: "Pair", does: "One A/B ratio; conditions read the ratio.", reads: "Target% defaults to 1.5." },
      { label: "Pair combos", does: "Every pair of a leg set.", reads: "Relative setups across a group." },
    ],
  },
  "mtf-base": {
    title: "Base timeframe",
    intro: "The base sets the bars entries are taken on and returns measured over; higher-timeframe legs are projected down onto it using completed bars only.",
    rows: [
      { label: "Monthly", does: `Monthly bars; horizons ${hz("M")}.`, reads: "Few entries; floors lowered (min N 5, 0.25/yr)." },
      { label: "Daily", does: `Daily bars; horizons ${hz("D")}.`, reads: "Default. Weekly / monthly legs allowed." },
      { label: "Hourly", does: `60m bars; horizons ${hz("H")}.`, reads: "Adds hourly legs; needs 60m data, unadjusted closes." },
    ],
    finding: "Starter bookmarks come from the 2026-07-24 full-universe scan (best setup per REIT by t-stat, N ≥ 30); they describe history, not a tested forward edge.",
    more: "lib/mtfEngine.ts · lib/mtfData.ts",
  },
};

registerHints(MTF_HINTS, MTF_EXPLAINERS, HINT_PAGE);
