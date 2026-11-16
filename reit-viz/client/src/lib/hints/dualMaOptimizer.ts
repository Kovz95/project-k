// Dual MA Optimizer control hints (docs/control-hints-plan.md, T4 optimizer family).
// Keyed by data-testid; shared text from ./optimizerCommon. This page is a TRADE
// backtest (lib/dualMaSweep.ts runBacktest / calcStats), not a forward-return profile:
// Hit% here is the share of closed trades that made money, Sharpe is annual return ÷
// annualised trade volatility, Max DD is on the equity curve.
import { SLOPE_METHODS, GRID_CONFIGS, countGridCombos } from "@/lib/dualMaSweep";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import { MA_TYPE_ROWS } from "./maCrossover";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["dual-ma-optimizer"],
  name: "Dual MA Optimizer",
  prefix: ["dualma", "plot-on-charts", "screen-config-row", "eval-firing"],
  files: ["client/src/pages/DualMAOptimizer.tsx"],
};

const STRATEGY =
  "Strategy: bias = price above the bias MA while that MA's slope is up (+1) or below it while the slope is down (−1, shorts only when allowed); entry when the bias is set and price crosses the trigger MA in the bias direction; exit when price crosses back through the trigger MA or the bias is lost. One position at a time, closed at the last bar if still open.";

const combos = (k: string) => countGridCombos(GRID_CONFIGS[k]);

/** Header titles for the sortable results table (headers carry no testid). */
export const DUALMA_COL: Record<string, Hint> = {
  ticker: { does: "The name. One row per name shows its best parameter set (ranked by Sharpe); click the row to expand the top-K." },
  bestParams: { does: "Bias MA type + length / trigger MA type + length · slope method (lookback[, min %]) · long-only when shorts were off.", read: STRATEGY },
  nTrades: { does: "Closed trades the parameter set produced over the date range (an open position is closed at the last bar). Sort to find busy vs sparse setups." },
  hitRate: { does: "Win rate: share of closed trades with a positive return (trade-level, not the forward-return Hit target on the other optimizers)." },
  meanRet: { does: "Mean return per closed trade (entry to exit, sign-adjusted for shorts)." },
  sharpe: {
    does: "Annualised return ÷ annualised volatility, where volatility = std of trade returns × √(trades per year). The default ranking inside each name.",
    read: "≥ 1 green, 0.5–1 light green, 0–0.5 yellow, negative red.",
  },
  profitFactor: { does: "Sum of winning trade returns ÷ |sum of losing trade returns|. ∞ = no losing trade." },
  maxDD: { does: "Worst peak-to-trough drawdown of the compounded equity curve (equity is flat while out of the market)." },
  totalReturn: { does: "Compounded return of all trades over the date range (equity end ÷ start − 1)." },
  vsBH: { does: "Total return minus buy-and-hold over the same bars: positive = the strategy beat simply owning the name." },
  actions: { does: "Plot = draw the bias and trigger MAs on Charts; Screen = run this parameter set over the scope and list names by their latest entry." },
};

