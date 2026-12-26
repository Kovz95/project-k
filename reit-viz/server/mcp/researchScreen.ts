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
