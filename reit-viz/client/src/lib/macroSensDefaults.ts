// The Macro Sensitivity page's settings as it opens with them (pages/MacroSensitivity.tsx) and what its "Alert me"
// saves, in one place: the page's state starts here, and a screen made off the page (the connector's
// `research_screen`) builds the same spec. Types only are imported.
import type { MacroSeriesMeta } from "@/lib/macroStatic";
import type { SensFreq } from "@/lib/macroSensitivity";

/** The bars a regression can be read on, shortest first (lib/macroSensitivity FREQ_ORDER holds the same order). */
export const MACRO_SENS_FREQS: SensFreq[] = ["daily", "weekly", "monthly", "quarterly"];
/** A catalog series' own frequency letter as bars. */
export const NATIVE_FREQ: Record<string, SensFreq> = { D: "daily", W: "weekly", M: "monthly", Q: "quarterly" };
/** The rolling β's window and the rising / falling regime's window, in bars, where none is typed. */
export const ROLL_DEFAULT: Record<SensFreq, number> = { daily: 252, weekly: 52, monthly: 36, quarterly: 12 };
export const REGIME_DEFAULT: Record<SensFreq, number> = { daily: 126, weekly: 26, monthly: 6, quarterly: 2 };

/** The page's Lookback menu (lib/macroSensEngine re-exports it). */
export const LOOKBACKS: Array<{ key: string; label: string; years: number | null }> = [
  { key: "1y", label: "1Y", years: 1 },
  { key: "3y", label: "3Y", years: 3 },
  { key: "5y", label: "5Y", years: 5 },
  { key: "10y", label: "10Y", years: 10 },
  { key: "all", label: "All", years: null },
];

export type MacroFactorSource = "macro" | "ticker";
export type MacroMarketCtrl = "none" | "SPY" | "VNQ" | "custom";
/** The market controls the page's menu names; any other symbol is its "custom". */
export const MACRO_MARKET_CTRLS = ["none", "SPY", "VNQ", "custom"] as const;

export const MACRO_SENS_DEFAULTS = {
  factorSource: "macro" as MacroFactorSource,
  macroId: "DGS10",
  factorTicker: "TLT",
  freq: "weekly" as SensFreq,
  lookback: "5y",
  marketCtrl: "SPY" as MacroMarketCtrl,
  customMarket: "RSP",
  lag: 0,
  /** null = the window that goes with the bars (ROLL_DEFAULT, REGIME_DEFAULT). */
  rollWindow: null as number | null,
  regimeWindow: null as number | null,
};

/** The nightly screen's bands: a name is reported when its rolling β stands in the top or bottom tenth of its own history. */
export const MACRO_SENS_HI_PCTILE = 90;
export const MACRO_SENS_LO_PCTILE = 10;

/** What a run reads once the menus are resolved: the bars (never shorter than the factor's own), the two windows
 *  and the market control's symbol. */
export function macroSensEffective(a: {
  factorSource: MacroFactorSource; factorMeta: MacroSeriesMeta | null | undefined; freq: SensFreq;
  rollWindow: number | null; regimeWindow: number | null; marketCtrl: MacroMarketCtrl; customMarket: string;
}) {
  const nativeFreq: SensFreq = a.factorSource === "macro" ? (NATIVE_FREQ[a.factorMeta?.freq ?? "D"] ?? "daily") : "daily";
  const effFreq: SensFreq = MACRO_SENS_FREQS[Math.max(MACRO_SENS_FREQS.indexOf(a.freq), MACRO_SENS_FREQS.indexOf(nativeFreq))];
  const effRoll = a.rollWindow ?? ROLL_DEFAULT[effFreq];
  const effRegime = a.regimeWindow ?? REGIME_DEFAULT[effFreq];
  const marketSym = a.marketCtrl === "none" ? null : a.marketCtrl === "custom" ? a.customMarket.trim().toUpperCase() || null : a.marketCtrl;
  return { nativeFreq, effFreq, effRoll, effRegime, marketSym };
}

/** The factor as a screen names it: the catalog id, or the ticker. */
export const macroSensFactorName = (factorSource: MacroFactorSource, macroId: string, factorTicker: string) =>
  (factorSource === "macro" ? macroId : factorTicker.trim().toUpperCase());

/** The screen's name on a saved alert, after "Macro Sens · ". */
export const macroSensScreenLabel = (factorSource: MacroFactorSource, macroId: string, factorTicker: string, effFreq: string) =>
  `${macroSensFactorName(factorSource, macroId, factorTicker)} · ${effFreq}`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts macroSensitivity reads it). `ySettings`: the series
 *  regressed where it isn't the price (nothing on price). */
export function macroSensScreenSpec(a: {
  targets: string[]; factorSource: MacroFactorSource; macroId: string; factorTicker: string; factorMeta: MacroSeriesMeta | null | undefined;
  effFreq: SensFreq; marketSym: string | null; lag: number; lookback: string; effRoll: number; effRegime: number; ySettings: Record<string, unknown>;
}) {
  return {
    targets: a.targets,
    settings: {
      factorSource: a.factorSource, macroId: a.macroId, factorTicker: a.factorTicker, factorMeta: a.factorMeta ?? null, effFreq: a.effFreq, marketSym: a.marketSym,
      lag: a.lag, lookback: a.lookback, effRoll: a.effRoll, effRegime: a.effRegime, ...a.ySettings,
    },
    factorName: macroSensFactorName(a.factorSource, a.macroId, a.factorTicker), hiPctile: MACRO_SENS_HI_PCTILE, loPctile: MACRO_SENS_LO_PCTILE,
  };
}
/** The line under "Alert me". `yLabel`: the series regressed where it isn't the price. */
export const macroSensScreenSummary = (names: number, factorName: string, marketSym: string | null, yLabel: string | null) =>
  `Every night: re-run this regression on ${names} symbols${yLabel == null ? "" : ` (Y = change in ${yLabel})`} and report names whose rolling β to ${factorName}${marketSym ? ` (controlling for ${marketSym})` : ""} enters the top or bottom 10% of its own history.`;