export const DUALMA_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "dualma-view-optimize": {
    does: "Switch to the grid search: backtest every bias / trigger / slope combination of the chosen Grid Size on each name and rank the names by their best Sharpe.",
  },
  "dualma-view-evaluate": {
    does: "Switch to the single-config backtest: one bias MA, one trigger MA and one slope rule on one name, with the equity curve and the trade list.",
  },

  // ── Optimize ──────────────────────────────────────────────────────────────
  "dualma-grid-size-quick": {
    does: `Quick grid (${combos("quick")} combos): EMA bias 20 / 50 / 100 / 200 × WMA trigger 10 / 20 / 50 × slope Lookback Diff 5 / 10.`,
  },
  "dualma-grid-size-standard": {
    does: `Standard grid (${combos("standard")} combos): EMA / SMA / HMA bias at 7 lengths × WMA / EMA / HMA trigger at 5 lengths × Lookback Diff and OLS slope × lookbacks 3 / 5 / 10 / 20.`,
    note: "Open the '?' for the exact lists.",
  },
  "dualma-grid-size-deep": {
    does: `Deep grid (${combos("deep")} combos): 7 bias types × 9 lengths × 5 trigger types × 7 lengths × all three slope methods × 5 lookbacks (× 4 min-slope levels for Diff + Magnitude).`,
    note: "Minutes per name; run on one ticker or a small basket.",
  },
  "dualma-mode-single": { does: "Backtest the grid on one ticker's own series (input series chosen beside it)." },
  "dualma-mode-universe": C.MODE_UNIVERSE,
  "dualma-mode-pair": { does: "Backtest the grid on the ratio A/B of two tickers — trades are in the ratio, so returns are relative-value moves." },
  "dualma-mode-pairCombo": C.MODE_PAIRCOMBO,
  "dualma-mode-basket": C.MODE_BASKET,
  "dualma-basket-mode-stocks": { does: "One grid search per basket constituent, each ranked as its own row." },
  "dualma-basket-mode-combined": C.BASKET_MODE_COMBINED,
  "dualma-cancel": C.CANCEL,
  "dualma-run": {
    does: "Backtest every parameter set of the grid on every name in scope and keep each name's top-K by Sharpe; the table shows the best per name with trades, hit %, mean return, Sharpe, PF, max drawdown, total return and the edge over buy-and-hold.",
    read: STRATEGY,
    note: "Annualisation uses 252 / 52 / 12 bars per year for daily / weekly / monthly runs.",
  },
  "dualma-export-csv": {
    does: "Download the table as CSV: one row per name with its best parameter set and the trade statistics shown.",
  },
  // These four testids are shared with the other optimizers (one global registry), so they
  // register the shared text; the page passes the DUALMA_* variants below inline.
  "plot-on-charts-row": C.PLOT_ROW,
  "screen-config-row": C.SCREEN_ROW,

  // ── Evaluate ──────────────────────────────────────────────────────────────
  "dualma-eval-ticker": { does: "The name to backtest the single configuration on (defaults to the Optimize tab's ticker)." },
  "dualma-bias-ma-type": {
    does: "Moving-average type of the slow 'bias' line: price above it with an upward slope allows longs, below it with a downward slope allows shorts.",
    read: "Open the '?' to compare the 12 types.",
  },
  "dualma-bias-len": { does: "Length of the bias MA in bars of the run frequency (2–500, default 50)." },
  "dualma-trigger-ma-type": { does: "Moving-average type of the fast 'trigger' line: price crossing it in the bias direction enters, crossing back exits." },
  "dualma-trigger-len": { does: "Length of the trigger MA in bars (2–500, default 20); shorter = earlier entries and more whipsaws." },
  "dualma-slope-method": {
    does: "How the bias MA's slope sign is judged: " + Object.entries(SLOPE_METHODS).map(([k, v]) => `${v} (${k})`).join(", ") + ". Open the '?' for the formulas.",
  },
  "dualma-slope-lb": { does: "Slope lookback L in bars (1–100, default 5): Lookback Diff compares MA[i] with MA[i − L]; OLS fits a line through the last L + 1 MA values." },
  "dualma-slope-min-pct": {
    does: "Diff + Magnitude only: the per-bar slope must be at least this fraction of price (0.001 = 0.1 % per bar) to count; smaller slopes mean no bias and no trade.",
  },
  "dualma-allow-short": {
    does: "Allow short trades when the bias is down (price below the bias MA with a falling slope). Off = long-only; the strategy sits flat in downtrends.",
  },
  "dualma-evaluate": {
    does: "Backtest this one configuration on the selected name over the date range: trade list, equity curve and the statistics (hit %, mean return, Sharpe, PF, max drawdown, total vs buy-and-hold, time in market).",
    read: STRATEGY,
  },
  "plot-on-charts-eval": C.PLOT_EVAL,
  "dualma-screen-cancel": { does: "Stop the screen after the name in flight; names already screened stay in the table." },
  "dualma-screen-rerun": { does: "Screen the same parameter set again on the current scope (e.g. after the scope or frequency changed)." },
  "eval-firing-filter": C.FIRING_FILTER,
  "eval-firing-bars": C.FIRING_N,
  "plot-on-charts-screen": C.PLOT_SCREEN,
};

