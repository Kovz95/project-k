// B3: a Research page's Evaluate through the connector. One configuration's record on each name given, signal by
// signal: the page's own Evaluate handler, moved out of its component into a module the page calls too, run in the
// screens' worker (server/alerts/research.ts, kinds `research-…-evaluate`) through a try, so nothing is saved.
//
// One tool for every page: a page joins with one entry in EVALUATE. Its configuration is the one its Screen takes
// (server/mcp/researchScreen.ts SCREENS: the same settings, the same name), so "screen this", "evaluate this" and
// "save this" speak of one thing. What an Evaluate adds is how each signal is traded: the side, the target and the
// wait after a signal, each the page's own unless given.
import { z } from "zod";
import { MA_CROSS_PRESETS } from "@/lib/maCrossDefaults";
import { RSI_EVAL_DEFAULTS, RSI_REGIME_DEFAULTS } from "@/lib/rsiRegimeDefaults";
import { tryKit, type Kit } from "./siteTools";
import { SCREENS, type ScreenPage } from "./researchScreen";

type Row = Record<string, any>;
type Ctx = NonNullable<Parameters<Kit["tickersOf"]>[2]>;
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
const PERIODS = MA_CROSS_PRESETS;
const SIDES = ["long", "short"] as const;

/** What every Evaluate is asked beside its configuration. */
export interface EvaluateAsk { frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }

export interface EvaluatePage {
  /** The page's key in the Research hub (lib/researchRegistry). */
  key: string;
  /** The research run in the screens' worker. */
  kind: string;
  what: string;
  /** What the page's Evaluate tab opens on: the bars, the date range, the side, the target (percent) and the wait. */
  defaults: { frequency: string; datePreset: string; side: "long" | "short"; targetPct: number; minHold: number };
  /** The page's own state for the run, from what was asked. */
  settings(c: EvaluateAsk, s: Row): Row;
  notOffered: string;
}

/** The configuration a page's Evaluate reads is its Screen's: one entry there, read here. */
const screenOf = (key: string): ScreenPage => {
  const p = SCREENS.find((x) => x.key === key);
  if (!p) throw new Error(`no Screen entry for ${key}`);
  return p;
};

export const EVALUATE: EvaluatePage[] = [
  {
    key: "rsi", kind: "research-rsi-evaluate",
    what: "RSI Regime's Evaluate: every time one signal of one RSI configuration fired on a name, and what the price did after each.",
    defaults: { frequency: RSI_REGIME_DEFAULTS.frequency, datePreset: RSI_REGIME_DEFAULTS.datePreset, side: RSI_EVAL_DEFAULTS.side, targetPct: RSI_REGIME_DEFAULTS.targetReturn * 100, minHold: RSI_EVAL_DEFAULTS.minHold },
    // pages/RSIRegimeOptimizer.tsx handleEvaluate (lib/rsiRegimeEvaluate rsiEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, evalSignalMode: s.signal, evalRsiPeriod: s.rsi_period, evalOsLevel: s.oversold, evalObLevel: s.overbought, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: "pairs, a combined basket, a metric as the input series, the projected frequencies (W/D, M/D) and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
];
export const EVALUATE_KEYS = EVALUATE.map((p) => p.key) as [string, ...string[]];

/** What a page's entry says of itself, for research_pages. */
export const evaluateEveryRun = (p: EvaluatePage) => ({
  frequency: p.defaults.frequency, frequencies: screenOf(p.key).frequencies ?? FREQUENCIES, period: p.defaults.datePreset, periods: PERIODS,
  side: p.defaults.side, target_return_pct: p.defaults.targetPct, min_hold_bars: p.defaults.minHold,
});
export const evaluateSettings = (p: EvaluatePage) => screenOf(p.key);

const sig = (v: unknown, n: number) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(n) : null);
const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, 4) : null);

