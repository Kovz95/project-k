// The Research pages through the connector (docs/mcp-full-app-plan.md, step B2): one set of tools for every page
// of the Research hub, not a tool a page.
//
//   research_pages     the hub's pages, the verbs each has, which of them a tool runs, and a page's settings
//   research_optimize  a page's Optimize run on names given, by the page's own code
//
// A page joins by one entry in OPTIMIZE below: the kind of its run in the screens' worker
// (server/alerts/research.ts), its settings (a strict object whose defaults are the page's own defaults module, the
// one the page's state reads), how they become the page's run settings, and how a row is answered. The run itself
// is never written here: it is the page's code, run in the worker through a try.
import { z } from "zod";
import coverage from "@shared/mcpCoverage.json";
import { MA_CROSS_DEFAULTS, MA_CROSS_PRESETS, MA_TYPES, maCrossTimeframe } from "@/lib/maCrossDefaults";
import { RSI_REGIME_DEFAULTS, RSI_SIGNAL_MODES, rsiRegimeResample } from "@/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS, OSC_FAMILIES, STOCH_SIGNAL_MODES } from "@/lib/oscillatorsDefaults";
import { ROC_DEFAULTS, ROC_SIGNAL_TYPES, rocTimeframe } from "@/lib/rocDefaults";
import { FORWARD_HORIZONS } from "@/lib/forwardReturns";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;
/** What every Optimize run is asked, whatever the page: its defaults are the page's own. */
interface Common { frequency: string; period: string; target_return_pct: number }

/** The date ranges a run can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
export const RESEARCH_PERIODS = MA_CROSS_PRESETS;
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;

const RESEARCH_CAUTION = "the best of many configurations on one name's own past: a score on few signals is an anecdote";

/** One Research page's Optimize run. */
interface OptimizePage {
  /** The page's key in the Research hub (lib/researchRegistry.ts), which shared/mcpCoverage.json lists it under. */
  key: string;
  /** The run in the screens' worker (server/alerts/research.ts RESEARCH). */
  kind: string;
  /** What Optimize sweeps and what its signals are, in a sentence or two. */
  sweeps: string;
  /** The page's own defaults for what every run is asked. */
  defaults: { frequency: string; datePreset: string; targetReturn: number };
  /** The page's own settings: a strict object, each default the page's. */
  settings: z.ZodObject<z.ZodRawShape>;
  /** A line a setting, for research_pages. */
  doc: Record<string, string>;
  /** Whether the run reads a name's classification (the relative basis reads its peers). */
  classified: boolean;
  /** The try's spec without its names: the page's run settings, from its defaults with what was asked. */
  spec(c: Common, s: Row): Row;
  /** What was asked of the page's own settings, as the answer repeats it. */
  asked(s: Row): Row;
  /** One name's row. */
  row(r: Row, side: (x: Row) => Row): Row;
}

const MIN_HOLD = (dflt: number) => z.number().int().min(0).max(250).default(dflt);

