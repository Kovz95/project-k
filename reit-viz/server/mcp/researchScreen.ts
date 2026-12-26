// A Research page's Screen through the connector (docs/mcp-full-app-plan.md, step B4): which names fire one
// configuration now.
//
//   research_screen   a page, the names, and one configuration of that page: the names firing it
//
// On the page this is "Screen this config": a run on one configuration that keeps the names whose signal fired on
// the latest bar or within a few bars. The nightly screens already run every page's screen (server/alerts/adapters.ts),
// from the spec the page's "Alert me" saves. So a page joins by one entry in SCREENS below: its nightly kind, the
// configuration's settings (a strict object whose defaults are the page's own), and the spec, built by the page's
// own spec builder (a pure module the page's "Alert me" calls too) from the page's defaults and what was asked.
// The run is a try (server/alerts/tryRun.ts): nothing is saved, recorded or posted.
import { z } from "zod";
import { MA_CROSS_PRESETS } from "@/lib/maCrossDefaults";
import { createDateRangeFromPreset } from "@/lib/forwardReturns";
import { defaultInputSelection } from "@/lib/optimizerInputDefaults";
import { RSI_CATEGORIES, RSI_REGIME_DEFAULTS, RSI_SCREEN_DEFAULTS, rsiRegimeResample, rsiScreenOf, rsiScreenSpec } from "@/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS, OSC_FAMILIES, OSC_SCREEN_DEFAULTS, STOCH_SIGNAL_MODES, ewoCfgLabel, oscScreenSpec, stochCfgLabel, type OscScreen } from "@/lib/oscillatorsDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_KIND_LABELS, SLOW_STOCH_SCREEN_DEFAULTS, SLOW_STOCH_SIGNAL_KINDS, slowStochFreqKey, slowStochScreenOf, slowStochScreenSpec } from "@/lib/slowStochDefaults";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;

const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
/** The date ranges a screen can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
const PERIODS = MA_CROSS_PRESETS;

/** What every screen is asked beside the configuration: the bars, the range the indicator is read over, and how
 *  recent a signal has to be. `today` is the page's "Firing today" (the latest bar), `recent` its "Fired recently". */
export interface ScreenAsk { frequency: string; period: string; firingFilter: "today" | "recent"; firingBars: number }

export interface ScreenPage {
  /** The page's key in the Research hub, which shared/mcpCoverage.json lists it under. */
  key: string;
  /** The nightly screen that runs it (server/alerts/adapters.ts ADAPTERS). */
  kind: string;
  /** What one configuration is and when a name counts as firing it. */
  what: string;
  /** The page's own defaults for what every screen is asked. */
  defaults: { frequency: string; datePreset: string; firingBars: number };
  frequencies?: readonly string[];
  /** The configuration: a strict object, each default the page's. */
  settings: z.ZodObject<z.ZodRawShape>;
  /** A line for every setting. */
  doc: Record<string, string>;
  /** The run list carries each name's classification (the page's run reads it). */
  classified: boolean;
  /** The settings that have to make sense together: a reason, or nothing. */
  refuse?(s: Row): string | undefined;
  /** The configuration's name, as the page names it. */
  label(s: Row): string;
  /** What the page's "Alert me" saves for this screen: the nightly kind's spec. */
  spec(c: ScreenAsk, s: Row, tickers: Meta[]): Row;
  /** The configuration as the answer repeats it. */
  asked(s: Row): Row;
  /** What the page does that a screen here doesn't. */
  notOffered: string;
}

/** The Oscillators page's screen of what was asked, named as its sweep names the configuration. */
const oscScreenOfSettings = (s: Row): OscScreen => (s.family === "ewo"
  ? { family: "ewo", fast: s.ewo_fast, slow: s.ewo_slow, thr: s.ewo_threshold_pct, label: ewoCfgLabel(s.ewo_fast, s.ewo_slow, s.ewo_threshold_pct) }
  : { family: "stoch", kLen: s.k_period, sk: s.smooth_k, sd: s.smooth_d, os: s.oversold, ob: s.overbought, label: stochCfgLabel(s.close_only, s.k_period, s.smooth_k, s.smooth_d, s.oversold, s.overbought) });

/** The Slow Stochastic page's screen of what was asked. */
const slowStochScreenOfSettings = (s: Row) => slowStochScreenOf(s.signal, { kLength: s.k_length, smoothK: s.smooth_k, smoothD: s.smooth_d, obThreshold: s.overbought, osThreshold: s.oversold });

