// The nightly screens of the pages outside Research (docs/mcp-full-app-plan.md, A3's last kinds, and B4's MTF Setups
// and wall scan): what each page's "Alert me" saves, through the connector.
//
//   page_screen        a page's screen on settings given, run once by the page's code: what it finds now (a read)
//   save_page_screen   the same screen saved to run every night, as the page's "Alert me" saves it (a write)
//
// A screen joins with one entry in PAGE_SCREENS: its nightly kind (server/alerts/adapters.ts), its page, its settings
// as a strict object whose defaults are the page's, and how its spec is built. The spec is always the page's own: its
// "Alert me" builder, moved out of the component as it stood, called by the page and here. Where the page's scope
// reads its data (which names it holds a row for), the spec is built in the screens' worker by the page's own code
// (server/alerts/pageScreenSpecs.ts, `research-screen-<kind>`); either way the connector then tries it on the nightly
// kind once, as run_screen does, and a save posts what the page's "Alert me" posts (components/AlertMeButton).
import { z } from "zod";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";
import { settingOf } from "./settingDoc";
import { FUNDAMENTAL_PRINTS_NAME, fundamentalPrintsScreen } from "@/lib/fundamentalPrintScreen";

type Row = Record<string, any>;
type TryRun = ReturnType<typeof tryKit>["tryRun"];

/** What a screen's spec is built from: the call's names (none where the screen takes none, or where none were given
 *  and its page's whole scope is meant), and the try, for a spec the page's own code builds in the worker. */
interface Build { k: Kit; ctx: Ctx; names: string[]; tryRun: TryRun; fresh: boolean }
/** What the page's "Alert me" would save, as server/alerts/pageScreenSpecs.ts ScreenBuilt answers it. */
interface Built {
  spec: Row; summary?: string; name: string; config: Row | null; asked: Row;
  /** How many names the screen runs on, and those asked for that the page holds no row for. */
  names?: number; left_out?: string[];
  /** The address its Inbox cards open, where it isn't the page's own (a wall's). */
  route?: string;
}

export interface PageScreen {
  /** page_screen's `screen`. */
  screen: string;
  /** The nightly kind that runs it. */
  kind: string;
  /** The page, as the site's menu names it, and its address. */
  page: string; at: string;
  /** What a hit is, in a sentence (page_runs lists it). */
  does: string;
  /** How to read it and its settings (page_runs with the screen). */
  about: string;
  /** Names: given (`required`), given or the page's whole scope (`optional`), or none: what it runs on instead. */
  names: "required" | "optional" | { none: string };
  /** The kind of its saved screens' reopen state (lib/alerts), as the page's "Alert me" passes it: null, none. */
  presetKey: string | null;
  /** How a saved one reopens its page, said with the save. */
  reopens: string;
  settings: z.ZodObject<z.ZodRawShape>;
  build(s: Row, x: Build): Promise<Built | { running: Row }>;
}
/** An entry, its builder typed by its own settings. */
function screen<S extends z.ZodRawShape>(t: Omit<PageScreen, "settings" | "build"> & { settings: S; build(s: z.infer<z.ZodObject<S>>, x: Build): Promise<Built | { running: Row }> }): PageScreen {
  return { ...t, settings: z.object(t.settings).strict(), build: t.build as PageScreen["build"] };
}

/** A spec the page's own code builds in the worker (server/alerts/pageScreenSpecs.ts): what was asked, as that run
 *  reads it, and the names. A screen the page would refuse to save is refused here in the page's words. */
const onPage = (kind: string, specOf: (s: Row) => Row) => async (s: Row, x: Build): Promise<Built | { running: Row }> => {
  const t = await x.tryRun(`research-screen-${kind}`, { ...specOf(s), tickers: x.names }, x.fresh, x.ctx);
  if (t.status === "running") return { running: t };
  const d = t.data as Row;
  if (d?.refused) throw new Error(`the page wouldn't save this screen: ${d.refused}`);
  return d as Built;
};