/** The pages a tool runs Optimize on. Exported for the tests, which hold it to the coverage list. */
export const OPTIMIZE: OptimizePage[] = [
  {
    key: "macross", kind: "research-ma-cross",
    sweeps: "`signal: crossover` is a fast average (10, 20, 50) crossing a slow one (50, 100, 200); `price_cross` is the price crossing one average (2 to 200 bars). `ma_types` is the page's `all` (every type, about a thousand configurations a name) or one type, e.g. SMA. A cross down is a sell signal, so its target is a fall. `now` is each configuration's signal today.",
    defaults: MA_CROSS_DEFAULTS,
    settings: z.object({
      signal: z.enum(["crossover", "price_cross"]).default("crossover"),
      ma_types: z.enum(["all", ...MA_TYPES]).default(MA_CROSS_DEFAULTS.maScope as "all"),
      min_hold_bars: MIN_HOLD(MA_CROSS_DEFAULTS.minHold),
      basis: z.enum(["absolute", "relative"]).default(MA_CROSS_DEFAULTS.returnBasis),
    }).strict(),
    doc: {
      signal: "crossover (a fast average crossing a slow one) or price_cross (the price crossing one average)",
      ma_types: `all, or one of ${MA_TYPES.join(", ")}`,
      min_hold_bars: "bars a signal must stand before the opposite one counts",
      basis: "absolute, or relative: the median of the name's workbook peers (its sub-sector) taken off each return to a horizon's end; the target and the path stay the name's own",
    },
    classified: true,
    // pages/MACrossoverOptimizer.tsx runOptimizer: the page's state, here its defaults (lib/maCrossDefaults) with what was asked.
    spec: (c, s) => {
      const D = MA_CROSS_DEFAULTS;
      return { settings: {
        mode: "basket", pairTickerA: "", pairTickerB: "", timeframeMode: maCrossTimeframe(c.frequency), frequency: c.frequency,
        returnBasis: s.basis, peerLevel: D.peerLevel, scopeTypes: s.ma_types === "all" ? [...MA_TYPES] : [s.ma_types],
        signalType: s.signal, signalFamily: D.signalFamily, framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma,
        slopeLookback: D.slopeLookback, indicatorSource: D.indicatorSource, indicatorSourcePeriod: D.indicatorSourcePeriod, maType: D.maType, legA: D.legA, legB: D.legB,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct / 100, minHold: s.min_hold_bars,
      } };
    },
    asked: (s) => ({ signal: s.signal, ma_types: s.ma_types, min_hold_bars: s.min_hold_bars, basis: s.basis }),
    row: (r, side) => ({
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), now: c.now ?? null, sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "rsi", kind: "research-rsi-regime",
    sweeps: "RSI periods 7, 14 and 21 against oversold levels 20 to 35 and overbought levels 65 to 80, 48 configurations. `signals: zone` reads the RSI entering each of five zones (oversold, neutral low, neutral, neutral high, overbought); `transition` reads it crossing the oversold or overbought level, into it and out of it. `now` is the RSI and where it stands today, on the name's best configuration. Returns are the price's own.",
    defaults: RSI_REGIME_DEFAULTS,
    settings: z.object({ signals: z.enum(RSI_SIGNAL_MODES).default(RSI_REGIME_DEFAULTS.signalMode as "zone") }).strict(),
    doc: { signals: "zone (the RSI entering each of five zones) or transition (crossing the oversold or overbought level, in and out)" },
    classified: true,
    // pages/RSIRegimeOptimizer.tsx handleRunOptimizer: the page's state, here its defaults (lib/rsiRegimeDefaults) with what was asked.
    spec: (c, s) => {
      const D = RSI_REGIME_DEFAULTS;
      return { settings: {
        runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: c.frequency, resampleMode: rsiRegimeResample(c.frequency),
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct / 100, runSignalMode: s.signals,
      } };
    },
    asked: (s) => ({ signals: s.signals }),
    row: (r, side) => ({
      now: { configuration: r.now?.config ?? null, rsi: four(r.now?.rsi), reading: r.now?.signal ?? null },
      // A side with no signal in the window says nothing: left out, the rest in the page's order.
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
  {
    key: "oscillators", kind: "research-oscillators",
    sweeps: "`family: stoch` is the slow Stochastic: periods 5, 14, 21, %K smoothing 1, 3, 5, %D smoothing 3, 5, oversold 15 to 25, overbought 75 to 85, 162 configurations. `family: ewo` is the Elliott Wave Oscillator: fast 2 to 100 against slow 4 to 200 with six thresholds, about 22,000 a name (four seconds each). `now` is the oscillator today on the name's best configuration.",
    defaults: OSCILLATORS_DEFAULTS,
    settings: z.object({
      family: z.enum(OSC_FAMILIES).default(OSCILLATORS_DEFAULTS.subMode as "stoch"),
      stoch_signals: z.enum(STOCH_SIGNAL_MODES).default(OSCILLATORS_DEFAULTS.stochSignalMode as "cross_out_of_band"),
      close_only: z.boolean().default(false),
      min_hold_bars: MIN_HOLD(OSCILLATORS_DEFAULTS.minHold),
    }).strict(),
    doc: {
      family: "stoch (the slow Stochastic) or ewo (the Elliott Wave Oscillator)",
      stoch_signals: "cross_out_of_band (%K crossing up through oversold is a buy, down through overbought a sell) or k_crosses_d_in_zone (%K crossing %D while both sit in the zone); the Stochastic only",
      close_only: "read the Stochastic on closes alone",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
    },
    classified: false,
    // pages/Oscillators.tsx runOptimizer's `runSettings` (lib/oscillatorsRun OscRunSettings): the page's state, here
    // its defaults (lib/oscillatorsDefaults) with what was asked. No hourly bars and no metric input here.
    spec: (c, s) => {
      const D = OSCILLATORS_DEFAULTS;
      return { family: s.family, settings: {
        frequency: c.frequency, stochSignalMode: s.stoch_signals, closeOnly: s.close_only,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct / 100, minHold: s.min_hold_bars, hourly: false,
      } };
    },
    asked: (s) => ({ family: s.family, ...(s.family === "stoch" ? { stoch_signals: s.stoch_signals, close_only: s.close_only } : {}), min_hold_bars: s.min_hold_bars }),
    row: (r, side) => ({
      // The Stochastic's %K (0 to 100), or the EWO with its size against the name's average price.
      now: { configuration: r.now?.config ?? null, value: four(r.now?.value), ...(r.now?.valuePct != null ? { value_pct_of_price: three(r.now.valuePct) } : {}), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "roc", kind: "research-roc",
    sweeps: "The rate of change over 5 to 200 bars, one signal type a run: `zero_cross` (the ROC crossing 0, 8 configurations), `threshold_cross` (crossing a level of ±2%, ±5% or ±10%: a breakout) and `threshold_reversion` (coming back inside it: a fade), 24 each, `fast_slow_cross` (a fast ROC crossing a slow one) and `slope_curvature` (the ROC's slope and curvature turning, over 3, 5 or 10 bars). A configuration with under three signals in the window is left out. `now` is the rate of change today over the best configuration's period, and its reading.",
    defaults: ROC_DEFAULTS,
    settings: z.object({
      signal: z.enum(ROC_SIGNAL_TYPES).default(ROC_DEFAULTS.signalType as "zero_cross"),
      min_hold_bars: MIN_HOLD(ROC_DEFAULTS.minHold),
      basis: z.enum(["absolute", "relative"]).default(ROC_DEFAULTS.returnBasis),
    }).strict(),
    doc: {
      signal: `one of ${ROC_SIGNAL_TYPES.join(", ")}`,
      min_hold_bars: "bars a signal must stand before the opposite one counts",
      basis: "absolute, or relative: the median of the name's workbook peers (its sub-sector) taken off each return to a horizon's end; the target and the path stay the name's own",
    },
    classified: true,
    // pages/ROCOptimizer.tsx runOptimize's `runSettings` (lib/rocEngine RocOptimizeSettings): the page's state, here
    // its defaults (lib/rocDefaults) with what was asked. No hourly bars, no pair and no metric input here.
    spec: (c, s) => {
      const D = ROC_DEFAULTS;
      return { settings: {
        mode: "basket", pairTickerA: "", pairTickerB: "", hourlyRun: false, timeframeMode: rocTimeframe(c.frequency), frequency: c.frequency,
        returnBasis: s.basis, peerLevel: D.peerLevel, signalType: s.signal,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct / 100, minHold: s.min_hold_bars,
      } };
    },
    asked: (s) => ({ signal: s.signal, min_hold_bars: s.min_hold_bars, basis: s.basis }),
    row: (r, side) => ({
      // The best configuration's reading, and the rate of change over its period (and its slow period), in percent.
      now: { configuration: r.now?.config ?? null, roc_pct: pct(r.now?.roc), ...(r.now?.slowRoc != null ? { slow_roc_pct: pct(r.now.slowRoc) } : {}), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
];

const sig = (v: unknown, n: number) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(n) : null);
const three = (v: unknown) => sig(v, 3), four = (v: unknown) => sig(v, 4);
const pct = (v: unknown, n = 4) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, n) : null);

/** One side of a configuration as a research run answers it (server/alerts/research.ts sideOf: fractions, one a
 *  horizon), in percent: the statistics at the score's best horizon, and with `horizons` all six. A side that says
 *  which way it reads (`direction`) carries it as `reads`. */
const sideOut = (s: Row, horizons: boolean) => {
  const sum = s.summary ?? {}, h = s.bestHorizon as string | null;
  const at = (label: string) => ({ reached_target_pct: pct(sum.hitRate?.[label], 3), average_return_pct: pct(sum.avgReturn?.[label]), median_return_pct: pct(sum.medianReturn?.[label]), went_its_way_pct: pct(sum.winRate?.[label], 3) });
  return {
    side: s.label, ...(s.direction ? { reads: s.direction } : {}), signals: s.signals, score: three(s.score),
    ...(s.signals && h ? { best_horizon: h, ...at(h) } : {}),
    ...(horizons && s.signals ? { horizons: Object.fromEntries(FORWARD_HORIZONS.map(({ label }) => [label, { ...at(label), average_high_pct: pct(sum.avgPeak?.[label]), average_low_pct: pct(sum.avgTrough?.[label]) }])) } : {}),
  };
};

/** A setting's default and choices, read off its schema (research_pages shows them: never a second copy). */
function settingOf(schema: z.ZodTypeAny): { default: unknown; choices?: string[]; type: string } {
  const dflt = schema instanceof z.ZodDefault ? schema._def.defaultValue() : undefined;
  const inner = schema instanceof z.ZodDefault ? schema._def.innerType : schema;
  return inner instanceof z.ZodEnum ? { default: dflt, choices: [...inner.options], type: "choice" }
    : { default: dflt, type: inner instanceof z.ZodBoolean ? "true or false" : inner instanceof z.ZodNumber ? "number" : "text" };
}

type Verb = "optimize" | "evaluate" | "screen";
const VERBS: Verb[] = ["screen", "optimize", "evaluate"];
type Covered = { is: string; tools?: string[]; step?: string };
type HubPage = { label: string } & Partial<Record<Verb, Covered>>;
const HUB = (coverage as unknown as { research: Record<string, HubPage> }).research;
/** A hub page's address: the coverage list's page that names it. */
const HUB_AT = new Map<string, string>();
for (const p of (coverage as unknown as { pages: { at: string[]; does: { research?: string }[] }[] }).pages) for (const d of p.does) if (d.research && !HUB_AT.has(d.research)) HUB_AT.set(d.research, p.at[0]);

/** What a hub page's verb is through the connector, in a word a reader can act on. */
const verbOut = (c: Covered) => (c.is === "tool" ? { run_with: c.tools } : c.is === "part" ? { partly: c.tools, rest: "not built yet" } : { run_with: null, note: "not built yet: the page itself runs it" });

export function researchTools(k: Kit): void {
  const { tool, api, upper, workbook, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(OPTIMIZE.map((p) => [p.key, p]));
  const KEYS = OPTIMIZE.map((p) => p.key) as [string, ...string[]];
  const commonOf = (p: OptimizePage) => ({ frequency: p.defaults.frequency, period: p.defaults.datePreset, target_return_pct: +(p.defaults.targetReturn * 100).toPrecision(6) });

  tool("research_pages", {
    title: "Research pages",
    description: [
      "The Research hub's pages (the optimizers, screeners and evaluators), and what each does through this connector. Without `page`: every page with its address and its verbs (screen = which names meet a condition now, optimize = which configuration was best on a name's own past, evaluate = how one configuration did), each verb with the tool that runs it or a note that it isn't built yet.",
      "With `page`: what that page's Optimize sweeps, and its own settings for research_optimize, each with its default (the page's own) and its choices. Read a page here before running it with settings other than its defaults.",
    ].join(" "),
    inputSchema: { page: z.string().max(40).optional() },
    annotations: { ...READ_ONLY, title: "Research pages" },
  }, (async (a: { page?: string }) => {
    const want = a.page?.trim().toLowerCase();
    if (!want) {
      return {
        pages: Object.entries(HUB).map(([key, p]) => ({
          page: key, name: p.label, at: HUB_AT.get(key) ?? null,
          ...Object.fromEntries(VERBS.filter((v) => p[v]).map((v) => [v, verbOut(p[v]!)])),
        })),
        optimize_runs_on: KEYS, note: "research_pages with `page` lists a page's settings",
      };
    }
    // By its key, or by its name as the hub shows it.
    const key = HUB[want] ? want : Object.entries(HUB).find(([, p]) => p.label.toLowerCase() === want)?.[0];
    if (!key) throw new Error(`no Research page "${a.page}": research_pages without a page lists them`);
    const hub = HUB[key], p = byKey.get(key);
    const head = { page: key, name: hub.label, at: HUB_AT.get(key) ?? null, ...Object.fromEntries(VERBS.filter((v) => hub[v]).map((v) => [v, verbOut(hub[v]!)])) };
    if (!p) return { ...head, note: "no tool runs this page's Optimize yet" };
    return {
      ...head, optimize: {
        run_with: "research_optimize", sweeps: p.sweeps,
        every_run: { ...commonOf(p), frequencies: FREQUENCIES, periods: RESEARCH_PERIODS },
        settings: Object.fromEntries(Object.entries(p.settings.shape).map(([name, schema]) => [name, { ...settingOf(schema as z.ZodTypeAny), what: p.doc[name] }])),
        not_offered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
      },
    };
  }));

  tool("research_optimize", {
    title: "Research: optimize",
    description: [
      `A Research page's Optimize run on names given, by the page's own code: every configuration the page sweeps over each name's own prices, and what followed its signals. \`page\` is one of ${KEYS.join(", ")} (MA Cross, RSI Regime, Oscillators: Stochastic or EWO, ROC); research_pages lists them, and a page's own \`settings\` with their defaults. Anything left out is the page's own default.`,
      "It answers each name's best configurations by the page's 0–100 score, each with its sides (a cross up and a cross down, a zone, a buy and a sell): signals, and at the score's best horizon the share that reached the target at any point, the average and median return to its end and the share that went the side's way (`horizons: true`: all six, with the average high and low on the way). Returns are in percent. `reads` is the way a side is read: `sell` means its target is a fall. `now` is where the name stands today.",
      "Up to 40 names a call (`tickers`, or a saved `list`); more go through start_job. The best of many configurations is picked after the fact. If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(KEYS), tickers: z.array(z.string()).max(400).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(RESEARCH_PERIODS).optional(), target_return_pct: z.number().min(0.1).max(200).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      top: z.number().int().min(1).max(20).default(3), horizons: z.boolean().default(false), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Research: optimize" },
  }, (async (a: {
    page: string; tickers?: string[]; list?: string; frequency?: string; period?: string; target_return_pct?: number;
    settings?: Record<string, string | number | boolean>; top: number; horizons: boolean; fresh: boolean;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Optimize run for "${a.page}": one of ${KEYS.join(", ")}`);
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const D = commonOf(p);
    const c: Common = { frequency: a.frequency ?? D.frequency, period: a.period ?? D.period, target_return_pct: a.target_return_pct ?? D.target_return_pct };
    const names = k.tickersOf(a.list ? (await k.basket(api, a.list)).tickers : a.tickers!, 40, ctx);
    const book = new Map((await workbook(api)).map((n) => [upper(n.ticker), n]));
    // The page's run list: a workbook name with its classification where the run reads it, any other by its symbol.
    const metas: Meta[] = names.map((t) => (p.classified ? (book.get(t) as Meta | undefined) ?? { ticker: t, name: t } : { ticker: t, name: book.get(t)?.name ?? t }));
    const t = await tryRun(p.kind, { ...p.spec(c, s), list: metas, datePreset: c.period, top: a.top }, a.fresh, ctx);
    const asked = { page: p.key, names: names.length, ...c, ...p.asked(s) };
    if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_optimize again with the same arguments to read it (or start_job, which waits)" };
    const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
    const done = rows.filter((r) => !r.none);
    const side = (x: Row) => sideOut(x, a.horizons);
    return {
      asked, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => ({ ticker: r.ticker, bars: r.bars, from: r.from, to: r.to, configurations_swept: r.swept, ...p.row(r, side) })),
      ...(rows.some((r) => r.none) ? { too_little_history: rows.filter((r) => r.none).map((r) => r.ticker) } : {}),
      // Asked for the relative basis, but the name has no peer group in the workbook: its returns are its own.
      ...(done.some((r) => r.peers === false) ? { no_peer_group: done.filter((r) => r.peers === false).map((r) => r.ticker) } : {}),
      caution: RESEARCH_CAUTION,
    };
  }));
}