export function researchEvaluateTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(EVALUATE.map((p) => [p.key, p]));

  tool("research_evaluate", {
    title: "Research: evaluate",
    description: [
      "One configuration of a Research page on the names given, signal by signal: the page's own Evaluate, run by the page's code. For each name: how many times the signal fired, and at each horizon (1W to 1Y) the share that reached the target, the share that ended the right way, the average and median return, its t-statistic and the average worst move against it; then the signals themselves, newest first, each with its date, entry price and return at every horizon.",
      "`page` and `settings` name the configuration, the same one research_screen takes (research_pages lists each page's settings; anything left out is the page's own default). `side` is the way each signal is traded (long unless given), `target_return_pct` the move that counts as a hit, `min_hold_bars` the bars a new signal waits after the last.",
      "Returns are the price's own move in percent, so a short wins on a negative one. research_optimize says which configuration was best; this is one configuration's whole record, and one picked for its record flatters itself.",
      "Up to 20 names a call (`tickers`, or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(EVALUATE_KEYS), tickers: z.array(z.string()).max(200).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(24)])).optional(),
      side: z.enum(SIDES).optional(), target_return_pct: z.number().min(0.1).max(200).optional(), min_hold_bars: z.number().int().min(0).max(252).optional(),
      signals: z.number().int().min(0).max(500).default(20), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Research: evaluate" },
  }, (async (a: {
    page: string; tickers?: string[]; list?: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean | string[]>;
    side?: "long" | "short"; target_return_pct?: number; min_hold_bars?: number; signals: number; fresh: boolean;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Evaluate run for "${a.page}": one of ${EVALUATE_KEYS.join(", ")}`);
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    // The configuration is the page's Screen's: its settings, its refusals, its name.
    const sc = screenOf(p.key);
    const parsed = sc.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(sc.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = sc.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    const offered: readonly string[] = sc.frequencies ?? FREQUENCIES;
    if (a.frequency && !offered.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${offered.join(" and ")}`);
    const D = p.defaults;
    const c: EvaluateAsk = { frequency: a.frequency ?? D.frequency, period: a.period ?? D.datePreset, side: a.side ?? D.side, targetPct: a.target_return_pct ?? D.targetPct, minHold: a.min_hold_bars ?? D.minHold };
    const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 20, ctx);
    const book = new Map((await k.workbook(k.api)).map((n) => [k.upper(n.ticker), n]));
    const metas = names.map((t) => ({ ticker: t, name: book.get(t)?.name ?? t }));
    const t = await tryRun(p.kind, { list: metas, datePreset: c.period, settings: p.settings(c, s) }, a.fresh, ctx);
    const asked = { page: p.key, names: names.length, frequency: c.frequency, period: c.period, side: c.side, target_return_pct: c.targetPct, min_hold_bars: c.minHold, ...sc.asked(s) };
    const configuration = sc.label(s, { frequency: c.frequency, period: c.period, firingFilter: "recent", firingBars: 0 }, names.length);
    if (t.status === "running") return { asked, configuration, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_evaluate again with the same arguments to read it (or start_job, which waits)" };
    const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
    const done = rows.filter((r) => !r.none);
    return {
      asked, configuration, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => {
        const record = (r.record as Row[]) ?? [];
        return {
          ticker: r.ticker, bars: r.bars, from: r.from, to: r.to, signals: r.signals, first_signal: r.first, last_signal: r.last,
          // Each horizon over the signals old enough to have reached it.
          horizons: (r.horizons as Row[]).map((h) => ({ horizon: h.horizon, signals: h.count, hit_rate_pct: pct(h.hitRate), win_rate_pct: pct(h.winRate), avg_return_pct: sig(h.avgReturn, 4), median_return_pct: sig(h.medianReturn, 4),
            std_pct: sig(h.stdReturn, 4), t_stat: sig(h.tStat, 3), avg_worst_against_pct: sig(h.avgTrough, 4) })),
          // The page's running total: each signal's 3M return, signed by the side, added up.
          total_3m_pct: sig(r.total, 4), total_over_signals: r.totalOver,
          ...(a.signals > 0 ? {
            record: record.slice(-a.signals).reverse().map((x) => ({ n: x.n, date: x.date, entry: x.entry, return_pct: Object.fromEntries(Object.entries(x.returns as Row).map(([h, v]) => [h, sig(v, 4)])),
              hit: Object.entries(x.hit as Row).filter(([, v]) => v).map(([h]) => h) })),
            ...(record.length > a.signals ? { record_shown: a.signals } : {}),
          } : {}),
        };
      }),
      ...(rows.some((r) => r.none) ? { too_little_history: rows.filter((r) => r.none).map((r) => r.ticker) } : {}),
      caution: "One configuration's past on each name: a handful of signals proves little, and a configuration picked for its record flatters itself.",
    };
  }));
}