export const PAGE_SCREENS: PageScreen[] = [
  // ── Fundamentals' tear sheet (Data Management): its "Alert me" has no choices. ──
  screen({
    screen: "fundamental_prints", kind: "fundamentals-print", page: "Data Management › Fundamentals", at: "/data",
    does: "a company whose new quarter or fiscal year printed, with the headline numbers and their YoY",
    about: "The tear sheet's \"Alert me\": every company with uploaded fundamentals, new uploads included, a hit the night a new quarter or fiscal year prints (the last 7 days on a try). It has no settings.",
    names: { none: "it reads every company with uploaded fundamentals" }, presetKey: null,
    reopens: "its Inbox cards open Data Management as it stands: the tear sheet's own saved screen carries no state either",
    settings: {},
    async build(_s, { k }) {
      const periods = k.need(await k.api.get("/api/fundamentals/periods"), "the fundamentals' periods");
      const covered = Object.keys(periods?.tickers ?? {}).length;
      const { spec, summary } = fundamentalPrintsScreen(covered);
      return { spec, summary, name: FUNDAMENTAL_PRINTS_NAME, config: null, asked: {}, names: covered };
    },
  }),
  // ── Ranking (/ranking), its Table. ──
  screen({
    screen: "ranking", kind: "ranking", page: "Ranking", at: "/ranking",
    does: "a name entering the top or bottom of a composite of metrics",
    about: [
      "The Table's \"Alert me\": every night the composite of the metrics (each name's cross-sectional z over the whole workbook, weighted and signed, as on the page) is read again,",
      "and a name entering the top or bottom N of the names ranked is a hit (N is a third of them, at most 10). A try answers today's top and bottom.",
      "Rank by a template from the page's menu or one saved on it, or by metrics; metrics, weights and signs given replace the template's (run_page's ranking takes the same).",
      "The names are tickers or a saved list, of which the page ranks those with a value; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:ranking",
    reopens: "its Inbox cards open Ranking with these metrics, their average, weights and signs, on the page's own scope (its typed names add to the scope, they don't narrow it)",
    settings: {
      template: z.string().min(1).max(120).optional().describe("a template's name: one of the page's or a saved one"),
      metrics: z.array(z.string().min(1).max(120)).min(1).max(40).optional().describe("the metrics ranked, by the page's names"),
      weights: z.record(z.number().min(0)).optional().describe("a metric's weight (1 when not given)"),
      lower_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose lower values rank better"),
      higher_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose higher values rank better (the default)"),
      avg_days: z.number().int().min(0).max(5000).default(0).describe("average each value over this many days (0: the day's own); the page's menu has 5, 10, 20, 60, 120 and 250, and any other as Custom"),
    },
    build: async (s, x) => {
      if (!s.template && !s.metrics?.length) throw new Error("ranking's settings: give a template or metrics");
      return onPage("ranking", () => ({ template: s.template, metrics: s.metrics, weights: s.weights, lowerIsBetter: s.lower_is_better, higherIsBetter: s.higher_is_better, avgDays: s.avg_days }))(s, x);
    },
  }),
];

export const PAGE_SCREEN_IDS = PAGE_SCREENS.map((p) => p.screen) as [string, ...string[]];

/** A screen as page_runs lists it, and with its settings. */
export const screenListed = (p: PageScreen) => ({ screen: p.screen, page: p.page, at: p.at, finds: p.does });
export const screenShown = (p: PageScreen) => ({
  ...screenListed(p), kind: p.kind, about: p.about,
  names: p.names === "required" ? "tickers or a saved list" : p.names === "optional" ? "tickers or a saved list; none = the page's whole scope" : `none: ${p.names.none}`,
  settings: Object.fromEntries(Object.entries(p.settings.shape).map(([n, s]) => [n, settingOf(s as z.ZodTypeAny)])),
  try_with: "page_screen", save_with: "save_page_screen", reopens: p.reopens,
});

/** The screens by page, for the tools' descriptions. */
const screensByPage = () => PAGE_SCREENS.map((p) => `${p.page.split(" › ")[0]} (${p.screen})`).join(", ");

interface ScreenCall { screen: string; tickers?: string[]; list?: string; settings?: Record<string, unknown> }

const NAMES_IN = { tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional() };

/** What the try and the save share: one reading of a call, and the answer's head. */
function screenKit(k: Kit) {
  const { tryRun } = tryKit(k);
  const byId = new Map(PAGE_SCREENS.map((p) => [p.screen, p]));

  /** What a call asks for: the screen, its settings read strictly, and its names. */
  const readCall = async (a: ScreenCall, ctx: Ctx) => {
    const p = byId.get(a.screen);
    if (!p) throw new Error(`no screen "${a.screen}": one of ${PAGE_SCREEN_IDS.join(", ")}`);
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${p.screen}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ") || "none"} (page_runs screen: "${p.screen}")`);
    }
    let names: string[] = [], list: string | undefined;
    if (typeof p.names === "object") {
      if (a.tickers?.length || a.list) throw new Error(`${p.screen} takes no names: ${p.names.none}`);
    } else if (a.tickers?.length && a.list) throw new Error("give tickers or a saved list, one of the two");
    else if (a.tickers?.length || a.list) {
      const b = a.list ? await k.basket(k.api, a.list) : null;
      list = b?.name;
      names = k.tickersOf(b ? b.tickers : a.tickers!, 1500, ctx);
    } else if (p.names === "required") throw new Error(`${p.screen} runs on names: give tickers or a saved list`);
    return { p, s: parsed.data as Row, names, list };
  };
  const running = (t: Row, what: string) => ({ running: true, seconds_so_far: Math.round(t.ms / 1000), note: `${what}, and it carries on: call again with the same arguments to read it (or start_job, which waits)` });
  const headOf = (p: PageScreen, b: Built, list?: string) => ({
    screen: p.screen, page: p.page, name: b.name, asked: b.asked, ...(list ? { list } : {}), ...(b.names != null ? { names: b.names } : {}),
    ...(b.left_out?.length ? { left_out: b.left_out, left_out_why: "the page holds no row for them on these settings" } : {}), ...(b.summary ? { what_it_does: b.summary } : {}),
  });

  return { tryRun, readCall, running, headOf };
}

