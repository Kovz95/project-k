// Pair-statistics glossary (docs/plain-english-headers-plan.md P1.7). One header +
// hover text per pair stat so Pairs, Screener › Pairs / Cointegration, Pair Book,
// Pair Ratios and Liquidity Capacity say the same thing for the same number.
//
// A "z" header always says WHAT was z-scored:
//   price ratio        (A ÷ B − mean) ÷ σ
//   log ratio          (ln(A ÷ B) − mean) ÷ σ
//   β-hedged spread    ln A − β·ln B, β from a rolling regression, then z-scored
//   regression residual  residual of ln A on ln B (with intercept) ÷ its σ
// Windows are passed pre-formatted ("60d", "3M", "63d") so each surface can say
// days or bars correctly for its frequency.
import type { ColHelp } from "./types";
import { G, GH } from "./glossary";

export type ZBasis = "ratio" | "logRatio" | "hedgedSpread" | "olsResid";

const ZB_LABEL: Record<ZBasis, string> = {
  ratio: "price ratio",
  logRatio: "log ratio",
  hedgedSpread: "β-hedged spread",
  olsResid: "regression residual",
};

const w = (win?: string) => (win ? `, ${win}` : "");

/** Header builders. */
export const PS = {
  /** "z (log ratio, 60d)" */
  z: (basis: ZBasis, win?: string) => `z (${ZB_LABEL[basis]}${w(win)})`,
  /** "Stretch |z| (log ratio)": size of the z regardless of side. */
  absZ: (basis: ZBasis) => `Stretch |z| (${ZB_LABEL[basis]})`,
  ratioNow: "Ratio now",
  logRatioNow: "Log ratio now",
  avgRatio: (win?: string) => `Avg ratio${win ? ` (${win})` : ""}`,
  ratioSd: (win?: string) => `Ratio std dev${win ? ` (${win})` : ""}`,
  ratioRange: "Ratio range",
  ratioPctile: "Ratio %ile (all history)",
  halfLife: (unit: "days" | "bars" = "days") => (unit === "days" ? G.halfLifeDays : G.halfLifeBars),
  adf: "ADF stat",
  cointP: "Cointegration p",
  recentCointP: "Recent cointegration p",
  hedgeRatio: "Hedge ratio (β)",
  /** "Return corr (60d)" */
  corr: (win?: string) => `Return corr${win ? ` (${win})` : ""}`,
  /** "Return beta (60d)" */
  beta: (win?: string) => `Return beta${win ? ` (${win})` : ""}`,
  /** "Fit R² (60d)" */
  r2: (win?: string) => `Fit R²${win ? ` (${win})` : ""}`,
  hedgedSpread: "β-hedged spread (log)",
  overlap: (unit: "days" | "bars" = "days") => `Overlapping ${unit}`,
} as const;

/** Hover text. */
export const PSH = {
  z: (basis: ZBasis, win?: string): ColHelp => {
    const over = win ? ` over the last ${win}` : "";
    switch (basis) {
      case "ratio":
        return { does: `How far today's price ratio A ÷ B is from its average${over}, in standard deviations: (ratio − mean) ÷ std dev.`, read: "Above 0 = A rich vs B, below 0 = A cheap. |z| ≥ 2 is a big stretch." };
      case "logRatio":
        return { does: `How far today's log ratio ln(A ÷ B) is from its average${over}, in standard deviations.`, read: "Above 0 = A rich vs B, below 0 = A cheap. |z| ≥ 2 is a big stretch.", note: "Uses a 1:1 hedge (no beta)." };
      case "hedgedSpread":
        return { does: `z of the beta-hedged spread ln A − β·ln B: β comes from a rolling regression of ln A on ln B, and the spread is z-scored${over}.`, read: "Above 0 = A rich vs B after hedging for beta. Short z window = a fast, noisy signal." };
      case "olsResid":
        return { does: `z of the regression residual: ln A regressed on ln B (with intercept)${over}; today's residual ÷ the residuals' std dev.`, read: "Above 0 = A above where B says it should be (rich). Best when the pair is cointegrated." };
    }
  },
  absZ: (basis: ZBasis): ColHelp => ({ does: `Size of the ${ZB_LABEL[basis]} z regardless of side (|z|).`, read: "Bigger = more stretched from the mean, either way." }),
  ratioNow: (): ColHelp => ({ does: "Latest A ÷ B." }),
  logRatioNow: (): ColHelp => ({ does: "Latest ln(A ÷ B). 0 = A and B at the same level; +0.10 ≈ A 10% above B." }),
  avgRatio: (win?: string): ColHelp => ({ does: `Mean of the price ratio A ÷ B${win ? ` over ${win}` : " over the history"}.` }),
  ratioSd: (win?: string): ColHelp => ({ does: `Standard deviation of the price ratio A ÷ B${win ? ` over ${win}` : " over the history"}.`, read: "These are the plain ratio's stats, so they won't reproduce a log-ratio z exactly." }),
  ratioRange: (): ColHelp => ({ does: "Lowest – highest A ÷ B over the loaded history." }),
  ratioPctile: (): ColHelp => ({ does: "Share of all past days whose ratio was at or below today's (0–100).", read: "Near 100 = A at its richest vs B on record; near 0 = cheapest." }),
  halfLife: (unit: "days" | "bars" = "days", extra?: string): ColHelp => {
    const base = GH.halfLife(unit);
    return extra ? { ...base, note: extra } : base;
  },
  adf: (): ColHelp => ({ does: "Augmented Dickey–Fuller t-stat on the spread: tests whether it keeps returning to its mean.", read: "More negative = stronger mean reversion. Below about −3.4 is the 5% bar (MacKinnon)." }),
  cointP: (scope = "the full history"): ColHelp => ({ does: `Engle–Granger cointegration p-value over ${scope}: the chance a non-mean-reverting pair would look this mean-reverting.`, read: "≤ 0.05 = the spread looks stationary (good for reversion trades). Lower is better." }),
  hedgeRatio: (): ColHelp => ({ does: "β from regressing ln A on ln B: how much B to hold against each unit of A so the spread is market-neutral.", read: "1 = equal-weighted legs." }),
  corr: (win?: string): ColHelp => ({ does: `Pearson correlation of the two legs' daily returns${win ? ` over the last ${win}` : ""}.`, read: "Near 1 = the legs move together, so the pair hedges well. Below 0.3 is a weak hedge." }),
  beta: (win?: string): ColHelp => ({ does: `Beta of A's daily returns on B's${win ? ` over the last ${win}` : ""}.`, read: "1 = A moves one-for-one with B." }),
  r2: (win?: string): ColHelp => ({ does: `How much of A's daily-return moves B explains${win ? ` over the last ${win}` : ""} (0–1).`, read: "Higher = a tighter, more hedgeable pair." }),
  hedgedSpread: (): ColHelp => ({ does: "Today's residual of ln A on ln B from a full-history regression: ln A − (α + β·ln B).", read: "Above 0 = A above its fitted level vs B. Log units: 0.05 ≈ 5%." }),
  overlap: (unit: "days" | "bars" = "days"): ColHelp => ({ does: `Number of ${unit} on which both legs have data — the sample behind every stat in the row.`, read: "Small samples are noisy." }),
} as const;