// Page-specific text for the shared-testid buttons (passed as `hint=` inline).
export const DUALMA_PLOT_ROW: Hint = {
  does: "Open Charts in the research view on this name with the row's bias and trigger moving averages drawn, so the crosses can be eyeballed.",
  note: "Disabled for combined baskets (no chartable series).",
};
export const DUALMA_SCREEN_ROW: Hint = {
  does: "Run this exact parameter set across the run's scope and list every name with its latest entry (side, date, bars ago), current position and trade stats, with a firing filter and an Alert-me button.",
  note: "Needs a single-ticker scope (Universe, Basket stock by stock or Single).",
};
export const DUALMA_PLOT_EVAL: Hint = {
  does: "Open Charts on the evaluated name with the bias and trigger MAs drawn and every entry from the last backtest as a marker.",
  note: "Disabled until Evaluate has run with the current inputs; any input change makes the result stale until you re-run.",
};
export const DUALMA_PLOT_SCREEN: Hint = {
  does: "Open Charts on this screened name with the screened bias and trigger MAs drawn and its latest entry as a marker.",
};

export const DUALMA_EXPLAINERS: ExplainerCatalog = {
  "dualma-grid-size": {
    title: "Grid sizes",
    intro: "Every combination is backtested per name; the top-K by Sharpe is kept. Counts: " + ["quick", "standard", "deep"].map((k) => `${k} ${combos(k)}`).join(", ") + ".",
    rows: (["quick", "standard", "deep"] as const).map((k) => {
      const g = GRID_CONFIGS[k];
      return {
        label: k[0].toUpperCase() + k.slice(1),
        does: `Bias ${g.biasMATypes.join("/")} × ${g.biasLens.join(", ")}; trigger ${g.triggerMATypes.join("/")} × ${g.triggerLens.join(", ")}; slope ${g.slopeMethods.map((m) => SLOPE_METHODS[m]).join(" / ")} × L ${g.slopeLookbacks.join(", ")}${g.slopeMethods.includes("diff_pct") ? `; min slope ${g.slopeMinPcts.map((p) => `${(p * 100).toFixed(2)} %`).join(", ")}` : ""}.`,
        reads: k === "quick" ? "Seconds; sanity pass." : k === "standard" ? "The default." : "Minutes per name.",
      };
    }),
    finding: "More combinations find a better in-sample Sharpe almost by construction; compare the trade count and the vs B&H column before trusting a deep-grid winner.",
    more: "lib/dualMaSweep.ts",
  },
  "dualma-slope-method": {
    title: "Slope methods for the bias MA",
    intro: "The bias needs price on the right side of the bias MA AND the MA sloping that way. The method decides how the slope sign is read.",
    rows: [
      { label: SLOPE_METHODS.diff, does: "Sign of (MA[i] − MA[i − L]) / L.", reads: "Simplest; flips on any net move over L bars." },
      { label: SLOPE_METHODS.ols, does: "Sign of the least-squares slope through the last L + 1 MA values.", reads: "Smoother read; ignores a single-bar wobble." },
      { label: SLOPE_METHODS.diff_pct, does: "Lookback Diff, but the slope must be at least Min Slope % of price per bar, otherwise no bias (flat).", reads: "Filters out drifting, near-flat averages." },
    ],
    finding: "Only Diff + Magnitude uses Min Slope %; the other two ignore it.",
  },
  "dualma-bias-ma-type": {
    title: "The 12 moving-average types",
    intro: "Bias and trigger MAs share lib/maEngine with Charts and the MA Cross optimizer.",
    rows: MA_TYPE_ROWS,
    finding: "A fast bias type (HMA, DEMA) flips the bias more often; a slow trigger type delays both entry and exit.",
  },
};

registerHints(DUALMA_HINTS, DUALMA_EXPLAINERS, HINT_PAGE);