export function pageScreenTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun, readCall, running, headOf } = screenKit(k);

  tool("page_screen", {
    title: "A page's nightly screen, tried",
    description: [
      "What a page's nightly screen finds now, on settings given: the screen its own \"Alert me\" saves, built by the page's own code and run once as the nightly run runs it. Nothing is saved, recorded or posted.",
      `The screens, by page: ${screensByPage()}. page_runs (\`screen\`) gives each one's settings and the page's defaults; save_page_screen saves one to run every night.`,
      "A hit is what the nightly run would post as new if it were the first night; each row says what was found. If this answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      screen: z.enum(PAGE_SCREEN_IDS), ...NAMES_IN, settings: z.record(z.string(), z.unknown()).optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), find: z.string().max(40).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "A page's nightly screen, tried" },
  }, (async (a: ScreenCall & { fresh: boolean; side?: "long" | "short"; find?: string; limit: number }, ctx: Ctx) => {
    const { p, s, names, list } = await readCall(a, ctx);
    const b = await p.build(s, { k, ctx, names, tryRun, fresh: a.fresh });
    if ("running" in b) return { screen: p.screen, ...running(b.running, "the page is still building the screen") };
    const t = await tryRun(p.kind, b.spec, a.fresh, ctx);
    const head = headOf(p, b, list);
    if (t.status === "running") return { ...head, ...running(t, "still running") };
    const all = (t.hits ?? []) as Row[];
    const q = a.find?.trim().toUpperCase();
    const kept = all.filter((h) => (!a.side || h.direction === (a.side === "long" ? 1 : -1)) && (!q || String(h.subject ?? "").toUpperCase().includes(q)));
    return {
      ...head, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      hits: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ subject: h.subject, label: h.label, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { date: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: no nightly screen was made, and the Inbox is as it was",
    };
  }));

}

/** The same screen saved to run every night: registered only for a connection allowed to make changes (tools.ts). */
export function pageScreenSaveTool(k: Kit): void {
  const { tool } = k;
  const { tryRun, readCall, running, headOf } = screenKit(k);
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();

  tool("save_page_screen", {
    title: "Save a page's nightly screen",
    description: [
      "Save a page's screen to run every night, as its own \"Alert me\" saves it: the site then runs it after the close and posts what it newly finds to the Inbox, never to Discord.",
      "It takes what page_screen takes (`screen`, `settings`, and `tickers` or a saved `list` where the screen takes names, as they are today) and runs the screen once first: nothing is saved unless it runs. Read it with page_screen before saving it.",
      "By default it posts only what is new (its first run only notes what it finds already); `every_run` posts every hit every night. `name` is its name on Nightly Screens (the page's own unless given).",
      "It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted (delete_nightly_scan); the answer says what its Inbox cards reopen.",
    ].join(" "),
    inputSchema: {
      screen: z.enum(PAGE_SCREEN_IDS), ...NAMES_IN, settings: z.record(z.string(), z.unknown()).optional(),
      name: z.string().min(1).max(120).optional(), every_run: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Save a page's nightly screen" },
  }, (async (a: ScreenCall & { name?: string; every_run: boolean }, ctx: Ctx) => {
    const { p, s, names, list } = await readCall(a, ctx);
    const b = await p.build(s, { k, ctx, names, tryRun, fresh: false });
    if ("running" in b) return { screen: p.screen, saved: false, ...running(b.running, "the page is still building the screen, and nothing is saved until it has run") };
    const head = headOf(p, b, list);
    const name = (a.name?.trim() || b.name).slice(0, 120);
    const existing: Row[] = k.need(await k.api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === p.kind && same(x.name, name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly screen of this page has this name: give another `name`, or delete that one first" };
    // The page offers "Alert me" only on what it shows: a screen that can't run is never saved.
    const t = await tryRun(p.kind, b.spec, false, ctx);
    if (t.status === "running") return { ...head, saved: false, ...running(t, "the screen is still on its first run, and nothing is saved until it has run") };
    // What the page's "Alert me" posts (components/AlertMeButton): the nightly kind, the page to reopen, its reopen
    // state's kind and the state, the spec the nightly run repeats, and whether it posts what is new or every hit.
    const made = k.need(await k.api.post("/api/alerts", {
      name, screenId: p.kind, route: b.route ?? p.at, presetKey: p.presetKey, config: b.config, spec: b.spec, mode: a.every_run ? "every" : "new",
    }), "saving the nightly screen")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved screen");
    return {
      saved: true, id: made.id, ...head, name: made.name, finds_now: ((t.hits ?? []) as Row[]).length,
      runs: a.every_run ? "every night after the close, posting every hit" : "every night after the close; the first run only notes what it finds already, then it posts what is new",
      reopens: p.reopens,
    };
  }), true);
}