/** The pages a tool runs Screen on. Exported for the tests and for research_pages. */
export const SCREENS: ScreenPage[] = [
  {
    key: "rsi", kind: "rsi-regime-signal",
    what: "One RSI configuration (a period, an oversold and an overbought level) and one `signal`: a zone the RSI enters (oversold, neutral_low, neutral, neutral_high, overbought: neutral is within five points of the two levels' midpoint) or a crossing of a level (enter_oversold, exit_oversold, enter_overbought, exit_overbought). A name fires when that signal's last occurrence is recent enough. The overbought zone and both overbought crossings are read as sells, the rest as buys.",
    defaults: { frequency: RSI_REGIME_DEFAULTS.frequency, datePreset: RSI_REGIME_DEFAULTS.datePreset, firingBars: RSI_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      rsi_period: z.number().int().min(2).max(100).default(RSI_SCREEN_DEFAULTS.period),
      oversold: z.number().int().min(1).max(49).default(RSI_SCREEN_DEFAULTS.os),
      overbought: z.number().int().min(51).max(99).default(RSI_SCREEN_DEFAULTS.ob),
      signal: z.enum(Object.keys(RSI_CATEGORIES) as [string, ...string[]]).default(RSI_SCREEN_DEFAULTS.category),
    }).strict(),
    doc: {
      rsi_period: "the RSI's period in bars (the page's sweep reads 7, 14 and 21)",
      oversold: "the oversold level (the sweep reads 20 to 35)",
      overbought: "the overbought level (the sweep reads 65 to 80)",
      signal: `which signal of the configuration: ${Object.entries(RSI_CATEGORIES).map(([k, v]) => `${k} (${v.direction})`).join(", ")}`,
    },
    classified: true,
    label: (s) => rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal).label,
    // pages/RSIRegimeOptimizer.tsx "Alert me" getSpec (lib/rsiRegimeDefaults rsiScreenSpec): the page's state, here
    // its defaults with what was asked. The names run one by one, as a list picked on the page does.
    spec: (c, s, tickers) => {
      const D = RSI_REGIME_DEFAULTS;
      return rsiScreenSpec({
        tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          runMode: "basket", pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: defaultInputSelection,
          frequency: c.frequency, resampleMode: rsiRegimeResample(c.frequency), returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn,
        },
        screen: rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal), firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({ rsi_period: s.rsi_period, oversold: s.oversold, overbought: s.overbought, signal: s.signal }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
  {
    key: "oscillators", kind: "oscillators-signal",
    what: "One configuration of the slow Stochastic (`family: stoch`: a period, the %K and %D smoothings, an oversold and an overbought level) or of the Elliott Wave Oscillator (`family: ewo`: a fast and a slow length and a threshold in percent). The Stochastic's signal is `stoch_signals`: %K crossing up out of oversold (a buy) or down out of overbought (a sell), or %K crossing %D while both sit in the zone. A name fires when the configuration's last signal, either side, is recent enough; `side` keeps one.",
    defaults: { frequency: OSCILLATORS_DEFAULTS.frequency, datePreset: OSCILLATORS_DEFAULTS.datePreset, firingBars: OSC_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      family: z.enum(OSC_FAMILIES).default(OSCILLATORS_DEFAULTS.subMode as "stoch"),
      k_period: z.number().int().min(2).max(200).default(OSC_SCREEN_DEFAULTS.stochK),
      smooth_k: z.number().int().min(1).max(50).default(OSC_SCREEN_DEFAULTS.stochSmoothK),
      smooth_d: z.number().int().min(1).max(50).default(OSC_SCREEN_DEFAULTS.stochSmoothD),
      oversold: z.number().min(1).max(49).default(OSC_SCREEN_DEFAULTS.stochOS),
      overbought: z.number().min(51).max(99).default(OSC_SCREEN_DEFAULTS.stochOB),
      stoch_signals: z.enum(STOCH_SIGNAL_MODES).default(OSCILLATORS_DEFAULTS.stochSignalMode as "cross_out_of_band"),
      close_only: z.boolean().default(false),
      ewo_fast: z.number().int().min(1).max(200).default(OSC_SCREEN_DEFAULTS.ewoFast),
      ewo_slow: z.number().int().min(2).max(400).default(OSC_SCREEN_DEFAULTS.ewoSlow),
      ewo_threshold_pct: z.number().min(0).max(20).default(OSC_SCREEN_DEFAULTS.ewoThreshPct),
    }).strict(),
    doc: {
      family: "stoch (the slow Stochastic) or ewo (the Elliott Wave Oscillator)",
      k_period: "the Stochastic's period in bars (the sweep reads 5, 14 and 21)",
      smooth_k: "the %K smoothing (the sweep reads 1, 3 and 5)",
      smooth_d: "the %D smoothing (the sweep reads 3 and 5)",
      oversold: "the Stochastic's oversold level (the sweep reads 15 to 25)",
      overbought: "the Stochastic's overbought level (the sweep reads 75 to 85)",
      stoch_signals: "cross_out_of_band (%K crossing up through oversold is a buy, down through overbought a sell) or k_crosses_d_in_zone (%K crossing %D while both sit in the zone); the Stochastic only",
      close_only: "read the Stochastic on closes alone",
      ewo_fast: "the EWO's fast length (the sweep reads 2 to 100)",
      ewo_slow: "the EWO's slow length, over the fast one (the sweep reads 4 to 200)",
      ewo_threshold_pct: "the EWO's threshold, in percent of price (the sweep reads 0 to 2)",
    },
    classified: false,
    refuse: (s) => (s.family === "ewo" && s.ewo_fast >= s.ewo_slow ? "ewo_fast has to be under ewo_slow" : undefined),
    label: (s) => oscScreenOfSettings(s).label,
    // pages/Oscillators.tsx "Alert me" getSpec (lib/oscillatorsDefaults oscScreenSpec): the page's state, here its
    // defaults with what was asked.
    spec: (c, s, tickers) => oscScreenSpec({
      tickerList: tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false }, dateRange: createDateRangeFromPreset(c.period),
      pairTickerA: "", pairTickerB: "", frequency: c.frequency, stochSignalMode: s.stoch_signals, screen: oscScreenOfSettings(s),
      firingFilter: c.firingFilter, firingBars: c.firingBars, closeOnly: s.family === "stoch" && s.close_only,
    }),
    asked: (s) => (s.family === "ewo"
      ? { family: "ewo", ewo_fast: s.ewo_fast, ewo_slow: s.ewo_slow, ewo_threshold_pct: s.ewo_threshold_pct }
      : { family: "stoch", k_period: s.k_period, smooth_k: s.smooth_k, smooth_d: s.smooth_d, oversold: s.oversold, overbought: s.overbought, stoch_signals: s.stoch_signals, ...(s.close_only ? { close_only: true } : {}) }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
  {
    key: "slowstoch", kind: "slow-stoch-signal",
    what: `One Slow Stochastic configuration (a %K length, the %K and %D smoothings, an overbought and an oversold level) and one \`signal\`: ${SLOW_STOCH_SIGNAL_KINDS.map((k) => `${k} (${SLOW_STOCH_KIND_LABELS[k]})`).join(", ")}. A K-D cross reads no levels, and a K threshold cross no %D smoothing. A name fires when the configuration's last signal, either side, is recent enough; \`side\` keeps one.`,
    defaults: { frequency: SLOW_STOCH_DEFAULTS.frequency, datePreset: SLOW_STOCH_DEFAULTS.datePreset, firingBars: SLOW_STOCH_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      signal: z.enum(SLOW_STOCH_SIGNAL_KINDS).default(SLOW_STOCH_SCREEN_DEFAULTS.signalKind as "kd_cross_in_zone"),
      k_length: z.number().int().min(2).max(200).default(SLOW_STOCH_SCREEN_DEFAULTS.kLength),
      smooth_k: z.number().int().min(1).max(50).default(SLOW_STOCH_SCREEN_DEFAULTS.smoothK),
      smooth_d: z.number().int().min(1).max(50).default(SLOW_STOCH_SCREEN_DEFAULTS.smoothD),
      overbought: z.number().min(51).max(99).default(SLOW_STOCH_SCREEN_DEFAULTS.obThreshold),
      oversold: z.number().min(1).max(49).default(SLOW_STOCH_SCREEN_DEFAULTS.osThreshold),
      close_only: z.boolean().default(SLOW_STOCH_DEFAULTS.closeOnly),
      min_hold_bars: z.number().int().min(0).max(250).default(SLOW_STOCH_DEFAULTS.minHold),
    }).strict(),
    doc: {
      signal: "kd_cross (%K crossing %D), k_threshold (%K crossing the overbought or oversold level) or kd_cross_in_zone (%K crossing %D inside a zone)",
      k_length: "the %K length in bars",
      smooth_k: "the %K smoothing",
      smooth_d: "the %D smoothing (a K threshold cross reads none)",
      overbought: "the overbought level (a K-D cross reads none)",
      oversold: "the oversold level (a K-D cross reads none)",
      close_only: "read the Stochastic on closes alone",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
    },
    classified: false,
    label: (s) => slowStochScreenOfSettings(s).label,
    // pages/SlowStochOptimizer.tsx "Alert me" getSpec (lib/slowStochDefaults slowStochScreenSpec): the page's state,
    // here its defaults with what was asked. The input is the price itself (no variant).
    spec: (c, s, tickers) => {
      const D = SLOW_STOCH_DEFAULTS;
      return slowStochScreenSpec({
        tickerList: tickers, basketObj: null, range: { datePreset: c.period, rollingEnd: false },
        state: { mode: "basket", frequency: c.frequency, freqKey: slowStochFreqKey(c.frequency), dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
        variant: null, closeOnly: s.close_only, screen: slowStochScreenOfSettings(s),
        sweep: { targetReturn: D.targetReturn, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: s.min_hold_bars },
        firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({ signal: s.signal, k_length: s.k_length, smooth_k: s.smooth_k, smooth_d: s.smooth_d, overbought: s.overbought, oversold: s.oversold, ...(s.close_only ? { close_only: true } : {}), min_hold_bars: s.min_hold_bars }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
];

export const SCREEN_KEYS = SCREENS.map((p) => p.key) as [string, ...string[]];

/** What a page's entry says of itself, for research_pages. */
export const screenEveryRun = (p: ScreenPage) => ({
  frequency: p.defaults.frequency, period: p.defaults.datePreset, fired: "recent", within_bars: p.defaults.firingBars,
  frequencies: p.frequencies ?? FREQUENCIES, periods: PERIODS, fired_choices: ["recent", "latest_bar"],
});

export function researchScreenTool(k: Kit): void {
  const { tool, upper, workbook, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(SCREENS.map((p) => [p.key, p]));

  tool("research_screen", {
    title: "Research: screen",
    description: [
      "Which of the names given are firing one configuration of a Research page now: the page's own Screen (\"Screen this config\"), run by the page's code as its nightly screen runs it. Nothing is saved, recorded or posted.",
      "`page` and `settings` name the configuration; research_pages lists each page's settings, and anything left out is the page's own default. research_optimize says which configuration was best on a name's past; this says who is firing one today.",
      "`fired: recent` (the default) keeps the names whose signal fired within `within_bars` bars (the page's own count unless given); `latest_bar` only those firing on the newest bar. The answer lists the names that fired, each with its side, the bar it fired on and how long ago; a name that isn't listed did not fire or has too little history.",
      "Up to 300 names a call (`tickers`, or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(SCREEN_KEYS), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      fired: z.enum(["recent", "latest_bar"]).default("recent"), within_bars: z.number().int().min(0).max(252).optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "Research: screen" },
  }, (async (a: {
    page: string; tickers?: string[]; list?: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean>;
    fired: "recent" | "latest_bar"; within_bars?: number; fresh: boolean; side?: "long" | "short"; limit: number;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Screen run for "${a.page}": one of ${SCREEN_KEYS.join(", ")}`);
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = p.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    if (a.frequency && p.frequencies && !p.frequencies.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${p.frequencies.join(" and ")}`);
    // "Within N bars" belongs to `recent`: with latest_bar it would be taken and quietly dropped.
    if (a.fired === "latest_bar" && a.within_bars != null) throw new Error("within_bars goes with fired: recent; latest_bar is the newest bar alone");
    const c: ScreenAsk = {
      frequency: a.frequency ?? p.defaults.frequency, period: a.period ?? p.defaults.datePreset,
      firingFilter: a.fired === "latest_bar" ? "today" : "recent", firingBars: a.within_bars ?? p.defaults.firingBars,
    };
    const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 300, ctx);
    const book = new Map((await workbook(k.api)).map((n) => [upper(n.ticker), n]));
    // The page's run list: a workbook name with its classification where the run reads it, any other by its symbol.
    const metas: Meta[] = names.map((t) => (p.classified ? (book.get(t) as Meta | undefined) ?? { ticker: t, name: t } : { ticker: t, name: book.get(t)?.name ?? t }));
    const t = await tryRun(p.kind, p.spec(c, s, metas), a.fresh, ctx);
    const asked = {
      page: p.key, names: names.length, frequency: c.frequency, period: c.period, ...p.asked(s),
      fired: a.fired, ...(a.fired === "recent" ? { within_bars: c.firingBars } : {}),
    };
    const head = { asked, configuration: p.label(s) };
    if (t.status === "running") return { ...head, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_screen again with the same arguments to read it (or start_job, which waits)" };
    const all = (t.hits ?? []) as Row[];
    const kept = all.filter((h) => !a.side || h.direction === (a.side === "long" ? 1 : -1));
    return {
      ...head, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      firing: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ ticker: h.subject, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { fired_on: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: no nightly screen was made, and the Inbox is as it was",
    };
  }));
}
