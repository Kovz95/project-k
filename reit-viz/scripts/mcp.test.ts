// Tests for the MCP connector (server/mcp, docs/mcp-connector.md): the signed notes, where a client may be sent
// back to, the whole sign-in over HTTP (register, the consent page behind the site login, code, tokens, rotation,
// revoking), and every tool through a real MCP client against a stand-in for the site's API mounted behind the
// same login (so the tools' calls carry the internal token, as on the server).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/mcp.test.ts
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { TryRuns, TRY_KEPT_MS, tryKey, type TryOutcome } from "../server/alerts/tryRun";
import { RESEARCH } from "../server/alerts/research";
import { SAVED_CHART_DEFAULTS } from "../client/src/lib/savedChartDefaults";
import { REGIME_PRESETS, normalizeSpec } from "../shared/macroRegimes";
import { summarizeSeasonalPaths } from "../shared/seasonalScan";
import { SEASONAL_SETTINGS_DEFAULTS } from "../client/src/lib/seasonalSettings";
import crypto from "node:crypto";
import fs from "node:fs";
import { MA_CROSS_DEFAULTS, MA_INDICATOR_SOURCES, MA_SIGNAL_FAMILIES, MA_SIGNAL_TYPES, MA_TRIPLE_PERIODS, MA_TYPES } from "../client/src/lib/maCrossDefaults";
import { RSI_REGIME_DEFAULTS } from "../client/src/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS } from "../client/src/lib/oscillatorsDefaults";
import { JUDGE_PRESETS } from "../client/src/lib/pairRankPresets";
import { NEW_PIPE, pipeJudgeSpec, withAddedStep, withStepInd, withUse } from "../client/src/lib/pairRankJudgeBuild";
import { SCREENER_TEMPLATES, screenerPresetBody, stockScreenCondition, stockScreenIndicator, stockScreenTemplateConditions } from "../client/src/lib/stockScreenerDefaults";
import { STARTER_JUDGES } from "../client/src/lib/pairRankPipe";
import { PAGE_TOOLS, runsByPage } from "../server/mcp/pageTools";
import { ROC_DEFAULTS, ROC_SIGNAL_TYPES } from "../client/src/lib/rocDefaults";
import { SLOW_STOCH_DEFAULTS } from "../client/src/lib/slowStochDefaults";
import { TVA_DEFAULTS } from "../client/src/lib/tvaDefaults";
import { DUAL_MA_DEFAULT_CFG } from "../client/src/lib/dualMaDefaults";
import { HARSI_DEFAULTS } from "../client/src/lib/harsiDefaults";
import { ZSCORE_DEFAULTS } from "../client/src/lib/zscoreDefaults";
import { MOMENTUM_DEFAULTS } from "../client/src/lib/momentumDefaults";
import { COMBO_DEFAULTS } from "../client/src/lib/comboDefaults";
import { MA_SLOPE_DEFAULTS, MA_SLOPE_DET_DEFAULTS } from "../client/src/lib/maSlopeDefaults";
import { PATTERN_DEFS, PATTERN_SCREEN_CONFIG } from "../client/src/lib/patternScreenDefaults";
import { RANGE_DEFAULTS, rangeOpeningIndicators } from "../client/src/lib/rangeDefaults";
import { DEFAULT_SR_CONFIG as LEVELS_SR_CONFIG } from "../client/src/lib/levelsDefaults";
import { ATTR_PRESETS } from "../client/src/lib/attributionScreenDefaults";
import { EVALUATE } from "../server/mcp/researchEvaluate";
import { DEFAULT_SWEEP_SETTINGS as UNIVERSAL_SETTINGS } from "../client/src/lib/universalSweepDefaults";
import { PAIR_OPT_DEFAULTS } from "../client/src/lib/pairOptDefaults";
import { ATL_DEFAULTS } from "../client/src/lib/autoTrendlineDefaults";
import { PCA_DEFAULTS, pcaMinObsEff } from "../client/src/lib/pcaDefaults";
import { SCREENS, scopePreset } from "../server/mcp/researchScreen";
import { subjectAsked, subjectCount, subjectTakers, type Subject } from "../server/mcp/researchSubject";
import { RSI_SCREEN_DEFAULTS, rsiScreenOf } from "../client/src/lib/rsiRegimeDefaults";
import { OPTIMIZE } from "../server/mcp/researchTools";
import { FORWARD_HORIZONS } from "../client/src/lib/forwardReturns";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hashPassword, installAuth, SESSION_COOKIE } from "../server/auth";
import { engineLine, installMcp, MCP_OPEN_PATHS, publicOrigin } from "../server/mcp";
import { ACCESS_S, CLAUDE_REDIRECTS, GrantStore, ROTATION_GRACE_S, redirectAllowed, sign, unsign } from "../server/mcp/oauth";
import { alertConditions, ALERT_TF_ORDER, apiGetRefusal, CHART_SAYS_PARTS, cheaperWhen, defaultMetrics, MAX_CHARS, operandReadings, ownHistory, toPeriod, type Bars } from "../server/mcp/tools";
import { BOOK_PREF, BREADTH_MAS, changeBook, DAILY_JUDGINGS, DAILY_WITHIN, DIRECTION_CHARTS, directionLabel, isListCopy, marketDay, newListBody, NIGHTLY_SCAN, NO_SCAN_FILTERS, readsValuation } from "../server/mcp/siteTools";
import { DIR_PARTS } from "../client/src/lib/absDirection";
import { DIR_TFS } from "../client/src/lib/directionRank";
import { defaultStockDatabaseFilters } from "../client/src/stock-alerts/app/database/stock/_components/types";
import { TIME_ZONE_KEY } from "../shared/timeZonePref";
import { toWire } from "../shared/stockAlertsWire";
import { computePeerDelta } from "../client/src/lib/computePeerDelta";
import { isInverseValuation, nullRvRow, rvVerdictRow } from "../shared/rvVerdict";
import { reportedExDates } from "../shared/reportedExDates";
import { EVENT_WINDOWS, EVENT_WINDOWS_POST, eventHasPreWindows, fillEventStats, isMacroEvent } from "../client/src/lib/eventWindowStats";
import { planeBacktest, type PlaneBacktestData } from "../client/src/lib/planeBacktest";
import { alertTimeframe, runSavedScan, scanAlertConditions, scanReadsValuation, withoutUnchecked } from "../client/src/stock-alerts/viz/scan-alerts";
import { addPair, newList } from "../client/src/stock-alerts/viz/lists/lists-model";
import { engineFile, engineOnNode } from "../server/engine";

/** The stand-in path panel's ten finished years: each a straight line with one of these slopes (% a day). */
const SLOPES = [0.5, 0.3, -0.2, 0.4, 0.6, -0.1, 0.2, 0.5, 0.3, 0.1];

// ─── Pure parts ──────────────────────────────────────────────────────────────

test("signed notes: kind, expiry, tampering, another key", () => {
  const key = crypto.randomBytes(32);
  const t = sign(key, "access", { g: "g1", x: 1000 });
  assert.deepEqual(unsign(key, "access", t, 999), { k: "access", g: "g1", x: 1000 });
  assert.equal(unsign(key, "access", t, 1000), null, "expired at x");
  assert.equal(unsign(key, "refresh", t, 999), null, "an access token is no refresh token");
  assert.equal(unsign(crypto.randomBytes(32), "access", t, 999), null, "another key");
  const [p, m] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ k: "access", g: "g2", x: 9e9 })).toString("base64url");
  assert.equal(unsign(key, "access", `${forged}.${m}`, 999), null, "payload swapped");
  assert.equal(unsign(key, "access", `${p}.${m}x`, 999), null);
  assert.equal(unsign(key, "access", undefined, 999), null);
  assert.equal(unsign(key, "access", "x".repeat(9000), 999), null);
});

test("a client is sent back only to Claude's callbacks, a loopback address, or one named in MCP_REDIRECT_URIS", () => {
  for (const u of CLAUDE_REDIRECTS) assert.ok(redirectAllowed(u), u);
  assert.ok(redirectAllowed("http://localhost:6274/oauth/callback"), "the MCP Inspector");
  assert.ok(redirectAllowed("http://127.0.0.1:3118/callback"), "Claude Code");
  for (const u of [
    "https://claude.ai.evil.example/api/mcp/auth_callback", "https://evil.example/cb", "https://localhost/cb",
    "http://localhost.evil.example/cb", "http://user@localhost/cb", "javascript:alert(1)", "not a url",
    "https://claude.ai/api/mcp/auth_callback?x=1",
  ]) assert.ok(!redirectAllowed(u), u);
  assert.ok(redirectAllowed("https://other.example/cb", ["https://other.example/cb"]));
});

test("own history: the share at or below today, ties counting half", () => {
  const h = ownHistory([10, 12, 14, 16, 18], 18)!;
  assert.equal(h.n, 5);
  assert.equal(h.pct, 90, "four below and itself half");
  assert.deepEqual([h.low, h.median, h.high], [10, 14, 18]);
  assert.ok(h.z! > 1.2 && h.z! < 1.3);
  assert.equal(ownHistory([5, 5, 5], 5)!.pct, 50);
  assert.equal(ownHistory([5, 5, 5], 5)!.z, null, "no spread, no z");
  assert.equal(ownHistory([7], 7), null);
});

test("which way is cheap follows the site's valuation rules", () => {
  for (const m of ["P/FFO FY2", "P/E LTM", "P/S FY2", "EV/EBITDA FY2", "P / NAV"]) assert.equal(cheaperWhen(m), "lower", m);
  for (const m of ["Dividend Yield", "FFO Yield FY2", "AFFO Yield LTM", "FCF/EV (LTM)"]) assert.equal(cheaperWhen(m), "higher", m);
  for (const m of ["close", "Enterprise Value", "FFO FY2", "Short Interest%", "1Y Price Chg%"]) assert.equal(cheaperWhen(m), null, m);
});

test("the default valuation metrics are the names' own, forward ones first", () => {
  const metas = [{ ticker: "A", metrics: ["close", "P/FFO LTM", "P/FFO FY2", "P/E LTM", "Dividend Yield", "EV/EBITDA FY2", "EV/EBITDA LTM"] }];
  assert.deepEqual(defaultMetrics(metas), ["P/FFO FY2", "P/E LTM", "EV/EBITDA FY2", "Dividend Yield"]);
  assert.deepEqual(defaultMetrics([{ ticker: "B", metrics: ["close", "FFO FY1"] }]), []);
});

test("api_get reads only this site's GET data under /api/", () => {
  for (const p of ["/api/daily-ranks", "/api/events/AAPL?x=1", "/api/data/status"]) assert.equal(apiGetRefusal(p), null, p);
  for (const p of [
    "/login", "/api/../login", "/api/%2e%2e/login", "//evil.example/api/x", "http://evil.example/api/x", "/api//x", "/api/x#y", "/api/a b",
    "/api/sa/health", "/api/sa/inbox/stream", "/api/auth/status", "/api/mcp/connections", "/api/fundamentals/AAPL.xlsx", "/api/x\\y",
  ]) assert.ok(apiGetRefusal(p), p);
});

test("Chart says' parts are named in the order its rows write them", () => {
  assert.deepEqual([...CHART_SAYS_PARTS], [...DIR_PARTS]);
});

test("weekly bars follow the period rule, and the week still forming comes apart", () => {
  const b: Bars = { dates: ["2026-12-14", "2026-12-15", "2026-12-18", "2026-12-21", "2026-12-22"], open: [1, 2, 3, 4, 5], high: [2, 3, 4, 5, 6], low: [0.5, 1, 2, 3, 4], close: [1.5, 2.5, 3.5, 4.5, 5.5], volume: [10, 10, 10, 10, 10] };
  const mid = toPeriod(b, "weekly", "AAPL", "2026-12-23");
  assert.deepEqual(mid.bars.dates, ["2026-12-18", "2026-12-22"]);
  assert.deepEqual([mid.bars.open[0], mid.bars.high[0], mid.bars.low[0], mid.bars.close[0], mid.bars.volume![0]], [1, 4, 0.5, 3.5, 30]);
  assert.equal(mid.forming, true, "Wednesday: the week isn't over");
  assert.equal(toPeriod(b, "weekly", "AAPL", "2026-12-28").forming, false, "the next Monday: it is");
});

test("a test's operands are read by name: the engine's for an indicator, the bar's for a price column", () => {
  const trace = { readings: [{ operand: "sma(50)", values: [null, 3.5123456789, null] }] };
  const bar = { open: 3.9, high: 4.1, low: 3.8, close: 3.99, volume: 0 };
  assert.deepEqual(operandReadings("close > sma(50)", trace, bar), { close: 3.99, "sma(50)": 3.51235 }, "close is the bar's, not the average's");
  assert.deepEqual(operandReadings("sma(50) < Close[-1]", trace, bar), { "Close[-1]": 3.99, "sma(50)": 3.51235 });
  assert.deepEqual(operandReadings("rsi(14) < 30", { readings: [{ operand: "rsi(14)", values: [28.4] }] }, bar), { "rsi(14)": 28.4 }, "a number has no entry");
  assert.deepEqual(operandReadings("zscore(close, lookback=60) > 2 and volume > volume_sma(20)", { readings: [{ operand: "zscore(close, lookback=60)", values: [2.5] }, { operand: "volume_sma(20)", values: [null] }] }, bar),
    { volume: 0, "zscore(close, lookback=60)": 2.5, "volume_sma(20)": null }, "a column inside a call isn't a side of the test");
  assert.deepEqual(operandReadings("close > sma(50)", undefined, undefined), {});
});

test("what the new tools call things is what the site calls them", () => {
  const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
  assert.match(src("client/src/lib/bookStore.ts"), new RegExp(`export const BOOK_KEY = "${BOOK_PREF}";`));
  assert.equal(TIME_ZONE_KEY, "stock-alerts:time-zone:v1", "the saved zone the Book's dates are read in (siteTools ZONE_PREF)");
  assert.match(src("server/mcp/siteTools.ts"), new RegExp(`const ZONE_PREF = "${TIME_ZONE_KEY}";`));
  const dialog = src("client/src/stock-alerts/app/scanner/_components/ScanToAlertDialog.tsx");
  assert.match(dialog, new RegExp(`screenId: "${NIGHTLY_SCAN.screenId}"`));
  assert.match(dialog, new RegExp(`route: "${NIGHTLY_SCAN.route}"`));
  assert.match(src("client/src/stock-alerts/viz/scan-alert-reopen.tsx"), new RegExp(`export const SCANNER_PRESET_KEY = "${NIGHTLY_SCAN.presetKey}";`));
  assert.deepEqual(NO_SCAN_FILTERS, defaultStockDatabaseFilters);
  assert.deepEqual([...DIRECTION_CHARTS], [...DIR_TFS]);
  const mas = /export const BREADTH_MA_TYPES = \[([^\]]+)\]/.exec(src("server/stockAlerts/vizActions/breadth-actions.ts"))![1];
  assert.deepEqual([...BREADTH_MAS], [...mas.matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1]));
  // Daily Ranks' ways of judging and levels, a new list, and an alert's conditions, each as its page's own code has them.
  const daily = src("client/src/lib/dailyRank.ts");
  const methods = /export const DAILY_METHODS[\s\S]*?\n\];/.exec(daily)![0];
  assert.deepEqual([...DAILY_JUDGINGS], [...[...methods.matchAll(/\{ id: "([a-z]+)", label:/g)].map((m) => m[1]), /export const HARSI_METHOD_ID = "([a-z]+)";/.exec(src("client/src/lib/dailyHarsi.ts"))![1]]);
  assert.match(methods, /id: HARSI_METHOD_ID, label:/);
  assert.deepEqual([...DAILY_WITHIN], JSON.parse(/export const GROUP_LEVELS: GroupLevel\[\] = (\[[^\]]+\]);/.exec(daily)![1]));
  assert.deepEqual(newListBody("id1", " Mine ", ["AAA"], 5), { ...newList("id1", " Mine ", 5), tickers: ["AAA"] });
  assert.deepEqual(addPair([{ a: "AAA", b: "BBB" }], "aaa", "bbb").error, "AAA / BBB is there already", "a pair is the same whatever its case, and only in its own leg order");
  const grouped = { timeframe: "1d" as const, mixed: true, conditions: [], combinationLogic: "AND", groups: [{ timeframe: "1wk", conditions: ["rsi(14) < 40"], logic: "AND" }, { timeframe: "1d", conditions: ["close > sma(50)"], logic: "OR" }], groupLogic: "OR", lookbackDays: 0 };
  assert.deepEqual(alertConditions({ groups: grouped.groups, groupLogic: "OR" }), scanAlertConditions(grouped));
  assert.deepEqual(alertConditions({ conditions: ["rsi(14) < 30"], logic: "AND" }), scanAlertConditions({ ...grouped, mixed: false, conditions: ["rsi(14) < 30"] }));
  assert.equal(alertTimeframe(grouped), "1d", "the quickest group's bars");
  assert.deepEqual(ALERT_TF_ORDER, ["hourly", "daily", "weekly", "monthly"]);
  // The units route answers with the site's own display rule, the one the batch-trailing routes scale by.
  assert.match(src("server/routes.ts"), /app\.post\("\/api\/metric-units"[\s\S]{0,400}metricDisplayMult\(m\)/);
  // Which scans read a workbook valuation, and that the Scanner's dialog leaves their unchecked names out (so the tools do).
  for (const c of ["valuation(key='p_ffo_fy1') < 12", "close > sma(50)", "VALUATION (key='x')[-1] > 3", "revaluation(1) > 0"]) {
    assert.equal(readsValuation([c]), scanReadsValuation({ groups: [{ timeframe: "1d", conditions: [c], logic: "AND" }] }), c);
  }
  const q = { groups: [{ timeframe: "1d", conditions: ["valuation(key='p_ffo_fy1') < 12"], logic: "AND" }] };
  const names = [{ ticker: "AAA.X" }, { ticker: "BBB" }] as Parameters<typeof withoutUnchecked>[1]["names"];
  assert.deepEqual(withoutUnchecked(q, { pairMode: false, names, pairs: [] } as unknown as Parameters<typeof withoutUnchecked>[1], [{ ticker: "bbb" }]).names.map((n) => n.ticker), ["AAA.X"]);
});

test("the Book after an edit: one side a name, sizes and notes kept, and the change log the page's own would write", () => {
  const stored = { v: 1, longs: [{ t: "AAA", w: 5, note: "core", at: "2026-11-02" }], shorts: [{ t: "BBB", w: null, note: "", at: "2026-12-01" }], window: 120, topK: 3 };
  const c = changeBook(stored, { side: "long", add: ["CCC", "AAA", "BBB"], remove: ["ZZZ"], size: 2.5 }, "2026-12-24", 1_000);
  assert.deepEqual([c.added, c.updated, c.removed], [["CCC"], ["AAA"], []]);
  assert.deepEqual(c.not_changed, ["ZZZ: not in the Book", "BBB: on the short side (remove it first to move it)"]);
  assert.deepEqual(c.book.longs, [{ t: "AAA", w: 2.5, note: "core", at: "2026-11-02" }, { t: "CCC", w: 2.5, note: "", at: "2026-12-24" }], "a size given updates a name already there; its note stays");
  assert.deepEqual([c.book.window, c.book.topK], [120, 3], "the page's own settings are kept");
  // A book with no log yet is first recorded as it stood, then the edit.
  assert.deepEqual(c.book.log!.map((e) => [e.d, e.op, e.t, e.side ?? null, e.w ?? null]), [
    ["2026-11-02", "set", "AAA", "long", 5], ["2026-12-01", "set", "BBB", "short", null], ["2026-12-24", "set", "AAA", "long", 2.5], ["2026-12-24", "set", "CCC", "long", 2.5],
  ]);
  const again = changeBook(c.book, { side: "short", add: ["BBB"], remove: ["CCC"] }, "2026-12-24", 2_000);
  assert.deepEqual([again.added, again.removed, again.not_changed], [[], ["CCC"], ["BBB: already short"]]);
  assert.deepEqual(again.book.log!.filter((e) => e.t === "CCC").map((e) => e.op), ["remove"], "the same day's entry for a name is replaced");
  assert.deepEqual(stored.longs, [{ t: "AAA", w: 5, note: "core", at: "2026-11-02" }], "what was read isn't changed in place");
  const empty = changeBook(null, { side: "short", add: ["AAA"], remove: [], note: "hedge" }, "2026-12-24", 1);
  assert.deepEqual(empty.book.shorts, [{ t: "AAA", w: null, note: "hedge", at: "2026-12-24" }]);
});

test("the earnings calendar's today is New York's day, not UTC's", () => {
  assert.equal(marketDay(new Date("2026-12-25T04:05:00Z")), "2026-12-24", "11:05 PM in New York is still the 24th");
  assert.equal(marketDay(new Date("2026-12-25T05:30:00Z")), "2026-12-25");
  assert.equal(marketDay(new Date("2026-07-02T03:30:00Z")), "2026-07-01", "summer time too");
});

test("the address in the metadata is the request's own, or MCP_PUBLIC_URL's", () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as express.Request;
  assert.equal(publicOrigin(req({ host: "Example.com", "x-forwarded-proto": "https" }), {}), "https://example.com");
  assert.equal(publicOrigin(req({ host: "example.com" }), {}), "https://example.com", "https unless a proxy says otherwise");
  assert.equal(publicOrigin(req({ host: "example.com", "x-forwarded-proto": "http" }), {}), "http://example.com");
  assert.equal(publicOrigin(req({ host: "127.0.0.1:5000" }), {}), "http://127.0.0.1:5000");
  assert.equal(publicOrigin(req({ host: "evil.example/x" }), {}), null);
  assert.equal(publicOrigin(req({ host: "a b" }), {}), null);
  assert.equal(publicOrigin(req({ host: "whatever" }), { MCP_PUBLIC_URL: "https://site.example/path" }), "https://site.example");
});

// ─── Over HTTP ───────────────────────────────────────────────────────────────

const PASSWORD = "correct horse battery staple";
const ENV = { VIZ_LOGIN_HASH: hashPassword(PASSWORD), VIZ_SESSION_SECRET: "s".repeat(40), NODE_ENV: "test" } as NodeJS.ProcessEnv;
const CALLBACK = CLAUDE_REDIRECTS[0];
let base = "";
let server: http.Server;
let dataDir = "";
let clock = 1_800_000_000;
const seriesCalls: { expression: string; n: number; last: string }[] = [];
const saCalls: { key: string; arg: any; args: any[] }[] = [];
/** What the stand-in site holds and the tools that change something write to. */
/** The import lines of the defaults modules given, and of the defaults modules those load, that load anything else:
 *  a defaults module is read on the server's own thread, so it may load types, other defaults modules and
 *  lib/forwardReturns (which loads nothing), nothing more. */
function impureDefaults(mods: string[]): string[] {
  assert.ok(!/^(import|export)\b.*\bfrom\b/m.test(fs.readFileSync("client/src/lib/forwardReturns.ts", "utf8")), "lib/forwardReturns loads nothing");
  const bad: string[] = [], seen = new Set<string>(), todo = [...mods];
  while (todo.length) {
    const mod = todo.pop()!;
    if (seen.has(mod)) continue;
    seen.add(mod);
    for (const line of fs.readFileSync(`client/src/lib/${mod}.ts`, "utf8").split("\n").filter((l) => /^(import|export)\b.*\bfrom\b/.test(l) && !/^import type\b/.test(l))) {
      const from = /from "@\/lib\/(\w+Defaults)"/.exec(line)?.[1];
      // lib/forwardReturns (the date presets, the percent format) loads nothing itself.
      if (from) todo.push(from); else if (!/from "@\/lib\/forwardReturns"/.test(line)) bad.push(`${mod}: ${line}`);
    }
  }
  return bad;
}

const site = {
  baskets: [
    { id: "b1", name: "My Office", tickers: ["AAA", "BBB"] },
    { id: "b2", name: "Scratch", tickers: ["AAA", "CCC"], weighting: "custom", customWeights: { AAA: 0.6, CCC: 0.4 }, pairs: [{ a: "AAA", b: "CCC" }], alerts: { enabled: true } },
  ] as Record<string, any>[],
  /** The auto baskets /api/lists?auto=1 builds (server/lists/auto.ts). */
  autoLists: [{ id: "auto:sub:office", name: "Auto Sub: Office", tickers: ["AAA", "BBB", "CCC"] }] as Record<string, any>[],
  /** What the alert price database's counts answer: as stored, nothing stored (the action's zeros), or the stack down. */
  dbStats: "ok" as "ok" | "empty" | "down",
  /** The queries Yield Correlation's dashboard was asked. */
  ycAsked: [] as string[],
  prefs: new Map<string, unknown>([
    ["reit-viz:book", { v: 1, longs: [{ t: "AAA", w: 5, note: "core", at: "2026-11-02" }], shorts: [{ t: "BBB", w: null, note: "", at: "2026-12-01" }], window: 120, freq: "daily", topK: 3, hideBook: false, scope: null }],
    ["stock-alerts:time-zone:v1", "Europe/London"],
  ]),
  screens: [
    { id: 3, name: "Slope turns", screenId: "ma-slope", route: "/ma-slope", presetKey: null, config: {}, spec: {}, enabled: true, mode: "new", dataMode: "bloomberg", cooldownDays: 5, createdAt: "2026-12-01T00:00:00Z", lastRunAt: "2026-12-23T22:50:00Z", lastStatus: "ok", lastHitCount: 4 },
  ] as Record<string, any>[],
  portfolio: { portfolioId: "p1", name: "Core", tickers: ["AAA.X", "BBB"], pairs: [{ ticker1: "AAA.X", ticker2: "BBB", createdDate: "" }], enabled: true, createdDate: "", lastUpdated: "", webhookSet: true },
  /** viz's copies in the alert app (server/lists/copy.ts): a saved list under its own id, and the Book. They refuse the old portfolio writes. */
  copies: [
    { portfolioId: "b2", name: "Scratch", tickers: ["AAA.X", "CCC"], pairs: [{ ticker1: "AAA.X", ticker2: "CCC", createdDate: "" }], enabled: true, createdDate: "", lastUpdated: "", webhookSet: true },
    { portfolioId: "book:all", name: "Book", tickers: ["AAA.X", "BBB"], pairs: [], enabled: false, createdDate: "", lastUpdated: "", webhookSet: false },
  ],
  /** What the run-now routes and the pairs screen were last sent. */
  runs: [] as { path: string; body: any }[],
  pairsScreen: null as any,
  /** What the valuation and performance routes were last asked. */
  asked: [] as { path: string; q: any }[],
  /** What GET /api/classification-overrides answers (null = an error). */
  overrides: { overrides: { HELD: { subindustry: "Office REITs" } } } as { overrides: Record<string, Record<string, string>> } | null,
  /** The data mode /api/vs-models/state answers: the job's stores carry it in their keys. */
  vsMode: "factset",
  /** Daily Ranks list 1's record and ten-year test (the /latest answer's), null as a list that has none yet. */
  dailyRecord: null as { record: Record<string, any>; test: Record<string, any> } | null,
  /** What GET /api/workbook-prices answers ("down": it answers 500). Held: BBB (a step, kept by you), CCC (another
   *  scale, no shared day), DDD (no listing, moved to FMP's by you: not possible). On FMP's: AAA (pence, a step's levels), ZED. */
  workbookPrices: {
    on: true, at: "2026-12-19T04:52:00.000Z",
    workbook: {
      on: true, synced: true, checkedAt: "2026-12-26T22:15:00.000Z", rebuilt: 2, days: 120, kept: 3,
      names: {
        ZED: { symbol: "ZED", factor: 1, shared: 4000, over1: 0, flags: [], use: "store", rebuilt: true },
        AAA: { symbol: "AAA.X", factor: 100, shared: 3900, over1: 0, worst: { date: "2024-05-01", pct: 0.42 }, flags: [], use: "store", rebuilt: true, level: { date: "2020-01-02", before: 12.3456, after: 6.1728 } },
        CCC: { symbol: "CCC", factor: 1, shared: 0, over1: 0, flags: [{ kind: "scale", ratio: 3 }], use: "workbook", why: ["another scale (×3)", "no workbook day the store also has"] },
        BBB: { symbol: "BBB", factor: 1, shared: 4000, over1: 3, flags: [{ kind: "step", date: "2021-06-01", before: 10, after: 5 }], use: "workbook", why: ["a level change on 2021-06-01", "3 days over 1% apart"], decision: "workbook" },
        DDD: { symbol: null, factor: 1, shared: 0, over1: 0, flags: [], use: "workbook", why: ["no listing"], decision: "store" },
      },
    },
    decisions: { BBB: { use: "workbook", at: "2026-12-24T10:00:00.000Z" }, DDD: { use: "store", at: "2026-12-24T10:01:00.000Z" } },
    lastRun: { at: "2026-12-26T22:15:00.000Z", ok: true, message: "the price update ran" },
  } as Record<string, any> | "down",
  /** What GET /api/price-sources answers as its report (null = no check has run). */
  priceReport: { ranAt: "2026-12-25T09:40:00.000Z", counts: { names: 9573, workbook: 72, store: 9501, agree: 9572, over1: 1, flagged: 1, alertOnly: 0, noOverlap: 0, flags: { units: 0, scale: 0, step: 1, stops: 0 } }, rows: [{ ticker: "BBB", symbol: "BBB", charts: "store", shared: 4000, over01: 9, over1: 3, worst: { date: "2026-03-02", charts: 10, alert: 20, pct: 100 } }], listed: "issues" } as Record<string, any> | null,
  /** metric_cross_section's asks for each value's own day (POST /api/batch-trailing, one day back). */
  dated: [] as { metric: string; end?: string }[],
  /** The Universe page's tags (server/routes.ts TagStore): a column's values under its id, values[column id][key];
   *  a key is a workbook ticker or a Global row id. One column here was deleted (its values linger). */
  tags: {
    columns: [{ id: "c_theme", name: "Theme", createdAt: 1 }, { id: "c_gone", name: "Notes", createdAt: 2 }],
    values: { c_theme: { AAA: "core", BBB: "core", "054052": "tail", CCC: "" }, c_gone: { AAA: "watch" }, c_deleted: { AAA: "x" } },
  } as { columns: { id: string; name: string; createdAt: number }[]; values: Record<string, Record<string, string>> },
  /** Chart notes, ranking templates, hidden names and Scanner templates, as their stores keep them. */
  notes: [{ id: 1, ticker: "AAA", date: "2026-12-01", text: "guide cut", color: "#f59e0b" }] as Record<string, any>[],
  templates: [{ id: 1, label: "Cheap and growing" }] as { id: number; label: string }[],
  screenerPresets: [{ id: 1, label: "Cheap offices", conditions: JSON.stringify([{ leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 15 }]), createdAt: "2026-12-01T00:00:00.000Z" }] as { id: number; label: string; conditions: string; createdAt: string }[],
  excluded: { workbook: ["CCC"], global: [] } as Record<string, string[]>,
  scanTemplates: [{ kind: "template", name: "Washout", conditions: ["rsi(14) < 30"], savedAt: "2026-12-01T00:00:00.000Z" }] as Record<string, any>[],
  /** Charts' saved charts, as the store answers them (the state a string, the columns in snake case). One the person
   *  made by hand: a price with an RSI set the old way and a line drawn on it. */
  charts: [{ id: 7, name: "Office watch", state: JSON.stringify({ plottedSeries: [{ id: "BBB:close:1", ticker: "BBB", metric: "close", paneIndex: 1 }], panes: [{ id: 1, label: "BBB — Price", ticker: "BBB" }], activeTicker: "BBB", chartConfig: { chartType: "line", showVolume: false, frequency: "weekly" }, layoutMode: "1x1", indicatorsMap: { 1: { rsi: 14, ema: 21, fibLevels: true } } }), created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-02T00:00:00.000Z", data_mode: "factset", dataMode: "factset" }] as Record<string, any>[],
  /** Trying a screen: what the stand-in worker answers, a gate that holds it, and what the tool posted. */
  tryOutcome: { ok: true, ms: 4200, hits: [] } as TryOutcome,
  tryGate: null as Promise<void> | null,
  /** While set, a tool's wait between two looks at a try holds here (a look is otherwise instant in these tests). */
  lookHold: null as Promise<void> | null,
  regimeSpecs: [] as Record<string, any>[],
  /** What the Regimes checks were sent (validate, sensitivity), in order. */
  regimePosts: [] as { path: string; body: Record<string, any> }[],
  coursePosts: [] as Record<string, any>[],
  groupPosts: [] as Record<string, any>[],
  tryJobs: [] as unknown[],
  tryPosts: [] as unknown[],
  /** What a research run answers as its data, by kind: a stand-in for the worker's run. */
  tryData: {} as Record<string, unknown>,
  /** Rows the Global Universe lists beside its fixed four. */
  universeExtra: [] as Record<string, any>[],
  /** The alert engine not answering its dashboard counts. */
  engineDown: false,
  alerts: new Map<string, Record<string, any>>([
    ["a1", { alertId: "a1", name: "RSI low · AAA", stockName: "Alpha Realty", ticker: "AAA.X", ticker1: "", ticker2: "", combinationLogic: "AND", action: "", timeframe: "daily", exchange: "NYSE", country: "US", ratio: "No", isRatio: false, lastTriggered: null, createdAt: null, updatedAt: null, conditions: { condition_1: { conditions: ["rsi(14) < 30"], combination_logic: "AND" } }, multiTimeframeParams: null, mixedTimeframeParams: null, rawPayload: { keep: "me" }, triggerOnChange: false }],
    ["g1", { alertId: "g1", name: "Groups · AAA/BBB", stockName: "AAA.X/BBB", ticker: "", ticker1: "AAA.X", ticker2: "BBB", combinationLogic: "AND", action: "", timeframe: "1d", exchange: "", country: "", ratio: "Yes", isRatio: true, lastTriggered: null, createdAt: null, updatedAt: null, conditions: {}, multiTimeframeParams: null, mixedTimeframeParams: { timeframe_groups: [{ timeframe: "1wk", combination_logic: "AND", conditions: ["rsi(14) < 40"] }], inter_group_logic: "AND" }, rawPayload: null, triggerOnChange: true }],
  ]),
};
const tryRuns = new TryRuns<unknown>(async (job) => {
  site.tryJobs.push(job);
  if (site.tryGate) await site.tryGate;
  // A chart's state is built by the worker's own run (server/alerts/research.ts), as on the site.
  const j = job as { screenId?: string; spec?: unknown };
  if (j.screenId === "research-chart-state") return { ok: true, ms: 1, data: await RESEARCH[j.screenId](j.spec) };
  if (j.screenId && site.tryData[j.screenId] !== undefined) return { ok: true, ms: 2000, data: site.tryData[j.screenId] };
  return site.tryOutcome;
});

/** A stand-in for the routes the tools read, with small fixed data. */
function mountSite(app: express.Express) {
  const names = [
    { ticker: "AAA", name: "Alpha Realty", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2", "Dividend Yield", "EV/EBITDA FY2"] },
    { ticker: "BBB", name: "Beta Office Trust", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2", "Dividend Yield", "Short Interest% (FINRA)"] },
    { ticker: "CCC", name: "Gamma Towers", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2"] },
    { ticker: "HELD", name: "Held On Workbook", sector: "Real Estate", industry: "Equity REITs", subindustry: "Retail REITs", metrics: ["close", "P/FFO FY2"] },
  ];
  const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
    .filter((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  app.get("/api/tickers", (_req, res) => void res.json(names));
  app.get("/api/yahoo-search", (req, res) => void res.json({ results: [
    { symbol: "AAA", name: "Alpha Realty", exchange: "NYSE", source: "store" }, { symbol: `${String(req.query.q).toUpperCase()}X`, name: "Off-workbook Inc", exchange: "NASDAQ", source: "fmp" },
    ...(String(req.query.q).toUpperCase() === "GLOB" ? [{ symbol: "GLOB", name: "Global Mining", exchange: "ASX", source: "store" }] : []),
  ] }));
  app.post("/api/batch-trailing", (req, res) => {
    const { metric, trailingDays, end } = req.body as { metric: string; trailingDays: number; end?: string };
    if (metric === "Nope") return void res.status(400).json({ error: "metric required" });
    // metric_cross_section's ask, one day back from the day it read: each value's own day. BBB's yield is an older
    // print the site still carries; every other value is that day's.
    if (trailingDays === 1) {
      site.dated.push({ metric, end });
      const has: Record<string, string[]> = { "Dividend Yield": ["AAA", "BBB", "CCC"], close: ["AAA", "BBB", "CCC"] };
      return void res.json({ data: Object.fromEntries((has[metric] ?? ["AAA", "BBB", "CCC"]).map((t) => [t, { current: 1, values: [1], dates: [metric === "Dividend Yield" && t === "BBB" ? "2026-09-29" : end ?? "2026-12-23"] }])) });
    }
    const dates = days(60).slice(-Math.min(40, trailingDays));
    // AAA ends at its low (cheap on a multiple), BBB at its high, CCC flat; HELD's series has stopped (left out).
    const ramp = (from: number, to: number) => dates.map((_, i) => from + ((to - from) * i) / (dates.length - 1));
    const by: Record<string, number[]> = metric === "Dividend Yield"
      ? { AAA: ramp(3, 6), BBB: ramp(6, 3) }
      : metric === "EV/EBITDA FY2" ? { AAA: ramp(-2, -1) } : { AAA: ramp(20, 10), BBB: ramp(10, 20), CCC: ramp(15, 15) };
    res.json({ data: Object.fromEntries(Object.entries(by).map(([t, values]) => [t, { current: values[values.length - 1], values, dates }])) });
  });
  app.get("/api/chart-bars/:ticker", (req, res) => {
    const t = req.params.ticker;
    if (t === "HELD") return void res.status(404).json({ error: "HELD is held on the workbook's prices", detail: "workbook" });
    if (t === "NOPE") return void res.status(404).json({ error: "NOPE: no prices: FMP has none", detail: "no prices: FMP has none" });
    const dates = days(120);
    const closes = dates.map((_, i) => 100 + i);
    res.json({ ticker: t, dates, opens: closes.map((c) => c - 1), highs: closes.map((c) => c + 2), lows: closes.map((c) => c - 2), closes, adjCloses: closes, volumes: closes.map(() => 1000), currency: "USD", source: "store" });
  });
  // Live quotes (server/bars/quotes.ts LiveQuote). The daily bars above end Monday 2024-04-29: AAA's session is the
  // Tuesday after, WEEK's the next Monday (a new week), SHUT's market is closed, NOQ has none.
  app.post("/api/quotes/live", (req, res) => void res.json({ fetchedAt: "2024-04-30T15:00:00.000Z", quotes: (req.body.symbols as string[]).map((symbol) => {
    if (symbol === "NOQ") return { symbol, last: null, previousClose: null, regularMarketTime: null, currency: null, marketState: null, error: "no quote: FMP has none" };
    const day = symbol === "WEEK" ? "2024-05-06" : "2024-04-30";
    return { symbol, last: 222, previousClose: 219, regularMarketTime: 1714489200, currency: "USD", marketState: symbol === "SHUT" ? "CLOSED" : "REGULAR", source: "fmp", day, open: 220, high: 221, low: 218, volume: 500 };
  }) }));
  app.get("/api/ticker/:symbol/ohlc", (_req, res) => void res.json(days(30).map((time, i) => ({ time, open: 50 + i, high: 52 + i, low: 49 + i, close: 51 + i }))));
  app.get("/api/abs-direction", (_req, res) => void res.json({ computedAt: "2026-12-23T22:40:00Z", rows: { AAA: [3, "++0+-", 12, "2026-12-23", 1] } }));
  app.get("/api/abs-direction/symbols", (req, res) => void res.json({ rows: String(req.query.s).includes("OFF") ? { OFF: [-5, "-----", 1, "2026-12-23", 0] } : {} }));
  app.get("/api/daily-ranks", (_req, res) => void res.json({ setups: [{
    id: 1, name: "Office", list: ["AAA", "BBB"], spec: { groupLabel: "Office REITs", judging: { label: "Trend" }, within: null }, enabled: true,
    date: "2026-12-23", lists: 40, live: 12, last: { at: "2026-12-23T23:06:00Z", ok: true, status: "ranked 3", ms: 900 },
  }], big: "x".repeat(10) }));
  app.get("/api/daily-ranks/setups/:id/latest", (req, res) => (req.params.id !== "1" ? void res.status(404).json({ error: "unknown setup" }) : void res.json({
    run: { date: "2026-12-23", kind: "live", hash: "h", computedAt: "2026-12-23T23:06:10Z", cash: 2, pairs: 3, names: [
      { t: "BBB", r: 2, s: -10.5, lo: 2, hi: 3, w: 1, l: 1, c: 0, a: -20, v: 0.31234567 }, { t: "AAA", r: 1, s: 40, lo: 1, hi: 1, w: 2, l: 0, c: 0, a: 55, v: 0.2 },
      { t: "CCC", r: 3, s: -29.5, lo: 2, hi: 3, w: 0, l: 2, c: 0, a: null, v: null },
    ] },
    prev: { date: "2026-12-22", places: { AAA: 2, BBB: 1, CCC: 3 } }, week: null, detail: null, dropped: [{ t: "HELD", why: "no prices" }], labels: { AAA: "Alpha Realty" }, kinds: {},
    test: site.dailyRecord?.test ?? null, record: site.dailyRecord?.record ?? null,
  })));
  // Its saved days (Over time): one filled in later, then three live.
  app.get("/api/daily-ranks/setups/:id/history", (req, res) => (req.params.id !== "1" ? void res.status(404).json({ error: "unknown setup" }) : void res.json({
    dates: ["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"], kinds: ["rebuilt", "live", "live", "live"], counts: [3, 3, 3, 3],
    r: { AAA: [2, 1, 1, 1], BBB: [1, 2, 2, 2], CCC: [3, 3, 3, 3] }, a: { AAA: [10, 20, 30, 55], BBB: [-5, -10, -15, -20], CCC: [null, null, null, null] },
  })));
  app.get("/api/huge", (_req, res) => void res.json({ rows: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`K${i}`, "y".repeat(5000)])) }));
  // The route's own shape (server/routes.ts): the map under `overrides`. `site.overrides` lets a test break it.
  app.get("/api/classification-overrides", (_req, res) => (site.overrides === null ? void res.status(500).json({ error: "no overrides" }) : void res.json(site.overrides)));
  app.get("/api/baskets", (_req, res) => void res.json({ baskets: site.baskets }));
  app.post("/api/baskets", (req, res) => {
    const i = site.baskets.findIndex((b) => b.id === req.body?.id);
    if (i < 0 || !Array.isArray(req.body.tickers)) return void res.status(400).json({ error: "invalid basket" });
    site.baskets[i] = req.body;
    res.json({ basket: req.body });
  });
  // "Lists that look the same" (server/lists/similar.ts): one pair; the writes answer as the routes do and change nothing here.
  app.get("/api/lists/similar", (_req, res) => void res.json({ pairs: [{ imported: "b2", other: "b1", shared: 1, importedSize: 2, otherSize: 2, overlap: 0.5 }], over: 0.8 }));
  app.post("/api/lists/merge", (req, res) => { kept(req); res.json({ list: { id: req.body.imported, name: req.body.name, tickers: ["AAA", "BBB", "CCC"] } }); });
  app.post("/api/lists/keep-both", (req, res) => { kept(req); res.json({}); });
  app.get("/api/lists", (req, res) => void res.json({
    lists: site.baskets.map((b) => ({ pairs: [], alerts: { enabled: false }, kind: "list", ...b })),
    ...(req.query.auto === "1" ? { auto: site.autoLists.map((b) => ({ pairs: [], alerts: { enabled: false }, kind: "auto", ...b })), autoError: null } : {}),
    symbolsError: req.query.symbols === "0" ? undefined : null,
  }));
  // The Lists page's own saves (server/lists/index.ts): an upsert by id, and a delete.
  app.post("/api/lists", (req, res) => {
    const b = req.body as Record<string, any>;
    if (typeof b?.id !== "string" || !b.id || typeof b.name !== "string" || !Array.isArray(b.tickers)) return void res.status(400).json({ error: "a list needs an id, a name and its tickers" });
    const i = site.baskets.findIndex((x) => x.id === b.id);
    if (i >= 0) site.baskets[i] = b; else site.baskets.push(b);
    res.json({ list: b });
  });
  app.post("/api/lists/:id/delete", (req, res) => {
    const n = site.baskets.length;
    site.baskets = site.baskets.filter((x) => x.id !== req.params.id);
    res.json({ deleted: site.baskets.length < n });
  });
  // Daily Ranks' save (server/dailyRanks/index.ts): the judging comes from its id, a spec left out keeps the saved one.
  app.post(["/api/daily-ranks/setups", "/api/daily-ranks/setups/:id"], (req, res) => {
    site.runs.push({ path: req.path, body: req.body });
    const b = req.body as { name?: string; spec?: Record<string, any>; enabled?: boolean };
    if (req.params.id !== undefined && req.params.id !== "1") return void res.status(404).json({ error: "unknown setup" });
    if (b.spec && !["trend", "cheap"].includes(b.spec.judging?.id) && !b.spec.judging?.label) return void res.status(400).json({ error: "pick how pairs are judged" });
    const old = { groupLabel: "Office REITs", group: { kind: "basket", id: "b1" }, judging: { id: "trend", label: "Ride relative strength" }, within: null, smooth: 5 };
    const spec = b.spec ? { ...b.spec, judging: b.spec.judging?.id ? { id: b.spec.judging.id, label: b.spec.judging.id === "cheap" ? "Cheaper outright" : "Ride relative strength" } : b.spec.judging } : old;
    res.json({ setup: { id: req.params.id === undefined ? 2 : 1, name: b.name, spec, enabled: b.enabled ?? true, hash: b.spec ? "h2" : undefined }, state: { running: req.params.id === undefined ? 2 : null, queued: [], nextScheduledAt: null } });
  });
  app.get("/api/lists/alert-status", (_req, res) => void res.json({ on: true, lists: { b2: { webhookSet: true, members: 2, pairs: 1 } }, alertOwn: 1, portfolioWritesRefused: false, error: null }));
  // The pairs screen (server/routes.ts, server/pairsScreen.ts): every pair of the group, or with splitAt only those across the two blocks; a name without the series is left out.
  app.post("/api/pairs-screen", (req, res) => {
    const b = req.body as { tickers: string[]; metricA: string; metricB: string; zWindow: number; splitAt?: number; asOf?: string };
    site.pairsScreen = b;
    if (!Array.isArray(b.tickers) || b.tickers.length < 2) return void res.status(400).json({ error: "Need at least 2 tickers" });
    const ts = b.tickers.filter((t) => t !== "OFF"), first = b.splitAt ? new Set(b.tickers.slice(0, b.splitAt)) : null;
    const results: Record<string, unknown>[] = [];
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      if (first && !(first.has(ts[i]) && !first.has(ts[j]))) continue;
      const n = results.length;
      results.push({ tickerA: ts[i], tickerB: ts[j], ratio: 1.5, logRatio: 0.4055, rawZ: [0.5, -2.5, 1.2][n % 3], spreadZ: null, olsResidZ: 0.3, correlation: 0.8, rollingBeta: 1.1, rollingR2: 0.64, betaAdjSpread: 0.01, halfLife: 12.5, adfPValue: n === 1 ? 0.01 : 0.4, ouHalfLife: 9, hurstH: 0.42, isCointegrated: n === 1, dataPoints: 400 });
    }
    res.json({ results, metricA: b.metricA, metricB: b.metricB, zWindow: b.zWindow, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52, relMult: null, maState: null, asOf: b.asOf ?? null, asOfDate: b.asOf ? "2026-11-30" : null });
  });
  // ── The valuation and performance routes (server/routes.ts, server/yieldCorr.ts) ──
  const note = (req: express.Request) => site.asked.push({ path: req.path, q: req.method === "GET" ? { ...req.query } : req.body });
  const line = (n: number, f: (i: number) => number) => days(n).map((time, i) => ({ time, value: f(i) }));
  // The site's display-unit rule (server/routes.ts metricDisplayMult): a yield or a growth rate is stored as a decimal.
  app.post("/api/metric-units", (req, res) => void res.json({ units: Object.fromEntries((req.body.metrics as string[]).map((m) => [m, /yield|growth/i.test(m) ? 100 : 1])) }));
  // The verdict route (server/routes.ts → shared/rvVerdict.ts): a row a name, "—" where it has none.
  app.post("/api/rv-verdict-batch", (req, res) => {
    note(req);
    res.json({ data: (req.body.tickers as string[]).map((ticker) => (ticker === "AAA"
      ? { ticker, label: "Attractive", premPctile: 12.3456, growthPctile: 80, premGap: -6.54321, impliedPrem: 9.87654, lastP: 3.33333, lastG: 1.5, rationale: "premium below what history pays for this growth", n: 240 }
      : { ticker, label: "—", premPctile: null, growthPctile: null, premGap: null, impliedPrem: null, lastP: null, lastG: null, rationale: "insufficient history", n: 0 })) });
  });
  app.get("/api/pairs", (req, res) => {
    note(req);
    if (req.query.b === "NOPE") return void res.status(404).json({ error: "NOPE not found" });
    const w = Number(req.query.zscore);
    res.json({ priceA: line(400, (i) => 20 + i / 10), priceB: line(400, () => 10), ratio: line(400, (i) => 2 + i / 100), logRatio: [], spread: [], zScore: line(400, () => 1.5).slice(w - 1), correlation: line(400, () => 0.75).slice(w) });
  });
  // AAA: 10 + i against a group at 10, its newest day without a value; CCC has no series; HELD has no group.
  app.get("/api/peer-relative", (req, res) => {
    note(req);
    const t = String(req.query.ticker), dates = days(60);
    if (t === "HELD") return void res.json({ targetSeries: dates.map(() => 5), groupSeries: dates.map(() => null), dates, peerClass: "", n: 0 });
    if (t === "OFF") return void res.status(500).json({ error: "peer-relative failed" });
    res.json({ targetSeries: dates.map((_, i) => (t === "CCC" || i === dates.length - 1 ? null : 10 + i)), groupSeries: dates.map(() => 10), dates, peerClass: "Office REITs", n: 3 });
  });
  const cross: Record<string, number[]> = { AAA: [10.123456789, 4, 1], BBB: [20, 6, 2], CCC: [15, 5, 3] };
  // Scatter's fit (metric_cross_section's `fit`): eight names with both values, one without X. Its line over all
  // eight is y = 0.5x + 5.55 (worked out by hand); F8's Y is below 0, so a log Y leaves it out.
  const FIT: [string, number | null, number, string][] = [["F1", 1, 3.1, "Office"], ["F2", 2, 4.8, "Office"], ["F3", 3, 7.4, "Office"], ["F4", 4, 8.9, "Retail"], ["F5", 5, 11.2, "Retail"], ["F6", 6, 12.7, "Retail"], ["F7", 7, 15.3, ""], ["F8", 8, -1, "Retail"], ["F9", null, 2, "Office"]];
  app.get("/api/scatter", (req, res) => {
    note(req);
    if (req.query.x === "Fit X") return void res.json({ points: FIT.map(([t, x, y, sector]) => ({ ticker: t, name: `Fit ${t}`, subindustry: "Office REITs", sector, x, y, z: null })), resolvedDate: "2026-12-23" });
    res.json({ points: names.map((n) => ({ ticker: n.ticker, name: n.name, subindustry: n.subindustry, x: cross[n.ticker]?.[0] ?? null, y: cross[n.ticker]?.[1] ?? null, z: req.query.z ? cross[n.ticker]?.[2] ?? null : null })), resolvedDate: req.query.date ? "2026-11-30" : "2026-12-23" });
  });
  // The Scatter page's backtest samples (server/routes.ts): 12 names over 4 rebalance dates. Name i's metric is i
  // (its second metric 2i + 1, so no residual), and it gains i % a period: the sort predicts the returns exactly.
  app.get("/api/scatter-backtest", (req, res) => {
    note(req);
    if (req.query.x === "Nope") return void res.status(400).json({ error: "Not enough history for the requested window" });
    res.json(planeSamples(Number(req.query.step)));
  });
  app.post("/api/cohort-backtest", (req, res) => {
    note(req);
    const b = req.body as { tickers: string[]; horizons: number[]; startDate?: string };
    if (b.startDate === "2030-01-01") return void res.status(400).json({ error: "startDate 2030-01-01 not in date series" });
    const sum = (n: number, mean: number) => ({ n, mean, median: mean / 2, std: 0.1, winRate: 0.5, best: 0.2, worst: -0.1 });
    res.json({
      startDate: b.startDate ?? "2025-12-22", startIndex: 1, cohortRequested: b.tickers.length, cohortResolved: b.tickers.length - 1, universeSize: 4, horizons: b.horizons,
      results: Object.fromEntries(b.horizons.map((h) => [h, { horizon: h, cohort: sum(2, 0.1234567), baseline: sum(4, 0.05), edge: { meanEdge: 0.0735, medianEdge: 0.0367, winRateEdge: 0 }, cohortHistogram: [{ bin: 0, count: 2 }], baselineHistogram: [] }])),
    });
  });
  app.post("/api/formula", (req, res) => {
    note(req);
    if (req.body.metricA === "Nope") return void res.status(500).json({ error: "Metric Nope not found for AAA" });
    res.json(req.body.metricA === "Empty" ? [] : line(60, (i) => i + (req.body.constant ?? 0)));
  });
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  app.get("/api/performance/monthly-seasonality", (req, res) => {
    note(req);
    res.json(names.map((n) => ({ ticker: n.ticker, name: n.name, yearsOfData: n.ticker === "HELD" ? 0 : 12, ...Object.fromEntries(MONTHS.flatMap((m, k) => [[m, 1.23456 + k], [`${m}Win`, 58.3333], [`${m}Med`, 0.9], [`${m}Rel`, -0.4], [`${m}RelMed`, 0], [`${m}Hit`, 40]])) })));
  });
  app.get("/api/performance/seasonal-patterns", (req, res) => {
    note(req);
    const w = (startLabel: string, endLabel: string, avgReturn: number) => ({ startLabel, endLabel, calendarDays: 20, avgReturn, medianReturn: avgReturn / 2, winRate: 83.3333, years: 12, tStat: avgReturn * 1.11111, startMMDD: "07-01", endMMDD: "07-20" });
    res.json(names.map((n) => ({ ticker: n.ticker, name: n.name, yearsOfData: 12, bullish: [w("Jul 1", "Jul 20", 3.5), w("Oct 3", "Oct 22", 2.5), w("Nov 1", "Nov 20", 2)], bearish: [w("Sep 5", "Sep 24", -2.1)] })));
  });
  // The Performance page's group table (POST /api/performance/group): GLOB is a listing outside the workbook the store
  // prices, COLD one it is still filling (pending the first time it is asked for), and OFF one it has no closes for.
  const groupAsked = new Map<string, number>();
  app.post("/api/performance/group", (req, res) => {
    site.groupPosts.push(req.body);
    const rows: Record<string, unknown>[] = [], missing: string[] = [], pending: string[] = [];
    for (const t of req.body.tickers as string[]) {
      const n = (groupAsked.get(t) ?? 0) + 1; groupAsked.set(t, n);
      if (t === "COLD" && n === 1) { pending.push(t); continue; }
      if (t !== "GLOB" && t !== "COLD") { missing.push(t); continue; }
      const row: Record<string, unknown> = { ticker: t, yearsOfData: 0 };
      if (req.body.view === "periods") Object.assign(row, { "1W": 0.0123456, "1M": -0.02, "3M": null, "6M": 0.1, "12M": 0.25, custom: req.body.start ? 0.5 : null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: 12.345678 });
      else if (req.body.view === "monthly") Object.assign(row, { yearsOfData: 8 }, Object.fromEntries(MONTHS.flatMap((m, k) => [[m, 0.5 + k], [`${m}Win`, 62.5], [`${m}Med`, 0.25 + k], [`${m}Rel`, null], [`${m}RelMed`, null], [`${m}Hit`, 40]])));
      else Object.assign(row, { yearsOfData: 8, bullish: [{ startLabel: "Feb 1", endLabel: "Feb 20", calendarDays: 20, avgReturn: 4, medianReturn: 2, winRate: 75, years: 8, tStat: 2.5 }], bearish: [{ startLabel: "Aug 1", endLabel: "Aug 20", calendarDays: 20, avgReturn: -3, medianReturn: -1.5, winRate: 62.5, years: 8, tStat: -2 }] });
      rows.push(row);
    }
    res.json({ rows, missing, pending });
  });
  // Seasonal Patterns' path panel (GET /api/performance/seasonal-path): ten finished years of a 10-day window, each a
  // straight line (the slopes below), and this year's first three days, against the pattern.
  app.get("/api/performance/seasonal-path", (req, res) => {
    note(req);
    if (req.query.ticker === "OFF") return void res.status(404).json({ error: "No closes for OFF" });
    const days = Number(req.query.days), start = String(req.query.start);
    const yr = (year: number, points: number[]) => ({ year, start: `${year}-${start}`, end: `${year}-${start}`, points, final: points[points.length - 1] });
    res.json({
      ticker: req.query.ticker, startMMDD: start, days, asOf: "2026-03-04",
      years: SLOPES.map((sl, k) => yr(2016 + k, Array.from({ length: days + 1 }, (_, d) => d * sl))),
      current: req.query.ticker === "BBB" ? null : yr(2026, [0, -0.2, -0.4, -0.3]),
    });
  });
  // Seasonal Rank's "Does it stay the course?" (POST /api/performance/seasonal-course-study): the six cells, bullish
  // windows at halfway clearly above the random ones (40 and 200 cases), bearish ones too few to say.
  app.post("/api/performance/seasonal-course-study", (req, res) => {
    site.coursePosts.push(req.body);
    const st = (n: number, finished: number | null, rest: number | null = null, restT: number | null = null) => ({ n, finished, rest, restT });
    const cell = (side: "bull" | "bear", at: number) => ({
      side, at, against: side === "bull" ? st(40, 62.5, 1.23456, 2.3456) : st(10, 50, -0.5, -0.8), onTrack: st(60, 70), all: st(100, 67),
      placeboAgainst: side === "bull" ? st(200, 45, 0.20001, 0.5) : st(50, 48, 0.1, 0.2), placeboOnTrack: st(300, 55), placeboAll: st(500, 52),
    });
    res.json({ cells: (["bull", "bear"] as const).flatMap((side) => [0.25, 0.5, 0.75].map((at) => cell(side, at))), names: 2, windows: 340, testYears: [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025], ms: 812 });
  });
  // Event Lab's event returns (server/routes.ts): a row a name, windows in trading days, the names asked for only.
  app.get("/api/performance/event-returns", (req, res) => {
    note(req);
    const only = String(req.query.tickers ?? "").split(",").filter(Boolean);
    const pre = req.query.kind === "earnings" ? [-21, -10, -5, -1] : [], windows = [...pre, 1, 5, 10, 21, 63];
    res.json(names.filter((n) => !only.length || only.includes(n.ticker)).map((n) => ({
      ticker: n.ticker, name: n.name, eventType: req.query.kind, eventCount: n.ticker === "CCC" ? 0 : 60,
      avg: Object.fromEntries(windows.map((w) => [w, n.ticker === "CCC" ? null : w / 10 + 0.123456])), winRate: Object.fromEntries(windows.map((w) => [w, n.ticker === "CCC" ? null : 55.5555])),
      median: Object.fromEntries(windows.map((w) => [w, n.ticker === "CCC" ? null : w / 20])),
    })));
  });
  app.get("/api/macro/catalog", (_req, res) => void res.json([
    { id: "DGS10", label: "10-Year Treasury Yield", category: "Rates", unit: "%", freq: "D", cached: true, lastUpdate: "2026-12-25T02:41:35.639Z", lastObs: "2026-12-22" },
    { id: "SPREAD_10Y_2Y", label: "10Y-2Y Spread", category: "Spreads", unit: "%", seriesA: "DGS10", seriesB: "DGS2", computed: true, cached: true, lastUpdate: null, lastObs: "2026-12-22" },
    { id: "CPIAUCSL", label: "Consumer Price Index", category: "Inflation", unit: "index", freq: "M", cached: true, lastUpdate: null, lastObs: "2026-11-01" },
  ]));
  app.get("/api/macro/series", (req, res) => {
    note(req);
    res.json(Object.fromEntries(String(req.query.ids).split(",").map((id) => [id, id === "DGS10" ? { data: line(60, (i) => 4 + i / 100), meta: { id, label: "10-Year Treasury Yield", unit: "%" } } : id === "EMPTY" ? { data: [], meta: { id, label: "Not fetched yet" } } : { data: [], meta: { id, label: id, error: "Unknown series" } }])));
  });
  app.get("/api/yc/health", (_req, res) => void res.json({ ok: true, endDate: "2026-12-22", lastUpdated: "2026-12-23T08:00:00Z", tickers: 2 }));
  app.get("/api/yc/curve-ranking", (_req, res) => void res.json({ rankings: [
    { ticker: "BBB", sector: "Office REITs", n_obs: 4000, corr_vs_2y: 0.0878026, corr_vs_5y: 0.137, corr_vs_10y: 0.1898187, corr_vs_spread: 0.1610047, r_vs_spread: 0.1610047, beta_vs_spread: 0.0874247, r2_spread: 0.02, annualized_vol: 32.4, corr_spread_1y: -0.1468, corr_spread_3y: null, significant: true, rank: 1 },
    { ticker: "AAA", sector: "Office REITs", n_obs: 3000, corr_vs_2y: -0.1, corr_vs_5y: -0.2, corr_vs_10y: -0.3123456, corr_vs_spread: -0.05, r_vs_spread: -0.05, beta_vs_spread: -0.01, r2_spread: 0.002, annualized_vol: 20, corr_spread_1y: 0.1, corr_spread_3y: 0.02, significant: false, rank: 2 },
  ] }));
  // Yield Correlation's dashboard (server/yieldCorr.ts buildDashboard's shape): 300 days from 2025-10-01, the rolling
  // lines empty for their first 60, the 10-year correlation rising by 0.001 a day, the regime rising after day 126.
  app.get("/api/yc/dashboard", (req, res) => {
    site.ycAsked.push(String(req.url).replace(/^[^?]*\?/, ""));
    const t = String(req.query.ticker || "VNQ").toUpperCase();
    if (!["AAA", "BBB", "VNQ"].includes(t)) return void res.status(404).json({ error: "unknown ticker", ticker: t });
    const dates = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2025, 9, 1) + i * 864e5).toISOString().slice(0, 10));
    const on = (i: number, v: number) => (i < 60 ? null : v);
    res.json({
      metadata: { startDate: dates[0], endDate: dates[299], dataPoints: 300, lastUpdated: "2026-12-23T08:00:00Z", window: Number(req.query.window), ticker: t, ...(req.query.freq ? { bars: 60, windowBars: 50 } : {}) },
      tickers: ["AAA", "BBB", "VNQ"],
      timeSeries: dates.map((date, i) => ({ date, yield2y: 4 + i / 1000, yield5y: 4.1, yield10y: 4.2 + i / 3000, realYield10y: 1.9, breakeven10y: 2.3, reit: 100 + i })),
      correlationMatrix: { reit_vs_2y: -0.1234567, reit_vs_5y: -0.2, reit_vs_10y: -0.3, yield2y_vs_5y: 0.9, yield2y_vs_10y: 0.8, yield5y_vs_10y: 0.95 },
      autocorrelationAdjusted: [{ pair: `${t} vs 10Y`, raw_correlation: -0.3, raw_n: 299, effective_n: 280, adjusted_se: 0.0571234, t_stat: -5.2512, p_value: 0.0000012, ci_lower: -0.41, ci_upper: -0.19, significant: true }],
      rollingCorrelations: dates.map((date, i) => ({ date, reit_vs_2y: on(i, -0.1), reit_vs_5y: on(i, -0.2), reit_vs_10y: on(i, -0.5 + i / 1000) })),
      adjustedRollingCorrelations: dates.map((date, i) => ({ date, adj_r_2y: null, adj_r_5y: null, adj_r_10y: null, sig_upper: on(i, 0.12), sig_lower: on(i, -0.12) })),
      rollingCurveCorr: dates.map((date, i) => ({ date, corr_10y2y: on(i, 0.05), corr_5y2y: 0.04, corr_10y5y: 0.03, sig_upper: null, sig_lower: null })),
      rollingBeta: dates.map((date, i) => ({ date, beta_2y: -0.01, beta_5y: -0.02, beta_10y: on(i, -0.03 - i / 100000), r2_2y: 0.01, r2_5y: 0.02, r2_10y: 0.09 })),
      spreadSensitivity: dates.map((date, i) => ({ date, corr_vs_spread: on(i, 0.07), spread: 0.45 })),
      realRateSensitivity: dates.map((date, i) => ({ date, corr_vs_real: on(i, -0.25), corr_vs_breakeven: on(i, 0.1), realYield: 1.9, breakeven: 2.3 })),
      earningsYieldSpread: [{ date: dates[299], reitCumReturn: 12.5, treasuryCumReturn: 3.25, spread: 9.25, yield10y: 4.35 }],
      regimeCorrelations: {
        correlations: [{ regime: "rising", count: 174, r_vs_2y: -0.2, r_vs_5y: -0.3, r_vs_10y: -0.4 }, { regime: "all", count: 300, r_vs_2y: -0.1, r_vs_5y: -0.2, r_vs_10y: -0.3 }],
        timeSeries: dates.map((date, i) => ({ date, regime: i < 126 ? null : "rising", yieldChange: i < 126 ? null : 55 })),
      },
    });
  });
  app.get("/api/yc/sector-heatmap", (_req, res) => void res.json({ sectors: [{ sector: "Office REITs", tickers: ["AAA", "BBB"], r_vs_2y: -0.0061, r_vs_5y: -0.0315, r_vs_10y: -0.0612634, r_vs_spread: 0.0555 }] }));
  app.get("/api/rs-ratings", (req, res) => void res.json({ frame: req.query.frame ?? "daily", computedAt: "2026-12-24T09:00:00Z", asOf: "2026-12-23", count: req.query.frame === "monthly" ? 0 : 4, ratings: req.query.frame === "monthly" ? null : { AAA: 91, BBB: 40, ZZZ: 99, YYY: 91 }, status: {} }));
  app.post("/api/liquidity/adv", (req, res) => {
    note(req);
    const full = { advUsdMM: 123.456789, medianUsdMM: 100.5, p25UsdMM: 80, advShares: 1.5, lastClose: 70.123456789, currency: "USD", days: 90, asOf: "2026-12-23", window: 90, computedAt: "" };
    const none = { advUsdMM: null, medianUsdMM: null, p25UsdMM: null, advShares: null, lastClose: null, currency: null, days: 0, asOf: "2025-01-03", window: 90, computedAt: "" };
    res.json({ window: req.body.window ?? 90, results: Object.fromEntries((req.body.tickers as string[]).map((t) => [t, t === "CCC" ? { ...none, stale: true } : t === "OFF" ? { ...none, asOf: null } : full])) });
  });
  // "Run now" on Daily Ranks, Nightly Screens, Chart says, the Setups log and Vs models: each answers at once.
  app.delete("/api/daily-ranks/setups/:id", (req, res) => {
    if (req.params.id !== "1") return void res.status(404).json({ error: "unknown setup" });
    site.runs.push({ path: req.path, body: { method: req.method } });
    res.json({ ok: true });
  });
  app.post("/api/daily-ranks/setups/:id/run", (req, res) => {
    if (req.params.id !== "1") return void res.status(404).json({ error: "unknown setup" });
    site.runs.push({ path: req.path, body: req.body });
    res.json({ started: true, state: { running: 1, queued: [], nextScheduledAt: null } });
  });
  app.post("/api/alerts/run", (req, res) => { site.runs.push({ path: req.path, body: req.body }); res.json({ started: true, run: { running: true } }); });
  app.post("/api/abs-direction/run", (req, res) => { site.runs.push({ path: req.path, body: req.body }); res.json({ started: true }); });
  app.post("/api/setups-log/run", (req, res) => { site.runs.push({ path: req.path, body: req.body }); res.json({ started: false, state: { running: true } }); });
  app.post("/api/vs-models/run", (req, res) => { site.runs.push({ path: req.path, body: req.body }); res.json({ started: true, state: { running: true } }); });
  app.get("/api/prefs/:key", (req, res) => void res.json({ key: req.params.key, value: site.prefs.get(req.params.key) ?? null }));
  app.post("/api/prefs/:key", (req, res) => { site.prefs.set(req.params.key, req.body.value); res.json({ ok: true, key: req.params.key }); });
  // Batch 4's routes. A list as an index (server/routes.ts /api/basket/series, /weights): what was posted is kept.
  const cover = (yahoo: string[]) => ({ requested: 2, workbook: 2 - yahoo.length, yahoo, unpriced: [], pending: [], weightNote: null });
  app.post("/api/basket/series", (req, res) => {
    note(req);
    const t: string[] = req.body.basket?.tickers ?? [];
    if (t.includes("NOPE")) return void res.json({ closes: [], highs: [], lows: [], opens: [], volumes: [], priceDates: [], coverage: { ...cover([]), requested: 1, workbook: 0, unpriced: ["NOPE"] } });
    const priceDates = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
    if (req.body.metric) return void res.json({ closes: priceDates.map((_, i) => 0.03 + i / 10000), priceDates, metric: req.body.metric });
    // The real route's shape: the index's candles as parallel arrays (the same bars /api/basket/ohlc answers as rows).
    res.json({ coverage: cover([]), closes: priceDates.map((_, i) => 100 + i), opens: priceDates.map((_, i) => 99.5 + i), highs: priceDates.map((_, i) => 101 + i), lows: priceDates.map((_, i) => 99 + i), volumes: priceDates.map((_, i) => 1000.4 + i), priceDates });
  });
  app.post("/api/basket/weights", (req, res) => {
    note(req);
    const latest = { date: "2026-10-27", weights: { AAA: 0.61234567, CCC: 0.38765433 } };
    res.json({
      weighting: req.body.basket?.weighting ?? "equal", rebalance: req.body.basket?.rebalance ?? "none", sources: {}, latest, asOf: null,
      point: { date: "2026-01-01", reason: "start", weights: {}, basis: {} }, holdings: req.body.asOf ? { date: "2026-06-30", weights: { AAA: 0.55, CCC: 0.45 } } : latest, schedule: [], coverage: cover(["CCC"]),
    });
  });
  app.post("/api/alerts/hits/read", (req, res) => { kept(req); res.json({ ok: true }); });
  app.get("/api/alerts/hits", (req, res) => {
    note(req);
    const hit = (id: number, subject: string, direction: number, readAt: string | null) => ({ id, alertId: 3, alertName: "Slope turns", screenId: "ma-slope", route: "/ma-slope", runAt: "2026-12-23T22:45:10.000Z", readAt, key: `${subject}|${direction}`, subject, label: direction > 0 ? "▲ slope flip · EMA 50" : "▼ slope flip · EMA 50", direction, date: "2026-12-23", detail: "slope 0.41" });
    res.json({ hits: [hit(11, "AAA", 1, null), { ...hit(12, "AAA/BBB", -1, "2026-12-24T08:00:00.000Z"), date: undefined, detail: undefined }], total: 7 });
  });
  // The Setups log (server/setupsLog): a log with two month-ends, the newest with calls at 21 days and no model yet at 63.
  const setupsLog = {
    id: 3, name: "Office setups", spec: { legs: ["AAA", "BBB", "CCC"], settings: { maDType: "EMA", maDLen: 50, maWType: "EMA", maWLen: 20, zMin: 1, aggregation: "mean", market: true } }, createdAt: "2026-10-19T11:37:03.952Z",
    startFrom: "2026-10-19", active: true, lastRunAt: "2026-12-24T22:35:00.000Z", lastStatus: "nothing due · next month-end 2026-12-31",
    entries: [{ id: 1, asOf: "2026-10-30", loggedAt: "2026-10-30T21:49:00.000Z", late: false, manual: false, engine: "v1", legs: 3, ms: 10 }, { id: 2, asOf: "2026-11-30", loggedAt: "2026-12-01T09:00:00.000Z", late: true, manual: false, engine: "v1", legs: 3, ms: 12 }],
  };
  app.get("/api/setups-log", (_req, res) => void res.json({ logs: [setupsLog], state: { running: false, nextScheduledAt: "2026-12-25T22:35:00.000Z", lastSummary: null, lastFinishedAt: null, nextMonthEnd: "2026-12-31" } }));
  // The page's Pause / Resume / rename and Delete, as server/setupsLog answers them.
  app.post("/api/setups-log/:id/update", (req, res) => {
    kept(req);
    if (req.params.id !== String(setupsLog.id)) return void res.status(404).json({ error: "unknown log" });
    // A changed copy: the read tests share the log as it is.
    const log = { ...setupsLog, ...(typeof req.body.name === "string" && req.body.name.trim() ? { name: req.body.name.trim() } : {}) };
    if (typeof req.body.active === "boolean" && req.body.active !== log.active) Object.assign(log, { active: req.body.active }, req.body.active ? { startFrom: "2026-12-26" } : {});
    res.json({ log, state: {} });
  });
  app.post("/api/setups-log/:id/delete", (req, res) => { kept(req); res.json({ ok: true }); });
  app.get("/api/setups-log/:id/entries", (req, res) => {
    if (req.params.id !== "3") return void res.status(404).json({ error: "unknown log" });
    const payload = (asOf: string) => ({
      asOf, engine: "v1", legs: ["AAA", "BBB", "CCC"], dropped: ["HELD"], zMin: 1, aggregation: "mean", marketUsed: true, close: [10, 20, 30], legDist: [1, 2, 3], legPct: [0.1, 0.5, 0.9],
      horizons: [
        // [i, j, edge bp, z], signed toward leg i: AAA over BBB, a small one under the call line, CCC over BBB.
        { h: 21, modelDates: 24, allPairs: true, pairs: [[0, 1, 35.5, 1.8], [0, 2, -12, -0.4], [1, 2, -50.25, -2.2]], order: [0, 2, 1], score: [0.9, -0.7, 0.1] },
        { h: 63, modelDates: null, allPairs: true, pairs: [], order: [], score: [] },
      ],
      ms: 12,
    });
    res.json({ entries: setupsLog.entries.map((e) => ({ ...e, payload: payload(e.asOf) })) });
  });
  app.get("/api/vs-models/state", (_req, res) => void res.json({ running: false, nextScheduledAt: "2026-12-25T23:15:00.000Z", lastSummary: null, lastFinishedAt: null, mode: site.vsMode }));
  // Your HARSI pullback (server/harsiSetup.ts): AAA a full long setup, the pair three parts of a short, HELD no reading.
  app.post("/api/harsi-setup", (req, res) => {
    note(req);
    const side = (met: number, other: number | null) => ({ parts: { pulled: met > 0, turning: met > 1, trend: met > 2, daily: met > 3 }, met, setup: met === 4, extreme: 31.23456789, extremeAgo: 5, otherAgo: other });
    const reading = (long: number, short: number) => ({ day: req.body.asOf ?? "2026-12-23", week: "2026-12-18", wHarsi: 4.123456789, wGreen: long >= short, wPrice: 50, emaFast: 49, emaSlow: 48, emaFastBefore: 47, emaSlowBefore: 46, dHarsi: -3.5, long: side(long, 1), short: side(short, null) });
    res.json({ answers: (req.body.charts as string[][]).map((c) => (c[0] === "HELD" ? { reading: null, bars: 30 } : c[0] === "NOPE" ? { reading: null, bars: 0, error: "NOPE: no prices: FMP has none" } : { reading: c.length === 2 ? reading(0, 3) : reading(4, 0), bars: 2520 })) });
  });
  // The Universe page's tags (server/routes.ts /api/ticker-labels): a key is a workbook ticker or a Global row id.
  app.get("/api/ticker-labels", (_req, res) => void res.json(site.tags));
  // Batch 5's writes, each kept as the route keeps it; what was posted goes to site.runs.
  const kept = (req: express.Request) => site.runs.push({ path: req.path, body: req.body });
  app.post("/api/ticker-labels/columns", (req, res) => { kept(req); site.tags.columns.push({ id: req.body.id, name: req.body.name, createdAt: 3 }); res.json(site.tags); });
  app.post("/api/ticker-labels/columns/:id", (req, res) => {
    kept(req);
    const col = site.tags.columns.find((c) => c.id === req.params.id);
    if (!col) return void res.status(404).json({ error: "No such tag column" });
    col.name = req.body.name;
    res.json(site.tags);
  });
  app.post("/api/ticker-labels/columns/:id/delete", (req, res) => {
    kept(req);
    site.tags.columns = site.tags.columns.filter((c) => c.id !== req.params.id);
    delete site.tags.values[req.params.id];
    res.json(site.tags);
  });
  app.post("/api/ticker-labels/values/_bulk", (req, res) => {
    kept(req);
    const col = (site.tags.values[req.body.column] ??= {});
    for (const k of req.body.keys as string[]) { if (req.body.value) col[k] = req.body.value; else delete col[k]; }
    res.json({ ok: true, count: req.body.keys.length });
  });
  app.post("/api/ticker-labels/values", (req, res) => {
    kept(req);
    if (!site.tags.columns.some((c) => c.id === req.body.column)) return void res.status(404).json({ error: "No such tag column" });
    const col = (site.tags.values[req.body.column] ??= {});
    if (req.body.value) col[req.body.key] = req.body.value; else delete col[req.body.key];
    res.json({ ok: true });
  });
  app.post("/api/classification-overrides/:ticker/delete", (req, res) => { kept(req); delete site.overrides!.overrides[req.params.ticker.toUpperCase()]; res.json({}); });
  app.post("/api/classification-overrides/:ticker", (req, res) => { kept(req); site.overrides!.overrides[req.params.ticker.toUpperCase()] = req.body.overrides; res.json({}); });
  app.get("/api/annotations", (req, res) => void res.json(site.notes.filter((n) => !req.query.ticker || n.ticker === req.query.ticker)));
  app.post("/api/annotations", (req, res) => {
    kept(req);
    if (!req.body.ticker || !req.body.date || !req.body.text) return void res.status(400).json({ error: "ticker, date, and text are required" });
    const note = { id: site.notes.length + 1, ...req.body, createdAt: "t", updatedAt: "t" };
    site.notes.push(note);
    res.json(note);
  });
  // The routes' own answers: the note as saved, { ok: true }, a 404 for an id that isn't there.
  app.post("/api/annotations/:id/update", (req, res) => {
    kept(req);
    const n = site.notes.find((x) => x.id === Number(req.params.id));
    if (!n) return void res.status(404).json({ error: "Annotation not found" });
    Object.assign(n, req.body, { updatedAt: "t2" });
    res.json(n);
  });
  app.post("/api/annotations/:id/delete", (req, res) => {
    kept(req);
    const i = site.notes.findIndex((x) => x.id === Number(req.params.id));
    if (i < 0) return void res.status(404).json({ error: "Annotation not found" });
    site.notes.splice(i, 1);
    res.json({ ok: true });
  });
  // Charts' saved charts: the routes' own shapes (server/routes.ts "Custom Charts").
  app.get("/api/custom-charts", (_req, res) => void res.json(site.charts));
  app.post("/api/custom-charts", (req, res) => {
    kept(req);
    if (!req.body.name || req.body.state === undefined) return void res.status(400).json({ error: "name and state are required" });
    const chart = { id: Math.max(0, ...site.charts.map((c) => c.id)) + 1, name: req.body.name, state: JSON.stringify(req.body.state), created_at: "t", updated_at: "t", data_mode: "factset", dataMode: "factset" };
    site.charts.unshift(chart);
    res.json(chart);
  });
  app.post("/api/custom-charts/:id/update", (req, res) => {
    kept(req);
    const chart = site.charts.find((c) => c.id === Number(req.params.id));
    if (!chart) return void res.status(404).json({ error: "Chart not found" });
    if (req.body.name !== undefined) chart.name = req.body.name;
    if (req.body.state !== undefined) chart.state = JSON.stringify(req.body.state);
    res.json(chart);
  });
  app.post("/api/custom-charts/:id/delete", (req, res) => { kept(req); site.charts = site.charts.filter((c) => c.id !== Number(req.params.id)); res.json({ ok: true }); });
  app.get("/api/ranking-templates", (_req, res) => void res.json(site.templates));
  app.post("/api/ranking-templates", (req, res) => { kept(req); const t = { id: site.templates.length + 1, label: req.body.label }; site.templates.push(t); res.json(t); });
  app.post("/api/ranking-templates/:id/delete", (req, res) => {
    kept(req);
    const i = site.templates.findIndex((t) => t.id === Number(req.params.id));
    if (i < 0) return void res.status(404).json({ error: "Template not found" });
    site.templates.splice(i, 1);
    res.json({ ok: true });
  });
  // server/routes.ts's screener presets: the conditions stored as JSON, ordered by label.
  app.get("/api/screener-presets", (_req, res) => void res.json([...site.screenerPresets].sort((x, y) => x.label.localeCompare(y.label))));
  app.post("/api/screener-presets", (req, res) => {
    kept(req);
    const p = { id: Math.max(0, ...site.screenerPresets.map((x) => x.id)) + 1, label: req.body.label, conditions: JSON.stringify(req.body.conditions), createdAt: new Date().toISOString() };
    site.screenerPresets.push(p);
    res.json(p);
  });
  app.post("/api/screener-presets/:id/delete", (req, res) => {
    kept(req);
    const i = site.screenerPresets.findIndex((x) => x.id === Number(req.params.id));
    if (i < 0) return void res.status(404).json({ error: "Preset not found" });
    site.screenerPresets.splice(i, 1);
    res.json({ ok: true });
  });
  // server/setupsLog: the spec normalised (legs sorted, the default settings), a running twin answered and not started.
  app.post("/api/setups-log", (req, res) => {
    kept(req);
    const legs = [...new Set(req.body?.spec?.legs as string[] ?? [])].sort();
    if (legs.length < 3) return void res.status(400).json({ error: "spec needs 3–300 legs" });
    const twin = legs.join() === setupsLog.spec.legs.join();
    res.json({ log: twin ? setupsLog : { id: 4, name: req.body.name ?? `Setups log · ${legs.length} names`, spec: { legs, settings: setupsLog.spec.settings }, startFrom: "2026-12-24", active: true, entries: [] }, existing: twin, state: { nextMonthEnd: "2026-12-31" } });
  });
  app.get("/api/excluded-tickers/:ns", (req, res) => void res.json({ tickers: site.excluded[req.params.ns] ?? [] }));
  app.post("/api/excluded-tickers/:ns/_bulk", (req, res) => { kept(req); site.excluded[req.params.ns] = [...new Set([...(site.excluded[req.params.ns] ?? []), ...req.body.tickers])]; res.json({ tickers: site.excluded[req.params.ns] }); });
  app.post("/api/excluded-tickers/:ns/_clear", (_req, res) => void res.status(500).json({ error: "a tool cleared every hidden name" }));
  app.post("/api/excluded-tickers/:ns/:ticker/delete", (req, res) => { kept(req); site.excluded[req.params.ns] = (site.excluded[req.params.ns] ?? []).filter((t) => t !== req.params.ticker); res.json({}); });
  app.post("/api/excluded-tickers/:ns/:ticker", (req, res) => { kept(req); site.excluded[req.params.ns] = [...new Set([...(site.excluded[req.params.ns] ?? []), req.params.ticker])]; res.json({}); });
  app.get("/api/data/status", (_req, res) => void res.json({ tickers: 4, dates: 4272, lastDate: "2026-12-24", workbookLastDate: "2026-12-11", pricesExtendedThrough: "2026-12-24", pricesExtendedNames: 3, pricesSkippedNames: 1, lastUpdated: "2026-12-25T07:16:45.224Z", mode: "factset", dataStamp: "x" }));
  app.get("/api/source-health", (_req, res) => void res.json({
    checkedAt: "2026-12-25T07:17:58.565Z", dataMode: "factset", fred: { series: 123, ok: 122, overdue: ["DGS10"] }, yieldCorr: { endDate: "2026-12-24", tickers: 4, building: false },
    weekendBars: { dropped: 0 }, adv: { nightly: { lastError: null }, entries: 9572, stale: 34, newestAsOf: "2026-12-24" }, earnings: { cacheAgeHours: 10, upcoming: 7763 },
    finraShortInterest: { latestSettlement: "2026-12-15", names: 4, covered: 4, lastRun: { at: "2026-12-25T07:16:18.311Z", ok: true, message: "no new reports" }, lastError: "" },
  }));
  app.get("/api/series-audit", (_req, res) => void res.json({
    generatedAt: "2026-12-25T07:17:51.343Z", lastDate: "2026-12-24", tickers: 4, staleTickers: ["HELD"],
    staleSeries: { "FFO (guidance NQ)": [{ ticker: "BBB", lastDate: "2026-02-11" }, { ticker: "AAA", lastDate: "2025-02-11" }], "AFFO LTM": [{ ticker: "CCC", lastDate: "2026-09-29" }] },
    heldEv: { asOf: "2026-12-11", metrics: ["EV/EBITDA FY2"] }, derivedMissing: [{ metric: "Volume", sources: ["Volume (shares)"] }], unclassifiedPriceLike: [],
    macroCalendar: [{ type: "CPI", lastScheduled: "2026-12-10", needsUpdate: true }, { type: "FOMC", lastScheduled: "2027-12-08", needsUpdate: false }], newSinceLast: { staleTickers: [], staleSeries: [] },
  }));
  app.get("/api/price-sources", (_req, res) => void res.json({ mode: "factset", running: null, scheduled: true, report: site.priceReport }));
  app.get("/api/workbook-prices", (_req, res) => void (site.workbookPrices === "down" ? res.status(500).json({ error: "the extension state couldn't be read" }) : res.json(site.workbookPrices)));
  // Data Management's "Data sources": two uploads, one 2½ days old, one a month.
  app.get("/api/data/sources", (_req, res) => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const recent = ago(2.5), old = ago(30.5);
    res.json({
      sources: { AAA: { workbook: "reits.xlsx", uploadedAt: recent, dates: 4000, metrics: 90, fileSize: 1_500_000 }, ZED: { workbook: "reits.xlsx", uploadedAt: recent, dates: 4000, metrics: 90, fileSize: 1_000_000 }, BBB: { workbook: "old.xlsx", uploadedAt: old, dates: 10, metrics: 2, fileSize: 900 } },
      workbooks: [{ name: "reits.xlsx", uploadedAt: recent, tickers: ["AAA", "ZED"], totalSize: 2_500_000 }, { name: "old.xlsx", uploadedAt: old, tickers: ["BBB"], totalSize: 900 }],
    });
  });
  // Nightly Screens (server/alerts/index.ts).
  app.get("/api/alerts", (_req, res) => void res.json({ alerts: site.screens.map((a) => ({ ...a, unread: a.id === 3 ? 2 : 0 })), run: { running: false, nextScheduledAt: "2026-12-24T22:45:00.000Z" }, inboxWaiting: 0 }));
  // Performance › Regimes (server/routes.ts): the spec as the page sends it, rows flat as flattenStats / flattenAfter write them.
  app.get("/api/performance/regimes", (req, res) => {
    const spec = JSON.parse(String(req.query.spec));
    site.regimeSpecs.push(spec);
    const spec2 = req.query.spec2 ? JSON.parse(String(req.query.spec2)) : null;
    if (spec2) site.regimeSpecs.push(spec2);
    const three = spec.mode === "direction";
    // Today's spell, per horizon and basis (shared/macroRegimes regimeCourseAll): AAA on track, BBB against its usual way.
    const course = (against: boolean, n: number, k: number, rest: number) => ({ day: 20, days: 21, soFar: 1, against, n: 9, nAgainst: against ? n : 3, recovered: against ? k : 1, nOnTrack: against ? 6 : n, held: against ? 4 : k, restMean: rest, restMedian: rest, nDeep: 2, deepFinished: 1, deepRestMean: null, dir: 1 });
    const row = (ticker: string, subindustry: string, up: number, down: number) => ({
      ticker, name: ticker, subindustry, lastClose: 10,
      spread: up - down, spreadRel: (up - down) / 2, luck: 0.04, luckRel: 0.5,
      s0Ann: up, s0AnnRel: up / 2, s0Days: 900, s0Ep: 7, s1Ann: down, s1AnnRel: down / 2, s1Days: 800, s1Ep: 6, s2Ann: 3.21, s2AnnRel: 0.1, s2Days: 300, s2Ep: 9,
      rankScore: 1.23456, rankAvg: 0.812345, rankBlocks: 40, rankScoreRel: -0.5, rankAvgRel: -0.1, rankBlocksRel: 40,
      a0Starts: 7, a0h5Avg: 0.5, a0h5Win: 57.1, a0h5N: 7, a0h5Edge: 0.2, a0h21Avg: 1.5, a0h21Win: 71.4, a0h21N: 7, a0h21Edge: 0.9, a0h63Avg: 4, a0h63Win: 66.7, a0h63N: 6, a0h63Edge: 1.1, a0h126Avg: null, a0h126Win: null, a0h126N: 0, a0h126Edge: null,
      a1Starts: 6, a1h21Avg: -2, a1h21Win: 33.3, a1h21N: 6, a1h21Edge: -2.5,
      ...(ticker === "AAA" ? { course: { 21: { abs: course(false, 5, 4, 1.234567), rel: null } } } : ticker === "BBB" ? { course: { 21: { abs: course(true, 4, 4, -0.5), rel: null }, 63: { abs: course(true, 2, 0, -3), rel: null } } } : {}),
      // Crossed: each pair of states (k = a × 3 + b).
      ...(spec2 ? { s3Ann: up - 1, s3AnnRel: 0, s3Days: 500, s3Ep: 4, s4Ann: down + 1, s4AnnRel: 0, s4Days: 300, s4Ep: 3, s6Ann: 1, s6AnnRel: 0, s6Days: 200, s6Ep: 2 } : {}),
    });
    if (spec2) {
      const ab = (a: string) => ["≥ 0%", "< 0%", "—"].map((b) => `${a} / ${b}`);
      return void res.json({
        spec, spec2, names: [...ab("Rising"), ...ab("Falling"), ...ab("Flat")], nStates: 9, valid: [0, 1, 3, 4, 6, 7], cross: { n1: 3, n2: 3 }, asOf: "2026-12-24",
        summary: { today: 0, since: "2026-11-03", daysIn: 51, value: 4.31, metric: 38.5, share: [0.3, 0.2, 0, 0.25, 0.15, 0, 0.1, 0, 0], episodes: [4, 3, 0, 4, 3, 0, 2, 0, 0] },
        rows: [row("AAA", "Office REITs", 12.345678, -4.2), row("BBB", "Office REITs", 2, 9.5), row("HELD", "Retail REITs", 1, 1)],
      });
    }
    res.json({
      spec, spec2: null, names: three ? ["Rising", "Falling", "Flat"] : ["≥ 0%", "< 0%", "—"], nStates: 3, valid: three ? [0, 1, 2] : [0, 1], cross: null, asOf: "2026-12-24",
      summary: { today: 0, since: "2026-11-03", daysIn: 51, value: 4.31, metric: 38.5, share: [0.45, 0.4, 0.15], episodes: [7, 6, 9] },
      rows: [row("AAA", "Office REITs", 12.345678, -4.2), row("BBB", "Office REITs", 2, 9.5), row("HELD", "Retail REITs", 1, 1)],
    });
  });
  // Regimes' two checks (server/routes.ts): the walk forward needs 10 names; the grid is 2 × 2 here.
  app.post("/api/performance/regimes/validate", (req, res) => {
    site.regimePosts.push({ path: "validate", body: req.body });
    const n = (req.body.tickers as string[]).length, rel = req.body.basis !== "abs";
    if (n < 10) return void res.status(400).json({ error: `Need at least 10 names${rel ? " with subindustry peers" : ""} in scope (have ${n})` });
    res.json({
      real: [{ h: 21, dates: 119, icMean: 0.0412345, icT: 2.6, icHit: 58.8235, lsMean: 0.6123456, lsT: 2.1 }, { h: 63, dates: 117, icMean: 0.01, icT: 0.4, icHit: 51.3, lsMean: 0.2, lsT: 0.3 }],
      placebo: [], placeboMedAbsT: [1.1, null], names: n, rebalances: 120, from: "2016-12-30", to: "2026-11-30", basis: rel ? "rel" : "abs", ms: 1234,
    });
  });
  app.post("/api/performance/regimes/sensitivity", (req, res) => {
    site.regimePosts.push({ path: "sensitivity", body: req.body });
    const one = typeof req.body.ticker === "string" && (req.body.tickers as string[]).includes(req.body.ticker);
    const cell = (i: number, j: number, ok: boolean, eps: [number, number], med: number | null, current = false) => ({
      i, j, current, ok, episodes: eps, share: [0.456789, 0.4], medSpread: med, medSpreadRel: med == null ? null : med / 2, posShare: 66.6667, posShareRel: 50, names: 2,
      ...(one ? { one: { spread: med == null ? null : med * 10, spreadRel: null, luck: 0.0312, luckRel: null } } : {}),
    });
    res.json({
      spec: req.body.spec, names: (req.body.tickers as string[]).length, ticker: one ? req.body.ticker : null,
      axes: { rowLabel: "Look-back", colLabel: "Band", rows: [{ label: "63d", patch: { lookbackDays: 63 } }, { label: "91d", patch: { lookbackDays: 91 } }], cols: [{ label: "±15bp", patch: { band: 15 } }, { label: "±25bp", patch: { band: 25 } }] },
      cells: [cell(0, 0, true, [2, 5], 4.12345), cell(0, 1, true, [7, 6], -1.5), cell(1, 0, false, [0, 0], null), cell(1, 1, true, [7, 6], 2.5, true)],
    });
  });
  // Trying a screen: the site's own store (server/alerts/tryRun.ts) on a stand-in for the worker.
  const startTry = (res: express.Response, job: { alertId: number } | { screenId: string; spec: unknown }, fresh: boolean) => {
    try { res.json({ try: tryRuns.start(tryKey(job), job, { fresh, dataDate: "2026-12-24" }) }); }
    catch (e) { res.status(409).json({ error: (e as Error).message }); }
  };
  app.post("/api/alerts/try", (req, res) => {
    site.tryPosts.push(req.body);
    if (typeof req.body?.screenId !== "string" || !req.body.spec) return void res.status(400).json({ error: "screenId and spec are required" });
    startTry(res, { screenId: req.body.screenId, spec: req.body.spec }, req.body.fresh === true);
  });
  app.post("/api/alerts/:id/try", (req, res) => {
    const a = site.screens.find((x) => x.id === Number(req.params.id));
    if (!a) return void res.status(404).json({ error: "unknown alert" });
    site.tryPosts.push(req.body);
    startTry(res, { alertId: a.id }, req.body?.fresh === true);
  });
  app.get("/api/alerts/try/:key", (req, res) => void res.json({ try: tryRuns.get(req.params.key) }));
  app.post("/api/alerts", (req, res) => {
    const b = req.body;
    if (typeof b.name !== "string" || typeof b.screenId !== "string" || typeof b.route !== "string" || b.spec == null) return void res.status(400).json({ error: "name, screenId, route and spec are required" });
    const alert = { id: 4 + site.screens.length, name: b.name, screenId: b.screenId, route: b.route, presetKey: b.presetKey ?? null, config: b.config ?? null, spec: b.spec, enabled: true, mode: b.mode === "every" ? "every" : "new", dataMode: "bloomberg", cooldownDays: 5, createdAt: "2026-12-24T00:00:00Z", lastRunAt: null, lastStatus: null, lastHitCount: null };
    site.screens.push(alert);
    res.json({ alert });
  });
  app.post("/api/alerts/:id/update", (req, res) => {
    const a = site.screens.find((x) => x.id === Number(req.params.id));
    if (!a) return void res.status(404).json({ error: "unknown alert" });
    if (typeof req.body.enabled === "boolean") a.enabled = req.body.enabled;
    if (typeof req.body.name === "string") a.name = req.body.name;
    res.json({ alert: a });
  });
  app.post("/api/alerts/:id/delete", (req, res) => { site.screens = site.screens.filter((x) => x.id !== Number(req.params.id)); res.json({ ok: true }); });
  // Events and fundamentals.
  app.get("/api/earnings-calendar", (_req, res) => void res.json([
    { symbol: "BBB.L", date: "2027-01-15", time: "", epsEstimated: null, confirmed: false, tickers: ["BBB"] },
    { symbol: "AAA", date: "2026-12-28", time: "amc", epsEstimated: 1.2345678, confirmed: true, tickers: ["AAA"] },
    { symbol: "CCC", date: "2027-03-30", time: "bmo", epsEstimated: 2, confirmed: null, tickers: ["CCC"] }, { symbol: "OLD", date: "2026-12-01", time: "bmo", epsEstimated: 1, confirmed: true, tickers: ["AAA"] },
  ]));
  app.get("/api/earnings-history/:symbol", (req, res) => {
    if (req.params.symbol === "ERR") return void res.status(500).json({ error: "earnings-history failed" });
    res.json({ symbol: req.params.symbol, fmpSymbol: req.params.symbol, timingPending: false, fetchedAt: 1, rows: req.params.symbol !== "AAA" ? [] : [
      { date: "2026-02-10", time: "amc", epsActual: 1, epsEstimated: 0.9, revenueActual: 100e6, revenueEstimated: 99e6 }, { date: "2026-05-05", time: "amc", epsActual: 1.1, epsEstimated: 1.15, revenueActual: 110e6, revenueEstimated: 112e6 },
      { date: "2026-08-04", time: null, epsActual: 1.23456789, epsEstimated: null, revenueActual: 123456789.123, revenueEstimated: null },
      // As the site's history holds them: the reports still to come, with estimates only.
      { date: "2027-05-04", time: null, epsActual: null, epsEstimated: 1.4, revenueActual: null, revenueEstimated: 130e6 }, { date: "2027-02-09", time: "amc", epsActual: null, epsEstimated: 1.3, revenueActual: null, revenueEstimated: 125e6 },
    ] });
  });
  app.get("/api/dividend-history/:symbol", (req, res) => void res.json({ symbol: req.params.symbol, fmpSymbol: req.params.symbol, fetchedAt: 1, ...(req.params.symbol === "NOKEY" ? { noKey: true } : {}), rows: req.params.symbol !== "AAA" ? [] : [
    { date: "2026-09-12", dividend: 0.55, frequency: "Quarterly" }, { date: "2026-06-12", dividend: 0.5, frequency: "Quarterly" }, { date: "2026-12-12", dividend: 1.2345678, frequency: "Special" },
  ] }));
  // The cells later uploads overwrote, oldest first (server/fundamentals/routes.ts): Q2 2026's revenue twice.
  app.get("/api/fundamentals/:ticker/revisions", (req, res) => {
    if (req.params.ticker !== "AAA") return void res.status(404).json({ error: `No fundamentals for ${req.params.ticker}` });
    const rv = (row: string, cadence: string, period: string, end: string, old: number, nu: number, at: string) => ({ row, cadence, period, end, old, new: nu, uploadedAt: at, workbook: `book-${at.slice(0, 10)}.xlsx` });
    res.json({ ticker: "AAA", revisions: [
      rv("Revenue", "Q", "Q1 2024", "2024-03-30", 99, 100.123456789012, "2026-03-01T10:00:00Z"),
      rv("Revenue", "Q", "Q2 2026", "2026-06-30", 1, 2, "2026-08-01T10:00:00Z"),
      rv("Same-store NOI growth", "FY", "FY2025", "2025-12-31", 0.5, 1, "2026-09-01T10:00:00Z"),
      rv("Revenue", "Q", "Q2 2026", "2026-06-30", 2, 109.123456789012, "2026-11-01T10:00:00Z"),
      rv("Revenue", "FY", "FY2025", "2025-12-31", 0.9, 1, "2026-11-01T10:00:00Z"),
    ] });
  });
  app.get("/api/fundamentals/:ticker", (req, res) => {
    if (req.params.ticker !== "AAA") return void res.status(404).json({ error: `No fundamentals for ${req.params.ticker}` });
    const q = Array.from({ length: 10 }, (_, i) => ({ label: `Q${(i % 4) + 1} ${2024 + Math.floor(i / 4)}`, fiscalYear: 2024 + Math.floor(i / 4), fiscalQuarter: (i % 4) + 1, end: `${2024 + Math.floor(i / 4)}-${String(3 * ((i % 4) + 1)).padStart(2, "0")}-30`, reported: i === 9 ? null : "2026-01-01", stamp: null }));
    const rows = ["Revenue", "Same-store NOI growth", ...Array.from({ length: 25 }, (_, i) => `Row ${i}`)];
    res.json({
      shared: true, ticker: "AAA", sheet: "AAA", fiscalYearEndMonth: 12, fyeSource: "sheet", order: rows,
      periods: { Q: q, FY: [{ label: "FY2024", fiscalYear: 2024, fiscalQuarter: null, end: "2024-12-31", reported: "2025-02-10", stamp: null }, { label: "FY2025", fiscalYear: 2025, fiscalQuarter: null, end: "2025-12-31", reported: "2026-02-10", stamp: null }] },
      values: Object.fromEntries(rows.map((r, k) => [r, { Q: q.map((_, i) => (r === "Same-store NOI growth" && i === 9 ? null : 100 * (k + 1) + i + 0.123456789012)), FY: [k, k + 1] }])),
      metricMeta: Object.fromEntries(rows.map((r, k) => [r, { unit: k === 1 ? "pct" : "usd_m", unitLabel: k === 1 ? "%" : "$M", source: "10-Q", category: k < 2 ? "Income statement" : "Other rows", subcategory: k === 1 ? "Same-store" : "" }])),
    });
  });
  app.get("/api/finra-si", (_req, res) => void res.json({ fetchedAt: "2026-12-23T10:00:00Z", latestSettlement: "2026-12-15", names: 72 }));
  app.get("/api/bars/hourly/:ticker", (req, res) => {
    if (req.params.ticker === "NOPE") return void res.json({ ticker: "NOPE", noHistory: true, bars: [], forming: null, fetchError: "" });
    const t0 = Date.UTC(2026, 11, 23, 14, 30);
    res.json({ ticker: req.params.ticker, bars: Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 3_600_000, o: 10 + i, h: 11 + i, l: 9 + i, c: 10.5 + i, v: i === 29 ? null : 100, day: "2026-12-23" })), forming: req.query.forming === "1" ? { t: t0 + 30 * 3_600_000, o: 40, h: 41, l: 39, c: 40.5, v: 50, day: "2026-12-24" } : null, noHistory: false, fetchError: "" });
  });
  app.get("/api/global-universe/live", (_req, res) => void res.json({ count: 4, records: [
    { ticker: "AAA", name: "Alpha Realty", sector: "Real Estate", nation: "United States" }, { ticker: "GLOB", name: "Global Mining", sector: "Materials", nation: "Australia" },
    { ticker: "GONE", name: "Delisted Real Estate", sector: "Real Estate", listed: false }, { ticker: "REIT2", name: "Second Trust", sector: "Real Estate", nation: "United States" },
    ...site.universeExtra,
  ] }));
  app.post("/api/batch-revision-momentum", (req, res) => void res.json({ data: { AAA: { currentEstimate: 5.5, asOfDate: "2026-12-11", rev30d: 1.23456, rev60d: -2, rev90d: null, trailValues: [1], trailDates: ["x"], rollsRemoved: ["2026-11-02"] } }, metric: req.body.metric }));
  app.post("/api/batch-performance", (req, res) => void res.json({ data: [
    { ticker: "AAA", name: "Alpha Realty", lastClose: 219, "1M": 0.05123456, YTD: -0.1, custom: req.body.customStart ? 0.2 : null, q: { 1: 0.1 } }, { ticker: "BBB", name: "Beta", lastClose: null },
  ] }));
  // The alert section's bridge (POST /api/sa/:module/:fn), with what each action the tools call would answer.
  app.post("/api/sa/:module/:fn", (req, res) => {
    const args = req.body.args as any[], [a] = args;
    const key = `${req.params.module}.${req.params.fn}`;
    saCalls.push({ key, arg: a, args });
    const auditRow = (id: number, at: string, fired: boolean) => ({ id, timestamp: new Date(at), alertId: "a1", alertName: "RSI low · AAA", ticker: "AAA.X", stockName: "Alpha Realty", exchange: "NYSE", timeframe: "daily", action: "", evaluationType: "scheduled", priceDataPulled: true, priceDataSource: "db", conditionsEvaluated: true, alertTriggered: fired, triggerReason: fired ? "rsi(14) < 30" : "", executionTimeMs: 3, cacheHit: false, errorMessage: "" });
    const stat = (days: number) => ({ days, n: 40, ret: 0.012345678, nEdge: 38, excess: 0.004, usual: 0.001, edge: 0.0031234567, median: 0.002, beat: 0.5512345, t: 1.2345678, weeks: 30, halves: [0.001, 0.005] });
    const signal = { id: "daily|rsi(14)[-1] < 30", timeframe: "daily", condition: "rsi(14)[-1] < 30", label: "1D RSI(14) under 30", family: "rsi", read: "up", defaultRead: "up", retired: false, alerts: 3, names: 3, sampleAlertId: "a1", replayProblem: "" };
    const breadthRow = (group: string) => ({ group, names: 3, withData: 3, above: 2, below: 1, aboveEach: [2], pctAbove: 66.666666, pctBelow: 33.333333, pctAboveEach: [66.666666], change1w: -5, change1m: 10, percentile: 40.123456, percentile1y: 55, sparkline: [1, 2, 3] });
    const answer: Record<string, () => unknown> = {
      // Which workbook series a name holds (valuation-actions): AAA (as AAA.X) and BBB share one, CCC's read fails.
      "valuation-actions.getValuationKeys": () => {
        const sym = String(a);
        const k = (key: string, label: string, kind: string) => ({ key, label, kind });
        if (sym === "CCC") throw new Error("CCC: the workbook couldn't be read");
        if (sym === "AAA.X") return { symbol: sym, ticker: "AAA", keys: [k("p_affo_fy1", "P/AFFO (FY1)", "per_close"), k("p_ffo_fy1", "P/FFO (FY1)", "per_close"), k("div_yield", "Dividend Yield", "over_close")] };
        if (sym === "BBB") return { symbol: sym, ticker: "BBB", keys: [k("div_yield", "Dividend Yield", "over_close")], reason: "the alert app doesn't have this name's figures yet: until it does, an alert on them reads no data" };
        return { symbol: sym, ticker: null, keys: [], reason: "not a workbook name: valuations are the workbook's 3 names" };
      },
      "valuation-actions.getWorkbookValuations": () => ({
        names: 3, symbols: ["AAA.X", "BBB", "DDD"],
        keys: [{ key: "div_yield", label: "Dividend Yield", kind: "over_close", names: 3 }, { key: "p_ffo_fy1", label: "P/FFO (FY1)", kind: "per_close", names: 1 }],
      }),
      "universe-actions.matchUniverse": () => ({ matched: (a as string[]).filter((t) => t !== "OFF").map((t) => ({ ticker: t, symbol: t === "AAA" ? "AAA.X" : t })), unmatched: (a as string[]).filter((t) => t === "OFF").map((t) => ({ ticker: t, tried: t })) }),
      "scanner-actions.getIndicatorSeries": () => (a.ticker2 === "BAD" ? { error: "no price data for BAD" } : {
        bars: Array.from({ length: 300 }, (_, i) => ({ time: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString(), open: 1, high: 1, low: 1, close: 1 + i / 100, volume: 0 })),
        series: [], scanStart: 0,
        // As the engine's trace: a reading for each indicator a test names, none for a price column or a number.
        conditions: (a.conditions as string[]).map((c) => {
          const calls = c.match(/[a-z_]+\([^()]*\)/g) ?? [];
          return { condition: c, operands: calls, passes: [false, c.includes("<")], readings: calls.map((operand, k) => ({ operand, values: [null, 41.23456789 + k, null] })) };
        }),
      }),
      "alert-scan-actions.scanTickers": () => {
        if ((a.conditions as string[]).includes("boom(1) > 0")) throw new Error("condition 1: unknown indicator boom");
        const t = a.tickers as string[];
        // A workbook valuation is read only on a name viz sends the series for: here AAA.
        if ((a.conditions as string[]).some((c) => c.includes("valuation("))) {
          const no = t.filter((x) => x !== "AAA");
          return { matches: [], checked: t.length - no.length, unchecked: no.map((ticker) => ({ ticker, reason: "no valuation inputs for p_ffo_fy1" })), unreadable: 0, latestBar: "2026-12-24" };
        }
        // A test the engine can't read on a name leaves that name unchecked, with why.
        if ((a.conditions as string[]).some((c) => c.includes("unreadable("))) return { matches: [], checked: 0, unchecked: t.map((ticker) => ({ ticker, reason: "condition 1: unknown indicator unreadable" })), unreadable: t.length, latestBar: "" };
        const short = t.length > 1 ? [t[t.length - 1]] : [];
        return { matches: t.filter((x) => x.startsWith("A") || x.startsWith("T1")).slice(0, 3).map((x) => ({ ticker: x, date: "2026-12-24", values: "RSI(14)=28.4" })), checked: t.length - short.length, unchecked: short.map((ticker) => ({ ticker, reason: "only 12 bars" })), unreadable: short.length, latestBar: "2026-12-24" };
      },
      // The Scanner's pairs mode: a workbook valuation on a pair is the first leg's ÷ the second's, read only where both
      // legs carry the series (here AAA.X and DDD), and a pair it can't check is named by both legs, as the engine does.
      "scanner-actions.runScan": () => {
        const pairs = (a.pairs ?? []) as { ticker1: string; ticker2: string }[], c = a.conditions as string[], held = new Set(["AAA.X", "DDD"]);
        const why = (p: { ticker1: string; ticker2: string }) => c.some((x) => x.includes("unreadable(")) ? "condition 1: unknown indicator unreadable"
          : c.some((x) => x.includes("valuation(")) && !(held.has(p.ticker1) && held.has(p.ticker2)) ? `condition 1 (${c[0]}): ${held.has(p.ticker1) ? "second" : "first"} leg: no valuations: not a workbook name` : "";
        const no = pairs.filter(why);
        return { data: [], checked: pairs.length - no.length, unchecked: no.map((p) => ({ ticker: p.ticker1, ticker2: p.ticker2, reason: why(p) })) };
      },
      "inbox-actions.listInboxNotifications": () => ({ notifications: [
        { id: 9, createdAt: "2026-12-24T21:00:00Z", source: "scheduler", alertId: "a1", alertName: "RSI low · AAA", ticker: "AAA", pair: "", stockName: "Alpha Realty", timeframe: "1d", conditions: [{ text: "rsi(14) < 30", timeframe: "", met: true, valuesText: "**28.4** vs **30**", readings: [] }], channelIds: [], starred: false, system: null, screen: null },
        { id: 7, createdAt: "2026-12-23T21:00:00Z", source: "scheduler", alertId: "a2", alertName: "Ratio", ticker: "AAA", pair: "AAA/BBB", stockName: "AAA/BBB", timeframe: "1wk", conditions: [], channelIds: [], starred: true, system: null, screen: null },
      ], nextBeforeId: 7, lastReadId: 8 }),
      // The paused filter is the site's own word ("paused" / "running"); the one alert here is paused when asked for paused ones.
      "alert-actions.searchAlerts": () => ({ alerts: [{ alertId: "a1", name: "RSI low · AAA", ticker: "AAA", ticker1: "", ticker2: "", isRatio: false, timeframe: "1d", exchange: "NYSE", combinationLogic: "AND", conditions: { condition_1: { conditions: ["rsi(14) < 30"] } }, lastTriggered: null, paused: (args[0] as { pausedFilter?: string })?.pausedFilter === "paused" }], totalCount: 1, hasNextPage: false }),
      "stock-database-actions.getFullStockMetadata": () => ({ data: [{ symbol: "AAA.X", name: "Alpha Realty Inc", exchange: "NYSE", country: "US" }, { symbol: "BBB", name: "Beta Office", exchange: "NASDAQ", country: "US" }] }),
      // Batch 4's reads of the alert engine. Moments cross the wire as the site sends them (toWire): Dates.
      // After a fire the checker skips the alert for the rest of its exchange's day: the row has no prices on purpose, with
      // the reason since 2026-12-26 and without it before.
      "audit-actions.getAlertHistory": () => toWire([
        { ...auditRow(6, "2026-12-23T22:00:00.000Z", false), priceDataPulled: false, conditionsEvaluated: false, triggerReason: "already_triggered_today" },
        auditRow(1, "2026-12-23T21:00:00.000Z", true), auditRow(2, "2026-12-22T21:00:00.000Z", false),
        { ...auditRow(7, "2026-12-19T22:00:00.000Z", false), priceDataPulled: false, conditionsEvaluated: false },
      ]),
      "alert-history-actions.getTriggerHistoryByTicker": () => toWire(a === "NOPE" ? [] : [auditRow(3, "2026-12-23T21:00:00.000Z", true), { ...auditRow(4, "2026-12-20T21:00:00.000Z", false), priceDataPulled: false, errorMessage: "No data available" }].slice(0, args[1].includeAllEvaluations ? 2 : 1)),
      "audit-actions.getDashboardStatsFromServer": () => { if (site.engineDown) throw new Error("14 UNAVAILABLE"); return { activeAlerts: 12, triggeredToday: 2, watchedSymbols: 9, triggersLast7d: 5, activeAlertsByTimeframe: { hourly: 1, daily: 9, weekly: 2, monthly: 0 }, triggeredTodayByTimeframe: { hourly: 0, daily: 2, weekly: 0, monthly: 0 }, triggersLast7dByTimeframe: { hourly: 0, daily: 5, weekly: 0, monthly: 0 } }; },
      "audit-actions.getTriggerCountByDayFromServer": () => Array.from({ length: a as number }, (_, i) => ({ date: new Date(Date.UTC(2026, 10, 25) + i * 86_400_000).toISOString().slice(0, 10), count: i === 3 ? 2 : i === 10 ? 3 : 0 })),
      "alert-actions.getTopTriggeredAlerts": () => ({ alerts: [
        { alertId: "a1", name: "RSI low · AAA", ticker: "AAA.X", ticker1: "", ticker2: "", isRatio: false, timeframe: "daily" },
        { alertId: "g1", name: "Groups · AAA/BBB", ticker: "", ticker1: "AAA.X", ticker2: "BBB", isRatio: true, timeframe: "1d" },
      ], totalCount: 2, hasNextPage: false, triggerCountByAlertId: { a1: 4 } }),
      "scheduler-actions.getSchedulerStatus": () => ({ status: "running", heartbeat: "2026-12-25T07:20:00.000Z", currentJob: null, lastRun: { exchange: "NYSE", timeframe: "daily", completedAt: "2026-12-24T21:20:00.000Z" }, lastError: null, queueSize: 3, activeWorkers: 1, workerProcesses: 1, queueBreakdown: { pending: 1, scheduled: 2, active: 0, retry: 0, archived: 0 }, queuePaused: false, hourlyPaused: true, dailyPaused: false, weeklyPaused: false, monthlyPaused: false }),
      "audit-actions.getPerformanceMetrics": () => ({ totalChecks: 400, successfulPricePulls: 390, successRate: 97.512345, cacheHitRate: 12.5, avgExecutionTimeMs: 41.23456, totalErrors: 10, errorRate: 2.5, analysisPeriodDays: a }),
      "audit-actions.getFailedPriceData": () => toWire({ rows: [{ alertId: "a9", ticker: "ZZZ.L", stockName: "Zed", exchange: "LSE", timeframe: "daily", assetType: "Stock", failureCount: 7, lastFailure: new Date("2026-12-24T21:05:00.000Z"), avgExecutionTime: 3 }], totalFailedAlerts: 1, totalFailures: 7, failureRate: 1.75, assetTypeBreakdown: [{ assetType: "Stock", failedAlerts: 1, failureCount: 7 }], exchangeBreakdown: [{ exchange: "LSE", failedAlerts: 1, failureCount: 7 }] }),
      "scheduler-actions.listQueueTasks": () => [
        { state: "scheduled", type: "alerts:check", exchange: "NYSE", timeframe: "daily", nextProcessAt: "2026-12-26T21:40:00.000Z", id: "t1" },
        { state: "active", type: "alerts:check", exchange: "LSE", timeframe: "daily", nextProcessAt: null, id: "t2" },
        { state: "pending", type: "alerts:check", exchange: "ASX", timeframe: "hourly", nextProcessAt: null, id: "t3" },
        { state: "scheduled", type: "alerts:check", exchange: "TSE", timeframe: "weekly", nextProcessAt: "2026-12-28T07:40:00.000Z", id: "t4" },
      ],
      "price-database-actions.getDatabaseStats": () => {
        if (site.dbStats === "down") throw new Error("14 UNAVAILABLE");
        const n = site.dbStats === "empty" ? 0 : 1;
        return {
          hourlyRecords: 1200000 * n, dailyRecords: 9000000 * n, weeklyRecords: 1800000 * n, monthlyRecords: 420000 * n, hourlyTickers: 900 * n, dailyTickers: 9600 * n, weeklyTickers: 9600 * n, monthlyTickers: 9600 * n,
          hourlyMin: n ? "2021-12-27T14:30:00.000Z" : null, hourlyMax: n ? "2026-12-24T20:30:00.000Z" : null, dailyMin: n ? "2003-01-02" : null, dailyMax: n ? "2026-12-24" : null,
          weeklyMin: n ? "2003-01-03" : null, weeklyMax: n ? "2026-12-19" : null, monthlyMin: n ? "2003-01-31" : null, monthlyMax: n ? "2026-11-30" : null,
        };
      },
      "scheduler-actions.getExchangeSchedule": () => ({ unscheduledAlerts: 1, rows: [
        { exchange: "New York Stock Exchange", symbol: "NYSE", alertsTied: 9, lastRunDate: "2026-12-24", lastRunEnd: "2026-12-24T21:20:00Z", stocksExpected: 3000, stocksPriced: 2990, nextRunUnix: 1798200000, isOpen: false },
        { exchange: "LSE", alertsTied: 1, lastRunDate: "", lastRunEnd: "", stocksExpected: 900, stocksPriced: -1, nextRunUnix: 0, isOpen: true },
        { exchange: "TSE", alertsTied: 0, lastRunDate: "2026-12-24", lastRunEnd: "", stocksExpected: 800, stocksPriced: 800, nextRunUnix: 0, isOpen: false },
      ] }),
      "audit-actions.getAuditLog": () => a.statusFilter === "skipped" ? toWire({ rows: [{ ...auditRow(8, "2026-12-24T21:10:00.000Z", false), priceDataPulled: false, conditionsEvaluated: false, triggerReason: "already_triggered_today" }], totalCount: 60, page: 1, pageSize: a.pageSize })
        : toWire({ rows: [{ ...auditRow(5, "2026-12-24T21:05:00.000Z", false), priceDataPulled: false, errorMessage: "No data available" }], totalCount: 10, page: 1, pageSize: a.pageSize }),
      "scheduler-actions.listExchangeHours": () => ({ referenceEt: "02:20", rows: [
        { exchange: "LSE", displayName: "London", timezone: "Europe/London", openLocal: "08:00", closeLocal: "16:30", isOpen: false, supported: true, stockCount: 900, isHoliday: true, isHalfDay: false, earlyCloseLocal: "" },
        { exchange: "NYSE", displayName: "New York", timezone: "America/New_York", openLocal: "09:30", closeLocal: "16:00", isOpen: true, supported: true, stockCount: 3000, isHoliday: false, isHalfDay: true, earlyCloseLocal: "13:00" },
        { exchange: "XX", displayName: "Elsewhere", timezone: "UTC", openLocal: "", closeLocal: "", isOpen: false, supported: false, stockCount: 4, isHoliday: false, isHalfDay: false, earlyCloseLocal: "" },
      ] }),
      "stock-database-actions.countSymbolsByFilters": () => (a.country === "ZZ" ? { count: 0, error: "14 UNAVAILABLE" } : { count: 321 }),
      "stock-database-actions.getSymbolsByFilters": () => ({ symbols: [{ symbol: "AAA.X", name: "Alpha Realty Inc", exchange: "NYSE", country: "US" }, { symbol: "BBB", name: "Beta Office", exchange: "NYSE", country: "US" }, { symbol: "CCC", name: "Gamma", exchange: "NYSE", country: "US" }] }),
      "stock-database-actions.getIndustryFilterOptions": () => ({ economies: ["Finance"], sectors: ["Real Estate"], subsectors: [], industryGroups: [], industries: ["Equity REITs"], subindustries: ["Office REITs", "Retail REITs"] }),
      "scanner-template-actions.listScannerTemplates": () => site.scanTemplates,
      "scanner-template-actions.saveScannerTemplate": () => { site.scanTemplates = [...site.scanTemplates.filter((t) => t.name !== a.name), a]; },
      "scanner-template-actions.deleteScannerTemplate": () => { site.scanTemplates = site.scanTemplates.filter((t) => t.name !== a); },
      "scan-alert-actions.createScanAlerts": () => ({ created: (a as unknown[]).length - 1, skippedDuplicates: 1, failed: 0, errors: [] }),
      "direction-actions.getDirectionPortfolios": () => [{ id: "p1", name: "Core", count: 2, pairs: ["AAA.X/BBB"] }],
      "direction-actions.getDirectionRanks": () => (a !== "basket:b1" ? { key: a, label: a, data: null, record: null, last: null, running: false, queued: false, behind: true, nextAt: null } : {
        key: a, label: "My Office", record: null, last: { at: "2026-12-24T20:40:00Z", ok: true, status: "3 names", ms: 5 }, running: false, queued: false, behind: false, nextAt: null,
        data: { madeAt: "2026-12-24T20:40:00Z", labels: { AAA: "Alpha Realty" }, kinds: {}, dropped: [], lists: {
          names: ["AAA", "BBB", "CCC"], s: [[50, -20, null], [60, -30, 10], [70, -40, 20]], w: [[100, 0, null], [100, 0, 50], [100, 0, 50]],
          // Pairs i < j: AAA/BBB, AAA/CCC, BBB/CCC.
          p: [[30, null, -5], [40, 10, -15], [50, 20, -25]], prev: { s: [], w: [], p: [] }, prevDay: "2026-12-23", bars: { hourly: "2026-12-24T19:30Z", daily: "2026-12-23", weekly: "2026-12-18" },
        } },
      }),
      "signal-actions.getSignalTable": () => ({
        rows: [{ ...signal, verdict: "early", from: "replay", judged: stat(10), fired: 12, repeats: 3, firedNames: 3, lastDay: "2026-12-22", lastMs: 1, stats: [stat(1), stat(5)] }],
        total: { fired: 12, repeats: 3, firedNames: 3, lastDay: "2026-12-22", lastMs: 1, stats: [stat(1)] }, horizons: [1, 5, 10, 20, 60], headline: { text: "1 signal", detail: "too early to judge" },
        nameFilters: [], firstDay: { live: "2026-12-05", replay: "2021-01-04" }, pricesTo: "2026-12-23", computedAtMs: 1, replayReady: true,
      }),
      "signal-actions.getSignalDetail": () => ({
        signal: { ...signal, verdict: "early", from: "replay", judged: stat(10) }, horizon: args[2], path: [], spread: [], live: [stat(10)], replay: [stat(10), stat(20)], byTrend: [],
        byYear: [{ label: "2026", n: 12, edge: 0.003 }], byType: [], totalTriggers: 12,
        // The Name breakdown, best first: CCC counts from its fires with a price (nothing compared), BBB has too few.
        byStock: [{ key: "AAA.X", label: "AAA.X", stats: { ...stat(10), nEdge: 8 } }, { key: "CCC", label: "CCC", stats: { ...stat(10), nEdge: 0, n: 6, edge: null } }, { key: "BBB", label: "BBB", stats: { ...stat(10), nEdge: 3, n: 4 } }],
        triggers: [{ signal: signal.id, signalLabel: signal.label, symbol: "AAA.X", name: "Alpha Realty", day: "2026-12-22", firedAtMs: 1, reading: "RSI(14)=28.4", alertId: "a1", read: "up", ret5: 0.0123456789, ret20: null, since: 0.02 }],
      }),
      "breadth-actions.getBreadth": () => ({
        asOf: "2026-12-23", historyFrom: "2010-01-04", dataLoadedAt: "2026-12-24T01:00:00Z", rows: [breadthRow("Real Estate")], total: breadthRow("All"),
        detail: a.detailGroup ? { group: a.detailGroup, history: [], percentile: 40.123456, percentile1y: 55, study: null, memberStudy: null, members: [
          { symbol: "AAA.X", vizTicker: "AAA", name: "Alpha Realty", country: "US", exchange: "NYSE", lastDate: "2026-12-23", close: 219, ma: [200], distancePct: [9.5], state: "above", note: "", distancePctile: null, decile: null, band: null, past: [] },
        ] } : null,
        unmatched: a.universe ? [{ ticker: "OFF", tried: "OFF" }] : [], requested: a.universe?.length ?? 0,
      }),
      "portfolio-actions.listPortfolios": () => [site.portfolio, ...site.copies],
      "inbox-actions.starInboxNotification": () => (args[0] === 404 ? { ok: false, error: "notification not found" } : { ok: true }),
      "inbox-actions.markInboxRead": () => ({ ok: true }),
      // In-App Channels (alert_inbox's channels and where views): two categories and one without, a rule of every kind,
      // a rule on a portfolio and a screen since deleted, and one on a channel since deleted (the page lists none).
      "inbox-actions.listInboxChannels": () => ({ allUnreadCount: 12, starredCount: 2, channels: [
        { id: "c3", name: "Loose", description: "", category: "", color: "gray", position: 0, enabled: true, muted: false, createdAt: null, updatedAt: null, unreadCount: 0, ruleCount: 0, routeCount: 0, webhookUrl: "https://discord.com/api/webhooks/1/stray" },
        { id: "c2", name: "Office", description: "office names", category: "Sectors", color: "blue", position: 2, enabled: false, muted: true, createdAt: null, updatedAt: null, unreadCount: 3, ruleCount: 2, routeCount: 1 },
        { id: "c1", name: "Daily", description: "", category: "Sectors", color: "green", position: 1, enabled: true, muted: false, createdAt: null, updatedAt: null, unreadCount: 5, ruleCount: 5, routeCount: 2 },
        { id: "c4", name: "Ops", description: "", category: "Admin", color: "red", position: 0, enabled: true, muted: false, createdAt: null, updatedAt: null, unreadCount: 1, ruleCount: 2, routeCount: 0 },
      ] }),
      "inbox-actions.listChannelRules": () => [
        { channelId: "c1", kind: "all", value: "", timeframes: [] },
        { channelId: "c1", kind: "condition", value: "price_level", timeframes: ["daily"] },
        { channelId: "c1", kind: "condition", value: "rsi(14)[-1] < 30", timeframes: ["daily", "weekly"] },
        { channelId: "c1", kind: "portfolio", value: "p1", timeframes: [] },
        { channelId: "c1", kind: "portfolio", value: "gone", timeframes: [] },
        { channelId: "c2", kind: "ticker", value: "AAA", timeframes: [] },
        { channelId: "c2", kind: "screen", value: "3", timeframes: [] },
        { channelId: "c4", kind: "system", value: "warning", timeframes: [] },
        { channelId: "c4", kind: "screen", value: "99", timeframes: [] },
        { channelId: "zz", kind: "ticker", value: "BBB", timeframes: [] },
      ],
      "inbox-actions.getRouteMatrix": () => ({ routeKeys: ["Finance", "ETFs", "Pairs", "General", "Mining"], timeframes: ["hourly", "daily"], routes: [
        { routeKey: "Finance", timeframe: "daily", channelId: "c1" }, { routeKey: "General", timeframe: "hourly", channelId: "c2" }, { routeKey: "Mining", timeframe: "daily", channelId: "gone" },
      ] }),
      "inbox-actions.previewInboxRouting": () => (a.ticker === "ZZZ" ? { ok: false, error: "no such ticker" } : { ok: true, data: {
        economy: a.ticker ? "Finance" : "", isEtf: false, routeKey: a.pair ? "Pairs" : "Finance",
        matches: a.ticker === "NONE" ? [] : [{ channelId: "c1", channelName: "Daily", reasons: ["economy route Finance · daily"] }],
      } }),
      "inbox-actions.getInboxTimeframeCounts": () => ({ counts: { daily: 4, hourly: 1 }, newestId: 9 }),
      // The In-App Channels page's saves, answering as the actions do. A channel named Refused is the alert app's
      // refusal; a rules save answers the channel's rules afterwards, a duplicate dropped as the server drops it.
      "inbox-actions.createInboxChannel": () => (a.name.trim() === "Refused" ? { ok: false, error: "a channel named Refused already exists" } : { ok: true, data: {
        id: "c9", name: a.name.trim(), description: a.description.trim(), category: a.category.trim(), color: a.color, position: 0, enabled: true, muted: false,
        createdAt: null, updatedAt: null, unreadCount: 0, ruleCount: 0, routeCount: 0,
      } }),
      "inbox-actions.updateInboxChannel": () => ({ ok: true, data: {
        id: args[0], name: args[1].name?.trim() ?? "Office", description: "office names", category: args[1].category?.trim() ?? "Sectors", color: args[1].color ?? "blue", position: 2,
        enabled: args[1].enabled ?? false, muted: args[1].muted ?? true, createdAt: null, updatedAt: null, unreadCount: 3, ruleCount: 2, routeCount: 1,
      } }),
      "inbox-actions.deleteInboxChannel": () => ({ ok: true }),
      "inbox-actions.reorderInboxChannels": () => ({ ok: true }),
      "inbox-actions.setInboxRoute": () => ({ ok: true }),
      "inbox-actions.copyInboxRoutes": () => ({ ok: true, data: 3 }),
      "inbox-actions.setChannelRules": () => {
        const kinds = new Set(args[2] as string[]), seen = new Set<string>();
        const kept = (answer["inbox-actions.listChannelRules"]() as { channelId: string; kind: string }[]).filter((r) => r.channelId === args[0] && !kinds.has(r.kind));
        const sent = (args[1] as { kind: string; value: string; timeframes: string[] }[]).filter((r) => {
          const key = `${r.kind}|${r.kind === "pair" ? r.value.toUpperCase().split("/").sort().join("/") : r.value.toUpperCase()}|${r.timeframes.join(",")}`;
          return !seen.has(key) && !!seen.add(key);
        });
        return { ok: true, data: [...kept, ...sent.map((r) => ({ channelId: args[0], ...r }))] };
      },
      "signal-actions.setSignalRead": () => undefined,
      "signal-actions.getSignalStocks": () => {
        const row = (symbol: string, name: string, type: string, nEdge: number, edge: number | null) => ({
          symbol, name, type, fired: nEdge + 1, stats: { ...stat(args[1]), nEdge, edge }, bySignal: [{ label: signal.label, n: nEdge, edge }, { label: "1W MACD cross up", n: 1, edge: null }],
        });
        return [row("BBB", "Beta", "Office", 3, 0.05), row("AAA.X", "Alpha Realty", "Office", 8, 0.0212345), row("CCC", "", "Retail", 6, null), row("DDD", "Delta", "Retail", 12, -0.01)];
      },
      "signal-actions.getDashboardSignals": () => {
        if (a === "Mars/Base") throw new Error("Unknown time zone Mars/Base");
        const at = Date.parse("2026-12-24T15:00:00Z");
        return {
          rows: [{ ...signal, verdict: "early", from: "replay", judged: stat(10), today: 2, week: 5, lastMs: at, lastDay: "2026-12-24", stats: [stat(1), stat(5), stat(10), { ...stat(20), nEdge: 0 }], statsFrom: "replay" }],
          activity: [], activitySignals: [], sides: {}, headline: { text: "1 signal", detail: "too early to judge" }, pricesTo: "2026-12-23", computedAtMs: 1,
          recent: [{ signal: signal.id, signalLabel: signal.label, symbol: "AAA.X", name: "Alpha Realty", day: "2026-12-24", firedAtMs: at, reading: "RSI(14)=28.4", alertId: "a1", ret5: null, ret20: null, since: 0.0123456, excess5: null, excess20: null, excessSince: 0.002, read: "up" }],
        };
      },
      "signal-actions.getLastSignals": () => ({
        "AAA.X": { id: signal.id, label: signal.label, read: "up", atMs: Date.parse("2026-12-24T15:00:00Z") },
        "AAA.X/BBB": { id: "weekly|macd", label: "1W MACD cross up", read: "down", atMs: Date.parse("2026-12-19T21:00:00Z") },
        CCC: { id: signal.id, label: signal.label, read: "up", atMs: Date.parse("2026-12-24T15:00:00Z") },
      }),
      "direction-actions.followDirectionRanks": () => ({ key: a, label: args[1] || "Names with alerts", data: null, record: null, last: null, running: true, queued: false, behind: true, nextAt: null }),
      // Indicator Response's past legs (scanner-actions.getResponseAnalogs): three legs, one too few to rank, a leg not
      // yet established, and one the engine refuses.
      "scanner-actions.getResponseAnalogs": () => {
        const cond = String(a.condition);
        if (cond.includes("rsi(9)")) return { error: "not enough bars" };
        const leg = (start: string, end: string, move: number, sample: number, resp: number, full: number) =>
          ({ startTime: `${start}T00:00:00.000Z`, endTime: `${end}T00:00:00.000Z`, sampleTime: null, indicatorMove: move, bars: 9, sampleBars: sample, responsePct: resp, fullPct: full });
        return { data: {
          label: "ind_response_pctile(rsi(14))", inputLabel: "RSI(14)", reversal: 5, history: 750, direction: cond.includes("rsi(2)") ? 0 : 1,
          legStartTime: "2026-11-20T00:00:00.000Z", barTime: "2026-12-01T00:00:00.000Z", indicatorMove: 12.5, bars: 7, pricePct: 2.5,
          pctile: 33.333333, ratio: 0.833333, medianResponse: 3, minAnalogs: cond.includes("rsi(5)") ? 5 : 3,
          analogs: [leg("2023-02-01", "2023-02-15", 20, 5, 5, 8), leg("2024-05-01", "2024-05-20", 14, 6, -1, 0.5), leg("2025-08-04", "2025-08-25", 13, 8, 3, 6)],
        } };
      },
      "condition-history-actions.getConditionHistory": () => {
        if (a.ticker === "CCC") throw new Error("CCC: only 12 bars");
        return {
          fires: [{ bar: "2026-12-01", entryDate: "2026-12-01", close: 101.123456789, returns: [1.23456789, null] }, { bar: "2026-06-05", entryDate: "2026-06-05", close: 90, returns: [-2, 4.5] }],
          horizons: [
            { days: 5, signal: { n: 2, mean: -0.382716, median: -0.382716, up: 50 }, anyDay: { n: 4200, mean: 0.1, median: 0.05, up: 52.123456 } },
            { days: 21, signal: { n: 1, mean: 4.5, median: 4.5, up: 100 }, anyDay: { n: 4184, mean: 0.4, median: 0.3, up: 55 } },
          ],
          from: "2010-01-04", to: "2026-12-23", barsTested: 4270, barsTrue: 31, trueNow: false,
        };
      },
      "portfolio-actions.addStocksToPortfolio": () => { site.portfolio.tickers.push(...(args[1] as string[])); return site.portfolio; },
      "portfolio-actions.removeStocksFromPortfolio": () => { site.portfolio.tickers = site.portfolio.tickers.filter((t) => !(args[1] as string[]).includes(t)); return site.portfolio; },
      "alert-actions.getAlert": () => site.alerts.get(a) ?? null,
      // UpdateAlert replaces the alert whole; only "alert once" keeps the stored value when it isn't sent.
      "alert-actions.updateAlert": () => {
        const old = site.alerts.get(a.alertId)!;
        const next = { ...a, action: "", lastTriggered: old.lastTriggered, createdAt: old.createdAt, updatedAt: null, triggerOnChange: a.triggerOnChange ?? old.triggerOnChange, paused: !!old.paused };
        // "May fire again within the day" has presence too: not sent, the stored choice stays.
        const repeat = a.repeatWithinDay ?? old.repeatWithinDay;
        if (repeat === undefined) delete next.repeatWithinDay; else next.repeatWithinDay = repeat;
        site.alerts.set(a.alertId, next);
        return next;
      },
      "alert-actions.bulkDeleteAlerts": () => (a as string[]).filter((id) => site.alerts.delete(id)).length,
      // SetAlertsPaused: the state of the alerts named, counting only the ones it changed; an id that names none is answered.
      "alert-actions.setAlertsPaused": () => {
        const ids = args[0] as string[], to = args[1] as boolean;
        if (typeof to !== "boolean") throw new Error("setAlertsPaused takes the alert ids and true or false");
        let changed = 0;
        const notFound: string[] = [];
        for (const id of ids) {
          const al = site.alerts.get(id);
          if (!al) notFound.push(id);
          else if (!!al.paused !== to) { al.paused = to; changed++; }
        }
        return { changed, notFound };
      },
    };
    if (!answer[key]) return void res.status(404).json({ error: `Unknown stock alerts action ${key}` });
    // As the real bridge does once an action runs long: 200 first, then the answer or { error }.
    try { res.json({ result: answer[key]() }); } catch (e) { res.status(200).send(` ${JSON.stringify({ error: (e as Error).message })}`); }
  });
  app.post("/api/data/wipe", (_req, res) => void res.status(500).json({ error: "a tool reached a route that changes data" }));
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-test-"));
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  base = `http://127.0.0.1:${port}`;
  const auth = installAuth(app, { env: ENV, log: () => {}, failDelayMs: 0, openPaths: MCP_OPEN_PATHS });
  const mcp = installMcp(app, {
    auth, port, env: ENV, dataDir, log: () => {}, now: () => clock,
    deps: {
      today: () => "2026-12-24",
      pause: async () => { if (site.lookHold) await site.lookHold; },
      // A stand-in for the engine: the close plus the number in the call, and a refusal the engine would give.
      series: async (expression, bars) => {
        seriesCalls.push({ expression, n: bars.dates.length, last: bars.dates[bars.dates.length - 1] });
        if (/^nope\(/.test(expression)) throw new Error("unknown function nope");
        if (/volume/.test(expression) && !bars.volume) throw new Error("these bars have no volume");
        const k = Number(/\((\d+)/.exec(expression)?.[1] ?? 0);
        return bars.close.map((c) => c + k);
      },
    },
  });
  assert.equal(mcp.enabled, true);
  mountSite(app);
});
after(() => {
  server?.close();
  server?.closeAllConnections?.();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString(), redirect: "manual" as const });
const json = (o: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });
async function login(): Promise<string> {
  const r = await fetch(`${base}/login`, form({ password: PASSWORD, next: "/" }));
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  assert.ok(cookie, "signed in");
  return cookie!.split(";")[0];
}
const pkce = () => {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
};
async function register(redirect = CALLBACK) {
  return fetch(`${base}/mcp/register`, json({ client_name: "Claude", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }));
}
/** The whole sign-in as Claude and a signed-in browser do it; answers the tokens. */
async function connect(cookie: string, write: "no" | "asked" | "ticked" = "no") {
  const client = await (await register()).json() as { client_id: string };
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state: "st-1", scope: write === "no" ? "viz:read" : "viz:read viz:write", resource: `${base}/mcp` });
  const page = await fetch(`${base}/mcp/authorize?${q}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
  assert.equal(page.status, 200);
  const html = await page.text();
  const request = /name="request" value="([^"]+)"/.exec(html)?.[1];
  assert.ok(request, "the consent page carries the signed request");
  assert.equal(/name="write"/.test(html), write !== "no", "the box to create alerts shows only when the client asked");
  const decided = await fetch(`${base}/mcp/authorize/decision`, { ...form({ request: request!, decision: "allow", ...(write === "ticked" ? { write: "1" } : {}) }), headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: base } });
  assert.equal(decided.status, 303);
  const back = new URL(decided.headers.get("location")!);
  assert.equal(back.origin + back.pathname, CALLBACK);
  assert.equal(back.searchParams.get("state"), "st-1");
  const code = back.searchParams.get("code")!;
  const tok = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id, redirect_uri: CALLBACK, resource: `${base}/mcp` }));
  assert.equal(tok.status, 200, await tok.clone().text());
  const tokens = await tok.json() as { access_token: string; refresh_token: string; expires_in: number; token_type: string; scope: string };
  return { client, tokens, code, verifier, html };
}
const rpc = (token?: string, init: RequestInit = {}) => fetch(`${base}/mcp`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  ...init,
});
/** tools/list sent with a Host header of the caller's choosing (fetch won't set one): the status. */
const statusAtHost = (host: string, token: string) => new Promise<number>((resolve, reject) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const req = http.request(`${base}/mcp`, {
    method: "POST",
    headers: { host, "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "content-length": Buffer.byteLength(body) },
  }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
  req.on("error", reject);
  req.end(body);
});
const refresh = (client_id: string, refresh_token: string) => fetch(`${base}/mcp/token`, form({ grant_type: "refresh_token", refresh_token, client_id }));

test("without a token /mcp answers 401 and says where to sign in; the metadata names this address", async () => {
  const r = await rpc();
  assert.equal(r.status, 401);
  const www = r.headers.get("www-authenticate")!;
  assert.match(www, new RegExp(`^Bearer .*resource_metadata="${base}/\\.well-known/oauth-protected-resource/mcp"`));
  assert.equal((await rpc("garbage")).status, 401);

  for (const p of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
    const prm = await (await fetch(`${base}${p}`)).json();
    assert.equal(prm.resource, `${base}/mcp`, "exactly the address typed into Claude");
    assert.deepEqual(prm.authorization_servers, [base]);
  }
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.issuer, base);
  assert.equal(as.authorization_endpoint, `${base}/mcp/authorize`);
  assert.equal(as.token_endpoint, `${base}/mcp/token`);
  assert.equal(as.registration_endpoint, `${base}/mcp/register`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
});

test("registration takes Claude's callback and refuses any other site's", async () => {
  const ok = await register();
  assert.equal(ok.status, 201);
  const c = await ok.json();
  assert.equal(c.token_endpoint_auth_method, "none");
  assert.equal(c.client_secret, undefined);
  assert.deepEqual(c.redirect_uris, [CALLBACK]);
  const bad = await register("https://evil.example/callback");
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, "invalid_client_metadata");
});

test("the consent page is behind the site login, and so is the decision", async () => {
  const client = await (await register()).json();
  const { challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256" });
  const out = await fetch(`${base}/mcp/authorize?${q}`, { headers: { accept: "text/html" }, redirect: "manual" });
  assert.equal(out.status, 302);
  assert.equal(out.headers.get("location"), `/login?next=${encodeURIComponent(`/mcp/authorize?${q}`)}`, "back to the request after signing in");
  const decided = await fetch(`${base}/mcp/authorize/decision`, form({ request: "x", decision: "allow" }));
  assert.equal(decided.status, 401);

  const cookie = await login();
  // An unknown client or another redirect address never reaches the page.
  const q2 = new URLSearchParams(q); q2.set("redirect_uri", "https://evil.example/cb");
  assert.equal((await fetch(`${base}/mcp/authorize?${q2}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" })).status, 400);
  const q3 = new URLSearchParams(q); q3.set("client_id", "made-up");
  assert.equal((await fetch(`${base}/mcp/authorize?${q3}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" })).status, 400);
  // A token for another server is refused back to the client.
  const q4 = new URLSearchParams(q); q4.set("resource", "https://other.example/mcp");
  const other = await fetch(`${base}/mcp/authorize?${q4}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
  assert.equal(other.status, 302);
  assert.equal(new URL(other.headers.get("location")!).searchParams.get("error"), "invalid_target");
  // Another site's form, a stale request and Cancel.
  const page = await (await fetch(`${base}/mcp/authorize?${q}&state=s9`, { headers: { cookie, accept: "text/html" } })).text();
  assert.match(page, /Let Claude use this site\?/);
  assert.match(page, /claude\.ai/);
  const request = /name="request" value="([^"]+)"/.exec(page)![1];
  const post = (body: Record<string, string>, origin = base) => fetch(`${base}/mcp/authorize/decision`, { ...form(body), headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin } });
  assert.equal((await post({ request, decision: "allow" }, "https://evil.example")).status, 403);
  assert.equal((await post({ request: "nonsense", decision: "allow" })).status, 400);
  const cancel = await post({ request, decision: "deny" });
  const back = new URL(cancel.headers.get("location")!);
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("state"), "s9");
  clock += 11 * 60;
  assert.equal((await post({ request, decision: "allow" })).status, 400, "the request expired");
});

test("the sign-in: a code for the verifier only, used once; tokens that work; rotation; revoking", async () => {
  const cookie = await login();
  const { client, tokens, code, verifier } = await connect(cookie);
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, ACCESS_S);
  assert.equal(tokens.scope, "viz:read");
  assert.equal((await rpc(tokens.access_token)).status, 200);
  assert.equal(await statusAtHost("other.example", tokens.access_token), 401, "a token is for the address it was issued at");
  assert.equal(await statusAtHost(new URL(base).host, tokens.access_token), 200);
  const get = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  assert.equal(get.status, 405);
  assert.equal((await fetch(`${base}/mcp`)).status, 401);

  // The same code again ends what it gave (it may have been stolen).
  const again = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id }));
  assert.equal(again.status, 400);
  assert.equal((await again.json()).error, "invalid_grant");
  assert.equal((await rpc(tokens.access_token)).status, 401);

  // A fresh connection; a wrong verifier gets nothing.
  const a = await connect(cookie);
  const c2 = await (await register()).json();
  const p = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: c2.client_id, redirect_uri: CALLBACK, code_challenge: p.challenge, code_challenge_method: "S256" });
  const html = await (await fetch(`${base}/mcp/authorize?${q}`, { headers: { cookie, accept: "text/html" } })).text();
  const decided = await fetch(`${base}/mcp/authorize/decision`, { ...form({ request: /name="request" value="([^"]+)"/.exec(html)![1], decision: "allow" }), headers: { "content-type": "application/x-www-form-urlencoded", cookie } });
  const code2 = new URL(decided.headers.get("location")!).searchParams.get("code")!;
  const wrong = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code: code2, code_verifier: pkce().verifier, client_id: c2.client_id }));
  assert.equal((await wrong.json()).error, "invalid_grant");
  const stolen = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code: code2, code_verifier: p.verifier, client_id: a.client.client_id }));
  assert.equal(stolen.status, 400, "another client's code");

  // Refresh rotates; the replaced one gets the current one for two minutes, then ends the grant.
  clock += ACCESS_S + 1;
  assert.equal((await rpc(a.tokens.access_token)).status, 401, "an access token lasts an hour");
  const r1 = await (await refresh(a.client.client_id, a.tokens.refresh_token)).json();
  assert.notEqual(r1.refresh_token, a.tokens.refresh_token);
  assert.equal((await rpc(r1.access_token)).status, 200);
  clock += 5;
  const twice = await (await refresh(a.client.client_id, a.tokens.refresh_token)).json();
  assert.equal(twice.refresh_token, r1.refresh_token, "two refreshes at once: the same current token");
  clock += ROTATION_GRACE_S + 1;
  const late = await refresh(a.client.client_id, a.tokens.refresh_token);
  assert.equal(late.status, 400);
  assert.equal((await late.json()).error, "invalid_grant");
  assert.equal((await rpc(r1.access_token)).status, 401, "the grant ended");
  assert.equal((await (await refresh(a.client.client_id, r1.refresh_token)).json()).error, "invalid_grant");
  assert.equal((await (await refresh(a.client.client_id, "nonsense")).json()).error, "invalid_grant");

  // The signed-in person sees and ends connections; the client can end its own.
  const b = await connect(cookie);
  assert.equal((await fetch(`${base}/api/mcp/connections`)).status, 401);
  const list = await (await fetch(`${base}/api/mcp/connections`, { headers: { cookie } })).json() as { connections: { id: string; client: string; revokedAt: string | null }[] };
  const live = list.connections.filter((c) => !c.revokedAt);
  assert.equal(live.length, 1);
  assert.equal(live[0].client, "Claude");
  assert.equal((await fetch(`${base}/api/mcp/connections/${live[0].id}/revoke`, { method: "POST", headers: { cookie } })).status, 200);
  assert.equal((await rpc(b.tokens.access_token)).status, 401);
  const c = await connect(cookie);
  assert.equal((await fetch(`${base}/mcp/revoke`, form({ token: c.tokens.refresh_token, client_id: c.client.client_id }))).status, 200);
  assert.equal((await rpc(c.tokens.access_token)).status, 401);

  // The file holds no token, and survives a restart.
  const file = path.join(dataDir, "mcp-grants.json");
  const raw = fs.readFileSync(file, "utf8");
  for (const t of [a.tokens.access_token, r1.refresh_token, c.tokens.refresh_token]) assert.ok(!raw.includes(t));
  assert.equal(new GrantStore(file).list().length, list.connections.length + 1);
});

// ─── The tools, through an MCP client ────────────────────────────────────────

let mcp: Client;
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await mcp.callTool({ name, arguments: args }) as { content: { type: string; text: string }[]; isError?: boolean };
  const text = r.content[0].text;
  return { error: r.isError ? text : null, data: r.isError ? null : JSON.parse(text), text };
};

test("an MCP client lists the tools, every one read-only", async () => {
  const { tokens } = await connect(await login());
  mcp = new Client({ name: "test", version: "1" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  assert.match(mcp.getInstructions() ?? "", /valuation_snapshot/);
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "alert_history", "alert_inbox", "alert_monitoring", "api_get", "basket_index", "book", "breadth", "chart_says", "cohort_backtest", "condition_history", "daily_ranks", "data_health",
    "direction_ranks", "dividends", "earnings_calendar", "earnings_history", "estimate_revisions", "event_returns", "formula_series", "fundamentals", "harsi_setup", "indicator_readings",
    "job_result", "job_status", "liquidity", "list_alerts", "list_charts", "list_indicators", "list_metrics", "list_names", "list_nightly_scans", "listings", "macro_regimes", "macro_series",
    "metric_cross_section", "metric_history", "metric_pair", "nightly_hits", "page_runs", "pair_readings", "pairs_screen", "performance", "price_bars", "quintile_backtest", "relative_value",
    "research_evaluate", "research_optimize", "research_pages", "research_screen", "rs_ratings", "run_page", "run_screen", "saved_lists", "screen", "search_symbols", "seasonality", "setups_log", "short_interest",
    "signal_performance", "start_job", "tags", "valuation_snapshot", "vs_models", "yield_sensitivity",
  ], "none of the tools that change something: this connection reads only");
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.ok((t.description ?? "").length > 40 && (t.description ?? "").length < 1200, t.name);
  }
});

test("search_symbols, list_names, list_metrics", async () => {
  const s = (await call("search_symbols", { query: "alpha" })).data;
  assert.deepEqual(s.results[0], { symbol: "AAA", name: "Alpha Realty", valuation: true, chart: `${base}/?ticker=AAA#/` });
  assert.deepEqual(s.results[1], { symbol: "ALPHAX", name: "Off-workbook Inc", exchange: "NASDAQ", valuation: false, chart: `${base}/?ticker=ALPHAX#/` });
  const n = (await call("list_names", { filter: "office" })).data;
  assert.equal(n.count, 4, "HELD is an office name by the saved classification override");
  assert.deepEqual(n.names.map((x: { ticker: string }) => x.ticker), ["AAA", "BBB", "CCC", "HELD"]);
  // The overrides route answers `{ overrides }`; read any other way, HELD would stay a retail name.
  assert.equal((await call("list_names", { filter: "retail" })).data.count, 0);
  site.overrides = { HELD: { subindustry: "Office REITs" } } as never;
  assert.match((await call("list_names", {})).error!, /classification overrides: the site answered no `overrides` map/, "the bare map isn't the route's answer");
  site.overrides = null;
  assert.match((await call("list_names", {})).error!, /classification overrides: no overrides/, "never the raw classification");
  site.overrides = { overrides: { HELD: { subindustry: "Office REITs" } } };
  const m = (await call("list_metrics", { ticker: "aaa" })).data;
  assert.deepEqual(m.metrics, [{ metric: "close" }, { metric: "P/FFO FY2", cheaper_when: "lower" }, { metric: "Dividend Yield", cheaper_when: "higher" }, { metric: "EV/EBITDA FY2", cheaper_when: "lower" }]);
  assert.equal((await call("list_metrics", {})).data.metrics.find((x: { metric: string }) => x.metric === "P/FFO FY2").names, 4);
  assert.match((await call("list_metrics", { ticker: "ZZZ" })).error!, /isn't a workbook name/);
});

test("valuation_snapshot: against its own history and its sub-industry, cheap either way", async () => {
  const v = (await call("valuation_snapshot", { tickers: ["aaa", "BBB", "CCC", "HELD", "OFF"] })).data;
  assert.deepEqual(v.metrics, [{ metric: "P/FFO FY2", cheaper_when: "lower" }, { metric: "EV/EBITDA FY2", cheaper_when: "lower" }, { metric: "Dividend Yield", cheaper_when: "higher" }]);
  assert.deepEqual(v.not_in_workbook, ["OFF"]);
  const a = v.names.AAA["P/FFO FY2"];
  assert.equal(a.value, 10);
  assert.equal(a.own_low, 10);
  assert.equal(a.own_high, 20);
  assert.ok(a.own_pct < 2 && a.cheap_pct > 98, "at its low: as cheap as it has been");
  assert.deepEqual(a.peers, { group: "Office REITs", n: 3, median: 15, cheap_rank: 1 });
  assert.match(a.as_of, /^2024-/);
  assert.ok(v.names.BBB["P/FFO FY2"].cheap_pct < 2);
  assert.equal(v.names.BBB["P/FFO FY2"].peers.cheap_rank, 3);
  assert.equal(v.names.CCC["P/FFO FY2"].cheap_pct, 50);
  assert.ok(v.names.AAA["Dividend Yield"].cheap_pct > 98, "a yield at its high is cheap");
  assert.ok(v.names.BBB["Dividend Yield"].cheap_pct < 2);
  assert.equal(v.names.CCC["Dividend Yield"], null, "no series");
  assert.equal(v.names.HELD["P/FFO FY2"], null, "its series stopped");
  const neg = v.names.AAA["EV/EBITDA FY2"];
  assert.equal(neg.value, -1);
  assert.equal(neg.cheap_pct, null, "a negative multiple isn't cheap");
  assert.equal(neg.peers, null);
  assert.match((await call("valuation_snapshot", { tickers: ["AAA"], metrics: ["Nope"] })).error!, /"Nope": metric required/);
  assert.match(JSON.stringify((await call("valuation_snapshot", { tickers: ["OFF"] })).data), /none of these is a workbook name/);
});

test("metric_history keeps the last value of each period", async () => {
  const h = (await call("metric_history", { tickers: ["AAA", "ZZZ"], metric: "P/FFO FY2", every: "month" })).data;
  assert.deepEqual(h.no_current_series, ["ZZZ"]);
  const { dates, values } = h.series.AAA;
  assert.equal(new Set(dates.map((d: string) => d.slice(0, 7))).size, dates.length, "one a month");
  assert.equal(values[values.length - 1], 10);
  assert.equal((await call("metric_history", { tickers: ["AAA"], metric: "P/FFO FY2", every: "day" })).data.series.AAA.dates.length, 40);
});

test("price_bars: Charts' bars, the workbook's for a held name, weekly by the period rule", async () => {
  const d = (await call("price_bars", { ticker: "aaa", bars: 3 })).data;
  assert.equal(d.source, "price store");
  assert.equal(d.rows.length, 3);
  assert.deepEqual(d.rows[2].slice(1), [d.rows[2][4] - 1, d.rows[2][4] + 2, d.rows[2][4] - 2, d.rows[2][4], 1000]);
  const held = (await call("price_bars", { ticker: "HELD", bars: 2 })).data;
  assert.equal(held.source, "workbook");
  assert.equal(held.rows[1][5], null, "the workbook carries no volume");
  const w = (await call("price_bars", { ticker: "AAA", timeframe: "weekly", bars: 400 })).data;
  assert.equal(w.last_bar_forming, false, "its last week ended long ago");
  assert.ok(w.rows.length < 30 && w.rows.length === w.bars_held);
  assert.equal(w.rows[1][5], 5000, "five days' volume");
  assert.match((await call("price_bars", { ticker: "NOPE" })).error!, /no prices: FMP has none/);
});

test("price_bars' forming bar: today's session from the live quote, as Charts draws it apart and folds it", async () => {
  const quote = { last: 222, previous_close: 219, market: "REGULAR", at: "2024-04-30T15:00:00.000Z", session: "2024-04-30" };
  const d = (await call("price_bars", { ticker: "AAA", bars: 2 })).data;
  assert.deepEqual([d.quote, d.forming], [quote, { label: "Day forming", date: "2024-04-30", open: 220, high: 222, low: 218, close: 222, volume: 500 }],
    "the bar holds its open and last (the quote's high lags its last)");
  assert.equal(d.rows.at(-1)[0], "2024-04-29", "never in the rows");
  const w = (await call("price_bars", { ticker: "WEEK", timeframe: "weekly", bars: 2 })).data;
  assert.deepEqual([w.last_bar_forming, w.forming], [false, { label: "Week forming", date: "2024-05-06", open: 220, high: 222, low: 218, close: 222, volume: 500 }], "a session in a new week opens it");
  const same = (await call("price_bars", { ticker: "AAA", timeframe: "monthly", bars: 2 })).data;
  assert.ok(!("forming" in same), "a session in the newest finished bar's month adds nothing, as Charts adds nothing");
  const shut = (await call("price_bars", { ticker: "SHUT", bars: 2 })).data;
  assert.deepEqual([shut.quote.market, "forming" in shut], ["CLOSED", false], "no forming bar while the market is shut");
  const noq = (await call("price_bars", { ticker: "NOQ", bars: 2 })).data;
  assert.deepEqual([noq.quote, "forming" in noq, noq.rows.length], [{ error: "no quote: FMP has none" }, false, 2], "no quote: the bars still come");
});

test("chart_says reads the nightly file, and asks for names off it", async () => {
  const c = (await call("chart_says", { tickers: ["AAA", "off", "ZZZ"] })).data;
  assert.deepEqual(c.readings.AAA, { score: 3, parts: { long: "up", medium: "up", weekly: "flat", momentum: "up", structure: "down" }, bars_held: 12, as_of: "2026-12-23", chart: `${base}/?ticker=AAA#/` });
  assert.equal(c.readings.OFF.score, -5);
  assert.deepEqual(c.no_reading, ["ZZZ"]);
});

test("indicator_readings: the engine's lines on each name's bars, refusals said per expression", async () => {
  seriesCalls.length = 0;
  const r = (await call("indicator_readings", { tickers: ["AAA", "HELD", "NOPE"], expressions: ["rsi(14)", "nope(1)", "volume_sma(5)"] })).data;
  assert.equal(r.names.AAA.readings["rsi(14)"], r.names.AAA.close + 14);
  assert.deepEqual(r.names.AAA.readings["nope(1)"], { error: "unknown function nope" });
  assert.equal(typeof r.names.AAA.readings["volume_sma(5)"], "number");
  assert.deepEqual(r.names.HELD.readings["volume_sma(5)"], { error: "these bars have no volume" });
  assert.match(r.names.NOPE.error, /no prices/);
  const w = (await call("indicator_readings", { tickers: ["AAA"], expressions: ["sma(3)"], timeframe: "weekly", last: 4 })).data;
  assert.equal(w.names.AAA.dates.length, 4);
  assert.equal(w.names.AAA.readings["sma(3)"].length, 4);
  assert.equal(w.names.AAA.as_of, w.names.AAA.dates[3]);
  assert.ok(seriesCalls.at(-1)!.n < 30, "weekly bars went to the engine");
  assert.match((await call("indicator_readings", { tickers: Array.from({ length: 41 }, (_, i) => `T${i}`), expressions: ["rsi(14)"] })).text, /40|too_big/i);
});

test("list_indicators answers from the site's one indicator list", async () => {
  const l = (await call("list_indicators", { filter: "rsi" })).data;
  assert.ok(l.count >= 1);
  assert.ok(l.indicators.some((i: { functions: string[] }) => i.functions.includes("rsi")));
});

test("list_indicators' valuation: Add Alert's Valuation category, the series a name holds and each form's test", async () => {
  saCalls.length = 0;
  const one = (await call("list_indicators", { valuation: { ticker: "aaa" } })).data.valuation;
  assert.deepEqual(saCalls.filter((c) => c.key.startsWith("valuation-actions.")).map((c) => [c.key, c.arg]), [["valuation-actions.getValuationKeys", "AAA.X"]], "asked under the alert database's symbol");
  const v = "valuation(key='p_ffo_fy1')";
  assert.deepEqual(one, {
    on: "AAA", timeframe: "daily",
    series: [{ key: "p_affo_fy1", name: "P/AFFO (FY1)", kind: "per_close" }, { key: "p_ffo_fy1", name: "P/FFO (FY1)", kind: "per_close" }, { key: "div_yield", name: "Dividend Yield", kind: "over_close" }],
    picked: { key: "p_ffo_fy1", name: "P/FFO (FY1)" },
    forms: [
      { form: "Above a Value", needs: "value" }, { form: "Below a Value", needs: "value" },
      { form: "Crosses Above a Value", needs: "value" }, { form: "Crosses Below a Value", needs: "value" },
      { form: "Above Its Own Average", test: `${v}[-1] > sma(period=200, input=${v})[-1]` },
      { form: "Below Its Own Average", test: `${v}[-1] < sma(period=200, input=${v})[-1]` },
      { form: "Z-score in Its Own History Above", test: `zscore(input=${v}, lookback=756)[-1] > 2` },
      { form: "Z-score in Its Own History Below", test: `zscore(input=${v}, lookback=756)[-1] < -2` },
      { form: "Percentile in Its Own History Above", test: `percent_rank(input=${v}, timeperiod=756)[-1] > 80` },
      { form: "Percentile in Its Own History Below", test: `percent_rank(input=${v}, timeperiod=756)[-1] < 20` },
      { form: "% Change Over N Bars Above", test: `roc(input=${v}, timeperiod=20)[-1] > 10` },
      { form: "% Change Over N Bars Below", test: `roc(input=${v}, timeperiod=20)[-1] < -10` },
    ],
    reading: one.reading,
  }, "P/FFO (FY1) picked first, the page's defaults, three years of daily bars");
  // The page's settings: a series, a value, years on the timeframe's bars.
  const w = (await call("list_indicators", { valuation: { ticker: "AAA", key: "div_yield", value: 5.5, years: 1, timeframe: "weekly" } })).data.valuation;
  const y = "valuation(key='div_yield')";
  assert.deepEqual([w.picked.key, w.forms[0], w.forms[3], w.forms[6]], ["div_yield", { form: "Above a Value", test: `${y}[-1] > 5.5` },
    { form: "Crosses Below a Value", test: `(${y}[-1] < 5.5) and (${y}[-2] >= 5.5)` }, { form: "Z-score in Its Own History Above", test: `zscore(input=${y}, lookback=52)[-1] > 2` }]);
  // A ratio: the series both legs hold, the second leg's note named.
  const r = (await call("list_indicators", { valuation: { ticker: "AAA", ticker2: "bbb" } })).data.valuation;
  assert.deepEqual([r.on, r.series.map((k: { key: string }) => k.key), r.picked.key], ["AAA/BBB", ["div_yield"], "div_yield"]);
  assert.match(r.note, /first leg's ÷ the second's.*second leg: the alert app doesn't have this name's figures yet/);
  // No ticker: the Scanner's, every series any workbook name holds.
  const all = (await call("list_indicators", { valuation: {} })).data.valuation;
  assert.deepEqual([all.on, all.names, all.series[0], all.note, all.picked.key], ["the workbook's names", 3, { key: "div_yield", name: "Dividend Yield", kind: "over_close", names: 3 },
    "the workbook's 3 names: one without the series picked is listed as not checked", "p_ffo_fy1"]);
  // None offered: the page's reason, and no forms.
  assert.deepEqual((await call("list_indicators", { valuation: { ticker: "AAA", timeframe: "hourly" } })).data.valuation,
    { on: "AAA", timeframe: "hourly", series: [], note: "valuations are daily: use a daily, weekly or monthly alert" });
  assert.deepEqual((await call("list_indicators", { valuation: { ticker: "ZZZ" } })).data.valuation,
    { on: "ZZZ", timeframe: "daily", series: [], note: "not a workbook name: valuations are the workbook's 3 names" });
  assert.match((await call("list_indicators", { valuation: { ticker: "CCC" } })).data.valuation.note, /^couldn't find this name's valuation series: .*CCC: the workbook couldn't be read/);
  // What the page doesn't offer.
  assert.match((await call("list_indicators", { valuation: { ticker: "AAA", key: "ev_ebitda" } })).error!, /`key` ev_ebitda isn't a series offered for AAA/);
  assert.match((await call("list_indicators", { valuation: { ticker: "AAA", years: 2 } })).error!, /`years` is 1, 3, 5/);
  assert.match((await call("list_indicators", { valuation: { ticker2: "BBB" } })).error!, /give `ticker` too/);
  assert.match((await call("list_indicators", { filter: "rsi", valuation: { ticker: "AAA" } })).error!, /`filter` is for the list/);
});

test("api_get reads a page's data in parts, refuses what isn't GET data, and never answers more than a call carries", async () => {
  assert.deepEqual((await call("api_get", { path: "/api/daily-ranks", select: "setups.0.list" })).data, ["AAA", "BBB"]);
  assert.deepEqual((await call("api_get", { path: "/api/daily-ranks", keys: true })).data, { keys: ["setups", "big"] });
  assert.deepEqual((await call("api_get", { path: "/api/tickers", keys: true })).data.array, 4);
  assert.match((await call("api_get", { path: "/api/daily-ranks", select: "nope" })).error!, /nothing at "nope"/);
  assert.match((await call("api_get", { path: "/api/sa/health" })).error!, /not readable here/);
  assert.match((await call("api_get", { path: "/api/../login" })).error!, /only this site's own paths/);
  assert.match((await call("api_get", { path: "/api/nothing-here" })).error!, /404/);
  const huge = await call("api_get", { path: "/api/huge" });
  assert.match(huge.error!, new RegExp(`over the ${MAX_CHARS}`));
  assert.equal((await call("api_get", { path: "/api/huge", select: "rows.K3" })).data.length, 5000);
});

test("valuation_snapshot ranks within your own group: a list or a saved basket, and the site's own classification", async () => {
  // HELD is an office name by the saved override, so the sub-industry group is the four of them, three with a value.
  assert.equal((await call("list_names", { filter: "office" })).data.count, 4);
  const own = (await call("valuation_snapshot", { tickers: ["BBB"], metrics: ["P/FFO FY2"], peers: ["CCC"] })).data.names.BBB["P/FFO FY2"].peers;
  assert.deepEqual(own, { group: "the names given", n: 2, median: 17.5, cheap_rank: 2 });
  const basket = (await call("valuation_snapshot", { tickers: ["CCC"], metrics: ["P/FFO FY2"], basket: "my office" })).data.names.CCC["P/FFO FY2"].peers;
  assert.deepEqual(basket, { group: "My Office", n: 3, median: 15, cheap_rank: 2 });
  assert.match((await call("valuation_snapshot", { tickers: ["CCC"], basket: "nope" })).error!, /no basket named "nope" \(there are: My Office, Scratch\)/);
  assert.match((await call("valuation_snapshot", { tickers: Array.from({ length: 101 }, (_, i) => `T${i}`) })).error!, /at most 100 tickers a call .* use start_job for up to 1000/);
});

test("hourly bars and hourly indicators, on finished candles", async () => {
  const h = (await call("price_bars", { ticker: "AAA", timeframe: "hourly", bars: 2 })).data;
  assert.equal(h.source, "price store (hourly)");
  assert.deepEqual(h.rows, [["2026-12-24T18:30Z", 38, 39, 37, 38.5, 100], ["2026-12-24T19:30Z", 39, 40, 38, 39.5, null]]);
  assert.equal(h.last_bar_forming, undefined);
  assert.deepEqual([h.forming, "quote" in h], [{ label: "Hour forming", date: "2026-12-24T20:30Z", open: 40, high: 41, low: 39, close: 40.5, volume: 50 }, false], "the store's hour in progress, apart from the rows");
  const r = (await call("indicator_readings", { tickers: ["AAA", "NOPE"], expressions: ["rsi(14)"], timeframe: "hourly" })).data;
  assert.equal(r.names.AAA.as_of, "2026-12-24T19:30Z");
  assert.equal(r.names.AAA.readings["rsi(14)"], 39.5 + 14);
  assert.match(r.names.NOPE.error, /no hourly prices: FMP has none/);
});

test("pair_readings: every long against every short, as the alert engine's ratio, with the relative valuation", async () => {
  saCalls.length = 0;
  const p = (await call("pair_readings", { longs: ["aaa"], shorts: ["BBB", "BAD", "OFF"], expressions: ["rsi(14)", "close < sma(50)"] })).data;
  const sent = saCalls.find((c) => c.key === "scanner-actions.getIndicatorSeries")!.arg;
  assert.deepEqual([sent.ticker, sent.ticker2, sent.timeframe, sent.conditions], ["AAA.X", "BBB", 2, ["rsi(14) > 0", "close < sma(50)"]], "the alert database's spellings, a bare expression asked as a test");
  const ab = p.pairs["AAA/BBB"];
  assert.equal(ab.ratio, 3.99);
  assert.equal(ab.as_of, "2025-10-27");
  assert.deepEqual(ab.readings, { "rsi(14)": 41.2346, "close < sma(50)": { passes: true, operands: { close: 3.99, "sma(50)": 41.2346 } } }, "each side of a test by its own name: close is the ratio's close, not the average");
  const bare = (await call("pair_readings", { pairs: [["AAA", "BBB"]], expressions: ["close", "rsi(14) < sma(rsi(14), 5)"] })).data.pairs["AAA/BBB"].readings;
  assert.equal(bare.close, 3.99, "a bare price column is the ratio's own bar");
  assert.deepEqual(Object.keys(bare["rsi(14) < sma(rsi(14), 5)"]), ["passes", "operands"], "no `value` that could be either side's");
  assert.equal(ab.move_pct["21_bars"], Number(((3.99 / 3.78 - 1) * 100).toPrecision(4)));
  assert.deepEqual([ab.valuation.metric, ab.valuation.long, ab.valuation.short, ab.valuation.ratio], ["P/FFO FY2", 10, 20, 0.5]);
  assert.ok(ab.valuation.own_pct < 2, "the long has never been this cheap against the short");
  assert.match(p.pairs["AAA/BAD"].error, /no price data for BAD/);
  assert.match(p.pairs["AAA/OFF"].error, /not in the alert price database: OFF/);
  assert.match((await call("pair_readings", { longs: ["A"], shorts: Array.from({ length: 61 }, (_, i) => `S${i}`) })).error!, /61 pairs: at most 60 a call \(start_job takes 600\)/);
  assert.match((await call("pair_readings", {})).error!, /no pair/);
});

test("screen: a list, a basket, the workbook or the global universe; unread names are never passes", async () => {
  saCalls.length = 0;
  const w = (await call("screen", { conditions: ["rsi(14) < 30"], filter: "office" })).data;
  const sent = saCalls.find((c) => c.key === "alert-scan-actions.scanTickers")!.arg;
  assert.deepEqual(sent, { tickers: ["AAA", "BBB", "CCC", "HELD"], timeframe: "1d", conditions: ["rsi(14) < 30"], logic: "AND", lookbackBars: 0 });
  assert.deepEqual([w.names, w.checked, w.passed, w.latest_bar], [4, 3, 1, "2026-12-24"]);
  assert.deepEqual(w.matches, [{ ticker: "AAA", on: "2026-12-24", read: "RSI(14)=28.4", chart: `${base}/?ticker=AAA#/` }]);
  assert.deepEqual(w.unchecked, { count: 1, first: [{ ticker: "HELD", reason: "only 12 bars" }] });
  saCalls.length = 0;
  assert.equal((await call("screen", { conditions: ["close > 0"], universe: "global", filter: "real estate", timeframe: "weekly", logic: "OR", lookback_bars: 5 })).data.names, 2);
  assert.deepEqual(saCalls[0].arg, { tickers: ["AAA", "REIT2"], timeframe: "1wk", conditions: ["close > 0"], logic: "OR", lookbackBars: 5 }, "a name the site no longer lists isn't asked about");
  assert.equal((await call("screen", { conditions: ["close > 0"], basket: "My Office" })).data.names, 2);
  assert.match((await call("screen", { conditions: ["boom(1) > 0"], tickers: ["AAA"] })).error!, /the alert engine: condition 1: unknown indicator boom/);
  assert.match((await call("screen", { conditions: ["close > 0"], filter: "zzz" })).error!, /matched nothing/);
  assert.match((await call("screen", { conditions: ["close > 0"], tickers: Array.from({ length: 1001 }, (_, i) => `T${i}`) })).error!, /1001 names: at most 1000 a call/);
});

test("estimate_revisions, performance, alert_inbox and list_alerts", async () => {
  const r = (await call("estimate_revisions", { tickers: ["AAA", "BBB"], metric: "FFO FY2" })).data;
  assert.deepEqual(r.names.AAA, { estimate: 5.5, as_of: "2026-12-11", rev_30d_pct: 1.235, rev_60d_pct: -2, rev_90d_pct: null, fiscal_year_rolls_removed: ["2026-11-02"] });
  assert.deepEqual(r.no_estimate, ["BBB"]);
  site.groupPosts.length = 0;
  const p = (await call("performance", { tickers: ["AAA", "BBB", "OFF", "glob", "COLD"], start: "2026-01-02", end: "2026-12-24" })).data;
  assert.deepEqual(p.names.AAA, { lastClose: 219, "1M": 0.0512346, YTD: -0.1, custom: 0.2 });
  assert.deepEqual(p.names.BBB, { lastClose: null });
  // Names outside the workbook: the page's group table, its range, the cold one asked again (lib/perfGroupAsk).
  assert.deepEqual(site.groupPosts, [
    { view: "periods", tickers: ["OFF", "GLOB", "COLD"], start: "2026-01-02", end: "2026-12-24" },
    { view: "periods", tickers: ["COLD"], start: "2026-01-02", end: "2026-12-24" },
  ], "workbook names aren't sent; a cold name is asked for again");
  assert.deepEqual(p.names.GLOB, { "1W": 0.0123456, "1M": -0.02, "3M": null, "6M": 0.1, "12M": 0.25, custom: 0.5, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: 12.3457 }, "no years count: the periods view has none");
  assert.deepEqual([Object.keys(p.names), p.own_calendar, p.not_read, "not_in_workbook" in p], [["AAA", "BBB", "GLOB", "COLD"], ["GLOB", "COLD"], ["OFF"], false]);
  assert.match(p.own_calendar_reads, /own trading days from the price store/);
  site.groupPosts.length = 0;
  assert.equal("own_calendar" in (await call("performance", { tickers: ["AAA"] })).data, false);
  assert.equal(site.groupPosts.length, 0, "all in the workbook: the group table isn't asked");
  saCalls.length = 0;
  const i = (await call("alert_inbox", { ticker: "aaa", limit: 5 })).data;
  assert.deepEqual(saCalls[0].arg, { channelId: "", beforeId: 0, limit: 5, timeframes: [], ticker: "AAA", starred: false });
  assert.deepEqual(i.alerts[0], { id: 9, at: "2026-12-24T21:00:00Z", kind: "scheduler", alert: "RSI low · AAA", name: "AAA", company: "Alpha Realty", timeframe: "1d", unread: true, conditions: [{ test: "rsi(14) < 30", met: true, read: "**28.4** vs **30**" }] });
  assert.equal(i.alerts[1].name, "AAA/BBB");
  assert.equal(i.alerts[1].unread, false);
  assert.deepEqual(i.older, { before_id: 7 });
  assert.ok(!saCalls.some((c) => /markInboxRead|star/.test(c.key)), "reading the inbox marks nothing read");
  assert.deepEqual([i.unread_by_timeframe, saCalls.find((c) => c.key === "inbox-actions.getInboxTimeframeCounts")!.args], [{ daily: 4, hourly: 1 }, ["", 8]],
    "the timeframe filter's numbers, from the All alerts view's read position");
  assert.ok(!("unread_by_timeframe" in (await call("alert_inbox", { starred: true })).data), "Starred shows no unread numbers");
  const l = (await call("list_alerts", { search: "rsi" })).data;
  assert.deepEqual([l.total, l.more, l.alerts[0].id, l.alerts[0].on, l.alerts[0].timeframe], [1, false, "a1", "AAA", "1d"]);
  assert.ok(!("paused" in l.alerts[0]), "a running alert carries no paused mark");
  const lp = (await call("list_alerts", { state: "paused" })).data;
  assert.deepEqual([saCalls.filter((c) => c.key === "alert-actions.searchAlerts").at(-1)!.args[0], lp.alerts[0].paused], [{ pausedFilter: "paused" }, true], "the state filter is the site's own, and a paused alert says so");
});

test("alert_inbox's channels and where: the In-App Channels page, its rules named as its tabs name them, and its Test tab", async () => {
  saCalls.length = 0;
  const c = (await call("alert_inbox", { view: "channels" })).data;
  const all = (tf = "all timeframes") => ({ timeframes: tf });
  assert.deepEqual(c, {
    view: "channels", unread: { all_alerts: 12, starred: 2 },
    groups: [
      { category: "Admin", channels: [{ id: "c4", name: "Ops", enabled: true, unread: 1, routes: 0, rules: [
        { kind: "system", rule: "Skipped and failed", shows: "jobs that were skipped (e.g. prices not published yet) or failed", ...all() },
        { kind: "screen", rule: "A screen that has been deleted" },
      ] }] },
      { category: "Sectors", channels: [
        { id: "c1", name: "Daily", enabled: true, unread: 5, routes: 2, rules: [
          { kind: "all", rule: "Every alert", ...all() },
          { kind: "condition", rule: "Any price-level condition", ...all("daily") },
          { kind: "condition", rule: "rsi(14)[-1] < 30", ...all("daily, weekly") },
          { kind: "portfolio", rule: "Core", ...all() },
          { kind: "portfolio", rule: "gone", ...all(), never_matches: "points at a portfolio that no longer exists, so it never matches" },
        ] },
        { id: "c2", name: "Office", description: "office names", enabled: false, muted: true, unread: 3, routes: 1, rules: [
          { kind: "ticker", rule: "AAA", ...all() },
          { kind: "screen", rule: "Slope turns (MA Slope)" },
        ] },
      ] },
      { category: "Uncategorized", channels: [{ id: "c3", name: "Loose", enabled: true, unread: 0, routes: 0, rules: [] }] },
    ],
    routing: {
      how: c.routing.how, timeframes: ["hourly", "daily"],
      rows: [
        { route: "Finance", channels: { daily: "Daily" } },
        { route: "ETFs", means: "ETF tickers", channels: {} },
        { route: "Pairs", means: "ratio alerts", channels: {} },
        { route: "General", means: "fallback when an alert's own row has no channel", channels: { hourly: "Office" } },
        { route: "Mining", unused: "no ticker has this economy any more", channels: { daily: "unknown channel" } },
      ],
    },
  }, "the page's order (categories alphabetical, Uncategorized last, then position), and a rule on a deleted channel left out as the page leaves it");
  assert.match(c.routing.how, /General catches it/);
  assert.deepEqual(saCalls.map((x) => x.key).sort(), ["inbox-actions.getRouteMatrix", "inbox-actions.listChannelRules", "inbox-actions.listInboxChannels", "portfolio-actions.listPortfolios"]);
  assert.deepEqual(saCalls.find((x) => x.key === "inbox-actions.listChannelRules")!.args, [""], "every channel's rules");
  assert.ok(!JSON.stringify(c).includes("discord.com/api/webhooks"), "the answer names its fields: a stray webhook on a channel never reaches it");

  saCalls.length = 0;
  const w = (await call("alert_inbox", { view: "where", where: { ticker: " AAA ", conditions: [" rsi(14)[-1] < 30 ", ""] } })).data;
  const asked = { ticker: "AAA", pair: "", timeframe: "daily", conditions: ["rsi(14)[-1] < 30"] };
  assert.deepEqual(w, { view: "where", asked, economy: "Finance", route: "Finance", channels: [{ channel: "Daily", why: ["economy route Finance · daily"] }] });
  assert.deepEqual(saCalls.map((x) => [x.key, x.args]), [["inbox-actions.previewInboxRouting", [asked]]], "what the Test tab sends, and nothing else");
  const none = (await call("alert_inbox", { view: "where", where: { ticker: "NONE", timeframe: "weekly" } })).data;
  assert.deepEqual([none.channels, none.note], [[], "No channel would receive it. It would still appear under All alerts."]);
  const pair = (await call("alert_inbox", { view: "where", where: { pair: "AAA/BBB" } })).data;
  assert.deepEqual([pair.economy, pair.route], ["unknown", "Pairs"]);
  assert.match((await call("alert_inbox", { view: "where", where: { ticker: "ZZZ" } })).error!, /the alert engine: no such ticker/);
  assert.match((await call("alert_inbox", { view: "where", where: { ticker: " " } })).error!, /a ticker or a pair/);
  assert.match((await call("alert_inbox", { view: "where" })).error!, /needs `where`/);
  assert.match((await call("alert_inbox", { where: { ticker: "AAA" } })).error!, /for view "where"/);
});

test("condition_history's legs: Indicator Response's past legs, as the Scanner's result dialog shows them", async () => {
  saCalls.length = 0;
  const h = (await call("condition_history", { ticker: "AAA", conditions: ["close > 0", "ind_response_pctile(rsi(14)) > 80", "ind_leg_bars(rsi(9)) > 3"], legs: true, legs_at: "2026-12-01" })).data;
  assert.deepEqual(saCalls.find((c) => c.key === "scanner-actions.getResponseAnalogs")!.arg,
    { ticker: "AAA.X", timeframe: 2, condition: "ind_response_pctile(rsi(14)) > 80", barTime: "2026-12-01" }, "the first Indicator Response condition stands for all, on the alert's symbol, at the bar asked");
  const row = (leg: string, from: string, to: string, move: number, match: number, at: number, full: number) =>
    ({ leg, from, to, indicator_move: move, bars_to_match: match, price_at_match_pct: at, price_full_leg_pct: full });
  assert.deepEqual(h.legs, {
    condition: "ind_response_pctile(rsi(14)) > 80", input: "RSI(14)", reads: "ind_response_pctile(rsi(14))", history_bars: 750, reversal: 5,
    leg: { direction: "up", from: "2026-11-20", at: "2026-12-01", bars: 7, indicator_move: 12.5, price_pct: 2.5 },
    past_legs: 3, median_price_pct: 3, percentile: 33.33, ratio: 0.8333,
    rows: [
      row("A2", "2024-05-01", "2024-05-20", 14, 6, -1, 0.5),
      { leg: "current", from: "2026-11-20", to: "now (2026-12-01)", indicator_move: 12.5, bars_to_match: 7, price_at_match_pct: 2.5 },
      row("A3", "2025-08-04", "2025-08-25", 13, 8, 3, 6),
      row("A1", "2023-02-01", "2023-02-15", 20, 5, 5, 8),
    ],
    reading: h.legs.reading,
  }, "weakest response first, the current leg among them, as the panel's table");
  assert.match(h.legs.reading, /how the percentile ranks them/);
  assert.equal(h.signals, 2, "the history comes as before");
  const hourly = (await call("condition_history", { ticker: "AAA", timeframe: "hourly", conditions: ["ind_leg_move(rsi(14)) > 3"], legs: true })).data;
  assert.deepEqual([saCalls.filter((c) => c.key === "scanner-actions.getResponseAnalogs").at(-1)!.arg, hourly.legs.leg.from],
    [{ ticker: "AAA.X", timeframe: 1, condition: "ind_leg_move(rsi(14)) > 3" }, "2026-11-20T00:00Z"], "the newest bar when none is asked; hourly times kept");
  const few = (await call("condition_history", { ticker: "AAA", conditions: ["ind_response_ratio(rsi(5)) > 1"], legs: true })).data.legs;
  assert.deepEqual([few.note, "percentile" in few, few.rows.length], ["Fewer than 5 analogs, so percentile and ratio are blank.", false, 4]);
  const flat = (await call("condition_history", { ticker: "AAA", conditions: ["ind_leg_dir(rsi(2)) > 0"], legs: true })).data.legs;
  assert.deepEqual([flat.leg, flat.note], [null, "No indicator leg is established yet for this ticker (not enough history to confirm a reversal)."]);
  const err = (await call("condition_history", { ticker: "AAA", conditions: ["ind_leg_bars(rsi(9)) > 3"], legs: true })).data;
  assert.deepEqual([err.legs, err.signals], [{ condition: "ind_leg_bars(rsi(9)) > 3", error: "the alert engine: not enough bars" }, 2], "a refusal is said there; the history still comes");
  saCalls.length = 0;
  const none = (await call("condition_history", { ticker: "AAA", conditions: ["rsi(14) < 30"], legs: true })).data;
  assert.deepEqual([none.legs, saCalls.some((c) => c.key === "scanner-actions.getResponseAnalogs")], [{ none: "no Indicator Response condition (ind_response_* or ind_leg_*) among the tests" }, false]);
  assert.ok(!("legs" in (await call("condition_history", { ticker: "AAA", conditions: ["ind_leg_bars(rsi(14)) > 3"] })).data), "no legs unless asked");
  assert.match((await call("condition_history", { ticker: "AAA", ticker2: "BBB", conditions: ["ind_leg_bars(rsi(14)) > 3"], legs: true })).error!, /one stock's `conditions` on one timeframe/);
  assert.match((await call("condition_history", { ticker: "AAA", groups: [{ timeframe: "daily", conditions: ["ind_leg_bars(rsi(14)) > 3"] }], legs: true })).error!, /one stock's `conditions`/);
  assert.match((await call("condition_history", { ticker: "AAA", conditions: ["close > 0"], legs_at: "2026-12-01" })).error!, /`legs_at` is for `legs`/);
});

test("daily_ranks: the saved lists, and one list's newest ranking by place", async () => {
  const all = (await call("daily_ranks")).data;
  assert.deepEqual(all, { lists: [{ id: 1, name: "Office", group: "Office REITs", judging: "Trend", on: true, newest: "2026-12-23", days_held: 40, days_live: 12, last_run: { at: "2026-12-23T23:06:00Z", ok: true, status: "ranked 3" } }], running: null, next_run: null });
  const one = (await call("daily_ranks", { list: "office", top: 2 })).data;
  assert.deepEqual([one.as_of, one.made, one.names, one.shown, one.cash_place], ["2026-12-23", "live", 3, 2, 2]);
  assert.deepEqual(one.rows[0], { ticker: "AAA", name: "Alpha Realty", place: 1, margin: 40, own: 55, won: 2, lost: 0, close_calls: 0, best_place: 1, worst_place: 1, vol: 0.2, place_session_before: 2, place_week_ago: null, chart: `${base}/?ticker=AAA#/` });
  assert.deepEqual([one.rows[1].ticker, one.rows[1].place, one.rows[1].vol], ["BBB", 2, 0.3123], "by place, whatever order the list stores");
  assert.deepEqual(one.dropped, [{ t: "HELD", why: "no prices" }]);
  assert.match(one.note, /predict returns/);
  assert.equal((await call("daily_ranks", { list: "1" })).data.rows[2].own, null, "found by its id too; a name no judge reads alone has no own reading");
  assert.match((await call("daily_ranks", { list: "nope" })).error!, /no Daily Ranks list "nope" \(there are: Office\)/);
});

test("daily_ranks' record and over_time: the Track record and Over time tabs, by their rules", async () => {
  const st = (v: number | null, t: number | null, n: number) => ({ v, t, n });
  const side = (n: number, rose: number | null, mean: number | null) => ({ n, rose, mean });
  const alone = { up: side(300, 0.56, 0.0042), down: side(200, 0.48, -0.001), all: side(500, 0.53, 0.002), diff: st(0.0052, -2.4, 60) };
  const none = { up: side(0, null, null), down: side(0, null, null), all: side(0, null, null), diff: st(null, null, 0) };
  site.dailyRecord = {
    record: {
      at: "2026-12-23T23:10:00Z", hash: "h", liveFrom: "2026-06-01",
      live: {
        5: { days: 60, pair: { ic: st(0.0412345, 2.5, 60), fifths: st(0.0123456, 1.1, 60) }, alone },
        21: { days: 60, pair: { ic: st(-0.02, -1, 60), fifths: st(null, null, 0) }, alone },
        63: { days: 0, pair: { ic: st(null, null, 0), fifths: st(null, null, 0) }, alone: none },
      },
      rebuilt: {
        5: { days: 30, pair: { ic: st(0.05, 3, 30), fifths: st(0.01, 2, 30) }, alone: none },
        21: { days: 0, pair: { ic: st(null, null, 0), fifths: st(null, null, 0) }, alone: none },
        63: { days: 0, pair: { ic: st(null, null, 0), fifths: st(null, null, 0) }, alone: none },
      },
    },
    test: {
      at: "2026-12-23T23:10:00Z", hash: "h", names: 40, from: "2016-12-30", to: "2026-11-30", months: 119, sizing: null,
      h21: { pair: { ic: st(0.03, 2.2, 119), fifths: st(0.004, 2.1, 119) }, alone: none, model: null },
      h63: { pair: { ic: st(0.01, 0.5, 119), fifths: st(-0.002, -0.3, 119) }, alone: none, model: null },
    },
  };
  try {
    const r = (await call("daily_ranks", { list: "office", view: "record" })).data;
    const list = (o: Record<string, unknown>) => o.the_list;
    assert.deepEqual(r.live_lists.rows[0], {
      over_the_next: "1 week", days: 60,
      the_list: { top_minus_bottom_fifth_pct: 1.235, rank_match: 0.0412, t: 2.5, reading: "promising" },
      each_stock: { up_calls_rose_pct: 56, up_calls_mean_pct: 0.42, down_calls_rose_pct: 48, down_calls_mean_pct: -0.1, all_names_rose_pct: 53, all_names_mean_pct: 0.2, up_minus_down_same_day_pct: 0.52, t: -2.4, reading: "worked backwards" },
    }, "a week's lists on 60 days are six stretches apart: judged");
    assert.deepEqual(r.live_lists.rows.slice(1).map(list), [
      { top_minus_bottom_fifth_pct: null, rank_match: -0.02, t: null, reading: "not a test" },
      { top_minus_bottom_fifth_pct: null, rank_match: null, t: null, reading: "no results yet" },
    ], "a month on 60 days isn't six stretches: no t, as the tab shows none");
    assert.deepEqual([r.live_lists.days, r.live_lists.judge_after, r.live_lists.too_early, r.live_lists.since], [12, 126, "Too early to judge: 12 of 126 live days (about six months).", "2026-06-01"]);
    assert.match(r.ten_year_test.sentence, /^Over 119 month-ends since Dec 2016, the top fifth beat the bottom fifth by 0\.40% a month, and the order as a whole matched what came next better than chance \(t = 2\.2\)\./);
    assert.deepEqual(r.ten_year_test.rows.map((x: Record<string, any>) => [x.over_the_next, x.month_ends, x.the_list.t, x.the_list.reading, "each_stock" in x]), [["1 month", 119, 2.2, "promising", false], ["3 months", 119, 0.5, "could be luck", false]]);
    assert.deepEqual(r.filled_in_later.rows.map((x: Record<string, any>) => [x.days, x.the_list.t, x.the_list.reading]), [[30, null, "not a test"], [0, null, "no results yet"], [0, null, "no results yet"]], "never judged");
    assert.match(r.note, /predict returns/);
    site.dailyRecord = null;
    const empty = (await call("daily_ranks", { list: "office", view: "record" })).data;
    assert.deepEqual([empty.live_lists.rows, empty.ten_year_test, "filled_in_later" in empty], [undefined, { note: "Not run yet. It runs with the first list." }, false]);
  } finally {
    site.dailyRecord = null;
  }
  // Over time: by the rank now, as the table opens; the share of days in the top fifth; the own reading's word.
  const o = (await call("daily_ranks", { list: "1", view: "over_time" })).data;
  assert.deepEqual({ ...o, note: undefined }, {
    id: 1, name: "Office", group: "Office REITs", judging: "Trend", on: true, newest: "2026-12-23", days_held: 40, days_live: 12,
    last_run: { at: "2026-12-23T23:06:00Z", ok: true, status: "ranked 3" }, view: "over_time", note: undefined,
    saved_days: 4, from: "2026-12-18", to: "2026-12-23", ranked_live: 3, filled_in_later: 1, first_day_ranked_live: "2026-12-21", shown: 3,
    rows: [
      { ticker: "AAA", rank_now: 1, rank_20_days_ago: null, best: 1, worst: 2, average: 1.25, top_fifth_pct: 75, days_ranked: 4, own: 55, own_reading: "Up" },
      { ticker: "BBB", rank_now: 2, rank_20_days_ago: null, best: 1, worst: 2, average: 1.75, top_fifth_pct: 25, days_ranked: 4, own: -20, own_reading: "Lean down" },
      { ticker: "CCC", rank_now: 3, rank_20_days_ago: null, best: 3, worst: 3, average: 3, top_fifth_pct: 0, days_ranked: 4, own: null, own_reading: null },
    ],
  });
  assert.equal((await call("daily_ranks", { list: "1", view: "over_time", top: 1 })).data.rows.length, 1);
  assert.match((await call("daily_ranks", { view: "record" })).error!, /view "record" is one list's: give `list`/);
});

test("daily_ranks: the Sizes tab, with the list's saved settings, the Book's sides and the fund's volume limits", async () => {
  site.asked.length = 0;
  const z = (await call("daily_ranks", { list: "1", view: "sizes" })).data;
  // The nightly volumes first (the fake has none), then a direct read of every name, on the tab's 63 days.
  assert.deepEqual(site.asked.filter((x) => x.path === "/api/liquidity/adv").map((x) => x.q), [{ tickers: ["BBB", "AAA", "CCC"], window: 63, refresh: false }]);
  assert.deepEqual(z.settings, { long_pct: 50, short_pct: 50, max_pct: 5, band_pct: 0.25, use_own_reading: true, use_volatility: true, use_volume: true, held_only: false, saved: true });
  assert.deepEqual(z.fund.aum_mm, 3000);
  // The Book holds AAA long at 5% and BBB short with no size; CCC (−29.5) the list puts short. On a $3,000 million book
  // a $100.5 million median holds AAA and BBB to 1.34%; CCC has no volume figure and stops at the 5% largest size.
  assert.deepEqual(z.rows.map((r: Record<string, unknown>) => [r.ticker, r.side, r.in_book, r.now_pct, r.suggested_pct, r.do, r.tier, r.held_down_by, r.volume_limit_pct]), [
    ["AAA", "Long", true, 5, 1.34, "Trim", "below", "volume", 1.34],
    ["BBB", "Short", true, null, 1.34, "No size in Book", "below", "volume", 1.34],
    ["CCC", "Short", false, null, 5, "New", "Core", "max", null],
  ]);
  assert.deepEqual([z.rows[0].suggested_usd_mm, z.rows[0].change_pct, z.rows[0].rank_score, z.rows[0].own_reading, z.rows[0].volatility], [40.2, -3.66, 100, { times: 1, reads: "Up" }, { times: 1.28, yearly_pct: 20 }]);
  assert.deepEqual(z.totals.map((t: Record<string, unknown>) => [t.side, t.in_book_now_pct, t.suggested_pct, t.target_pct]), [["Long", 5, 1.34, 50], ["Short", 0, 6.34, 50], ["Gross", 5, 7.68, 100], ["Net", 5, -5, 0]]);
  assert.deepEqual(z.notes, [
    "The long side stops 48.7% short of its target.",
    "Every short is at its limit (1 by trading volume, 1 by the largest size allowed), so the ranking isn't deciding sizes there, and the side stops 43.7% short of its target.",
    "1 name has no volume figure, so volume doesn't limit it.",
  ]);
  assert.deepEqual([z.to_bring_the_net_back, z.book_totals, z.leans, z.moving_together, z.book_changes], [{ long_pct: 1.3, short_pct: 1.3 }, { long_pct: 5, short_pct: 0 }, [{ group: "Not classified", long_pct: 1.34, short_pct: 6.34, net_pct: -5 }], "comes with the next run", 2]);
  assert.match(z.sizing_test, /Sizing by this list is untested/);
  assert.match(z.note, /predict returns/);

  // Settings to try (not saved), and a fund of $500 million: AAA's volume now allows 8.04%, so the 5% largest size holds it.
  const t = (await call("daily_ranks", { list: "1", view: "sizes", sizes: { held_only: true, use_volatility: false }, fund: { aum_mm: 500 } })).data;
  assert.deepEqual([t.settings.held_only, t.settings.use_volatility, t.settings.long_pct, t.settings.saved], [true, false, 50, false]);
  assert.deepEqual(t.rows.map((r: Record<string, unknown>) => [r.ticker, r.suggested_pct, r.held_down_by, r.volatility]), [["AAA", 5, "max", null], ["BBB", 5, "max", null]]);
  assert.equal(site.runs.filter((r) => r.path.startsWith("/api/daily-ranks/setups")).length, 0, "nothing is saved");
  const off = (await call("daily_ranks", { list: "1", view: "sizes", sizes: { use_volume: false } })).data;
  assert.deepEqual([off.rows[0].volume_limit_pct, off.notes.some((n: string) => /volume figure/.test(n))], [null, false]);
  assert.match((await call("daily_ranks", { list: "1", fund: {} })).error!, /`fund` and `sizes` are for view "sizes"/);
});

test("direction_ranks: a group by its name, each chart's score, the page's average, and the strongest pairs", async () => {
  saCalls.length = 0;
  const d = (await call("direction_ranks", { group: "basket:my office" })).data;
  assert.equal(saCalls.at(-1)!.arg, "basket:b1", "a basket's name becomes the site's key");
  assert.ok(!saCalls.some((c) => c.key.endsWith("followDirectionRanks")), "reading a group doesn't start a run of it");
  assert.deepEqual([d.label, d.made_at, d.behind, d.names, d.of, d.found], ["My Office", "2026-12-24T20:40:00Z", false, 3, "stocks", 3]);
  assert.deepEqual(d.newest_bars, { hourly: "2026-12-24T19:30Z", daily: "2026-12-23", weekly: "2026-12-18" });
  assert.deepEqual(d.rows[0], { ticker: "AAA", name: "Alpha Realty", hourly: 50, daily: 60, weekly: 70, average: 60, beats_pct: { hourly: 100, daily: 100, weekly: 100 }, chart: `${base}/?ticker=AAA#/` });
  assert.deepEqual(d.rows.map((r: { ticker: string; average: number | null }) => [r.ticker, r.average]), [["AAA", 60], ["BBB", -30], ["CCC", null]], "no average unless all three charts could be read");
  const p = (await call("direction_ranks", { group: "basket:b1", pairs: true })).data;
  assert.deepEqual(p.rows, [
    { pair: "AAA/BBB", rising: "AAA", falling: "BBB", hourly: 30, daily: 40, weekly: 50, average: 40 },
    { pair: "CCC/BBB", rising: "CCC", falling: "BBB", hourly: 5, daily: 15, weekly: 25, average: 15 },
  ], "the falling side goes second; a pair one chart couldn't read is left out");
  const none = (await call("direction_ranks")).data;
  assert.equal(saCalls.at(-1)!.arg, "alerts");
  assert.match(none.note, /no lists for this group yet/);
  await call("direction_ranks", { group: "portfolio:core" });
  assert.equal(saCalls.at(-1)!.arg, "portfolio:p1");
  await call("direction_ranks", { group: "daily:Office" });
  assert.equal(saCalls.at(-1)!.arg, "daily:1");
  assert.match((await call("direction_ranks", { group: "everything" })).error!, /group is one of: alerts, workbook/);
  assert.match((await call("direction_ranks", { group: "portfolio:nope" })).error!, /no portfolio named "nope" \(there are: Core\)/);
});

test("signal_performance: the page's table and one signal's record, verdicts as the site judged them", async () => {
  saCalls.length = 0;
  const t = (await call("signal_performance")).data;
  assert.deepEqual(saCalls[0].arg, { source: "live", windowDays: null, names: "all", timeframe: "all" });
  assert.deepEqual([t.signals, t.prices_to, t.replay_ready, t.headline.text], [1, "2026-12-23", true, "1 signal"]);
  const judged = { days: 10, fires: 38, edge: 0.003123, ret: 0.01235, beat: 0.551, t: 1.23, weeks: 30 };
  assert.deepEqual(t.rows[0], {
    id: "daily|rsi(14)[-1] < 30", label: "1D RSI(14) under 30", timeframe: "daily", read: "up", verdict: "early", verdict_from: "replay", judged,
    fired: 12, on_names: 3, last_fired: "2026-12-22", by_horizon: [{ ...judged, days: 1 }, { ...judged, days: 5 }],
  });
  const one = (await call("signal_performance", { signal: "1d rsi(14) under 30", record: "replay", window_days: 365, timeframe: "daily" })).data;
  const sent = saCalls.find((c) => c.key === "signal-actions.getSignalDetail")!.args;
  assert.deepEqual(sent, ["daily|rsi(14)[-1] < 30", { source: "replay", windowDays: 365, names: "all", timeframe: "daily" }, 10], "a daily signal's breakdowns at the horizon it is judged on");
  assert.deepEqual([one.signal.verdict, one.horizon_days, one.fires, one.replay.length], ["early", 10, 12, 2]);
  assert.deepEqual(one.newest_fires, [{ name: "AAA.X", on: "2026-12-22", read: "RSI(14)=28.4", ret_5d: 0.01235, ret_20d: null }]);
  assert.match((await call("signal_performance", { signal: "nope" })).error!, /no signal "nope" in this view/);
  assert.ok(!saCalls.some((c) => c.key.endsWith("setSignalRead")), "nothing here changes how a signal is read");
});

test("signal_performance's views: By stock by the page's rules, the Dashboard's signals, each name's last signal, the names behind a signal", async () => {
  saCalls.length = 0;
  const sent = (k: string) => saCalls.filter((c) => c.key === `signal-actions.${k}`);
  // By stock: the thin out, the best edge first, no edge last (StocksPanel's rules, signalViews).
  const bs = (await call("signal_performance", { view: "by_stock", record: "replay", horizon: 20 })).data;
  assert.deepEqual(sent("getSignalStocks")[0].args, [{ source: "replay", windowDays: null, names: "all", timeframe: "all" }, 20]);
  assert.equal(sent("getSignalTable").length, 0, "By stock reads only its own action");
  assert.deepEqual([bs.view, bs.horizon_days, bs.names_fired, bs.left_out, bs.shown], ["by_stock", 20, 4, "1 with under 5 fires", 3]);
  assert.deepEqual(bs.rows.map((r: any) => r.name), ["AAA.X", "DDD", "CCC"]);
  assert.deepEqual(bs.rows[0], {
    name: "AAA.X", company: "Alpha Realty", type: "Office", fired: 9, judged: { days: 20, fires: 8, edge: 0.02123, ret: 0.01235, beat: 0.551, t: 1.23, weeks: 30 },
    most_fired: [{ signal: "1D RSI(14) under 30", fires: 8, edge: 0.02123 }, { signal: "1W MACD cross up", fires: 1, edge: null }],
  });
  assert.ok(!("company" in bs.rows[2]), "a name without a company name says none");
  const thin = (await call("signal_performance", { view: "by_stock", include_thin: true })).data;
  assert.deepEqual([thin.rows.map((r: any) => r.name), "left_out" in thin, sent("getSignalStocks")[1].args[1]], [["BBB", "AAA.X", "DDD", "CCC"], false, 10]);
  assert.deepEqual((await call("signal_performance", { view: "by_stock", sort_by: "symbol" })).data.rows.map((r: any) => r.name), ["AAA.X", "CCC", "DDD"], "the name sorts up first, as the page's");
  assert.deepEqual((await call("signal_performance", { view: "by_stock", sort_by: "fired", sort_dir: "asc", find: "retail" })).data.rows.map((r: any) => r.name), ["CCC", "DDD"]);
  assert.match((await call("signal_performance", { view: "by_stock", horizon: 7 })).error!, /horizon/);
  assert.match((await call("signal_performance", { view: "by_stock", signal: "x" })).error!, /leave `view` out/);

  // Today: the Dashboard's table and its Recent triggers, "today" in the site's zone, else the one given.
  const savedZone = site.prefs.get("stock-alerts:time-zone:v1");
  site.prefs.set("stock-alerts:time-zone:v1", "Europe/London");
  const today = (await call("signal_performance", { view: "today" })).data;
  assert.equal(sent("getDashboardSignals").at(-1)!.arg, "Europe/London");
  assert.deepEqual([today.time_zone, today.prices_to, today.headline.text, today.recent.length], ["Europe/London", "2026-12-23", "1 signal", 1]);
  assert.deepEqual(today.signals[0], {
    id: "daily|rsi(14)[-1] < 30", label: "1D RSI(14) under 30", timeframe: "daily", read: "up", verdict: "early", verdict_from: "replay",
    edge_5d: 0.003123, edge_20d: null, fired_today: 2, fired_7d: 5, last_fired: "2026-12-24",
  }, "the 20-day edge is blank, as the Dashboard's cell is, with no fire compared");
  assert.deepEqual(today.recent[0], {
    name: "AAA.X", company: "Alpha Realty", signal: "1D RSI(14) under 30", on: "2026-12-24", at: "2026-12-24T15:00:00.000Z", read: "RSI(14)=28.4",
    ret_5d: null, ret_20d: null, ret_since: 0.01235, beyond_group_5d: null, beyond_group_20d: null,
  });
  site.prefs.set("stock-alerts:time-zone:v1", "auto");
  assert.equal((await call("signal_performance", { view: "today" })).data.time_zone, "UTC", "the device's zone, which a connector hasn't, reads UTC");
  assert.equal((await call("signal_performance", { view: "today", time_zone: "America/New_York" })).data.time_zone, "America/New_York");
  assert.match((await call("signal_performance", { view: "today", time_zone: "Mars/Base" })).error!, /Unknown time zone Mars\/Base/);
  site.prefs.set("stock-alerts:time-zone:v1", savedZone);

  // Last: the newest first; names by the alert database's spelling in any case, or the site's ticker (AAA is AAA.X;
  // `asked` says what was asked), a pair leg by leg.
  const last = (await call("signal_performance", { view: "last", top: 2 })).data;
  assert.deepEqual([last.names_fired, last.shown, last.rows.map((r: any) => r.name)], [3, 2, ["AAA.X", "CCC"]]);
  const some = (await call("signal_performance", { view: "last", symbols: ["aaa", "AAA/BBB", "ccc", "NOPE"] })).data;
  assert.deepEqual(some, { view: "last", rows: [
    { name: "AAA.X", signal: "1D RSI(14) under 30", id: "daily|rsi(14)[-1] < 30", read: "up", at: "2026-12-24T15:00:00.000Z", asked: "aaa" },
    { name: "AAA.X/BBB", signal: "1W MACD cross up", id: "weekly|macd", read: "down", at: "2026-12-19T21:00:00.000Z", asked: "AAA/BBB" },
    { name: "CCC", signal: "1D RSI(14) under 30", id: "daily|rsi(14)[-1] < 30", read: "up", at: "2026-12-24T15:00:00.000Z" },
  ], no_signal: ["NOPE"] });

  // One signal's detail: the Name breakdown with the names it counts (signalViews' floor), best first.
  const one = (await call("signal_performance", { signal: "1D RSI(14) under 30" })).data;
  assert.deepEqual([one.by_name.names, one.by_name.left_out, one.by_name.rows.map((r: any) => r.name)], [3, "1 with under 5 fires", ["AAA.X", "CCC"]]);
  assert.ok(!saCalls.some((c) => c.key.endsWith("setSignalRead")), "nothing here changes how a signal is read");
});

test("breadth: the share above an average by group, within a list, with a group's members", async () => {
  saCalls.length = 0;
  const b = (await call("breadth", { basket: "My Office", detail_group: "__all__" })).data;
  assert.deepEqual(saCalls.at(-1)!.arg, { groupBy: "rbics_sector", maType: "sma", periods: [200], combine: "all", filter: {}, universe: ["AAA", "BBB"], detailGroup: "__all__" });
  assert.deepEqual([b.as_of, b.history_from, b.above, b.asked], ["2026-12-23", "2010-01-04", "sma(200)", 2]);
  assert.deepEqual(b.rows, [{ group: "Real Estate", names: 3, with_data: 3, pct_above: 66.67, change_1w: -5, change_1m: 10, percentile: 40.12, percentile_1y: 55 }]);
  assert.equal(b.total.group, "All");
  assert.deepEqual(b.detail.rows, [{ ticker: "AAA", name: "Alpha Realty", close: 219, state: "above", distance_pct: [9.5], as_of: "2026-12-23" }]);
  assert.deepEqual(b.not_in_alert_database, { count: 1, first: ["OFF"] });
  const two = (await call("breadth", { group_by: "country", ma_type: "ema", periods: [50, 200], combine: "any", countries: ["United States"] })).data;
  assert.deepEqual(saCalls.at(-1)!.arg, { groupBy: "country", maType: "ema", periods: [50, 200], combine: "any", filter: { countries: ["United States"] } }, "no list given: every listed stock the filter leaves");
  assert.equal(two.above, "ema(50) or ema(200)");
  assert.deepEqual(two.rows[0].pct_above_each, [66.67]);
  assert.equal(two.detail, undefined);
  assert.match((await call("breadth", { ma_type: "nope" })).text, /ma_type|invalid/i);
});

test("earnings_calendar, earnings_history and dividends", async () => {
  const c = (await call("earnings_calendar")).data;
  assert.deepEqual([c.from, c.to, c.reports], ["2026-12-24", "2027-01-23", 2], "from today: a print already past is earnings_history's");
  assert.deepEqual(c.rows, [
    { ticker: "AAA", symbol: "AAA", date: "2026-12-28", time: "amc", eps_estimate: 1.23457, confirmed: true },
    { ticker: "BBB", symbol: "BBB.L", date: "2027-01-15", time: null, eps_estimate: null, confirmed: false },
  ]);
  const mine = (await call("earnings_calendar", { tickers: ["ccc", "AAA"], days: 10 })).data;
  assert.deepEqual([mine.rows.map((r: { ticker: string }) => r.ticker), mine.no_date_in_window], [["AAA"], ["CCC"]]);
  assert.equal((await call("earnings_calendar", { tickers: ["CCC"], from: "2027-03-01", to: "2027-04-01" })).data.rows[0].date, "2027-03-30");
  assert.match((await call("earnings_calendar", { from: "2027-03-01", to: "2027-02-01" })).error!, /`to` is before `from`/);

  const h = (await call("earnings_history", { tickers: ["aaa", "NOPE", "ERR"], last: 2 })).data.names;
  assert.deepEqual(h.AAA, { prints: 3, rows: [
    { date: "2026-05-05", time: "amc", eps: 1.1, eps_estimate: 1.15, revenue: 110000000, revenue_estimate: 112000000 },
    { date: "2026-08-04", time: null, eps: 1.23457, eps_estimate: null, revenue: 123456789, revenue_estimate: null },
  ], next: { date: "2027-02-09", time: "amc", eps_estimate: 1.3, revenue_estimate: 125000000 } }, "a report still to come isn't a past print: the nearest one is `next`");
  assert.deepEqual(h.NOPE, { prints: 0, note: "no prints on file for this name" });
  assert.deepEqual(h.ERR, { error: "earnings-history failed" });
  assert.match((await call("earnings_history", { tickers: Array.from({ length: 11 }, (_, i) => `T${i}`) })).error!, /at most 10 tickers a call .* use start_job for up to 100/);

  const v = (await call("dividends", { tickers: ["AAA", "NOKEY"], last: 2 })).data.names;
  assert.deepEqual(v.AAA, { dividends: 3, rows: [{ ex_date: "2026-09-12", dividend: 0.55, frequency: "Quarterly" }, { ex_date: "2026-12-12", dividend: 1.23457, frequency: "Special" }] }, "oldest first, whatever order they are stored in");
  assert.deepEqual(v.NOKEY, { dividends: 0, note: "the site has no data-vendor key here" });
});

test("fundamentals: a name's own rows to pick from, then their values by fiscal period", async () => {
  const names = (await call("fundamentals", { ticker: "aaa" })).data;
  assert.deepEqual([names.ticker, names.rows, names.fiscal_year_ends_month, Object.keys(names.by_category)], ["AAA", 27, 12, ["Income statement", "Other rows"]]);
  assert.deepEqual(names.by_category["Income statement"], [{ row: "Revenue", unit: "$M" }, { row: "Same-store NOI growth", unit: "%" }]);
  const f = (await call("fundamentals", { ticker: "AAA", filter: "same-store", periods: 2 })).data;
  assert.deepEqual(f.periods, [{ label: "Q1 2026", end: "2026-03-30", reported: "2026-01-01" }, { label: "Q2 2026", end: "2026-06-30", reported: null }]);
  assert.deepEqual(f.rows, { "Same-store NOI growth": { unit: "%", category: "Income statement", values: [208.123457, null] } }, "a period with no value stays empty");
  const y = (await call("fundamentals", { ticker: "AAA", rows: ["revenue", "Nope"], cadence: "FY" })).data;
  assert.deepEqual([y.periods.map((p: { label: string }) => p.label), y.rows.Revenue.values, y.not_found], [["FY2024", "FY2025"], [0, 1], ["Nope"]]);
  assert.match((await call("fundamentals", { ticker: "ZZZ" })).error!, /No fundamentals for ZZZ/);
  assert.match((await call("fundamentals", { ticker: "AAA", filter: "zzz" })).error!, /no fundamentals row matching "zzz"/);
  assert.equal("revisions" in f, false, "revisions only when asked");
  // The cells a later upload overwrote, found as the Data Explorer finds them: by row, cadence and period end.
  const rn = (await call("fundamentals", { ticker: "AAA", revisions: true })).data;
  assert.deepEqual(rn.revisions, { total: 5, by_row: { Revenue: 4, "Same-store NOI growth": 1 } });
  const rq = (await call("fundamentals", { ticker: "AAA", rows: ["Revenue", "Same-store NOI growth"], periods: 2, revisions: true })).data;
  assert.deepEqual(rq.revisions, { all_cells: 5, shown: [
    { row: "Revenue", period: "Q2 2026", end: "2026-06-30", old: 1, new: 2, uploaded_at: "2026-08-01T10:00:00Z", workbook: "book-2026-08-01.xlsx" },
    { row: "Revenue", period: "Q2 2026", end: "2026-06-30", old: 2, new: 109.123457, uploaded_at: "2026-11-01T10:00:00Z", workbook: "book-2026-11-01.xlsx" },
  ] }, "a cell revised twice lists both, oldest first; a revision outside the periods shown, or of the other cadence, isn't shown");
  const ry = (await call("fundamentals", { ticker: "AAA", rows: ["Same-store NOI growth", "Revenue"], cadence: "FY", revisions: true })).data;
  assert.deepEqual(ry.revisions.shown.map((x: { row: string; period: string }) => `${x.row} ${x.period}`), ["Revenue FY2025", "Same-store NOI growth FY2025"], "in the table's row order");
});


test("short_interest: the workbook's own series, now, a month earlier and against its history", async () => {
  const s = (await call("short_interest", { tickers: ["BBB", "aaa", "OFF"] })).data;
  assert.deepEqual([s.series, s.finra, s.not_in_workbook], [["Short Interest% (FINRA)"], { latest_settlement: "2026-12-15", fetched_at: "2026-12-23T10:00:00Z" }, ["OFF"]]);
  const b = s.names.BBB["Short Interest% (FINRA)"];
  assert.deepEqual([b.value, b.month_earlier, b.own_pct, b.days], [20, 14.6154, 98.8, 40]);
  assert.match(b.as_of, /^2024-/);
  assert.equal(s.names.AAA["Short Interest% (FINRA)"].own_pct, 1.25);
  assert.match(JSON.stringify((await call("short_interest", { tickers: ["OFF"] })).data), /none of these is a workbook name/);
  assert.match((await call("short_interest", { tickers: ["CCC"] })).error!, /carry no short-interest series/);
});

test("condition_history: every past signal of a set of tests on a name or a ratio, beside any day", async () => {
  saCalls.length = 0;
  const h = (await call("condition_history", { ticker: "aaa", conditions: ["rsi(14) < 30 ", "close > sma(200)"], logic: "OR", max_signals: 1 })).data;
  assert.deepEqual(saCalls.find((c) => c.key === "condition-history-actions.getConditionHistory")!.arg, {
    ticker: "AAA.X", timeframe: "1d", groups: [{ timeframe: "1d", conditions: ["rsi(14) < 30", "close > sma(200)"], logic: "OR" }], logic: "AND",
  }, "the alert database's symbol, and the tests as one list on the alert's own bars");
  assert.deepEqual(h, {
    on: "AAA", timeframe: "daily", tests: ["rsi(14) < 30", "close > sma(200)"], logic: "OR",
    period: { from: "2010-01-04", to: "2026-12-23", bars_tested: 4270, bars_true: 31 }, true_on_newest_bar: false, signals: 2,
    horizons: [
      { trading_days_after: 5, after_a_signal: { n: 2, mean_pct: -0.3827, median_pct: -0.3827, rose_pct: 50 }, from_any_day: { n: 4200, mean_pct: 0.1, median_pct: 0.05, rose_pct: 52.1 } },
      { trading_days_after: 21, after_a_signal: { n: 1, mean_pct: 4.5, median_pct: 4.5, rose_pct: 100 }, from_any_day: { n: 4184, mean_pct: 0.4, median_pct: 0.3, rose_pct: 55 } },
    ],
    newest_signals: [{ bar: "2026-12-01", close: 101.123, return_pct_after_days: { 5: 1.235, 21: null } }],
    reading: "a signal is a bar the tests turned true on (not every bar they stayed true); returns run from that bar's daily close; null = that day hasn't come yet",
    note: "only 2 signals in the period: too few to call a record", chart: `${base}/?ticker=AAA#/`,
  });
  // A ratio, and tests on more than one timeframe.
  const r = (await call("condition_history", { ticker: "AAA", ticker2: "BBB", timeframe: "weekly", groups: [{ timeframe: "weekly", conditions: ["rsi(14) < 40"] }, { timeframe: "daily", conditions: ["close > sma(50)"], logic: "OR" }], group_logic: "OR" })).data;
  assert.deepEqual([r.on, r.group_logic, r.tests], ["AAA/BBB", "OR", [{ timeframe: "1wk", tests: ["rsi(14) < 40"], logic: "AND" }, { timeframe: "1d", tests: ["close > sma(50)"], logic: "OR" }]]);
  assert.deepEqual(saCalls.filter((c) => c.key === "condition-history-actions.getConditionHistory")[1].arg, {
    ticker: "AAA.X", ticker2: "BBB", timeframe: "1wk", groups: [{ timeframe: "1wk", conditions: ["rsi(14) < 40"], logic: "AND" }, { timeframe: "1d", conditions: ["close > sma(50)"], logic: "OR" }], logic: "OR",
  });
  assert.match((await call("condition_history", { ticker: "OFF", conditions: ["close > 0"] })).error!, /OFF: not in the alert price database/);
  assert.match((await call("condition_history", { ticker: "CCC", conditions: ["close > 0"] })).error!, /CCC: only 12 bars/);
  assert.match((await call("condition_history", { ticker: "AAA" })).error!, /give `conditions` \(one timeframe\) or `groups`/);
  assert.match((await call("condition_history", { ticker: "AAA", ticker2: "aaa", conditions: ["close > 0"] })).error!, /two different names/);
});

test("pairs_screen: every pair of a group, most stretched first; the Book's longs against its shorts", async () => {
  const p = (await call("pairs_screen", { tickers: ["aaa", "BBB", "CCC", "OFF", "AAA"] })).data;
  assert.deepEqual(site.pairsScreen, { tickers: ["AAA", "BBB", "CCC", "OFF"], metricA: "close", metricB: "close", zWindow: 60 }, "the page's own request: one series for both legs");
  assert.deepEqual([p.group, p.metric, p.z_window_days, p.beta_window_days, p.pairs_screened, p.cointegrated, p.passing, p.shown], ["4 names", "close", 60, 52, 3, 1, 3, 3]);
  assert.deepEqual(p.pairs.map((x: { pair: string; z: number }) => [x.pair, x.z]), [["AAA/CCC", -2.5], ["BBB/CCC", 1.2], ["AAA/BBB", 0.5]], "by how far the ratio is from its own average, either way");
  assert.deepEqual(p.pairs[0], { pair: "AAA/CCC", ratio: 1.5, z: -2.5, spread_z: null, ols_resid_z: 0.3, correlation: 0.8, beta: 1.1, r2: 0.64, half_life_days: 12.5, cointegrated: true, adf_p: 0.01, ou_half_life_days: 9, hurst: 0.42, days: 400 });
  assert.deepEqual([p.no_pairs_for, p.why], [["OFF"], 'no "close" series for the name, or fewer than 60 days shared with any other']);
  const few = (await call("pairs_screen", { basket: "My Office", metric: "P/FFO FY2", z_window: 120, as_of: "2026-12-01", only_cointegrated: true })).data;
  assert.deepEqual(site.pairsScreen, { tickers: ["AAA", "BBB"], metricA: "P/FFO FY2", metricB: "P/FFO FY2", zWindow: 120, asOf: "2026-12-01" });
  assert.deepEqual([few.group, few.as_of, few.pairs_screened, few.passing, few.pairs], ["basket My Office", "2026-11-30", 1, 0, []]);
  assert.equal((await call("pairs_screen", { tickers: ["AAA", "BBB", "CCC"], min_abs_z: 1, max_pairs: 1 })).data.pairs.length, 1);
  // Longs against shorts: only pairs across the two sides, each written long ÷ short.
  const book = (await call("pairs_screen", { book: true })).data;
  assert.deepEqual(site.pairsScreen, { tickers: ["AAA", "BBB"], metricA: "close", metricB: "close", zWindow: 60, splitAt: 1 });
  assert.deepEqual([book.group, book.pairs.map((x: { pair: string }) => x.pair)], ["the Book: each long ÷ each short", ["AAA/BBB"]]);
  const cross = (await call("pairs_screen", { longs: ["AAA", "BBB"], shorts: ["CCC", "aaa"] })).data;
  assert.deepEqual(site.pairsScreen.splitAt, 2);
  assert.deepEqual(site.pairsScreen.tickers, ["AAA", "BBB", "CCC"], "a name on both sides counts once, as a long");
  assert.deepEqual(cross.pairs.map((x: { pair: string }) => x.pair).sort(), ["AAA/CCC", "BBB/CCC"]);
  assert.match((await call("pairs_screen", { tickers: ["AAA"] })).error!, /at least two names/);
  assert.match((await call("pairs_screen", { tickers: ["AAA", "BBB"], book: true })).error!, /give one of: tickers, basket, longs with shorts, or book: true/);
  assert.match((await call("pairs_screen", { longs: ["AAA"] })).error!, /at least one long and one short/);
  assert.match((await call("pairs_screen", { tickers: Array.from({ length: 61 }, (_, i) => `T${i}`) })).error!, /61 names: at most 60 a call \(start_job takes 150\)/);
});

test("metric_pair and formula_series: the site's own series for a pair or a formula, the newest value against its own history", async () => {
  site.asked.length = 0;
  const p = (await call("metric_pair", { a: "aaa", b: "BBB", metric: "P/FFO FY2", z_window: 20, lookback_years: 1, every: "month" })).data;
  assert.deepEqual(site.asked[0], { path: "/api/pairs", q: { a: "AAA", b: "BBB", metricA: "P/FFO FY2", metricB: "P/FFO FY2", zscore: "20" } });
  assert.deepEqual([p.pair, p.metric, p.days, p.a, p.b, p.ratio, p.z, p.correlation, p.z_window_days], ["AAA/BBB", "P/FFO FY2", 286, 48.5, 10, 4.85, 1.5, 0.75, 20]);
  assert.deepEqual([p.ratio_in_own_history.days, p.ratio_in_own_history.pct, p.ratio_in_own_history.high, p.ratio_in_own_history.low], [252, 99.8, 4.85, 2.34], "the last year of days, newest at the top of them");
  assert.equal(p.history.dates.at(-1), p.as_of);
  assert.equal(new Set(p.history.dates.map((x: string) => x.slice(0, 7))).size, p.history.dates.length, "one value a month: the last of each");
  assert.deepEqual([p.history.ratio.at(-1), p.history.z.at(-1), p.history.dates.length === p.history.ratio.length], [4.85, 1.5, true]);
  const two = (await call("metric_pair", { a: "AAA", b: "AAA", metric: "P/FFO FY2", metric_b: "Dividend Yield" })).data;
  assert.deepEqual([two.metric_a, two.metric_b, "history" in two], ["P/FFO FY2", "Dividend Yield", false]);
  assert.deepEqual([two.a, two.b, two.ratio, two.z, two.ratio_in_own_history.high], [48.5, 1000, 0.0485, 1.5, 0.0485], "each leg in the site's units (a stored 10 is a 1,000% yield), and so their ratio; z is the same either way");
  assert.match((await call("metric_pair", { a: "AAA", b: "AAA" })).error!, /two different names, or one name on two series/);
  assert.match((await call("metric_pair", { a: "AAA", b: "NOPE" })).error!, /AAA\/NOPE: NOPE not found/);

  site.asked.length = 0;
  const f = (await call("formula_series", { ticker: "aaa", metric: "P/FFO FY2", operator: "/", other_ticker: "bbb", other_metric: "P/FFO FY2", every: "none" })).data;
  assert.deepEqual(site.asked[0].q, { tickerA: "AAA", metricA: "P/FFO FY2", operator: "/", tickerB: "BBB", metricB: "P/FFO FY2" });
  assert.deepEqual([f.formula, f.as_of, f.value, f.days, f.in_own_history.pct, "history" in f], ["AAA P/FFO FY2 ÷ BBB P/FFO FY2", "2024-02-29", 43, 44, 98.9, false]);
  // A yield is stored as a decimal: "minus 4" means 4 points of yield, so the route is sent 0.04 and its answer comes back in percent.
  const c = (await call("formula_series", { ticker: "AAA", metric: "Dividend Yield", operator: "-", constant: 4 })).data;
  assert.deepEqual(site.asked[1].q, { tickerA: "AAA", metricA: "Dividend Yield", operator: "-", constant: 0.04 });
  assert.deepEqual([c.formula, c.history.every, c.history.dates, c.history.values], ["AAA Dividend Yield − 4", "month", ["2024-01-31", "2024-02-29"], [2204, 4304]]);
  const same = (await call("formula_series", { ticker: "AAA", metric: "P/FFO FY2", operator: "-", other_metric: "EV/EBITDA FY2" })).data;
  assert.equal(same.formula, "AAA P/FFO FY2 − AAA EV/EBITDA FY2", "the second series on the same name unless another is given");
  assert.match((await call("formula_series", { ticker: "AAA", metric: "P/FFO FY2", operator: "-", other_metric: "Dividend Yield" })).error!, /aren't in one unit .* their difference has no meaning/);
  const per = (await call("formula_series", { ticker: "AAA", metric: "Dividend Yield", operator: "/", other_metric: "P/FFO FY2", every: "none" })).data;
  assert.equal(per.value, 4300, "a ratio carries each side's unit: the yield in percent over the multiple");
  const times = (await call("formula_series", { ticker: "AAA", metric: "P/FFO FY2", operator: "*", constant: 2, every: "none" })).data;
  assert.deepEqual([site.asked.at(-1)!.q.constant, times.value], [2, 45], "a multiplier isn't in any unit");
  assert.match((await call("formula_series", { ticker: "AAA", metric: "P/FFO FY2", operator: "+" })).error!, /`other_metric` or a `constant`: one of the two/);
  assert.match((await call("formula_series", { ticker: "AAA", metric: "P/FFO FY2", operator: "+", other_metric: "x", constant: 1 })).error!, /one of the two/);
  assert.match((await call("formula_series", { ticker: "AAA", metric: "Nope", operator: "+", constant: 1 })).error!, /Metric Nope not found for AAA/);
  assert.match((await call("formula_series", { ticker: "AAA", metric: "Empty", operator: "+", constant: 1 })).error!, /no day carries both sides/);
});

test("relative_value: a name against its peer group, by the page's own premium, and where that premium stands for the name", async () => {
  site.asked.length = 0;
  const r = (await call("relative_value", { tickers: ["aaa", "CCC", "HELD", "OFF"], metric: "P/FFO FY2", lookback_years: 1 })).data;
  assert.deepEqual(site.asked[0], { path: "/api/peer-relative", q: { ticker: "AAA", dimension: "subindustry", metric: "P/FFO FY2", aggregation: "median" } });
  assert.deepEqual([r.metric, r.dimension, r.cheaper_when], ["P/FFO FY2", "subindustry", "lower"]);
  // 10 + i against 10: the newest day both have one is the day before the last, 52 against 10.
  const series = { targetSeries: [52], groupSeries: [10] };
  assert.deepEqual(r.names.AAA, {
    peer_group: "Office REITs", names_in_group: 3, as_of: "2024-02-28", value: 52, peers: 10, premium_pct: computePeerDelta(series.targetSeries, series.groupSeries, "pct")[0] * 100,
    premium_in_own_history: { lookback_years: 1, days: 43, from: "2024-01-01", pct: 98.8, median: 210, low: 0, high: 420 }, chart: `${base}/?ticker=AAA#/`,
  });
  assert.deepEqual(r.names.CCC, { peer_group: "Office REITs", note: 'no "P/FFO FY2" series for this name' });
  assert.deepEqual(r.names.HELD, { peer_group: null, note: "no subindustry for this name" });
  assert.deepEqual(r.names.OFF, { note: "peer-relative failed" });
  const mean = (await call("relative_value", { tickers: ["AAA"], metric: "Dividend Yield", dimension: "sector", peers: "mean" })).data;
  assert.deepEqual([site.asked.at(-1)!.q.dimension, site.asked.at(-1)!.q.aggregation, mean.cheaper_when], ["sector", "mean", "higher"]);
  assert.deepEqual([mean.names.AAA.value, mean.names.AAA.peers, mean.names.AAA.premium_pct], [5200, 1000, 420], "a yield in percent, as valuation_snapshot gives it; the premium is the same either way");
  assert.match((await call("relative_value", { tickers: Array.from({ length: 11 }, (_, i) => `T${i}`), metric: "x" })).error!, /at most 10 tickers a call/);
  // With a growth metric: the site's verdict beside each name's premium, from the route the screeners' maths now runs behind.
  assert.ok(!("verdict" in r.names.AAA) && !("growth_metric" in r), "no verdict unless a growth metric is given");
  site.asked.length = 0;
  const v = (await call("relative_value", { tickers: ["AAA", "CCC"], metric: "P/FFO FY2", growth_metric: "FY2 FFO Growth", band: 0.3 })).data;
  assert.deepEqual(site.asked.at(-1), { path: "/api/rv-verdict-batch", q: { tickers: ["AAA", "CCC"], dimension: "subindustry", valMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth", band: 0.3 } });
  assert.deepEqual([v.growth_metric, v.band], ["FY2 FFO Growth", 0.3]);
  assert.deepEqual(v.names.AAA.verdict, {
    verdict: "Attractive", why: "premium below what history pays for this growth", premium_pct: 3.333, growth_gap_pts: 1.5,
    premium_usual_for_this_growth_pct: 9.877, premium_gap_pts: -6.543, premium_pctile_at_this_growth: 12.3, growth_pctile_at_this_premium: 80, similar_days: 240,
  });
  assert.deepEqual(v.names.CCC.verdict, { verdict: null, why: "insufficient history" });
});

test("event returns: the route runs the page's kernel on the page's dates", () => {
  const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
  const routes = src("server/routes.ts");
  const route = routes.slice(routes.indexOf('app.get("/api/performance/event-returns"'), routes.indexOf("// ── GET /api/performance/seasonal-patterns"));
  assert.match(route, /fillEventStats\(row, decodeMetricToMap\(enc\), eventDates, dates, dateToIdx, windows,/);
  assert.match(route, /eventHasPreWindows\(kind\) \? EVENT_WINDOWS : EVENT_WINDOWS_POST/);
  assert.match(route, /reportedPrintDates\(Array\.isArray\(own\.earnings\) \? own\.earnings : \[\], fmp as any, today\)/);
  assert.match(route, /reportedExDates\(Array\.isArray\(own\.ex_dividend\) \? own\.ex_dividend : \[\], fmp as any, today\)/);
  assert.ok(!/calendar-day|perfSubtractDays/.test(route), "no calendar-day windows left");
  // The page's modules re-export what moved, so one definition serves both.
  assert.match(src("client/src/lib/reportedExDividends.ts"), /import \{ reportedExDates, type DividendHistoryRow \} from "@shared\/reportedExDates";/);
  assert.match(src("client/src/lib/dataService.ts"), /export \{ MACRO_EVENT_TYPES, isMacroEvent, EVENT_WINDOWS_POST, EVENT_WINDOWS_PRE, EVENT_WINDOWS, EVENT_WINDOW_LABELS, eventHasPreWindows \};/);
  assert.deepEqual([[...EVENT_WINDOWS], [...EVENT_WINDOWS_POST], eventHasPreWindows("earnings"), eventHasPreWindows("ex_div"), isMacroEvent("FOMC")], [[-21, -10, -5, -1, 1, 5, 10, 21, 63], [1, 5, 10, 21, 63], true, false, true]);

  // The kernel counts trading days, not calendar days: closes 100, 101, … on weekdays, events on a Friday and on a
  // Saturday (which lands on the next session).
  const dates = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000)).filter((x) => ![0, 6].includes(x.getUTCDay())).map((x) => x.toISOString().slice(0, 10));
  const closes = new Map(dates.map((_, i) => [i, 100 + i]));
  const idx = new Map(dates.map((x, i) => [x, i]));
  const row = { eventCount: 0, avg: {} as Record<number, number | null>, winRate: {} as Record<number, number | null>, median: {} as Record<number, number | null> };
  fillEventStats(row, closes, ["2025-03-07", "2025-03-15"], dates, idx, EVENT_WINDOWS);
  const fri = idx.get("2025-03-07")!, mon = idx.get("2025-03-17")!;
  const after = (i: number, w: number) => ((closes.get(i + w)! - closes.get(i)!) / closes.get(i)!) * 100;
  const into = (i: number, w: number) => ((closes.get(i)! - closes.get(i - w)!) / closes.get(i - w)!) * 100;
  assert.equal(row.eventCount, 2);
  assert.ok(Math.abs(row.avg[5]! - (after(fri, 5) + after(mon, 5)) / 2) < 1e-9, "+5 is five sessions on: the next Friday's close, not five calendar days");
  assert.ok(Math.abs(row.avg[-5]! - (into(fri, 5) + into(mon, 5)) / 2) < 1e-9, "-5 is the move over the five sessions into the event");
  assert.equal(row.winRate[1], 100);
  // The checked ex-dividend dates: a workbook date FMP confirms is drawn on FMP's day; a daily run of junk is dropped.
  assert.deepEqual(reportedExDates(["2025-03-14", "2025-06-13"], [{ date: "2025-03-13", dividend: 1, frequency: "Quarterly" }, { date: "2025-06-13", dividend: 1, frequency: "Quarterly" }, { date: "2025-09-12", dividend: 1, frequency: "Quarterly" }], "2025-12-01"), ["2025-03-13", "2025-06-13", "2025-09-12"]);
});

/** 12 names (P0…P11) over 4 rebalance dates: name i's X is i, its Y 2i + 1, and it gains i % a period. */
function planeSamples(step: number): PlaneBacktestData {
  return {
    dates: ["2025-01-02", "2025-02-03", "2025-03-05", "2025-04-04"], step,
    tickers: Array.from({ length: 12 }, (_, i) => ({ ticker: `P${i}`, x: [i, i, i, i], y: [2 * i + 1, 2 * i + 1, 2 * i + 1, 2 * i + 1], close: [0, 1, 2, 3].map((t) => Number((100 * (1 + i / 100) ** t).toPrecision(12))) })),
  };
}

test("quintile_backtest: the Scatter page's own backtest on the page's own samples", async () => {
  // The kernel, by hand: 12 names in quintiles of 3, 2, 3, 2 and 2 (floor(pos × 5 ÷ 12)); Q1 holds names 0–2
  // (mean 1 % a period), Q5 names 10–11 (10.5 %); three periods, twelve a year.
  const r = planeBacktest(planeSamples(21), "x", null)!;
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1e-6, `${what}: ${got} vs ${want}`);
  assert.deepEqual([r.nPeriods, r.avgNames, r.usedDates], [3, 12, ["2025-02-03", "2025-03-05", "2025-04-04"]]);
  near(r.curves[0][3], 1.01 ** 3, "Q1 compounds 1 % a period");
  near(r.curves[4][3], 1.105 ** 3, "Q5 compounds 10.5 %");
  near(r.annQ[0], (1.01 ** 12 - 1) * 100, "annualised: a monthly step is 12 periods a year");
  near(r.spreadCurve[3], 1.095 ** 3, "the spread compounds Q5 − Q1");
  near(r.icMean, 1, "the sort ranks the returns exactly");
  assert.deepEqual([r.spreadHit, r.icT], [100, 0], "an IC that never varies has no t-statistic");
  assert.equal(planeBacktest(planeSamples(21), "residual", null)!.icMean, 0, "Y is an exact line in X: no residual to sort on");
  assert.equal(planeBacktest(planeSamples(21), "x", (t) => Number(t.slice(1)) < 9), null, "under 10 names: no rebalance");
  // The page computes with the same function, on the same route's answer.
  const page = fs.readFileSync(path.join(import.meta.dirname, "..", "client/src/pages/Scatter.tsx"), "utf8");
  assert.match(page, /planeBacktest\(btData, btSignal, \(t\) => eligibleTickers\.has\(t\)\)/);
  assert.ok(!/function (computeRegression|spearmanCorr|rankArray)\(/.test(page), "no second copy left in the page");
  assert.deepEqual([...page.matchAll(/\{ key: "(\d+)", label: "(Daily|Weekly|Monthly|\dY)" \}/g)].map((m) => `${m[2]}=${m[1]}`), ["Daily=1", "Weekly=5", "Monthly=21", "1Y=252", "2Y=504", "3Y=756", "5Y=1260"], "the tool's steps and years are the page's");
  assert.match(page, /periods: Math\.max\(2, Math\.floor\(\(parseInt\(btLookback\) \|\| 756\) \/ step\)\)/);

  site.asked.length = 0;
  const q = (await call("quintile_backtest", { metric: "P/FFO FY2" })).data;
  assert.deepEqual(site.asked[0], { path: "/api/scatter-backtest", q: { x: "P/FFO FY2", y: "P/FFO FY2", step: "21", periods: "36" } }, "one metric is both axes; 3 years of monthly rebalances");
  assert.deepEqual([q.sorted_on, q.rebalance, q.periods, q.period_ends, q.names_per_rebalance], ["P/FFO FY2", "monthly", 3, { first: "2025-02-03", last: "2025-04-04" }, 12]);
  assert.deepEqual(q.quintiles[0], { quintile: 1, holds: "lowest", annualised_pct: 12.68, total_pct: 3.03 });
  assert.deepEqual(q.quintiles[4], { quintile: 5, holds: "highest", annualised_pct: Number(((1.105 ** 12 - 1) * 100).toPrecision(4)), total_pct: 34.92 });
  assert.deepEqual([q.top_minus_bottom, q.ic], [{ annualised_pct: Number(((1.095 ** 12 - 1) * 100).toPrecision(4)), total_pct: 31.29, positive_periods_pct: 100 }, { mean: 1, t: 0 }]);

  site.asked.length = 0;
  const res = (await call("quintile_backtest", { metric: "P/FFO FY2", against: "FY2 FFO Growth", rebalance: "weekly", years: 5, end_date: "2025-04-04", tickers: Array.from({ length: 11 }, (_, i) => `p${i}`) })).data;
  assert.deepEqual(site.asked[0], { path: "/api/scatter-backtest", q: { x: "FY2 FFO Growth", y: "P/FFO FY2", step: "5", periods: "252", end: "2025-04-04" } }, "the metric is the plane's Y, sorted on its residual");
  assert.deepEqual([res.against, res.limited_to, res.names_per_rebalance, res.ic.mean], ["FY2 FFO Growth", 11, 11, 0]);
  assert.match(res.sorted_on, /P\/FFO FY2 minus its fit on FY2 FFO Growth/);

  assert.match((await call("quintile_backtest", { metric: "P/FFO FY2", tickers: ["P0", "P1", "P2"] })).error!, /at least 10 names with the metric and a close, over at least 3 periods/);
  assert.match((await call("quintile_backtest", { metric: "Nope" })).error!, /Not enough history for the requested window/);
});

test("the relative-value verdict: one implementation for the pages and the server, judged as the pages judged it", () => {
  const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
  // The pages' module keeps only the fetching; the route reads the same two series itself.
  const page = src("client/src/lib/rvVerdict.ts");
  assert.match(page, /return rvVerdictRow\(ticker, valData, growthData, \{[\s\S]{0,200}growthMult: metricMultiplier\(growthMetric\), highIsCheap: valuationHighIsCheap\(valuationMetric\), asOf,/);
  assert.ok(!/function computePairDelta|function pdVerdict/.test(page), "no second copy of the maths in the client");
  const routes = src("server/routes.ts");
  assert.match(routes, /rvVerdictRow\(ticker, peerRelativeSeries\(ticker, dimension, peerClass, valMetric, "median"\), peerRelativeSeries\(ticker, dimension, peerClass, growthMetric, "median"\), \{[\s\S]{0,200}growthMult: metricDisplayMult\(growthMetric\), highIsCheap: isInverseValuation\(valMetric\)/);
  assert.match(routes, /res\.json\(peerRelativeSeries\(ticker, dimension, peerClass, metric, aggregation\)\);/, "/api/peer-relative answers from the same function");
  // The cheap side by name agrees with the pages' curated list, entry by entry.
  const curated = [...src("client/src/lib/valuationRerate.ts").matchAll(/\{ key: "([^"]+)",[^}]*lowIsCheap: (true|false)/g)];
  assert.ok(curated.length >= 15);
  for (const [, key, low] of curated) assert.equal(isInverseValuation(key), low === "false", key);
  assert.deepEqual(["FCF/P LTM", "FCF/EV", "Implied Cap Rate", "P/FCF LTM", "EV/EBITDA FY2", "PEG"].map(isInverseValuation), [true, true, true, false, false, false]);

  // 300 days in two habits: a 10% premium when its growth runs 5 points over its peers', a 2% premium when it runs
  // 1 point over. Today: a 2% premium on a 5-point gap. Cheap for that growth, and the growth is high for that premium.
  const dates = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
  const today = dates.length - 1;
  const prem = (i: number) => (i === today ? 2 : i % 2 === 0 ? 10 + ((i % 7) - 3) * 0.2 : 2 + ((i % 7) - 3) * 0.1);
  const gap = (i: number) => (i === today ? 5 : i % 2 === 0 ? 5 + ((i % 5) - 2) * 0.1 : 1 + ((i % 5) - 2) * 0.1);
  const val = { dates, targetSeries: dates.map((_, i) => 10 * (1 + prem(i) / 100)) as (number | null)[], groupSeries: dates.map(() => 10) };
  const growth = { dates, targetSeries: dates.map((_, i) => 0.03 + gap(i) / 100), groupSeries: dates.map(() => 0.03) };
  const o = { valuationMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth", sigmaFactor: 0.5, growthMult: 100, highIsCheap: false };
  const row = rvVerdictRow("AAA", val, growth, o);
  assert.deepEqual([row.label, row.rationale, row.n > 0], ["Attractive", "premium below fair-for-growth & growth above fair-for-premium", true]);
  assert.ok(Math.abs(row.lastP! - 2) < 1e-9 && Math.abs(row.lastG! - 5) < 1e-9, "a 2% premium and a 5-point growth gap: the growth series in percent");
  // The same numbers as a yield read the other way: more yield than peers is the cheap side.
  assert.equal(rvVerdictRow("AAA", val, growth, { ...o, valuationMetric: "Dividend Yield", highIsCheap: true }).label, "Neutral", "the same low premium on a yield is the rich side");
  assert.equal(rvVerdictRow("AAA", { ...val, targetSeries: val.targetSeries.map((x, i) => (i === today ? 11.8 : x)) }, growth, { ...o, valuationMetric: "Dividend Yield", highIsCheap: true }).label, "Attractive");
  // Too little history, a series that stopped, and a growth series left as a decimal (the gap 100 times too small) all show.
  assert.deepEqual(rvVerdictRow("AAA", { ...val, targetSeries: val.targetSeries.map((x, i) => (i < 250 ? null : x)) }, growth, o).rationale, "insufficient history");
  const stopped = rvVerdictRow("AAA", { ...val, targetSeries: val.targetSeries.map((x, i) => (i > 150 ? null : x)) }, growth, o);
  assert.deepEqual([stopped.label, stopped.rationale], ["—", "no current print (stale series)"]);
  assert.ok(Math.abs(rvVerdictRow("AAA", val, growth, { ...o, growthMult: 1 }).lastG! - 0.05) < 1e-9);
  assert.equal(rvVerdictRow("AAA", val, growth, { ...o, asOf: dates[200] }).lastP! > 9, true, "as of an earlier day, that day's premium");
  assert.deepEqual(nullRvRow("X", "no subindustry classification").label, "—");
  assert.deepEqual(computePeerDelta([11, null as unknown as number, 9], [10, 10, 0], "pct"), [0.1, 0, 0]);
});

test("metric_cross_section and cohort_backtest: metrics across the workbook on a day, and a group's returns after a day", async () => {
  site.asked.length = 0;
  site.dated.length = 0;
  const one = (await call("metric_cross_section", { metrics: ["P/FFO FY2"] })).data;
  assert.deepEqual(site.asked[0], { path: "/api/scatter", q: { x: "P/FFO FY2", y: "P/FFO FY2" } }, "one metric is both axes, so the answer carries its day");
  assert.deepEqual([one.metrics, one.names, one.as_of], [[{ metric: "P/FFO FY2", cheaper_when: "lower" }], 3, "2026-12-23"]);
  assert.deepEqual(one.rows[0], { ticker: "AAA", name: "Alpha Realty", subindustry: "Office REITs", "P/FFO FY2": 10.1235 });
  assert.deepEqual(one.no_values, ["HELD"]);
  assert.deepEqual(site.dated, [{ metric: "P/FFO FY2", end: "2026-12-23" }], "each value's own day, read up to the day the cross-section is on");
  const three = (await call("metric_cross_section", { metrics: ["P/FFO FY2", "Dividend Yield", "close"], date: "2026-12-01", avg_days: 5, tickers: ["bbb", "OFF"] })).data;
  assert.deepEqual(site.asked[1], { path: "/api/scatter", q: { x: "P/FFO FY2", y: "Dividend Yield", z: "close", date: "2026-12-01", avgDays: "5" } });
  assert.deepEqual([three.as_of, three.averaged_over_days, three.rows, three.not_in_workbook], ["2026-11-30", 5, [{ ticker: "BBB", name: "Beta Office Trust", subindustry: "Office REITs", "P/FFO FY2": 20, "Dividend Yield": 600, close: 2 }], ["OFF"]], "each column in the site's units");
  assert.equal(site.dated.length, 1, "an average over days has no one day: no value is dated");
  const two = (await call("metric_cross_section", { metrics: ["P/FFO FY2", "Dividend Yield"], basket: "My Office" })).data;
  assert.deepEqual([site.asked[2].q, two.rows.map((x: { ticker: string }) => x.ticker), Object.keys(two.rows[0])], [{ x: "P/FFO FY2", y: "Dividend Yield" }, ["AAA", "BBB"], ["ticker", "name", "subindustry", "P/FFO FY2", "Dividend Yield"]]);
  // BBB's yield is a print from an earlier day the site still carries: the row dates it, and only it.
  assert.deepEqual([two.as_of, two.rows[1].value_dates], ["2026-12-23", { "Dividend Yield": "2026-09-29" }]);
  const past = (await call("metric_cross_section", { metrics: ["Dividend Yield"], date: "2026-12-01", tickers: ["BBB", "CCC"] })).data;
  assert.deepEqual(site.dated[site.dated.length - 1], { metric: "Dividend Yield", end: "2026-11-30" }, "an earlier day's values are dated up to that day");
  assert.deepEqual([past.as_of, past.rows[0].value_dates, "value_dates" in past.rows[1]], ["2026-11-30", { "Dividend Yield": "2026-09-29" }, false]);
  // A workbook volume series says it isn't kept up, here and in list_metrics, and names the tool that is.
  const vol = (await call("metric_cross_section", { metrics: ["3M Avg Daily Dollar Volume ($)", "HV 30D"] })).data;
  assert.match(vol.metrics[0].note, /not kept up between uploads.*`liquidity`/);
  assert.equal(vol.metrics[1].note, "a workbook series the site doesn't keep up between uploads");
  assert.match((await call("metric_cross_section", { metrics: ["close"], tickers: ["AAA"], basket: "My Office" })).error!, /tickers or a basket, not both/);

  // Scatter's fit: the line over every name, each name's residual, the page's outliers, its band and curve.
  const fit = (await call("metric_cross_section", { metrics: ["Fit X", "Fit Y"], fit: { loess_span: 0.5 } })).data;
  assert.deepEqual([fit.fit.x, fit.fit.y, fit.fit.names, fit.fit.line], ["Fit X", "Fit Y", 8, { slope: 0.5, intercept: 5.55, r_squared: 0.0520523, label: "R²=0.052  β=0.500  α=5.55", reading: "Above = expensive; Below = cheap" }]);
  assert.deepEqual(fit.rows.map((r: { ticker: string; residual?: number }) => [r.ticker, r.residual]), [["F1", -2.95], ["F2", -1.75], ["F3", 0.35], ["F4", 1.35], ["F5", 3.15], ["F6", 4.15], ["F7", 6.25], ["F8", -10.55], ["F9", undefined]], "a name without X has no residual");
  assert.deepEqual([fit.fit.expensive, fit.fit.cheap], [["F7", "F6", "F5"], ["F2", "F1", "F8"]], "the three furthest above, then the three furthest below in the page's order");
  assert.deepEqual([fit.fit.band.level_pct, fit.fit.band.residual_se, fit.fit.band.at.map((b: { x: number; fitted: number }) => [b.x, b.fitted])], [95, 5.64535, [[1, 6.05], [2.75, 6.925], [4.5, 7.8], [6.25, 8.675], [8, 9.55]]]);
  for (const b of fit.fit.band.at) assert.ok(b.low < b.fitted && b.fitted < b.high && Math.abs((b.high - b.fitted) - (b.fitted - b.low)) < 1e-3, "the band sits evenly about the line");
  assert.ok(fit.fit.band.at[2].high - fit.fit.band.at[2].low < fit.fit.band.at[0].high - fit.fit.band.at[0].low, "narrowest at the mean X");
  assert.equal(fit.fit.loess.length, 64);
  const grouped = (await call("metric_cross_section", { metrics: ["Fit X", "Fit Y"], fit: { by: "sector" } })).data.fit;
  assert.deepEqual([grouped.by, grouped.groups, "line" in grouped, "band" in grouped, grouped.expensive], ["sector", [
    { group: "Office", names: 3, slope: 2.15, intercept: 0.8, r_squared: 0.985608, label: "Office R²=0.99 n=3" },
    { group: "Retail", names: 4, slope: -2.63429, intercept: 23.0971, r_squared: 0.532027, label: "Retail R²=0.53 n=4" },
  ], false, false, ["F7", "F6", "F5"]], "a group of fewer than 3 (F7's, Other) has no line; the page draws no line over every name then, and no band");
  const logged = (await call("metric_cross_section", { metrics: ["Fit X", "Fit Y"], fit: { log_x: true, log_y: true } })).data.fit;
  assert.deepEqual([logged.names, logged.left_out_on_the_log_axis, logged.line.slope, logged.line.intercept, logged.line.r_squared], [7, 1, 0.824115, 0.468244, 0.993089], "a value at or below 0 has no place on a log axis");
  assert.match((await call("metric_cross_section", { metrics: ["Fit X"], fit: {} })).error!, /fit: give two metrics, X then Y/);
  assert.match((await call("metric_cross_section", { metrics: ["Fit X", "Fit Y"], fit: { by: "subsector" } })).error!, /fit: this workbook's classification has no subsector level \(the page offers [a-zA-Z, ]*sector/);

  site.asked.length = 0;
  const b = (await call("cohort_backtest", { tickers: ["aaa", "BBB", "OFF"], horizons: [126, 21, 126] })).data;
  assert.deepEqual(site.asked[0], { path: "/api/cohort-backtest", q: { tickers: ["AAA", "BBB", "OFF"], horizons: [21, 126] } });
  assert.deepEqual([b.start_date, b.group, b.workbook_names, b.horizons.map((h: { trading_days: number }) => h.trading_days)], ["2025-12-22", { asked: 3, with_prices: 2 }, 4, [21, 126]]);
  assert.deepEqual(b.horizons[0], {
    trading_days: 21, group: { n: 2, mean_pct: 12.35, median_pct: 6.173, rose_pct: 50, best_pct: 20, worst_pct: -10 },
    workbook: { n: 4, mean_pct: 5, median_pct: 2.5, rose_pct: 50 }, edge: { mean_pct: 7.35, median_pct: 3.67, rose_pct_points: 0 },
  }, "log returns as percent; no histogram");
  assert.equal((await call("cohort_backtest", { basket: "My Office", start_date: "2025-06-02" })).data.start_date, "2025-06-02");
  assert.deepEqual(site.asked[1].q, { tickers: ["AAA", "BBB"], horizons: [63, 126, 252], startDate: "2025-06-02" });
  assert.match((await call("cohort_backtest", { tickers: ["AAA"], start_date: "2030-01-01" })).error!, /startDate 2030-01-01 not in date series/);
  assert.match((await call("cohort_backtest", {})).error!, /give the group: tickers or a saved basket/);
});

test("seasonality and macro_series: a name's months and windows, and the site's macro series", async () => {
  site.asked.length = 0;
  const s = (await call("seasonality", { tickers: ["aaa", "HELD", "OFF"], windows: 2, min_days: 40, max_days: 10 })).data;
  assert.deepEqual(site.asked.map((x) => [x.path, x.q]), [["/api/performance/monthly-seasonality", {}], ["/api/performance/seasonal-patterns", { minYears: "5", minDays: "10", maxDays: "40", top: "2" }]]);
  assert.deepEqual([Object.keys(s.names), s.no_price_history, s.names.AAA.years, "own_calendar" in s], [["AAA"], ["HELD", "OFF"], 12, false]);
  assert.deepEqual([Object.keys(s.names.AAA.months).length, s.names.AAA.months.Jan, s.names.AAA.months.Dec.avg_pct], [12, { avg_pct: 1.23, median_pct: 0.9, rose_pct: 58.3, vs_peers_pct: -0.4 }, 12.2]);
  assert.deepEqual(s.names.AAA.bullish_windows, [
    { from: "Jul 1", to: "Jul 20", days: 20, avg_pct: 3.5, median_pct: 1.75, went_that_way_pct: 83.3, years: 12, t: 3.89 },
    { from: "Oct 3", to: "Oct 22", days: 20, avg_pct: 2.5, median_pct: 1.25, went_that_way_pct: 83.3, years: 12, t: 2.78 },
  ], "as many windows as asked for");
  assert.equal(s.names.AAA.bearish_windows[0].avg_pct, -2.1);
  site.asked.length = 0;
  const months = (await call("seasonality", { tickers: ["AAA"], windows: 0 })).data;
  assert.deepEqual([site.asked.length, "bullish_windows" in months.names.AAA], [1, false], "months only: the window scan isn't run");
  assert.match((await call("seasonality", { tickers: Array.from({ length: 11 }, (_, i) => `T${i}`) })).error!, /at most 10 tickers a call/);
  // A name outside the workbook: the page's group table, months then windows on the same scan settings, no peers.
  site.groupPosts.length = 0;
  const g = (await call("seasonality", { tickers: ["AAA", "glob", "OFF"], windows: 1, min_days: 10, max_days: 40 })).data;
  assert.deepEqual(site.groupPosts, [
    { view: "monthly", tickers: ["GLOB", "OFF"], touch: 3 },
    { view: "seasonal", tickers: ["GLOB"], minYears: 5, minDays: 10, maxDays: 40, top: 1 },
  ], "the page's touch, and the windows asked only for the names it read");
  assert.deepEqual([Object.keys(g.names), g.no_price_history, g.own_calendar, g.names.GLOB.years], [["AAA", "GLOB"], ["OFF"], ["GLOB"], 8]);
  assert.deepEqual(g.names.GLOB.months.Mar, { avg_pct: 2.5, median_pct: 2.25, rose_pct: 62.5, vs_peers_pct: null });
  assert.deepEqual([g.names.GLOB.bullish_windows, g.names.GLOB.bearish_windows[0].avg_pct], [[{ from: "Feb 1", to: "Feb 20", days: 20, avg_pct: 4, median_pct: 2, went_that_way_pct: 75, years: 8, t: 2.5 }], -3]);
  assert.match(g.own_calendar_reads, /no `vs_peers_pct`/);

  // One window's path, as the path panel reads it (shared/seasonalScan, lib/seasonalPathWords).
  site.asked.length = 0;
  const p = (await call("seasonality", { tickers: ["aaa", "BBB", "OFF"], window: { from: "03-01", days: 10 } })).data;
  assert.deepEqual(site.asked.map((x) => x.q), ["AAA", "BBB", "OFF"].map((ticker) => ({ ticker, start: "03-01", days: "10" })), "the panel's ask: the name, the start and the length; nothing else");
  assert.deepEqual([p.window, Object.keys(p.names), p.not_found], [{ from: "03-01", days: 10, side: "bullish", from_label: "Mar 1", to_label: "Mar 11" }, ["AAA", "BBB"], { OFF: "No closes for OFF" }]);
  const aaa = p.names.AAA;
  assert.deepEqual([aaa.finished_years, aaa.prices_to, aaa.this_year], [10, "2026-03-04", { year: 2026, day: 3, of: 10, so_far_pct: -0.3 }]);
  assert.deepEqual(aaa.today, {
    going: "against the pattern", day: 3, of: 10, so_far_pct: -0.3, years_like_it: 2, of_years: 10, finished_the_patterns_way: 0, pct: 0,
    as_far_or_more: { years: 2, finished_the_patterns_way: 0 }, note: "this window was chosen because it worked most years, so these counts flatter it: course_study tests it out of sample",
  }, "2018 and 2021 stood against it by day 3, and neither finished up");
  assert.deepEqual(aaa.years.slice(0, 3), [
    { year: "2026 (live)", window_pct: -0.3, days_right_side_pct: 0, worst_point_pct: -0.4, best_point_pct: 0 },
    { year: 2025, went_the_patterns_way: true, window_pct: 1, days_right_side_pct: 100, worst_point_pct: 0, best_point_pct: 1 },
    { year: 2024, went_the_patterns_way: true, window_pct: 3, days_right_side_pct: 100, worst_point_pct: 0, best_point_pct: 3 },
  ], "this year first, then newest first");
  assert.deepEqual(aaa.years.find((y: { year: number }) => y.year === 2018), { year: 2018, went_the_patterns_way: false, window_pct: -2, days_right_side_pct: 0, worst_point_pct: -2, best_point_pct: 0 });
  assert.deepEqual([aaa.average_at_end_pct, aaa.went_2pct_against, aaa.time_on_right_side_pct], [2.6, { years: 1, of: 10 }, 80]);
  assert.deepEqual(aaa.where_the_average_move_happens.map((f: { days: string; from: string; to: string }) => [f.days, f.from, f.to]),
    [["0–2", "Mar 1", "Mar 3"], ["2–4", "Mar 3", "Mar 5"], ["4–6", "Mar 5", "Mar 7"], ["6–8", "Mar 7", "Mar 9"], ["8–10", "Mar 9", "Mar 11"]]);
  const sum = summarizeSeasonalPaths({ startMMDD: "03-01", days: 10, years: SLOPES.map((sl, k) => ({ year: 2016 + k, start: "", end: "", points: Array.from({ length: 11 }, (_, d) => d * sl), final: 10 * sl })), current: null }, "bull")!;
  assert.deepEqual([aaa.shape_says, aaa.where_the_average_move_happens.map((f: { share_pct: number }) => f.share_pct), aaa.half_the_move_by_day],
    [sum.shapeText.replace(/^[^:]+:\s*/, ""), sum.fifths.map((f) => Math.round(f)), sum.halfDay], "the summary is shared/seasonalScan's; the panel's words on it");
  assert.equal(aaa.shape, ({ steady: "steady", front: "Front-loaded", back: "Back-loaded", concentrated: "concentrated", spread: "Spread out", lumpy: "lumpy", choppy: "choppy", weak: "No reliable move" } as Record<string, string>)[sum.shape]);
  assert.deepEqual([p.names.BBB.this_year, "today" in p.names.BBB], [undefined, false], "no year open: no today");
  const bear = (await call("seasonality", { tickers: ["AAA"], window: { from: "03-01", days: 10, side: "bearish" } })).data.names.AAA;
  assert.deepEqual([bear.today.going, bear.today.years_like_it, bear.today.finished_the_patterns_way, bear.years[1].went_the_patterns_way, bear.typical_worst_point_pct],
    ["on track", 2, 2, false, 3], "read from the bearish side: down is right, and the typical worst point is a 3% rise");

  // "Does it stay the course?": the panel's body (the page's scan settings and pool, the names, the test years) and its verdict.
  site.coursePosts.length = 0;
  const cs = (await call("seasonality", { tickers: ["aaa", "BBB"], course_study: {} })).data;
  const D = SEASONAL_SETTINGS_DEFAULTS;
  assert.deepEqual(site.coursePosts[0], { minYears: D.minYears, minDays: D.minDays, maxDays: D.maxDays, steps: D.steps, grid: D.grid, top: 30, distinct: D.distinct, tickers: ["AAA", "BBB"], testYears: 8 },
    "the page's own scan settings as it opens, not this tool's 5 to 30 days");
  assert.deepEqual([cs.scan, cs.names_read, cs.of, cs.picked_windows, cs.test_years], [{ min_days: 30, max_days: 180, lengths: 3, starts: "semimonth", min_years: 5, distinct: true }, 2, 2, 340, "2018–2025"]);
  assert.deepEqual(cs.verdict, {
    bullish_against_halfway: "still finished the pattern's way 63% of the time vs 45% for random windows — a bad start has NOT usually meant the window failed",
    bearish_against_halfway: "too few cases to say",
  });
  assert.deepEqual(cs.rows[1], {
    window: "Bullish · 50% in",
    against_so_far: { windows: 40, finished_the_patterns_way_pct: 63, random_windows_pct: 45, rest_of_window_avg_pct: 1.235, its_t: 2.35, random_rest_avg_pct: 0.2 },
    on_track_so_far: { windows: 60, finished_the_patterns_way_pct: 70, random_windows_pct: 55 }, all: { finished_the_patterns_way_pct: 67, random_windows_pct: 52 },
  });
  assert.deepEqual(cs.rows.map((r: { window: string }) => r.window), ["Bullish · 25% in", "Bullish · 50% in", "Bullish · 75% in", "Bearish · 25% in", "Bearish · 50% in", "Bearish · 75% in"]);
  await call("seasonality", { tickers: ["AAA"], course_study: { years: 12, min_days: 60, max_days: 20, lengths: 5, starts: "week", min_years: 8, distinct: false } });
  assert.deepEqual(site.coursePosts[1], { minYears: 8, minDays: 20, maxDays: 60, steps: 5, grid: "week", top: 30, distinct: false, tickers: ["AAA"], testYears: 12 });
  assert.match((await call("seasonality", { tickers: ["AAA"], course_study: { years: 7 } })).error!, /years is 5, 8, 10 or 12/);
  assert.match((await call("seasonality", { tickers: ["AAA"], window: { from: "03-01", days: 10 }, course_study: {} })).error!, /give `window` or `course_study`, one of the two/);
  assert.match((await call("seasonality", { tickers: ["AAA"], window: { from: "3-1", days: 10 } })).error!, /MM-DD|Invalid/);

  site.asked.length = 0;
  const ev = (await call("event_returns", { tickers: ["aaa", "CCC", "OFF"] })).data;
  assert.deepEqual(site.asked[0], { path: "/api/performance/event-returns", q: { kind: "earnings", tickers: "AAA,CCC,OFF" } });
  assert.deepEqual([ev.kind, Object.keys(ev.names), ev.no_events, ev.not_in_workbook], ["earnings", ["AAA"], ["CCC"], ["OFF"]]);
  assert.deepEqual([ev.names.AAA.events, Object.keys(ev.names.AAA.windows)], [60, ["-21", "-10", "-5", "-1", "+1", "+5", "+10", "+21", "+63"]], "the run-up windows first, then the reaction's");
  assert.deepEqual([ev.names.AAA.windows["-5"], ev.names.AAA.windows["+1"]], [{ avg_pct: -0.3765, median_pct: -0.25, rose_pct: 55.6 }, { avg_pct: 0.2235, median_pct: 0.05, rose_pct: 55.6 }]);
  assert.deepEqual(Object.keys((await call("event_returns", { tickers: ["AAA"], kind: "FOMC" })).data.names.AAA.windows), ["+1", "+5", "+10", "+21", "+63"], "only earnings have a run-up");
  assert.match((await call("event_returns", { tickers: Array.from({ length: 11 }, (_, i) => `T${i}`) })).error!, /at most 10 tickers a call/);

  const cat = (await call("macro_series", {})).data;
  assert.deepEqual([cat.series, cat.of, cat.catalog[1]], [3, 3, { id: "SPREAD_10Y_2Y", label: "10Y-2Y Spread", category: "Spreads", unit: "%", prints: null, newest: "2026-12-22", computed_spread: true }]);
  assert.deepEqual((await call("macro_series", { search: "inflation" })).data.catalog.map((x: { id: string }) => x.id), ["CPIAUCSL"]);
  site.asked.length = 0;
  const m = (await call("macro_series", { ids: ["dgs10", "EMPTY", "NOPE", "DGS10"], every: "month", lookback_years: 1 })).data;
  assert.deepEqual(site.asked[0], { path: "/api/macro/series", q: { ids: "DGS10,EMPTY,NOPE" } });
  assert.deepEqual(m.series.DGS10, {
    label: "10-Year Treasury Yield", unit: "%", as_of: "2024-02-29", value: 4.43, in_own_history: { lookback_years: 1, days: 44, from: "2024-01-01", pct: 98.9, median: 4.215, low: 4, high: 4.43 },
    history: { every: "month", dates: ["2024-01-31", "2024-02-29"], values: [4.22, 4.43] },
  });
  assert.deepEqual([m.series.EMPTY, m.unknown_ids], [{ label: "Not fetched yet", note: "no readings on the site yet" }, ["NOPE"]]);
});

test("yield_sensitivity, rs_ratings and liquidity", async () => {
  const y = (await call("yield_sensitivity", { tickers: ["aaa", "OFF"] })).data;
  assert.deepEqual([y.data_through, y.names, y.not_covered], ["2026-12-22", 1, ["OFF"]]);
  assert.deepEqual(y.rows, [{ ticker: "AAA", group: "Office REITs", days: 3000, vs_2y: -0.1, vs_5y: -0.2, vs_10y: -0.312, vs_spread: -0.05, vs_spread_1y: 0.1, vs_spread_3y: 0.02, beta_to_spread: -0.01, spread_significant: false, rank_by_spread: 2 }]);
  const all = (await call("yield_sensitivity", { top: 1 })).data;
  assert.deepEqual([all.names, all.shown, all.rows[0].ticker, all.rows[0].vs_spread_3y], [2, 1, "BBB", null]);
  assert.deepEqual((await call("yield_sensitivity", { groups: true })).data.groups, [{ group: "Office REITs", names: 2, vs_2y: -0.0061, vs_5y: -0.0315, vs_10y: -0.0613, vs_spread: 0.0555 }]);
  // One name's dashboard: as the page opens (VNQ, 252 days, daily), then a name of the ranking on weekly bars.
  const page = (await call("yield_sensitivity", { view: "dashboard" })).data;
  assert.equal(site.ycAsked.at(-1), "window=252&ticker=VNQ", "the page's name, window and bars");
  assert.deepEqual([page.ticker, page.window_days, page.bars, page.observations, page.from, page.to, page.group], ["VNQ", 252, "daily", 300, "2025-10-01", "2026-07-27", undefined]);
  assert.deepEqual(page.correlations, { vs_2y: -0.1235, vs_5y: -0.2, vs_10y: -0.3, y2_vs_y5: 0.9, y2_vs_y10: 0.8, y5_vs_y10: 0.95 });
  assert.deepEqual(page.significance, [{ pair: "VNQ vs 10Y", r: -0.3, observations: 299, effective_n: 280, se: 0.05712, t: -5.25, p: 0.0000012, ci_95: [-0.41, -0.19], significant: true }]);
  // The newest rolling values; the 10-year correlation's is its highest of 240 (it rose every day).
  assert.deepEqual(page.newest.rolling_corr, { date: "2026-07-27", vs_2y: -0.1, vs_5y: -0.2, vs_10y: -0.201, significant_beyond: 0.12, standing_10y: { bars: 240, pct: 99.8, median: -0.3205, low: -0.44, high: -0.201 } });
  assert.deepEqual(page.newest.beta_per_bp, { date: "2026-07-27", vs_2y: -0.01, vs_5y: -0.02, vs_10y: -0.03299, r2_2y: 0.01, r2_5y: 0.02, r2_10y: 0.09, standing_10y: { bars: 240, pct: 0.208, median: -0.0318, low: -0.03299, high: -0.0306 } });
  assert.deepEqual(page.newest.curve_corr.vs_10y2y, 0.05);
  assert.deepEqual(page.newest.spread, { date: "2026-07-27", corr_vs_10y2y: 0.07, spread_10y2y: 0.45 });
  assert.deepEqual(page.newest.real_rates, { date: "2026-07-27", corr_vs_real: -0.25, corr_vs_breakeven: 0.1, real_10y: 1.9, breakeven_10y: 2.3 });
  assert.deepEqual(page.newest.excess_vs_10y_treasury, { date: "2026-07-27", name_cum_pct: 12.5, treasury_cum_pct: 3.25, spread_pct: 9.25 });
  assert.deepEqual(page.newest.yields, { date: "2026-07-27", y2: 4.299, y5: 4.1, y10: 4.3, real_10y: 1.9, breakeven_10y: 2.3, price: 399 });
  assert.deepEqual(page.regimes, { now: { date: "2026-07-27", regime: "rising", ten_year_change_126d_bp: 55 }, rows: [
    { regime: "rising", observations: 174, vs_2y: -0.2, vs_5y: -0.3, vs_10y: -0.4 }, { regime: "all", observations: 300, vs_2y: -0.1, vs_5y: -0.2, vs_10y: -0.3 },
  ] });
  assert.equal(page.history, undefined, "no history unless asked");
  const wk = (await call("yield_sensitivity", { view: "dashboard", ticker: "aaa", window: 504, bars: "weekly", every: "month" })).data;
  assert.equal(site.ycAsked.at(-1), "window=504&ticker=AAA&freq=weekly");
  assert.deepEqual([wk.ticker, wk.group, wk.window_days, wk.window_bars, wk.observations, wk.bars], ["AAA", "Office REITs", 504, 50, 60, "weekly"]);
  // A month a row, from the first with a reading (2025-11-30) to the last day: each line's last value in the month.
  assert.deepEqual(wk.history.map((h: { date: string }) => h.date), ["2025-11-30", "2025-12-31", "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-27"]);
  assert.deepEqual(wk.history[1], { date: "2025-12-31", corr_10y: -0.409, beta_10y: -0.03091, curve_10y2y: 0.05 });
  assert.deepEqual(wk.history.at(-1), { date: "2026-07-27", corr_10y: -0.201, beta_10y: -0.03299, curve_10y2y: 0.05 });
  const short = (await call("yield_sensitivity", { view: "dashboard", ticker: "BBB", every: "week", lookback_years: 0.25 })).data;
  assert.ok(short.history.every((h: { date: string }) => h.date >= "2026-04-27"), "the look-back reaches back 0.25 years from the last day");
  assert.equal(short.newest.rolling_corr.standing_10y.bars, 92);
  const asked = site.ycAsked.length;
  assert.match((await call("yield_sensitivity", { view: "dashboard", ticker: "ZZZ" })).error!, /ZZZ is not one of the names Yield Correlation covers/);
  assert.match((await call("yield_sensitivity", { view: "dashboard", window: 300 })).error!, /window is one of 63, 126, 252, 504, 756/);
  assert.match((await call("yield_sensitivity", { view: "dashboard", bars: "hourly" })).error!, /bars/);
  assert.match((await call("yield_sensitivity", { view: "dashboard", tickers: ["AAA"] })).error!, /the dashboard is one name's/);
  assert.match((await call("yield_sensitivity", { ticker: "AAA" })).error!, /ticker and every are the dashboard's/);
  assert.match((await call("yield_sensitivity", { every: "month" })).error!, /ticker and every are the dashboard's/);
  assert.equal(site.ycAsked.length, asked + 1, "only the unknown name reaches the route");

  assert.deepEqual((await call("rs_ratings", { tickers: ["bbb", "AAA", "OFF"] })).data, { frame: "daily", as_of: "2026-12-23", names_rated: 4, ratings: { AAA: 91, BBB: 40 }, not_rated: ["OFF"] });
  assert.deepEqual((await call("rs_ratings", { tickers: ["BBB", "AAA"], min_rating: 80 })).data.ratings, { AAA: 91 });
  const strong = (await call("rs_ratings", { min_rating: 90, frame: "weekly", top: 2 })).data;
  assert.deepEqual([strong.frame, strong.found, strong.shown, Object.entries(strong.ratings)], ["weekly", 3, 2, [["ZZZ", 99], ["AAA", 91]]], "strongest first, a tie by name");
  assert.match((await call("rs_ratings", { frame: "monthly", min_rating: 1 })).data.note, /no ratings yet/);
  assert.match((await call("rs_ratings", {})).error!, /give tickers, or min_rating/);

  site.asked.length = 0;
  const l = (await call("liquidity", { tickers: ["aaa", "CCC", "OFF"], window_days: 30 })).data;
  assert.deepEqual(site.asked[0], { path: "/api/liquidity/adv", q: { tickers: ["AAA", "CCC", "OFF"], window: 30 } });
  assert.deepEqual([l.window_days, l.names, l.no_reading], [30, { AAA: { median_usd_mm: 100.5, mean_usd_mm: 123.5, thin_day_usd_mm: 80, shares_mm: 1.5, last_close: 70.1235, currency: "USD", days: 90, as_of: "2026-12-23" } }, ["CCC: stopped trading (last bar 2025-01-03)", "OFF: no volume history"]]);
  assert.deepEqual(Object.keys((await call("liquidity", { book: true })).data.names), ["AAA", "BBB"], "the Book's longs and shorts");
  assert.deepEqual(site.asked.at(-1)!.q, { tickers: ["AAA", "BBB"], window: 90 });
  assert.deepEqual(Object.keys((await call("liquidity", { basket: "Scratch" })).data.names), ["AAA"]);
  assert.match((await call("liquidity", { tickers: ["AAA"], book: true })).error!, /give one of: tickers, basket, or book: true/);
  assert.match((await call("liquidity", { tickers: Array.from({ length: 101 }, (_, i) => `T${i}`) })).error!, /at most 100 tickers a call/);

  // The Liquidity and Capacity page's sizing: its defaults (a $3,000 million book) put a $100.5 million median below
  // every tier, sized at the exit's 2 days × 20% (40.2 of the build's 75.4), on the page's 63-day window.
  const d = (await call("liquidity", { tickers: ["AAA"], fund: {} })).data;
  assert.deepEqual(site.asked.at(-1)!.q, { tickers: ["AAA"], window: 63 });
  assert.deepEqual(d.names.AAA.capacity, { sized_on_usd_mm: 100.5, tier: "below every tier", max_position_pct: 1.34, max_position_usd_mm: 40.2, days_to_exit_its_tier: null });
  assert.deepEqual(d.fund.tiers.map((x: { tier: string; needs_adv_usd_mm: number }) => [x.tier, x.needs_adv_usd_mm]), [["Core", 375], ["Standard", 187.5], ["Starter", 112.5]]);
  assert.deepEqual([d.fund.aum_mm, d.fund.adv_basis, "pairs" in d], [3000, "median", false]);
  // A $500 million book: Core, exited in 25 ÷ 20.1 days. AAA and BBB pair in their sub-industry; GLOB (read from the
  // Global Universe) has none; CCC has no reading.
  const f = (await call("liquidity", { tickers: ["AAA", "BBB", "GLOB", "CCC"], window_days: 126, fund: { aum_mm: 500 }, pairs: {} })).data;
  assert.deepEqual(site.asked.at(-1)!.q, { tickers: ["AAA", "BBB", "GLOB", "CCC"], window: 126 });
  assert.deepEqual(f.names.BBB.capacity, { sized_on_usd_mm: 100.5, tier: "Core", max_position_pct: 8.04, max_position_usd_mm: 40.2, days_to_exit_its_tier: 1.24 });
  assert.deepEqual([Object.keys(f.names), f.no_reading.length], [["AAA", "BBB", "GLOB"], 1]);
  assert.deepEqual([f.pairs.level, f.pairs.same_bucket_only, f.pairs.min_adv_ratio_pct, f.pairs.max_tier, f.pairs.total], ["subindustry", true, 50, 99, 1]);
  assert.deepEqual(f.pairs.groups, [{ group: "Office REITs", pairs: [{ a: "AAA", b: "BBB", adv_ratio: 1, max_position_pct: 8.04, max_position_usd_mm: 40.2, exit_days: 1.24 }] }]);
  // Own tiers; a sector pairs GLOB with nothing still.
  const g = (await call("liquidity", { tickers: ["AAA", "GLOB"], fund: { aum_mm: 500, tiers: [{ label: "Big", pct: 4 }, { label: "Small", pct: 1 }] }, pairs: { level: "sector" } })).data;
  assert.deepEqual([g.names.AAA.capacity.tier, g.names.AAA.capacity.days_to_exit_its_tier, g.fund.tiers.map((x: { needs_adv_usd_mm: number }) => x.needs_adv_usd_mm), g.pairs.total], ["Big", 0.995, [50, 12.5], 0]);
  assert.match((await call("liquidity", { tickers: ["AAA"], pairs: { level: "subsector" } })).error!, /no subsector level \(the page offers subindustry, industry, industryGroup, sector, economy\)/);
  assert.match((await call("liquidity", { tickers: ["AAA"], fund: {}, window_days: 30 })).error!, /window_days is one of the page's: 21, 63, 126/);
});

test("book, saved_lists and list_nightly_scans read what the person saved", async () => {
  assert.deepEqual((await call("book")).data, {
    longs: 1, shorts: 1, long: [{ ticker: "AAA", size_pct: 5, note: "core", added: "2026-11-02", chart: `${base}/?ticker=AAA#/` }],
    short: [{ ticker: "BBB", size_pct: null, added: "2026-12-01", chart: `${base}/?ticker=BBB#/` }],
  });
  const l = (await call("saved_lists")).data;
  assert.deepEqual(l.lists, [
    { id: "b1", name: "My Office", names: 2, tickers: ["AAA", "BBB"], discord: false },
    { id: "b2", name: "Scratch", names: 2, tickers: ["AAA", "CCC"], pairs: ["AAA/CCC"], discord: true, discord_webhook_set: true },
  ], "the site's lists, with whether the alert app's copy has a webhook: never the webhook");
  // The alert app's rows that are viz's own copies (a list's id, the Book's) aren't listed twice: only its own portfolios.
  assert.deepEqual(l.portfolios_not_imported, [{ id: "p1", name: "Core", names: 2, tickers: ["AAA.X", "BBB"], pairs: ["AAA.X/BBB"], alerts_on: true, discord_webhook_set: true }]);
  assert.deepEqual([isListCopy("b2", new Set(["b2"])), isListCopy("book:long", new Set()), isListCopy("p1", new Set(["b2"])), isListCopy("auto:sector:Office", new Set())], [true, true, false, true]);
  assert.deepEqual(Object.keys((await call("saved_lists", { kind: "baskets", name: "scratch" })).data), ["lists"]);
  assert.equal((await call("saved_lists", { kind: "baskets", name: "scratch" })).data.lists.length, 1);
  assert.deepEqual(Object.keys((await call("saved_lists", { kind: "portfolios" })).data), ["portfolios_not_imported"]);
  assert.deepEqual((await call("list_nightly_scans")).data, {
    screens: [{ id: 3, name: "Slope turns", screen: "ma-slope", on: true, posts: "newly passing names", cooldown_days: 5, last_run: "2026-12-23T22:50:00Z", last_status: "ok", last_hits: 4, unread_hits: 2, data_mode: "bloomberg" }],
    running: false, next_run: "2026-12-24T22:45:00.000Z",
  });
});

test("a long run: started, asked after, and read in pages", async () => {
  const many = Array.from({ length: 1500 }, (_, k) => `T${k}`);
  const started = (await call("start_job", { tool: "screen", arguments: { conditions: ["close > 0"], tickers: many } })).data;
  assert.match(started.job_id, /^job_/);
  let status = started;
  for (let k = 0; k < 100 && status.status === "running"; k++) {
    await new Promise((r) => setTimeout(r, 20));
    status = (await call("job_status", { job_id: started.job_id })).data;
  }
  assert.equal(status.status, "done");
  assert.equal(status.pages, 1);
  const page = (await call("job_result", { job_id: started.job_id })).data;
  const answer = JSON.parse(page.text);
  assert.deepEqual([answer.names, answer.passed, answer.unchecked.count], [1500, 6, 2], "two engine calls of at most 1,000 names, joined");
  assert.match((await call("job_result", { job_id: started.job_id, page: 2 })).error!, /the answer has 1 page/);

  // An answer too long for one call comes in pages that join into one JSON text.
  const big = (await call("start_job", { tool: "api_get", arguments: { path: "/api/huge" } })).data;
  let st = big;
  for (let k = 0; k < 100 && st.status === "running"; k++) { await new Promise((r) => setTimeout(r, 20)); st = (await call("job_status", { job_id: big.job_id })).data; }
  assert.equal(st.pages, 2);
  const text = (await call("job_result", { job_id: big.job_id, page: 1 })).data.text + (await call("job_result", { job_id: big.job_id, page: 2 })).data.text;
  assert.equal(Object.keys(JSON.parse(text).rows).length, 30);

  assert.match((await call("start_job", { tool: "create_alerts", arguments: {} })).error!, /no such tool to run as a job/);
  for (const t of ["edit_alert", "delete_alerts", "save_nightly_scan", "save_research_screen", "set_nightly_scan", "delete_nightly_scan", "edit_list", "run_now", "save_list", "delete_list", "save_daily_ranks_list", "mark_inbox", "set_signal_read"]) assert.match((await call("start_job", { tool: t, arguments: {} })).error!, /no such tool to run as a job/, t);
  assert.match((await call("start_job", { tool: "start_job", arguments: {} })).error!, /no such tool to run as a job/);
  assert.match((await call("start_job", { tool: "screen", arguments: { conditions: [] } })).error!, /screen's arguments: conditions/);
  assert.match((await call("job_status", { job_id: "job_nope" })).error!, /no job job_nope/);
  const failed = (await call("start_job", { tool: "screen", arguments: { conditions: ["boom(1) > 0"], tickers: ["AAA"] } })).data;
  let f = failed;
  for (let k = 0; k < 100 && f.status === "running"; k++) { await new Promise((r) => setTimeout(r, 20)); f = (await call("job_status", { job_id: failed.job_id })).data; }
  assert.equal(f.status, "failed");
  assert.match(f.error, /unknown indicator boom/);
  assert.match((await call("job_result", { job_id: failed.job_id })).error!, /the job failed/);
});

test("creating alerts needs the box ticked at sign-in, and makes what the Scanner's own dialog would", async () => {
  const cookie = await login();
  const open = async (tokens: { access_token: string }) => {
    const c = new Client({ name: "test", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
    return c;
  };
  const asked = await connect(cookie, "asked");
  assert.equal(asked.tokens.scope, "viz:read", "asked for, not ticked");
  const reader = await open(asked.tokens);
  assert.ok(!(await reader.listTools()).tools.some((t) => t.name === "create_alerts"));
  const refused = await reader.callTool({ name: "create_alerts", arguments: { tickers: ["AAA"], conditions: ["rsi(14) < 30"], name_prefix: "x" } }) as { isError?: boolean };
  assert.equal(refused.isError, true, "the tool isn't there to call");
  await reader.close();

  const ticked = await connect(cookie, "ticked");
  assert.equal(ticked.tokens.scope, "viz:read viz:write");
  const list = await (await fetch(`${base}/api/mcp/connections`, { headers: { cookie } })).json() as { connections: { mayCreateAlerts: boolean; revokedAt: string | null }[] };
  assert.deepEqual(list.connections.filter((c) => !c.revokedAt).map((c) => c.mayCreateAlerts).sort(), [false, false, true]);
  const refreshed = await (await refresh(ticked.client.client_id, ticked.tokens.refresh_token)).json();
  assert.equal(refreshed.scope, "viz:read viz:write", "a refresh keeps what was allowed");
  const writer = await open(refreshed);
  const tool = (await writer.listTools()).tools.find((t) => t.name === "create_alerts")!;
  assert.equal(tool.annotations?.readOnlyHint, false);
  saCalls.length = 0;
  const made = await writer.callTool({ name: "create_alerts", arguments: { tickers: ["aaa", "OFF"], pairs: [["AAA", "BBB"]], conditions: ["rsi(14) < 30"], timeframe: "weekly", name_prefix: "RSI low", only_when_it_changes: true } }) as { content: { text: string }[] };
  assert.deepEqual(JSON.parse(made.content[0].text), { created: 1, already_there: 1, failed: 0, not_created: ["OFF: not in the alert price database"] });
  const inputs = saCalls.find((c) => c.key === "scan-alert-actions.createScanAlerts")!.arg;
  const common = { action: "", timeframe: "1wk", triggerOnChange: true, combinationLogic: "AND", conditions: { condition_1: { conditions: ["rsi(14) < 30"], combination_logic: "AND" } } };
  assert.deepEqual(inputs, [
    { ...common, name: "RSI low · AAA.X", stockName: "Alpha Realty Inc", ticker: "AAA.X", ticker1: "", ticker2: "", exchange: "NYSE", country: "US", ratio: "No", isRatio: false },
    { ...common, name: "RSI low · AAA.X/BBB", stockName: "AAA.X/BBB", ticker: "AAA.X", ticker1: "AAA.X", ticker2: "BBB", exchange: "", country: "", ratio: "Yes", isRatio: true },
  ]);
  // A test on a workbook valuation: an alert only where the engine could check it (the Scanner's dialog leaves the rest out too).
  saCalls.length = 0;
  const cheap = ["valuation(key='p_ffo_fy1') < 12"];
  const val = await writer.callTool({ name: "create_alerts", arguments: { tickers: ["AAA", "BBB", "OFF"], conditions: cheap, name_prefix: "Cheap" } }) as { content: { text: string }[] };
  assert.deepEqual(saCalls.find((c) => c.key === "alert-scan-actions.scanTickers")!.arg, { tickers: ["AAA", "BBB"], timeframe: "1d", conditions: cheap, logic: "AND", lookbackBars: 0 }, "asked of the names the alert database holds");
  assert.deepEqual(saCalls.find((c) => c.key === "scan-alert-actions.createScanAlerts")!.arg.map((x: { ticker: string }) => x.ticker), ["AAA.X"]);
  assert.deepEqual(JSON.parse(val.content[0].text).not_created, ["BBB: no valuation inputs for p_ffo_fy1", "OFF: not in the alert price database"]);
  // On a pair it is the first leg's valuation ÷ the second's: an alert only for a pair whose legs both carry the series.
  saCalls.length = 0;
  const relCheap = ["valuation(key='p_ffo_fy1') < 0.9"];
  const valPair = await writer.callTool({ name: "create_alerts", arguments: { pairs: [["AAA", "BBB"], ["AAA", "DDD"], ["OFF", "BBB"]], conditions: relCheap, name_prefix: "Cheap vs" } }) as { content: { text: string }[]; isError?: boolean };
  assert.ok(!valPair.isError, valPair.content[0].text);
  assert.deepEqual(saCalls.find((c) => c.key === "scanner-actions.runScan")!.arg, { timeframe: 2, conditions: relCheap, combinationLogic: "AND", tickers: [], pairs: [{ ticker1: "AAA.X", ticker2: "BBB" }, { ticker1: "AAA.X", ticker2: "DDD" }], lookbackDays: 0 }, "the pairs the alert database holds, as the Scanner's pairs mode reads them");
  assert.equal(saCalls.filter((c) => c.key === "alert-scan-actions.scanTickers").length, 0, "no leg is read alone");
  assert.deepEqual(saCalls.find((c) => c.key === "scan-alert-actions.createScanAlerts")!.arg.map((x: { ticker1: string; ticker2: string; isRatio: boolean }) => [x.ticker1, x.ticker2, x.isRatio]), [["AAA.X", "DDD", true]]);
  assert.deepEqual(JSON.parse(valPair.content[0].text).not_created, [`AAA/BBB: condition 1 (${relCheap[0]}): second leg: no valuations: not a workbook name`, "OFF/BBB: not in the alert price database"]);
  // Groups: the valuation group is asked on its own bars; a pair it can't be read on gets no alert.
  saCalls.length = 0;
  const valGroups = await writer.callTool({ name: "create_alerts", arguments: { pairs: [["AAA", "BBB"]], groups: [{ timeframe: "weekly", conditions: relCheap }, { timeframe: "daily", conditions: ["rsi(14) < 40"] }], name_prefix: "Cheap vs" } }) as { content: { text: string }[] };
  assert.deepEqual(saCalls.filter((c) => c.key === "scanner-actions.runScan").map((c) => [c.arg.timeframe, c.arg.conditions]), [[3, relCheap]]);
  assert.deepEqual(JSON.parse(valGroups.content[0].text), { created: 0, not_created: [`AAA/BBB: condition 1 (${relCheap[0]}): second leg: no valuations: not a workbook name`] });
  assert.equal(saCalls.filter((c) => c.key === "scan-alert-actions.createScanAlerts").length, 0, "nothing made for the pair");
  // Tests on several timeframes: the groups as the Scanner's dialog writes them, the alert on its quickest group's bars.
  saCalls.length = 0;
  await writer.callTool({ name: "create_alerts", arguments: { tickers: ["AAA"], groups: [{ timeframe: "weekly", conditions: ["rsi(14) < 40"] }, { timeframe: "daily", conditions: [" close > sma(50)"], logic: "OR" }], group_logic: "OR", name_prefix: "Two charts" } });
  assert.deepEqual(saCalls.find((c) => c.key === "scan-alert-actions.createScanAlerts")!.arg, [{
    action: "", timeframe: "1d", triggerOnChange: false, combinationLogic: "OR",
    mixedTimeframeParams: { timeframe_groups: [{ timeframe: "1wk", combination_logic: "AND", conditions: ["rsi(14) < 40"] }, { timeframe: "1d", combination_logic: "OR", conditions: ["close > sma(50)"] }], inter_group_logic: "OR" },
    name: "Two charts · AAA.X", stockName: "Alpha Realty Inc", ticker: "AAA.X", ticker1: "", ticker2: "", exchange: "NYSE", country: "US", ratio: "No", isRatio: false,
  }]);
  const both = await writer.callTool({ name: "create_alerts", arguments: { tickers: ["AAA"], conditions: ["close > 0"], groups: [{ timeframe: "daily", conditions: ["close > 0"] }], name_prefix: "x" } }) as { content: { text: string }[] };
  assert.match(both.content[0].text, /`conditions` \(one timeframe\) or `groups`/);
  const hourlyGroup = await writer.callTool({ name: "create_alerts", arguments: { tickers: Array.from({ length: 21 }, (_, k) => `T${k}`), groups: [{ timeframe: "weekly", conditions: ["close > 0"] }, { timeframe: "hourly", conditions: ["close > 0"] }], name_prefix: "x" } }) as { content: { text: string }[] };
  assert.match(hourlyGroup.content[0].text, /at most 20 hourly alerts a call/, "an hourly group makes it an hourly alert");
  const over = await writer.callTool({ name: "create_alerts", arguments: { tickers: Array.from({ length: 21 }, (_, k) => `T${k}`), conditions: ["close > 0"], timeframe: "hourly", name_prefix: "x" } }) as { content: { text: string }[]; isError?: boolean };
  assert.match(over.content[0].text, /at most 20 hourly alerts a call/);
  await writer.close();
});

test("the tools that change something: only with the box ticked, each as the site's own page would do it", async () => {
  const cookie = await login();
  const open = async (tokens: { access_token: string }) => {
    const c = new Client({ name: "test", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
    return c;
  };
  const WRITES = ["add_chart_note", "book_snapshot", "create_alerts", "delete_alerts", "delete_chart", "delete_list", "delete_nightly_scan", "delete_saved", "edit_alert", "edit_chart_note", "edit_inbox_channel", "edit_list", "exclude_names", "log_setup", "mark_inbox", "mark_nightly_read", "merge_lists", "pause_alerts", "restore_book", "route_inbox", "run_now", "save_chart", "save_daily_ranks_list", "save_list", "save_nightly_scan", "save_pair_composite", "save_pair_judge", "save_ranking_template", "save_research_screen", "save_scan_setup", "save_screener_preset", "set_classification", "set_my_ranking", "set_nightly_scan", "set_rank_calls", "set_setups_log", "set_signal_read", "set_tag", "set_tag_column"];
  // The consent page says what the box covers; without it none of these tools is there to call.
  const asked = await connect(cookie, "asked");
  assert.match(asked.html, /Also let it <b>make changes<\/b>: create, edit, pause and delete alerts; save, switch off and delete nightly screens; add or remove names in your Book and saved lists, and make, rename, delete or merge a list; save, change or remove a Daily Ranks list; mark the Inbox or the nightly screens' finds read, or star an alert; make, change, move or delete an Inbox channel, and change which alerts go to it; set which way a signal is read; start the site's own scheduled runs now \(ranks, nightly screens, Chart says\); and save what you'd save on the pages: a tag or a classification on a name \(or a tag column renamed or deleted\), a note on a chart \(or one changed or removed\), a chart saved to My Charts \(or one deleted\), names hidden from the lists, a snapshot of the Book \(or one restored as the Book, or deleted\), your own order on Weekly Ranks \(and its pins and ties\), a Pair Rank composite of judges or a judge of your own from its judge builder \(or one deleted\), a Scanner or ranking template or a Stock Screener preset \(or one deleted\), a new Setups log \(or one paused, renamed or deleted\)\./);
  assert.match((await connect(cookie)).html, /It can't change or delete what you've saved, send messages, or create alerts\./);
  const reader = await open(asked.tokens);
  assert.ok(!(await reader.listTools()).tools.some((t) => WRITES.includes(t.name)));
  for (const name of WRITES) assert.equal(((await reader.callTool({ name, arguments: {} })) as { isError?: boolean }).isError, true, `${name} isn't there to call`);
  await reader.close();

  const writer = await open((await connect(cookie, "ticked")).tokens);
  const tools = (await writer.listTools()).tools;
  assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name).sort(), WRITES);
  assert.deepEqual(tools.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name).sort(), ["delete_alerts", "delete_chart", "delete_list", "delete_nightly_scan", "delete_saved", "edit_chart_note", "edit_inbox_channel", "merge_lists", "restore_book", "route_inbox", "save_pair_composite", "save_pair_judge", "set_my_ranking", "set_rank_calls", "set_tag_column"], "a tool that can delete for good says so");
  for (const t of tools) assert.ok((t.description ?? "").length > 40 && (t.description ?? "").length < 1200, t.name);
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await writer.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const sent = (key: string) => saCalls.filter((c) => c.key === key);

  // ── edit_alert: what isn't given goes back as loaded; new tests are read by the engine first ──
  saCalls.length = 0;
  assert.match((await run("edit_alert", { alert_id: "a1", name: "RSI low · AAA", only_when_it_changes: false })).error!, /nothing to change/);
  const tests = ["rsi(14) < 25", "close > sma(200)"];
  const edited = (await run("edit_alert", { alert_id: "a1", name: "RSI washout", conditions: tests, logic: "OR", timeframe: "weekly", only_when_it_changes: true })).data;
  assert.deepEqual(sent("alert-scan-actions.scanTickers")[0].arg, { tickers: ["AAA.X"], timeframe: "1wk", conditions: tests, logic: "OR", lookbackBars: 0 }, "the new tests on the alert's own stock and bars");
  assert.deepEqual(sent("alert-actions.updateAlert")[0].arg, {
    alertId: "a1", name: "RSI washout", stockName: "Alpha Realty", ticker: "AAA.X", ticker1: "", ticker2: "", combinationLogic: "OR", timeframe: "1wk", exchange: "NYSE", country: "US", ratio: "No", isRatio: false,
    conditions: { condition_1: { conditions: tests, combination_logic: "OR" } }, multiTimeframeParams: null, mixedTimeframeParams: null, rawPayload: { keep: "me" }, triggerOnChange: true,
  });
  assert.deepEqual(edited, { changed: ["name", "only_when_it_changes", "timeframe", "conditions", "logic"], alert: { id: "a1", name: "RSI washout", on: "AAA.X", timeframe: "1wk", logic: "OR", conditions: tests, only_when_it_changes: true } });
  assert.match((await run("edit_alert", { alert_id: "a1", conditions: ["unreadable(3) > 1"] })).error!, /couldn't read these tests \(tried on AAA\.X\): condition 1: unknown indicator unreadable/);
  assert.match((await run("edit_alert", { alert_id: "a1", conditions: ["boom(1) > 0"] })).error!, /unknown indicator boom/);
  assert.equal(sent("alert-actions.updateAlert").length, 1, "a test the engine can't read saves nothing");
  // An alert built from timeframe groups keeps its tests; its name can change, and "alert once" isn't sent, so it stays.
  assert.match((await run("edit_alert", { alert_id: "g1", conditions: ["rsi(14) < 30"] })).error!, /aren't one flat list/);
  assert.match((await run("edit_alert", { alert_id: "g1", timeframe: "weekly" })).error!, /built from timeframe groups/);
  const renamed = (await run("edit_alert", { alert_id: "g1", name: "Renamed" })).data;
  assert.deepEqual([renamed.changed, renamed.alert.on, renamed.alert.only_when_it_changes], [["name"], "AAA.X/BBB", true]);
  assert.ok(!("triggerOnChange" in sent("alert-actions.updateAlert")[1].arg) && sent("alert-actions.updateAlert")[1].arg.mixedTimeframeParams.timeframe_groups.length === 1);
  // A ratio alert's new tests are read on the pair itself, as its checks read them: a valuation needs both legs.
  const ratio = { ...site.alerts.get("a1")!, alertId: "r1", name: "Ratio · AAA/BBB", stockName: "AAA.X/BBB", ticker1: "AAA.X", ticker2: "BBB", exchange: "", country: "", ratio: "Yes", isRatio: true };
  site.alerts.set("r1", ratio);
  saCalls.length = 0;
  assert.match((await run("edit_alert", { alert_id: "r1", conditions: ["valuation(key='p_ffo_fy1') < 0.9"] })).error!, /couldn't read these tests on AAA\.X\/BBB: .*second leg: no valuations/);
  assert.deepEqual(sent("scanner-actions.runScan").map((c) => [c.arg.timeframe, c.arg.pairs]), [[3, [{ ticker1: "AAA.X", ticker2: "BBB" }]]], "on the pair (not its first leg) and the alert's own weekly bars");
  assert.equal(sent("alert-scan-actions.scanTickers").length + sent("alert-actions.updateAlert").length, 0, "nothing read alone, nothing saved");
  site.alerts.set("r1", { ...ratio, ticker2: "DDD", stockName: "AAA.X/DDD" });
  const relEdit = (await run("edit_alert", { alert_id: "r1", conditions: ["valuation(key='p_ffo_fy1') < 0.9"] })).data;
  assert.deepEqual([relEdit.changed, sent("alert-actions.updateAlert")[0].arg.ticker2], [["conditions"], "DDD"]);
  site.alerts.delete("r1");
  assert.match((await run("edit_alert", { alert_id: "zz", name: "x" })).error!, /no alert zz/);
  // once_a_day is the edit page's "At most once a day" box, stored the other way round (repeatWithinDay): only an
  // hourly alert can untick it, what isn't sent keeps the stored choice, and an alert moved off hourly gets the cap back.
  assert.match((await run("edit_alert", { alert_id: "a1", once_a_day: false })).error!, /only an hourly alert can fire more than once a day/);
  assert.match((await run("edit_alert", { alert_id: "a1", once_a_day: true })).error!, /nothing to change/);
  const capOff = (await run("edit_alert", { alert_id: "a1", timeframe: "hourly", once_a_day: false })).data;
  assert.deepEqual([capOff.changed, capOff.alert.timeframe, capOff.alert.once_a_day], [["timeframe", "once_a_day"], "1h", false]);
  assert.equal(sent("alert-actions.updateAlert").at(-1)!.arg.repeatWithinDay, true);
  await run("edit_alert", { alert_id: "a1", name: "RSI washout, hourly" });
  assert.ok(!("repeatWithinDay" in sent("alert-actions.updateAlert").at(-1)!.arg) && site.alerts.get("a1")!.repeatWithinDay === true, "a rename doesn't send it, so the choice stays");
  const capOn = (await run("edit_alert", { alert_id: "a1", once_a_day: true })).data;
  assert.deepEqual([capOn.changed, sent("alert-actions.updateAlert").at(-1)!.arg.repeatWithinDay, "once_a_day" in capOn.alert], [["once_a_day"], false, false]);
  await run("edit_alert", { alert_id: "a1", once_a_day: false });
  const capBack = (await run("edit_alert", { alert_id: "a1", name: "RSI washout", timeframe: "weekly" })).data;
  assert.deepEqual([capBack.changed, sent("alert-actions.updateAlert").at(-1)!.arg.repeatWithinDay, "once_a_day" in capBack.alert, capBack.alert.timeframe], [["name", "timeframe"], false, false, "1wk"]);

  // ── pause_alerts: the Alerts page's own call, only for the alerts whose state changes ──
  const pausesBefore = sent("alert-actions.setAlertsPaused").length;
  assert.match((await run("pause_alerts", { alert_ids: ["zz"] })).error!, /none of these is an alert's id: zz/);
  assert.deepEqual((await run("pause_alerts", { alert_ids: ["a1", "g1", "nope", "a1"] })).data, {
    paused: 2, alerts: [{ id: "a1", name: "RSI washout", on: "AAA.X", timeframe: "1wk" }, { id: "g1", name: "Renamed", on: "AAA.X/BBB", timeframe: "1d" }], not_found: ["nope"],
  });
  assert.deepEqual(saCalls.filter((c) => c.key === "alert-actions.setAlertsPaused").at(-1)!.args, [["a1", "g1"], true], "the ids and the state, nothing of the alert itself");
  assert.deepEqual([site.alerts.get("a1")!.paused, site.alerts.get("g1")!.paused], [true, true]);
  // An edit leaves the pause alone: the update never sends it.
  await run("edit_alert", { alert_id: "a1", name: "RSI washout 2" });
  assert.ok(!("paused" in sent("alert-actions.updateAlert").at(-1)!.arg) && site.alerts.get("a1")!.paused === true, "an edited alert stays paused");
  await run("edit_alert", { alert_id: "a1", name: "RSI washout" });
  assert.deepEqual((await run("pause_alerts", { alert_ids: ["a1"] })).data, { paused: 0, alerts: [], already_paused: [{ id: "a1", name: "RSI washout", on: "AAA.X", timeframe: "1wk" }] });
  assert.equal(sent("alert-actions.setAlertsPaused").length, pausesBefore + 1, "already paused: the site isn't asked");
  assert.deepEqual((await run("pause_alerts", { alert_ids: ["g1", "a1"], paused: false })).data, {
    resumed: 2, alerts: [{ id: "g1", name: "Renamed", on: "AAA.X/BBB", timeframe: "1d" }, { id: "a1", name: "RSI washout", on: "AAA.X", timeframe: "1wk" }], note: "each is checked again from its timeframe's next run",
  });
  assert.deepEqual([site.alerts.get("a1")!.paused, site.alerts.get("g1")!.paused], [false, false]);
  assert.deepEqual((await run("pause_alerts", { alert_ids: ["g1"], paused: false })).data.already_running, [{ id: "g1", name: "Renamed", on: "AAA.X/BBB", timeframe: "1d" }]);

  // ── delete_alerts: by id, and it says what went ──
  assert.deepEqual((await run("delete_alerts", { alert_ids: ["g1", "nope", "g1"] })).data, { deleted: 1, alerts: [{ id: "g1", name: "Renamed", on: "AAA.X/BBB", timeframe: "1d" }], not_found: ["nope"] });
  assert.deepEqual(sent("alert-actions.bulkDeleteAlerts")[0].arg, ["g1"]);
  assert.match((await run("delete_alerts", { alert_ids: ["g1"] })).error!, /none of these is an alert's id: g1/);
  assert.equal(sent("alert-actions.bulkDeleteAlerts").length, 1);
  assert.ok(site.alerts.has("a1"));

  // ── save_nightly_scan: what the Scanner's own dialog saves, so the nightly run and the Scanner both read it ──
  saCalls.length = 0;
  const saved = (await run("save_nightly_scan", { name: "Washouts", conditions: ["rsi(14) < 30"], tickers: ["aaa", "BBB", "OFF"], lookback_bars: 2 })).data;
  assert.deepEqual([saved.saved, saved.id, saved.scans, saved.not_in_alert_database], [true, 5, { names: 2 }, ["OFF"]]);
  assert.deepEqual(sent("alert-scan-actions.scanTickers")[0].arg.tickers, ["AAA", "BBB"], "the tests are read on the list's own names first");
  const screen = site.screens.find((x) => x.id === 5)!;
  const question = { timeframe: "1d", mixed: false, conditions: ["rsi(14) < 30"], combinationLogic: "AND", groups: [{ timeframe: "1d", conditions: ["rsi(14) < 30"], logic: "AND" }], groupLogic: "AND", lookbackDays: 2 };
  assert.deepEqual([screen.screenId, screen.route, screen.presetKey, screen.mode], ["alert-scanner", "/stock-alerts/scanner", "stock-alerts-scanner", "new"]);
  assert.deepEqual(screen.spec, { v: 1, label: "Washouts", question, universe: { kind: "symbols", tickers: ["AAA.X", "BBB"] } });
  assert.deepEqual(screen.config, { label: "Washouts", editor: {
    conditions: ["rsi(14) < 30"], combinationLogic: "AND", timeframe: "1d", enableMixedTimeframe: false, timeframeGroups: [], interGroupLogic: "AND", filters: defaultStockDatabaseFilters, portfolioId: "All",
    lookbackDays: 2, pairMode: false, pairSource: "group", ratioGroupTickers: "", universeSource: "symbols", symbolList: "AAA.X, BBB",
  } });
  // The nightly run's own reader (viz/scan-alerts runSavedScan) takes the saved scan as it is.
  const asked2: Record<string, any>[] = [];
  const ran = await runSavedScan(screen.spec, { runScan: async (req) => { asked2.push(req); return { data: [{ ticker: "AAA.X" }] }; }, filteredSymbols: async () => [], portfolioPairs: async () => [] });
  assert.deepEqual([ran.scanned, ran.hits.length, asked2[0].tickers, asked2[0].conditions, asked2[0].timeframe, asked2[0].lookbackDays], [2, 1, ["AAA.X", "BBB"], ["rsi(14) < 30"], 2, 2]);
  assert.deepEqual((await run("save_nightly_scan", { name: "washouts", conditions: ["close > 0"], tickers: ["AAA"] })).data.already_there, { id: 5, name: "Washouts", on: true });
  const pairsScan = (await run("save_nightly_scan", { name: "Pairs", conditions: ["rsi(14) < 30"], pairs: [["AAA", "BBB"], ["CCC", "BBB"], ["OFF", "BBB"]], timeframe: "weekly", every_run: true })).data;
  assert.deepEqual([pairsScan.id, pairsScan.scans, pairsScan.not_in_alert_database], [6, { pairs: 2 }, ["OFF"]]);
  assert.match(pairsScan.on_the_scanner, /one ratio group/);
  const pairScreen = site.screens.find((x) => x.id === 6)!;
  assert.deepEqual([pairScreen.mode, pairScreen.spec.universe, pairScreen.config.editor.pairMode, pairScreen.config.editor.ratioGroupTickers, pairScreen.config.editor.symbolList],
    ["every", { kind: "pairs", pairs: [{ ticker1: "AAA.X", ticker2: "BBB" }, { ticker1: "CCC", ticker2: "BBB" }] }, true, "AAA.X, BBB, CCC", ""]);
  assert.match((await run("save_nightly_scan", { name: "Bad", conditions: ["unreadable(3) > 1"], tickers: ["AAA", "BBB"] })).error!, /couldn't read these tests/);
  assert.match((await run("save_nightly_scan", { name: "None", conditions: ["close > 0"] })).error!, /give one of tickers, basket or pairs/);
  assert.match((await run("save_nightly_scan", { name: "Gone", conditions: ["close > 0"], tickers: ["OFF"] })).error!, /none of these is in the alert price database: OFF/);
  assert.equal(site.screens.length, 3, "a refused scan saves nothing");
  // A scan on a workbook valuation keeps the names the engine could check it on, and says which it left out.
  saCalls.length = 0;
  const valScan = (await run("save_nightly_scan", { name: "Cheap office", conditions: ["valuation(key='p_ffo_fy1') < 12"], tickers: ["AAA", "BBB", "CCC"] })).data;
  assert.deepEqual([valScan.saved, valScan.scans, valScan.left_out_unchecked], [true, { names: 1 }, ["BBB: no valuation inputs for p_ffo_fy1", "CCC: no valuation inputs for p_ffo_fy1"]]);
  assert.deepEqual(site.screens.at(-1)!.spec.universe, { kind: "symbols", tickers: ["AAA.X"] });
  assert.deepEqual(site.screens.at(-1)!.config.editor.symbolList, "AAA.X");
  assert.deepEqual(sent("alert-scan-actions.scanTickers").map((c) => c.arg.tickers), [["AAA", "BBB", "CCC"], ["AAA", "BBB", "CCC"]], "read first, then every name asked");
  // On pairs: the pairs whose legs both carry the series, read on the pairs themselves, the rest named as given.
  saCalls.length = 0;
  const valPairs = (await run("save_nightly_scan", { name: "Cheap pairs", conditions: ["valuation(key='p_ffo_fy1') < 0.9"], pairs: [["AAA", "BBB"], ["AAA", "DDD"]] })).data;
  assert.deepEqual([valPairs.saved, valPairs.scans, valPairs.left_out_unchecked], [true, { pairs: 1 }, ["AAA/BBB: condition 1 (valuation(key='p_ffo_fy1') < 0.9): second leg: no valuations: not a workbook name"]]);
  assert.deepEqual([site.screens.at(-1)!.spec.universe, site.screens.at(-1)!.config.editor.ratioGroupTickers], [{ kind: "pairs", pairs: [{ ticker1: "AAA.X", ticker2: "DDD" }] }, "AAA.X, DDD"]);
  assert.deepEqual([sent("scanner-actions.runScan").map((c) => c.arg.pairs.length), sent("alert-scan-actions.scanTickers").length], [[2], 0], "read on the pairs, never a leg alone");
  assert.match((await run("save_nightly_scan", { name: "Cheap pairs nowhere", conditions: ["valuation(key='p_ffo_fy1') < 0.9"], pairs: [["AAA", "BBB"], ["CCC", "DDD"]] })).error!, /couldn't check this valuation on any of the pairs: .*(second|first) leg/);
  assert.equal((await run("delete_nightly_scan", { id: valPairs.id })).data.deleted.name, "Cheap pairs");
  assert.match((await run("save_nightly_scan", { name: "Cheap nowhere", conditions: ["valuation(key='p_ffo_fy1') < 12"], tickers: ["BBB", "CCC"] })).error!, /couldn't read these tests|couldn't check this valuation on any of the names/);
  assert.deepEqual((await run("delete_nightly_scan", { id: valScan.id })).data.deleted.name, "Cheap office");
  assert.equal(site.screens.length, 3);

  // ── set_nightly_scan (the site's pause) and delete_nightly_scan ──
  assert.deepEqual((await run("set_nightly_scan", { id: 5, on: false })).data, { id: 5, name: "Washouts", screen: "alert-scanner", on: false });
  assert.deepEqual((await run("set_nightly_scan", { id: 3, name: "Slope turns (weekly)", on: true })).data, { id: 3, name: "Slope turns (weekly)", screen: "ma-slope", on: true });
  assert.match((await run("set_nightly_scan", { id: 99, on: true })).error!, /no nightly screen 99/);
  assert.match((await run("set_nightly_scan", { id: 5 })).error!, /give `on`/);
  assert.deepEqual((await run("delete_nightly_scan", { id: 6 })).data, { deleted: { id: 6, name: "Pairs", screen: "alert-scanner" } });
  assert.match((await run("delete_nightly_scan", { id: 6 })).error!, /no nightly screen 6/);
  assert.deepEqual(site.screens.map((x) => [x.id, x.enabled]), [[3, true], [5, false]]);

  // ── edit_list: the Book ──
  const book = (await run("edit_list", { where: "book", add: ["ccc", "GLOB", "NEWT", "BBB"], remove: ["ZZZ"], side: "long", size_pct: 2 })).data;
  assert.deepEqual(book, {
    where: "book", side: "long", added: ["CCC", "GLOB"], updated: [], removed: [],
    not_changed: ["ZZZ: not in the Book", "BBB: on the short side (remove it first to move it)", "NEWT: the site doesn't know this ticker (search_symbols finds its spelling)"],
    now: { longs: 3, shorts: 1 },
  });
  const stored = site.prefs.get("reit-viz:book") as Record<string, any>;
  assert.deepEqual(stored.longs.slice(1), [{ t: "CCC", w: 2, note: "", at: "2026-12-24" }, { t: "GLOB", w: 2, note: "", at: "2026-12-24" }]);
  assert.deepEqual([stored.window, stored.topK, stored.log.length, stored.log.at(-1).t], [120, 3, 4, "GLOB"], "the page's settings stay, and the change log has the edit");
  assert.match((await run("edit_list", { where: "book", add: ["AAA"] })).error!, /which `side`/);
  assert.deepEqual((await run("edit_list", { where: "book", remove: ["bbb"] })).data, { where: "book", added: [], updated: [], removed: ["BBB"], now: { longs: 3, shorts: 0 } });
  assert.deepEqual((await call("book")).data.shorts, 0, "the read tool sees it");
  const untouched = JSON.stringify(site.prefs.get("reit-viz:book"));
  assert.deepEqual((await run("edit_list", { where: "book", remove: ["ZZZ"] })).data.not_changed, ["ZZZ: not in the Book"]);
  assert.equal(JSON.stringify(site.prefs.get("reit-viz:book")), untouched, "nothing changed, nothing written");
  assert.match((await run("edit_list", { where: "book", add: ["AAA"], remove: ["AAA"], side: "long" })).error!, /both added and removed/);

  // ── edit_list: a saved list (a basket) goes back whole, with what the list and the Baskets page keep in it ──
  assert.deepEqual((await run("edit_list", { where: "basket", name: "scratch", add: ["BBB", "AAA", "NEWT"], remove: ["CCC", "ZZZ"] })).data, {
    where: "list", name: "Scratch", added: ["BBB"], removed: ["CCC"],
    not_changed: ["AAA: already in it", "ZZZ: not in it", "NEWT: the site doesn't know this ticker (search_symbols finds its spelling)"], now: { names: 2 },
    still_in_its_pairs: ["CCC"],
  });
  const b2 = site.baskets.find((b) => b.id === "b2")!;
  assert.deepEqual([b2.tickers, b2.customWeights, b2.weighting, b2.pairs, b2.alerts], [["AAA", "BBB"], { AAA: 0.6 }, "custom", [{ a: "AAA", b: "CCC" }], { enabled: true }]);
  assert.deepEqual(site.baskets.find((b) => b.id === "b1")!.tickers, ["AAA", "BBB"], "the other basket isn't touched");
  assert.match((await run("edit_list", { where: "basket", name: "nope", add: ["AAA"] })).error!, /no list named "nope" \(there are: My Office, Scratch\)/);
  assert.deepEqual((await run("edit_list", { where: "list", name: "my office", add: ["CCC"] })).data, { where: "list", name: "My Office", added: ["CCC"], removed: [], now: { names: 3 } });
  assert.deepEqual((await run("edit_list", { where: "list", name: "My Office", remove: ["CCC"] })).data.now, { names: 2 });
  assert.match((await run("edit_list", { where: "basket", add: ["AAA"] })).error!, /which basket\?/);
  assert.match((await run("edit_list", { where: "basket", name: "Scratch" })).error!, /nothing to do/);

  // ── edit_list: an alert portfolio, in the alert database's spellings ──
  saCalls.length = 0;
  assert.deepEqual((await run("edit_list", { where: "portfolio", name: "core", add: ["AAA", "CCC", "OFF"], remove: ["BBB"] })).data, {
    where: "portfolio", name: "Core", added: ["CCC"], removed: ["BBB"], not_changed: ["OFF: not in the alert price database", "AAA: already in it"], now: { names: 2 },
  });
  assert.deepEqual([sent("portfolio-actions.addStocksToPortfolio")[0].args, sent("portfolio-actions.removeStocksFromPortfolio")[0].args], [["p1", ["CCC"]], ["p1", ["BBB"]]]);
  assert.deepEqual(site.portfolio.tickers, ["AAA.X", "CCC"]);
  assert.match((await run("edit_list", { where: "portfolio", name: "nope", add: ["AAA"] })).error!, /no portfolio or list named "nope" \(portfolios not imported yet: Core; lists: My Office, Scratch\)/);
  // A portfolio that is the alert app's copy of a saved list: the list is changed (the copy refuses the old portfolio writes), and the copy follows.
  saCalls.length = 0;
  const viaCopy = (await run("edit_list", { where: "portfolio", name: "Scratch", add: ["CCC"] })).data;
  assert.deepEqual([viaCopy.where, viaCopy.name, viaCopy.added, viaCopy.now], ["list", "Scratch", ["CCC"], { names: 3 }]);
  assert.match(viaCopy.note, /one of the site's saved lists now/);
  assert.deepEqual(site.baskets.find((b) => b.id === "b2")!.tickers, ["AAA", "BBB", "CCC"]);
  assert.equal(sent("portfolio-actions.addStocksToPortfolio").length, 0, "no portfolio write for a copy");
  assert.match((await run("edit_list", { where: "portfolio", name: "Book", add: ["CCC"] })).error!, /the alert app's copy of the Book: change the Book itself/);

  // ── run_now: the page's own "Run now", answered at once ──
  site.runs.length = 0;
  saCalls.length = 0;
  assert.deepEqual((await run("run_now", { what: "daily_ranks", name: "office" })).data, { what: "daily_ranks", list: "Office", started: true, running_now: 1, queued: [], read_it_with: "daily_ranks", note: "a list made tonight by the scheduled run is never replaced by this one" });
  assert.match((await run("run_now", { what: "daily_ranks" })).error!, /which Daily Ranks list\? give its `name` \(there are: Office\)/);
  assert.match((await run("run_now", { what: "daily_ranks", name: "nope" })).error!, /no Daily Ranks list "nope"/);
  assert.deepEqual((await run("run_now", { what: "nightly_screens" })).data, { what: "nightly_screens", screens: 1, started: true, read_it_with: "list_nightly_scans, then alert_inbox for what it posted" });
  assert.deepEqual((await run("run_now", { what: "nightly_screens", name: "washouts" })).data.screen, { id: 5, name: "Washouts" }, "one screen by name, on or off");
  assert.match((await run("run_now", { what: "nightly_screens", name: "nope" })).error!, /no nightly screen "nope"/);
  const dir = (await run("run_now", { what: "direction_ranks", group: "basket:my office" })).data;
  assert.deepEqual([dir.group, dir.label, dir.started, dir.read_it_with], ["basket:b1", "my office", true, "direction_ranks"]);
  assert.deepEqual(sent("direction-actions.followDirectionRanks")[0].args, ["basket:b1", "my office", true], "the group's key, a name for it, and run whatever");
  assert.deepEqual((await run("run_now", { what: "direction_ranks" })).data.group, "alerts");
  assert.deepEqual(sent("direction-actions.followDirectionRanks")[1].args, ["alerts", "", true]);
  assert.deepEqual((await run("run_now", { what: "chart_says" })).data, { what: "chart_says", started: true, read_it_with: "chart_says" });
  assert.deepEqual((await run("run_now", { what: "setups_log" })).data, { what: "setups_log", started: false, note: "a run is already going", read_it_with: "api_get /api/setups-log" });
  assert.equal((await run("run_now", { what: "vs_models" })).data.started, true);
  assert.deepEqual(site.runs, [
    { path: "/api/daily-ranks/setups/1/run", body: {} }, { path: "/api/alerts/run", body: {} }, { path: "/api/alerts/run", body: { ids: [5] } },
    { path: "/api/abs-direction/run", body: {} }, { path: "/api/setups-log/run", body: {} }, { path: "/api/vs-models/run", body: {} },
  ]);
  assert.deepEqual([directionLabel("workbook"), directionLabel("book:long"), directionLabel("daily:3"), directionLabel("daily:Office"), directionLabel("alerts")], ["Whole workbook", "Book: longs", "", "Office", ""]);

  // ── save_list: a new list as the Lists page makes one; a new name; pairs in leg order ──
  const made = (await run("save_list", { action: "create", name: " Watch ", tickers: ["aaa", "NEWT", "BBB", "AAA"] })).data;
  assert.deepEqual([made.created, made.name, made.names, made.left_out], [true, "Watch", 2, ["NEWT: the site doesn't know this ticker (search_symbols finds its spelling)"]]);
  const watch = site.baskets.find((b) => b.name === "Watch")!;
  assert.deepEqual({ ...watch, id: "x", createdAt: 0, updatedAt: 0 }, { ...newList("x", "Watch", 0), tickers: ["AAA", "BBB"] }, "what the Lists page saves for a new list, with its first names");
  assert.match(watch.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual((await run("save_list", { action: "create", name: "watch", tickers: ["CCC"] })).data.already_there, { id: watch.id, name: "Watch", names: 2 });
  assert.equal(site.baskets.filter((b) => String(b.name).toLowerCase() === "watch").length, 1, "no second list of the name");
  const prs = (await run("save_list", { action: "pairs", name: "watch", add_pairs: [["aaa", "bbb"], ["AAA", "BBB"], ["CCC", "CCC"], ["bbb", "aaa"]], remove_pairs: [["ZZZ", "AAA"]] })).data;
  assert.deepEqual(prs, { name: "Watch", added: ["AAA/BBB", "BBB/AAA"], removed: [], not_changed: ["ZZZ/AAA: not one of its pairs", "AAA/BBB: is there already", "CCC/CCC: a pair needs two different names"], now: { pairs: 2 } });
  assert.deepEqual(site.baskets.find((b) => b.id === watch.id)!.pairs, [{ a: "AAA", b: "BBB" }, { a: "BBB", b: "AAA" }], "legs in the order given");
  assert.deepEqual((await run("save_list", { action: "pairs", name: "Watch", remove_pairs: [["BBB", "AAA"], ["BBB", "CCC"]] })).data, { name: "Watch", added: [], removed: ["BBB/AAA"], not_changed: ["BBB/CCC: not one of its pairs"], now: { pairs: 1 } });
  assert.match((await run("save_list", { action: "pairs", name: "Watch" })).error!, /give `add_pairs` or `remove_pairs`/);
  const renamed2 = (await run("save_list", { action: "rename", name: "watch", new_name: "Watchlist" })).data;
  assert.deepEqual([renamed2.renamed, renamed2.id, renamed2.from, renamed2.name], [true, watch.id, "Watch", "Watchlist"]);
  const kept = site.baskets.find((b) => b.id === watch.id)!;
  assert.deepEqual([kept.name, kept.tickers, kept.pairs, kept.weighting], ["Watchlist", ["AAA", "BBB"], [{ a: "AAA", b: "BBB" }], "market_cap"], "the rest of the list goes back as it was");
  assert.match((await run("save_list", { action: "rename", name: "Watchlist", new_name: "scratch" })).error!, /another list is called "scratch"/);
  assert.match((await run("save_list", { action: "rename", name: "nope", new_name: "x" })).error!, /no list named "nope"/);

  // ── save_daily_ranks_list: the spec the page's editor sends; a change of name alone sends none ──
  site.runs.length = 0;
  const dr = (await run("save_daily_ranks_list", { name: "Watch ranked", group: "basket:watchlist", judging: "cheap", within: "subindustry", average_days: 1 })).data;
  assert.deepEqual(site.runs[0], { path: "/api/daily-ranks/setups", body: { name: "Watch ranked", spec: { group: { kind: "basket", id: watch.id }, groupLabel: "Watchlist", judging: { id: "cheap" }, within: "subindustry", smooth: 1 } } });
  assert.deepEqual(dr, { saved: true, id: 2, name: "Watch ranked", on: true, group: "Watchlist", judging: "Cheaper outright", within: "subindustry", average_days: 1, ranking: "started now; daily_ranks reads it in a few minutes", running_now: 2 });
  await run("save_daily_ranks_list", { name: "Book", group: "book:long", judging: "trend" });
  assert.deepEqual(site.runs[1].body.spec, { group: { kind: "book", side: "long" }, groupLabel: "Long/Short Book: longs", judging: { id: "trend" }, within: null, smooth: 5 });
  const off = (await run("save_daily_ranks_list", { name: "Office", list: "office", on: false })).data;
  assert.deepEqual(site.runs[2], { path: "/api/daily-ranks/setups/1", body: { name: "Office", enabled: false } }, "nothing about the ranking changes, so no spec is sent and its history goes on");
  assert.deepEqual([off.on, off.changed, "history" in off], [false, true, false]);
  const rejudged = (await run("save_daily_ranks_list", { name: "Office", list: "Office", judging: "cheap" })).data;
  assert.deepEqual(site.runs[3].body.spec.judging, { id: "cheap" });
  assert.match(rejudged.history, /a new history starts/);
  assert.match((await run("save_daily_ranks_list", { name: "x", group: "workbook" })).error!, /a new list needs its `group` and its `judging`/);
  assert.match((await run("save_daily_ranks_list", { name: "x", group: "basket:nope", judging: "trend" })).error!, /no saved list "nope"/);
  assert.match((await run("save_daily_ranks_list", { name: "x", group: "tickers:AAA", judging: "trend" })).error!, /group is one of: workbook, book:all/);
  assert.match((await run("save_daily_ranks_list", { name: "x", list: "nope", on: true })).error!, /no Daily Ranks list "nope"/);

  // ── save_pair_composite, delete_saved's pair_composite, and a Daily Ranks list judged by one (the page's Save,
  // Delete and the Daily Ranks editor's composite) ──
  const COMPS = "reit-viz:pair-rank:composites", compsStash = site.prefs.get(COMPS);
  site.prefs.delete(COMPS);
  assert.match((await run("save_pair_composite", { name: "Mix" })).error!, /give a preset or judges, one of the two/);
  assert.match((await run("save_pair_composite", { name: "Mix", preset: "trend", judges: [{ id: "mom" }] })).error!, /give a preset or judges, one of the two/);
  assert.match((await run("save_pair_composite", { name: "Mix", judges: [{ id: "nope" }] })).error!, /no judge "nope": the page's judges are mom \(Ratio momentum\)/);
  assert.match((await run("save_pair_composite", { name: "Mix", judges: [{ id: "mom", params: { zz: 1 } }] })).error!, /judge mom has no setting zz: its settings are l1 \(63\)/);
  assert.match((await run("save_pair_composite", { name: "   ", preset: "trend" })).error!, /give the composite a name/);
  assert.equal(site.prefs.has(COMPS), false, "nothing saved on a refusal");
  const cmp1 = (await run("save_pair_composite", { name: " Mix ", preset: "trend" })).data;
  const cs1 = (site.prefs.get(COMPS) as { composites: Record<string, any>[] });
  assert.deepEqual(Object.keys(cs1), ["composites"], "the pref as the page writes it");
  assert.match(cs1.composites[0].id, /^cmp-[0-9a-z]+$/);
  assert.deepEqual([cs1.composites.length, cs1.composites[0].name, cs1.composites[0].specs, cs1.composites[0].combine, typeof cs1.composites[0].savedAt],
    [1, "Mix", JUDGE_PRESETS.find((p) => p.id === "trend")!.specs, { rule: "mean", minAgree: 0, voteTau: 0.1 }, "string"], "a preset's judges as they stand, the page's combine");
  assert.deepEqual([cmp1.saved, cmp1.composite, cmp1.id, cmp1.replaced, cmp1.judges.map((j: { id: string }) => j.id), cmp1.judges[0].label, cmp1.composites], [true, "Mix", cs1.composites[0].id, false, ["mom", "maTrend", "hh", "donch"], "Ratio momentum", ["Mix"]]);
  const cmp2 = (await run("save_pair_composite", { name: "Mix", judges: [{ id: "mom", weight: 2, sign: -1, params: { l1: 21 } }, { id: "rsi" }], combine: { rule: "vote", min_agree: 0.5 } })).data;
  assert.deepEqual([cmp2.replaced, cmp2.id, cmp2.combine], [true, cmp1.id, { rule: "vote", minAgree: 0.5, voteTau: 0.1 }], "the same name replaced, keeping its id");
  assert.deepEqual((site.prefs.get(COMPS) as any).composites.map((x: Record<string, any>) => [x.id, x.name, x.specs]), [[cmp1.id, "Mix", [{ id: "mom", weight: 2, sign: -1, params: { l1: 21 } }, { id: "rsi", weight: 1, sign: 1 }]]]);
  await run("save_pair_composite", { name: "Fade", preset: "reversion" });
  assert.match((await run("save_daily_ranks_list", { name: "By mix", group: "workbook", judging: "trend", composite: "Mix" })).error!, /give judging or composite, one of the two/);
  assert.match((await run("save_daily_ranks_list", { name: "By mix", group: "workbook", composite: "nope" })).error!, /no composite "nope" saved on Pair Rank: the saved ones are Mix \(cmp-[0-9a-z]+\), Fade/);
  site.runs.length = 0;
  await run("save_daily_ranks_list", { name: "By mix", group: "workbook", composite: "mix" });
  assert.deepEqual(site.runs[0].body.spec, { group: { kind: "workbook" }, groupLabel: "Whole workbook", judging: { id: "saved", label: "Mix", specs: [{ id: "mom", weight: 2, sign: -1, params: { l1: 21 } }, { id: "rsi", weight: 1, sign: 1 }], combine: { rule: "vote", minAgree: 0.5, voteTau: 0.1 }, confMin: 0.5, tau: 0.1 }, within: null, smooth: 5 },
    "the editor's judging by a composite: the list's own copy of its judges");
  const compsListed = (await run("delete_saved", { kind: "pair_composite" })).data;
  assert.deepEqual(compsListed.saved.map((x: Record<string, unknown>) => [x.name, x.judges, x.combine]), [["Mix", 2, "vote"], ["Fade", JUDGE_PRESETS.find((p) => p.id === "reversion")!.specs.length, "mean"]]);
  const compGone = (await run("delete_saved", { kind: "pair_composite", which: "fade" })).data;
  assert.deepEqual([compGone.deleted, compGone.was.name, compGone.left], [true, "Fade", 1]);
  assert.deepEqual((site.prefs.get(COMPS) as any).composites.map((x: { name: string }) => x.name), ["Mix"]);
  if (compsStash === undefined) site.prefs.delete(COMPS); else site.prefs.set(COMPS, compsStash);

  // ── save_pair_judge, delete_saved's pair_judge, and a composite with one (the judge builder's Save to library, the
  // library's delete, and the page's "+ starter / my judges…") ──
  await engineOnNode();
  const JUDGES = "reit-viz:pair-rank:judges", judgesStash = site.prefs.get(JUDGES), comps2Stash = site.prefs.get(COMPS);
  site.prefs.delete(JUDGES); site.prefs.delete(COMPS);
  const judgeErr = async (args: Record<string, unknown>) => (await run("save_pair_judge", { name: "J", ...args })).error!;
  assert.match((await run("save_pair_judge", { name: "  " })).error!, /give the judge a name/);
  assert.match(await judgeErr({ start: "nope" }), /nothing to start from called "nope": the starters are pct8020 \(Percentile 80\/20 fade\)/);
  assert.match(await judgeErr({ steps: [{ ind: "nope" }] }), /the builder can't make that judge: indicator 1 \(nope\): the builder has no indicator "nope"; its indicators are rsi, /);
  assert.match(await judgeErr({ steps: [{ ind: "rsi", params: { zz: 1 } }] }), /indicator 1 \(rsi\): RSI has no setting zz; its settings are period \(14\)/);
  assert.match(await judgeErr({ steps: [{ ind: "rsi", params: { period: 1 } }] }), /period runs from 2 to 200/);
  assert.match(await judgeErr({ steps: [{ ind: "rsi", line: "nope" }] }), /RSI draws rsi, not "nope"/);
  assert.match(await judgeErr({ steps: [{ ind: "rsi", freq: "weekly" }] }), /a weekly or monthly indicator is per leg only/);
  assert.match(await judgeErr({ strength: { at: 40 } }), /strength is a gate's or a strength × direction judge's/);
  assert.match(await judgeErr({ use: "gate", direction: { kind: "mom" } }), /direction is a strength × direction judge's/);
  assert.match(await judgeErr({ rule: { kind: "z", win: 3 } }), /a z rule needs a window of 5 bars or more/);
  assert.match(await judgeErr({ rule: { kind: "slope", mid: 1 } }), /a slope rule has no mid: its settings are len/);
  assert.match(await judgeErr({ source: { ohlc: true } }), /real OHLC bars are per leg on the price only/);
  assert.match(await judgeErr({ use: "direction", direction: { kind: "line", step: 3 } }), /a direction reads one of the 1 indicators/);
  assert.equal(site.prefs.has(JUDGES), false, "nothing saved on a refusal");

  // The builder pressed by hand: the RSI removed, + indicator picked as ADX, + indicator (an RSI on it), ADX's period,
  // Gate, then the strength's level.
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  let byHand = withStepInd(withAddedStep({ ...NEW_PIPE, steps: [] }), 0, "adx");
  byHand = withStepInd(withAddedStep(byHand), 1, "rsi");
  byHand = { ...byHand, steps: byHand.steps.map((st, i) => (i === 0 ? { ...st, params: { period: 20 } } : st)) };
  byHand = withUse(byHand, "gate");
  byHand = { ...byHand, strength: { ...byHand.strength!, at: 55 } };
  const j1 = (await run("save_pair_judge", { name: " Trend gate ", steps: [{ ind: "adx", params: { period: 20 } }, { ind: "rsi" }], use: "gate", strength: { at: 55 } })).data;
  const js1 = site.prefs.get(JUDGES) as { judges: Record<string, any>[] };
  assert.deepEqual(Object.keys(js1), ["judges"], "the pref as the page writes it");
  assert.match(js1.judges[0].id, /^jdg-[0-9a-z]+$/);
  assert.deepEqual([js1.judges.length, js1.judges[0].name, js1.judges[0].pipe, js1.judges[0].sign, typeof js1.judges[0].savedAt],
    [1, "Trend gate", plain({ ...byHand, name: "Trend gate" }), 1, "string"], "what the builder makes pressed by hand, saved as its Save to library saves it");
  assert.deepEqual([j1.saved, j1.judge, j1.id, j1.replaced, j1.started_from, j1.use, j1.strength, j1.yours],
    [true, "Trend gate", js1.judges[0].id, false, "a new judge", "gate", { when: "above", at: 55, soft: 10 }, ["Trend gate"]]);
  assert.deepEqual(j1.steps.map((st: { ind: string; settings: Record<string, number> }) => [st.ind, st.settings.period]), [["adx", 20], ["rsi", 14]]);

  // Start from a starter, by its label, and change its rule's hi.
  const fade = STARTER_JUDGES.find((x) => x.id === "pct8020")!;
  const j2 = (await run("save_pair_judge", { name: "Fade", start: "percentile 80/20 fade", rule: { kind: "zone", hi: 85 } })).data;
  assert.equal(j2.started_from, 'the starter "Percentile 80/20 fade"');
  const fadeSaved = (site.prefs.get(JUDGES) as { judges: Record<string, any>[] }).judges[1];
  assert.deepEqual([fadeSaved.pipe, fadeSaved.sign], [plain({ ...fade.pipe, rule: { kind: "zone", lo: 20, hi: 85 }, name: "Fade" }), -1], "the starter's judge and sign, the rule's hi changed");
  // One of yours, started from and saved again under its own name: replaced, keeping its id.
  const j3 = (await run("save_pair_judge", { name: "Trend gate", start: "trend gate", sign: -1 })).data;
  assert.deepEqual([j3.replaced, j3.id, j3.started_from, j3.sign, j3.yours], [true, j1.id, 'your judge "Trend gate"', -1, ["Trend gate", "Fade"]]);
  assert.deepEqual((site.prefs.get(JUDGES) as { judges: Record<string, any>[] }).judges[0].pipe, plain({ ...byHand, name: "Trend gate" }));

  // A composite with them, as "+ starter / my judges…" adds them: its own name and sign, weight 1 unless given.
  assert.match((await run("save_pair_composite", { name: "Mine", judges: [{ saved: "nope" }] })).error!, /no judge of yours called "nope": yours are Trend gate \(jdg-[0-9a-z]+\), Fade/);
  assert.match((await run("save_pair_composite", { name: "Mine", judges: [{ id: "mom", saved: "Fade" }] })).error!, /each judge is one of: id \(a built-in judge\), saved \(one of yours\), starter/);
  assert.match((await run("save_pair_composite", { name: "Mine", judges: [{ saved: "Fade", params: { l1: 2 } }] })).error!, /params go with a built-in judge/);
  assert.match((await run("save_pair_composite", { name: "Mine", judges: [{ starter: "nope" }] })).error!, /no starter "nope": the starters are pct8020 \(Percentile 80\/20 fade\)/);
  const legs = STARTER_JUDGES.find((x) => x.id === "adxLegs")!;
  const ownComp = (await run("save_pair_composite", { name: "Mine", judges: [{ id: "mom" }, { saved: "trend gate", weight: 2 }, { starter: "adxLegs" }] })).data;
  const mineSpecs = (site.prefs.get(COMPS) as any).composites[0].specs;
  assert.deepEqual(mineSpecs[1], plain({ ...pipeJudgeSpec({ ...byHand, name: "Trend gate" }, -1), weight: 2 }), "your judge with its sign, the weight given");
  assert.deepEqual(mineSpecs[2], plain(pipeJudgeSpec({ ...legs.pipe, name: legs.label }, legs.sign)), "a starter with its label and sign");
  assert.deepEqual(ownComp.judges.map((j: { label: string }) => j.label), ["Ratio momentum", "Trend gate", legs.label]);

  // delete_saved's pair_judge: the library's delete.
  const judgesListed = (await run("delete_saved", { kind: "pair_judge" })).data;
  assert.deepEqual(judgesListed.saved.map((x: Record<string, unknown>) => [x.name, x.use, x.source, x.indicators, x.sign]),
    [["Trend gate", "gate", "ratio", ["adx", "rsi"], -1], ["Fade", "vote", "ratio", ["pctrank"], -1]]);
  const judgeGone = (await run("delete_saved", { kind: "pair_judge", which: "fade" })).data;
  assert.deepEqual([judgeGone.deleted, judgeGone.was.name, judgeGone.left], [true, "Fade", 1]);
  assert.deepEqual((site.prefs.get(JUDGES) as { judges: { name: string }[] }).judges.map((x) => x.name), ["Trend gate"]);
  if (judgesStash === undefined) site.prefs.delete(JUDGES); else site.prefs.set(JUDGES, judgesStash);
  if (comps2Stash === undefined) site.prefs.delete(COMPS); else site.prefs.set(COMPS, comps2Stash);
  // The builder and the page do all of this through the module the tool uses (lib/pairRankJudgeBuild).
  const builderSrc = fs.readFileSync("client/src/components/pairRank/JudgeBuilder.tsx", "utf8"), pairRankSrc = fs.readFileSync("client/src/pages/PairRank.tsx", "utf8");
  for (const call of [/useState<IndicatorPipe>\(initial\?\.pipe \?\? NEW_PIPE\)/, /setPipe\(\(cur\) => withStepInd\(cur, k, ind\)\)/, /setPipe\(withAddedStep\)/, /setPipe\(\(cur\) => withMode\(cur, m\)\)/,
    /setPipe\(\(cur\) => withUse\(cur, u\)\)/, /set\(\{ rule: ruleDefaults\(/, /directionDefault\(e\.target\.value === "mom" \? "mom" : "line", pipe\)/, /onSaveLibrary\(libraryEntry\(nm, pipe, sign, Date\.now\(\)\)\)/]) assert.match(builderSrc, call);
  assert.doesNotMatch(builderSrc, /function ruleDefaults\(|const NEW_PIPE|interface SavedJudge/, "the builder no longer writes them itself");
  for (const call of [/setJudgeLib\(\(prev\) => withLibJudge\(prev, j\)\)/, /setJudgeLib\(\(prev\) => withoutLibJudge\(prev, name\)\)/, /const spec = pipeJudgeSpec\(pipe, sign, prev\);/,
    /addPipeSpec\(\{ \.\.\.st\.pipe, name: st\.label \}, st\.sign\)/, /addPipeSpec\(\{ \.\.\.lb\.pipe, name: lb\.name \}, lb\.sign\)/]) assert.match(pairRankSrc, call);

  // ── delete_list: by name, and it says what went ──
  const gone = (await run("delete_list", { name: "watchlist" })).data;
  assert.deepEqual(gone, { deleted: { id: watch.id, name: "Watchlist", names: 2, pairs: 1 } });
  assert.ok(!site.baskets.some((b) => b.id === watch.id) && site.baskets.length === 2);
  assert.match((await run("delete_list", { name: "Watchlist" })).error!, /no list named "Watchlist" \(there are: My Office, Scratch\)/);

  // ── mark_inbox and set_signal_read ──
  saCalls.length = 0;
  assert.deepEqual((await run("mark_inbox", { read_up_to: 9, star: 7 })).data, { starred: 7, read_up_to: 9 });
  assert.deepEqual([sent("inbox-actions.starInboxNotification")[0].args, sent("inbox-actions.markInboxRead")[0].args], [[7, true], ["all", 9]]);
  assert.deepEqual((await run("mark_inbox", { read_up_to: 0, unstar: 7 })).data, { unstarred: 7, read_up_to: "everything so far" });
  assert.deepEqual(sent("inbox-actions.starInboxNotification")[1].args, [7, false]);
  assert.match((await run("mark_inbox", { star: 404 })).error!, /starring 404: notification not found/);
  assert.match((await run("mark_inbox", {})).error!, /give read_up_to, star or unstar/);
  saCalls.length = 0;
  const sig = "daily|rsi(14)[-1] < 30";
  assert.deepEqual((await run("set_signal_read", { signal: sig, read: "down" })).data, { signal: sig, label: "1D RSI(14) under 30", was: "up", read: "down", changed: true });
  assert.deepEqual(sent("signal-actions.getSignalTable")[0].arg, { source: "live", windowDays: null, names: "all", timeframe: "all" });
  assert.deepEqual(sent("signal-actions.setSignalRead")[0].args, [sig, "down"]);
  assert.deepEqual((await run("set_signal_read", { signal: sig, read: "up" })).data, { signal: sig, label: "1D RSI(14) under 30", read: "up", changed: false }, "already read that way: nothing is saved");
  assert.deepEqual((await run("set_signal_read", { signal: sig, read: "default" })).data.note, "back to the site's own reading");
  assert.deepEqual([sent("signal-actions.setSignalRead").length, sent("signal-actions.setSignalRead")[1].args], [2, [sig, null]]);
  assert.match((await run("set_signal_read", { signal: "nope", read: "up" })).error!, /no signal with the id "nope"/);
  // ── Batch 5: the pages' own saves, each sending what its page sends ──
  const posted = (path: string) => site.runs.filter((r) => r.path === path).map((r) => r.body);
  const fresh = () => { site.runs.length = 0; saCalls.length = 0; };

  // set_tag: the column by name, the company's own key (a Global row id before its ticker), other spellings cleared.
  fresh();
  const tagsBefore = structuredClone(site.tags);
  site.universeExtra = [{ ticker: "054052", fdsTicker: "DDD", name: "Delta Trust" }];
  assert.match((await run("set_tag", { column: "Sleeve", value: "ai", tickers: ["AAA"] })).error!, /no tag column "Sleeve" \(there are: Theme, Notes\): pass create_column: true/);
  assert.equal(site.runs.length, 0, "nothing was written");
  site.tags.values.c_theme.DDD = "old spelling";
  const tagged = (await run("set_tag", { column: "theme", value: "  core \n book ", tickers: ["aaa", "ccc", "DDD", "bad key!"] })).data;
  assert.deepEqual(tagged, { column: "Theme", value: "core book", tagged: ["AAA", "CCC", "054052"], cleared_other_spellings: ["DDD"], not_a_key_the_site_takes: ["BAD KEY!"], names_with_this_tag_now: 4 });
  assert.deepEqual(site.runs.map((r) => [r.path, r.body]), [
    ["/api/ticker-labels/values", { column: "c_theme", key: "DDD", value: "" }],
    ["/api/ticker-labels/values/_bulk", { column: "c_theme", keys: ["AAA", "CCC", "054052"], value: "core book" }],
  ], "the clear first, then the page's bulk upsert under each company's key");
  assert.deepEqual(site.tags.values.c_theme, { AAA: "core book", BBB: "core", "054052": "core book", CCC: "core book" });
  fresh();
  assert.deepEqual((await run("set_tag", { column: "Theme", value: "core book", tickers: ["AAA"] })).data, { column: "Theme", value: "core book", tagged: [], unchanged: ["AAA"], names_with_this_tag_now: 4 });
  assert.equal(site.runs.length, 0, "already tagged so: nothing sent");
  assert.deepEqual((await run("set_tag", { column: "Theme", value: "", tickers: ["BBB", "HELD"] })).data, { column: "Theme", cleared: ["BBB"], unchanged: ["HELD"], names_with_this_tag_now: 3 });
  assert.deepEqual(posted("/api/ticker-labels/values"), [{ column: "c_theme", key: "BBB", value: "" }], "one key is the page's single upsert");
  fresh();
  const themed = (await run("set_tag", { column: "Sleeve", value: "ai", tickers: ["AAA"], create_column: true })).data;
  const madeCol = posted("/api/ticker-labels/columns")[0] as { id: string; name: string };
  assert.match(madeCol.id, /^c_[a-z0-9]{3,24}$/, "an id the route takes, made as the page makes it");
  assert.deepEqual([madeCol.name, themed], ["Sleeve", { column: "Sleeve", column_made: true, value: "ai", tagged: ["AAA"], names_with_this_tag_now: 1 }]);
  assert.match((await run("set_tag", { column: "Nope", value: "", tickers: ["AAA"], create_column: true })).error!, /nothing to clear/);
  assert.match((await run("set_tag", { column: "book", value: "long", tickers: ["AAA"], create_column: true })).error!, /the Book column is built from the Book itself/);

  // set_tag_column: the column menu's Rename and Delete, each by the column's id.
  fresh();
  site.tags.columns.push({ id: "sys-built", name: "Built", createdAt: 9 });
  assert.match((await run("set_tag_column", { column: "Theme" })).error!, /give `rename_to`, or `delete: true`/);
  assert.match((await run("set_tag_column", { column: "Theme", rename_to: "x", delete: true })).error!, /one of the two/);
  assert.match((await run("set_tag_column", { column: "Nope", delete: true })).error!, /no tag column "Nope" \(there are: Theme, Notes, Sleeve, Built\)/);
  assert.match((await run("set_tag_column", { column: "book", delete: true })).error!, /the Book column is built from the Book/);
  assert.match((await run("set_tag_column", { column: "Built", rename_to: "Mine" })).error!, /"Built" is built in/);
  assert.match((await run("set_tag_column", { column: "Theme", rename_to: "notes" })).error!, /another tag column is called "Notes"/);
  assert.match((await run("set_tag_column", { column: "Theme", rename_to: "  " })).error!, /the new name is empty/);
  assert.deepEqual((await run("set_tag_column", { column: "theme", rename_to: "Theme" })).data, { changed: false, column: "Theme" });
  assert.equal(site.runs.length, 0, "nothing refused or unchanged is sent");
  assert.deepEqual((await run("set_tag_column", { column: "theme", rename_to: " Core   theme " })).data, { renamed: true, was: "Theme", now: "Core theme", names: 3 });
  assert.deepEqual(site.runs, [{ path: "/api/ticker-labels/columns/c_theme", body: { name: "Core theme" } }], "the page's rename");
  fresh();
  assert.deepEqual((await run("set_tag_column", { column: "notes", delete: true })).data, { deleted: true, column: "Notes", names_that_lost_their_value: 1 });
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/ticker-labels/columns/c_gone/delete"], "the page's delete");
  assert.deepEqual(site.tags.columns.map((c) => c.name), ["Core theme", "Sleeve", "Built"]);
  site.tags = tagsBefore;
  site.universeExtra = [];

  // set_classification: the name's whole record, measured against the workbook as uploaded.
  fresh();
  assert.match((await run("set_classification", { ticker: "GLOB", sector: "Energy" })).error!, /GLOB isn't a workbook name/);
  assert.match((await run("set_classification", { ticker: "AAA" })).error!, /give the fields to change, or reset: true/);
  assert.match((await run("set_classification", { ticker: "AAA", sector: "x", reset: true })).error!, /one of the two/);
  const moved = (await run("set_classification", { ticker: "held", industry_group: "Diversified" })).data;
  assert.deepEqual(posted("/api/classification-overrides/HELD"), [{ overrides: { subindustry: "Office REITs", industryGroup: "Diversified" } }], "the change already there is sent back with the new one");
  assert.deepEqual([moved.changed, moved.was.subindustry, moved.was.industryGroup, moved.now.industryGroup, moved.your_changes], [true, "Office REITs", null, "Diversified", { subindustry: "Office REITs", industryGroup: "Diversified" }]);
  fresh();
  const back = (await run("set_classification", { ticker: "HELD", subindustry: "Retail REITs" })).data;
  assert.deepEqual(posted("/api/classification-overrides/HELD"), [{ overrides: { industryGroup: "Diversified" } }], "the workbook's own value is no longer a change");
  assert.equal(back.now.subindustry, "Retail REITs");
  fresh();
  assert.deepEqual((await run("set_classification", { ticker: "HELD", industry_group: "Diversified" })).data.changed, false);
  assert.equal(site.runs.length, 0, "the same again: nothing sent");
  assert.equal((await run("set_classification", { ticker: "HELD", reset: true })).data.note, "back to the workbook's own classification");
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/classification-overrides/HELD/delete"]);
  site.overrides = { overrides: { HELD: { subindustry: "Office REITs" } } };

  // add_chart_note: Charts' own body; the same note on the same day isn't added twice.
  fresh();
  const noted = (await run("add_chart_note", { ticker: "aaa", date: "2026-12-18", text: " raised guide " })).data;
  assert.deepEqual(posted("/api/annotations"), [{ ticker: "AAA", date: "2026-12-18", text: "raised guide", color: "#f59e0b" }]);
  assert.deepEqual([noted.saved, noted.id, noted.notes_on_this_chart], [true, 2, 2]);
  assert.match(noted.chart, /\?ticker=AAA#/, "with the chart to look at");
  fresh();
  assert.deepEqual((await run("add_chart_note", { ticker: "AAA", date: "2026-12-01", text: "guide cut" })).data, { saved: false, already_there: { id: 1, ticker: "AAA", date: "2026-12-01" }, notes_on_this_chart: 2 });
  assert.equal(site.runs.length, 0);
  assert.match((await run("add_chart_note", { ticker: "ZZZQ", date: "2026-12-01", text: "x" })).error!, /the site doesn't know ZZZQ/);
  assert.equal((await run("add_chart_note", { ticker: "AAA", date: "2026-12-02", text: "x", color: "#22C55E" })).error, null);
  assert.equal((posted("/api/annotations")[0] as { color: string }).color, "#22C55E");

  // edit_chart_note: the chart's notes listed, Charts' own update (the note whole) and delete; another chart's refused.
  fresh();
  const listed = (await run("edit_chart_note", { ticker: "aaa" })).data;
  assert.deepEqual(listed.notes.map((n: { id: number; date: string }) => [n.id, n.date]), [[1, "2026-12-01"], [3, "2026-12-02"], [2, "2026-12-18"]], "by day");
  assert.equal(site.runs.length, 0, "a list changes nothing");
  const moved2 = (await run("edit_chart_note", { ticker: "AAA", note: 2, date: "2026-12-19" })).data;
  assert.deepEqual(posted("/api/annotations/2/update"), [{ text: "raised guide", date: "2026-12-19", color: "#f59e0b" }], "the text, day and colour whole, as Charts sends them");
  assert.deepEqual([moved2.changed, moved2.was.date, moved2.now.date, moved2.now.text], [true, "2026-12-18", "2026-12-19", "raised guide"]);
  fresh();
  assert.deepEqual((await run("edit_chart_note", { ticker: "AAA", note: 2, date: "2026-12-19" })).data.changed, false);
  assert.equal(site.runs.length, 0, "the same again: nothing sent");
  assert.match((await run("edit_chart_note", { ticker: "AAA", note: 9, text: "x" })).error!, /AAA's chart has no note 9: its notes are 1, 2, 3/);
  site.notes.push({ id: 4, ticker: "BBB", date: "2026-12-03", text: "other", color: "#f59e0b" });
  assert.match((await run("edit_chart_note", { ticker: "AAA", note: 4, remove: true })).error!, /AAA's chart has no note 4/, "a note on another chart");
  assert.match((await run("edit_chart_note", { ticker: "AAA", note: 2 })).error!, /give what to change/);
  assert.match((await run("edit_chart_note", { ticker: "AAA", text: "x" })).error!, /say which note/);
  assert.match((await run("edit_chart_note", { ticker: "AAA", note: 2, remove: true, text: "x" })).error!, /one of the two/);
  assert.match((await run("edit_chart_note", { ticker: "AAA", note: 2, text: "   " })).error!, /needs some text/);
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  const noteGone = (await run("edit_chart_note", { ticker: "AAA", note: 3, remove: true })).data;
  assert.deepEqual([noteGone.removed, noteGone.was.text, noteGone.notes_on_this_chart], [true, "x", 2]);
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/annotations/3/delete"]);
  site.notes = site.notes.filter((n) => n.id !== 4);

  // save_chart: the name has prices, the engine computes each indicator on the bars it is drawn on, the state is
  // built by the worker's own run from the page's defaults, and Charts' own save takes it.
  fresh();
  seriesCalls.length = 0;
  site.tryPosts.length = 0;
  const wanted = ["sma(200)", "sma(50)", "rsi(14)", "sma(40)_weekly", "stoch(14, 3)"];
  const chart = (await run("save_chart", { name: " Trend ", ticker: "aaa", indicators: wanted, heikin_ashi: true })).data;
  assert.deepEqual(seriesCalls.map((c) => c.expression), ["sma(200)", "sma(50)", "rsi(14)", "sma(40)", "stoch(14, 3)"], "each call, without its bars' suffix");
  assert.ok(seriesCalls[3].n < seriesCalls[0].n, "the weekly one on weekly bars");
  const chartPost = site.tryPosts.at(-1) as { screenId: string; spec: Record<string, any> };
  assert.equal(chartPost.screenId, "research-chart-state");
  assert.deepEqual(chartPost.spec, { ...SAVED_CHART_DEFAULTS, ticker: "AAA", expressions: wanted, switches: { heikinAshi: true } }, "the page's defaults with what was asked");
  const [chartMade] = posted("/api/custom-charts") as { name: string; state: Record<string, any> }[];
  assert.equal(chartMade.name, "Trend");
  assert.deepEqual(Object.keys(chartMade.state).sort(), ["activeTicker", "chartConfig", "indicatorsMap", "layoutMode", "panes", "plottedSeries"], "the fields Charts saves for a chart");
  assert.deepEqual([chartMade.state.activeTicker, chartMade.state.panes, chartMade.state.chartConfig], ["AAA", [{ id: 1, label: "AAA \u2014 Price", ticker: "AAA" }], { chartType: "candlestick", showVolume: false, gridProminence: "normal" }]);
  assert.deepEqual(chartMade.state.plottedSeries.map((x: Record<string, any>) => [x.id, x.metric, x.paneIndex, x.data]), [["AAA:close:1", "close", 1, []]], "no data: Charts fetches it when the chart is opened");
  assert.deepEqual(chartMade.state.indicatorsMap[1], {
    heikinAshi: true, sma: [200, 50, 40], maLines: { sma: [{ p: 200 }, { p: 50 }, { p: 40, f: "weekly" }] },
    instances: { rsi: [{ iid: "i1", params: { period: 14 } }], alertexpr: [{ iid: "i1", params: {}, text: { expr: "stoch(14, 3)" } }] },
    rsi: 14, registry: { alertexpr: { enabled: true, params: {}, text: { expr: "stoch(14, 3)" } } },
  }, "each indicator as Charts keeps one added by hand");
  assert.deepEqual(chart, {
    saved: true, id: 8, name: "Trend", ticker: "AAA", timeframe: "daily", panes: ["price"], on_the_price: ["Heikin-Ashi", "SMA 200", "SMA 50", "rsi 14", "SMA 40W", "Alert stoch(14, 3)"],
    engine_lines: ["stoch(14, 3)"], open_it: "Charts, the My Charts menu: it is listed under AAA", saved_charts: 2,
  });

  // A chart of that name is kept; replace overwrites it through Charts' own update, the name as it was.
  fresh();
  const again = (await run("save_chart", { name: "trend", ticker: "BBB" })).data;
  assert.deepEqual([again.saved, again.already_there.id, again.already_there.ticker], [false, 8, "AAA"]);
  assert.equal(site.runs.length, 0, "nothing saved");
  const over = (await run("save_chart", { name: "trend", ticker: "AAA", timeframe: "weekly", chart_type: "line", panes: ["P/FFO FY2", "close"], volume: true, log_scale: true, vwap: true, heikin_ashi: { smooth: "EMA", period: 5 }, replace: true })).data;
  const [update] = posted("/api/custom-charts/8/update") as { name?: string; state: Record<string, any> }[];
  assert.deepEqual([Object.keys(update), update.state.chartConfig, update.state.panes.map((x: { id: number; label: string; log?: boolean }) => [x.id, x.label, !!x.log])],
    [["state"], { chartType: "line", showVolume: true, gridProminence: "normal", frequency: "weekly" }, [[1, "AAA \u2014 Price", true], [2, "AAA \u2014 P/FFO FY2", false]]]);
  assert.deepEqual(update.state.indicatorsMap, { 1: { heikinAshi: { type: "EMA", period: 5 }, vwap: true } });
  assert.deepEqual([over.replaced, over.name, over.panes, over.on_the_price, over.saved_charts], [true, "Trend", ["price", "P/FFO FY2"], ["Heikin-Ashi EMA 5", "VWAP"], 2]);

  // What can't be drawn is refused before anything is saved.
  fresh();
  for (const [args, why] of [
    [{ ticker: "AAA", indicators: ["nope(3)"] }, /the engine can't compute "nope\(3\)" on AAA: unknown function nope/],
    [{ ticker: "AAA", indicators: ["close > sma(200)"] }, /is a test, not an indicator/],
    [{ ticker: "AAA", timeframe: "weekly", indicators: ["sma(40)_weekly"] }, /weekly bars aren't coarser than the chart's weekly bars/],
    [{ ticker: "AAA", indicators: ["sma(40)_daily"] }, /weekly or monthly bars/],
    [{ ticker: "AAA", indicators: ["valuation(key='p_ffo_fy1')"] }, /a valuation is a pane, not a line on the price.*p_ffo_fy1/],
    [{ ticker: "NOPE" }, /the site has no daily prices for NOPE/],
    [{ ticker: "AAA/BBB" }, /a pair isn't saved as a chart yet/],
    [{ ticker: "OFF", panes: ["P/FFO FY2"] }, /OFF isn't a workbook name/],
    [{ ticker: "AAA", panes: ["P/Nothing"] }, /AAA has no series called "P\/Nothing"/],
  ] as [Record<string, unknown>, RegExp][]) assert.match((await run("save_chart", { name: "New one", ...args })).error!, why);
  assert.equal(site.runs.length, 0, "none of them saved anything");
  assert.equal(site.charts.length, 2);

  // list_charts: each chart as its state reads, a hand-made one too (an RSI set the old way, a switch).
  const listedCharts = (await run("list_charts", {})).data;
  assert.deepEqual([listedCharts.saved_charts, listedCharts.where], [2, "Charts, the My Charts menu"]);
  assert.deepEqual(listedCharts.charts[0], {
    id: 8, name: "Trend", ticker: "AAA", timeframe: "weekly", panes: [{ plots: ["price"], indicators: ["Heikin-Ashi EMA 5", "VWAP"] }, { plots: ["P/FFO FY2"] }], data_source: "factset", updated: "t",
  });
  assert.deepEqual(listedCharts.charts[1], {
    id: 7, name: "Office watch", ticker: "BBB", timeframe: "weekly", panes: [{ plots: ["price"], indicators: ["EMA 21", "rsi", "Fibonacci"] }], data_source: "factset", updated: "2026-12-02T00:00:00.000Z",
  });
  assert.deepEqual((await run("list_charts", { ticker: "bbb" })).data.charts.map((c: { id: number }) => c.id), [7]);
  assert.deepEqual((await run("list_charts", { search: "TREND" })).data.matching, 1);

  // delete_chart: one chart, by id or exact name, through Charts' own delete.
  fresh();
  assert.match((await run("delete_chart", { chart: "Nothing like it" })).error!, /no saved chart is called "Nothing like it"/);
  site.charts.push({ ...site.charts[1], id: 9 });
  assert.match((await run("delete_chart", { chart: "office WATCH" })).error!, /2 saved charts are called "Office watch" \(ids 7, 9\): give the id/);
  assert.equal(site.runs.length, 0);
  const chartGone = (await run("delete_chart", { chart: 9 })).data;
  assert.deepEqual([posted("/api/custom-charts/9/delete").length, chartGone.deleted, chartGone.chart.name, chartGone.saved_charts], [1, true, "Office watch", 2]);
  assert.deepEqual((await run("delete_chart", { chart: "trend" })).data.chart.id, 8);
  assert.deepEqual(site.charts.map((c) => c.id), [7], "the hand-made chart is still there");

  // exclude_names: the page's routes, only for what changes; never the clear-everything route.
  fresh();
  assert.match((await run("exclude_names", { hide: ["GLOB"] })).error!, /not a workbook name: GLOB/);
  assert.match((await run("exclude_names", { hide: ["AAA"], restore: ["aaa"] })).error!, /asked to hide and to restore AAA/);
  assert.match((await run("exclude_names", {})).error!, /give names to hide, to restore, or both/);
  assert.deepEqual((await run("exclude_names", { hide: ["aaa", "CCC"], restore: ["BBB"] })).data, { universe: "workbook", hidden: ["AAA"], restored: [], unchanged: ["CCC: already hidden", "BBB: wasn't hidden"], hidden_now: 2 });
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/excluded-tickers/workbook/AAA"], "one name is its own route");
  fresh();
  assert.deepEqual((await run("exclude_names", { hide: ["BBB", "HELD"], restore: ["CCC"] })).data, { universe: "workbook", hidden: ["BBB", "HELD"], restored: ["CCC"], hidden_now: 3 });
  assert.deepEqual(site.runs.map((r) => [r.path, r.body]), [["/api/excluded-tickers/workbook/_bulk", { tickers: ["BBB", "HELD"] }], ["/api/excluded-tickers/workbook/CCC/delete", {}]]);
  assert.deepEqual((await run("exclude_names", { universe: "global", hide: ["054052", "GLOB"] })).data.hidden, ["054052", "GLOB"], "a Global name is its row id");
  site.excluded = { workbook: ["CCC"], global: [] };

  // book_snapshot: the Book page's own snapshot, into the snapshots' own store.
  fresh();
  const SNAPS = "reit-viz:book:snapshots";
  const theBook = site.prefs.get("reit-viz:book") as Record<string, any>;
  assert.match((await run("book_snapshot", { date: "2026-12-25" })).error!, /2026-12-25 is after today \(2026-12-24\)/);
  const snapped = (await run("book_snapshot", { note: " pre-earnings " })).data;
  const snaps = site.prefs.get(SNAPS) as Record<string, any>[];
  assert.match(snaps[0].id, /^s_[a-z0-9]+$/);
  assert.deepEqual({ ...snaps[0], id: 0, savedAt: 0 }, { id: 0, date: "2026-12-24", savedAt: 0, note: "pre-earnings", longs: theBook.longs, shorts: theBook.shorts, window: theBook.window, freq: theBook.freq, topK: theBook.topK }, "what lib/bookStore saveBookSnapshot builds");
  assert.deepEqual(snapped, { saved: true, id: snaps[0].id, date: "2026-12-24", longs: theBook.longs.length, shorts: theBook.shorts.length, note: "pre-earnings", snapshots_now: 1 });
  const beside = (await run("book_snapshot", {})).data;
  assert.deepEqual([beside.kept_beside.id, beside.snapshots_now], [snaps[0].id, 2], "the page's Keep both");
  const first = (site.prefs.get(SNAPS) as Record<string, any>[])[0];
  const swapped = (await run("book_snapshot", { replace: true, date: "2026-12-24" })).data;
  const after = site.prefs.get(SNAPS) as Record<string, any>[];
  assert.deepEqual([swapped.replaced.id, after.length, after.some((s) => s.id === first.id), after.some((s) => s.id === snaps[0].id)], [first.id, 2, false, true], "the page's Replace: the one snapshot it names, not the day's others");
  assert.equal(JSON.stringify(site.prefs.get("reit-viz:book")), JSON.stringify(theBook), "the Book itself is untouched");
  const stash = site.prefs.get("reit-viz:book");
  site.prefs.set("reit-viz:book", { v: 1, longs: [], shorts: [] });
  assert.match((await run("book_snapshot", {})).error!, /the Book is empty/);
  site.prefs.set("reit-viz:book", stash);
  site.prefs.delete(SNAPS);

  // book's snapshot and day views, restore_book and delete_saved's book_snapshot: the Book page's own.
  fresh();
  const bookStash = site.prefs.get("reit-viz:book");
  const liveBook = { v: 1, longs: [{ t: "AAA", w: 5, note: "core", at: "2026-11-02" }], shorts: [{ t: "BBB", w: null, note: "", at: "2026-12-01" }], window: 120, freq: "daily", topK: 3, hideBook: false, scope: null,
    log: [{ d: "2026-12-10", ts: 5, op: "set", t: "CCC", side: "long", w: 2, note: "", at: "2026-12-10" }, { d: "2026-12-20", ts: 6, op: "remove", t: "CCC" }] };
  site.prefs.set("reit-viz:book", liveBook);
  const oldSnap = { id: "s_old", date: "2026-12-05", savedAt: 1, note: "early", longs: [{ t: "AAA", w: 4, note: "", at: "2026-11-02" }, { t: "DDD", w: 1, note: "x", at: "2026-11-30" }], shorts: [], window: 252, freq: "daily", topK: 5 };
  site.prefs.set(SNAPS, [oldSnap]);
  const pick = (r: Record<string, any>) => [r.long.map((p: { ticker: string }) => p.ticker), r.short.map((p: { ticker: string }) => p.ticker)];
  const atSnap = (await call("book", { snapshot: "s_old" })).data;
  assert.deepEqual([atSnap.viewing, atSnap.as_of, atSnap.note, pick(atSnap), atSnap.snapshots], ["snapshot", "2026-12-05", "early", [["AAA", "DDD"], []], [{ id: "s_old", date: "2026-12-05", note: "early", longs: 2, shorts: 0 }]]);
  const onDay = (await call("book", { as_of: "2026-12-15" })).data;
  assert.deepEqual([onDay.viewing, onDay.as_of, onDay.from, pick(onDay)], ["day", "2026-12-15", { snapshot: { id: "s_old", date: "2026-12-05" }, changes_replayed: 1, records_from: "2026-12-05" }, [["AAA", "DDD", "CCC"], []]],
    "the newest snapshot on or before the day, and the log's changes after it replayed, as the page's date view reads them");
  assert.deepEqual(pick((await call("book", {})).data), [["AAA"], ["BBB"]], "the live Book as before");
  assert.match((await call("book", { as_of: "2026-12-25" })).error!, /2026-12-25 is after today \(2026-12-24\)/);
  assert.match((await call("book", { snapshot: "nope" })).error!, /no snapshot "nope": the saved ones are 2026-12-05 "early" \(s_old\)/);

  assert.match((await run("restore_book", {})).error!, /give a snapshot/);
  assert.match((await run("restore_book", { as_of: "2026-01-01" })).error!, /the book as of 2026-01-01 holds nothing: the page doesn't restore an empty book/);
  assert.deepEqual(site.prefs.get(SNAPS), [oldSnap], "nothing refused is written");
  const restored = (await run("restore_book", { snapshot: "s_old" })).data;
  const savedFirst = (site.prefs.get(SNAPS) as Record<string, any>[]).find((x) => x.id !== "s_old")!;
  assert.deepEqual({ ...savedFirst, id: 0, savedAt: 0 }, { id: 0, date: "2026-12-24", savedAt: 0, note: "Before restoring 2026-12-05", longs: liveBook.longs, shorts: liveBook.shorts, window: 120, freq: "daily", topK: 3 },
    "the Book as it stood, saved first as the page's Restore saves it");
  assert.deepEqual(restored, { restored: "the 2026-12-05 snapshot", longs: 2, shorts: 0, added: ["DDD (long)"], removed: ["BBB (short)"], flipped: [], saved_first: { id: savedFirst.id, date: "2026-12-24", note: "Before restoring 2026-12-05" }, undo: "restore_book with that snapshot puts back the Book as it was" });
  const nowBook = site.prefs.get("reit-viz:book") as Record<string, any>;
  assert.deepEqual([nowBook.longs, nowBook.shorts, nowBook.window, nowBook.topK, nowBook.hideBook], [oldSnap.longs, [], 120, 3, false], "the snapshot's positions; the page's own settings stay");
  assert.deepEqual(nowBook.log.slice(2).map((e: Record<string, any>) => [e.d, e.op, e.t]), [["2026-12-24", "set", "AAA"], ["2026-12-24", "set", "DDD"], ["2026-12-24", "remove", "BBB"]], "the change log records what moved, as setBook does");
  await run("restore_book", { snapshot: savedFirst.id });
  const undone = site.prefs.get("reit-viz:book") as Record<string, any>;
  assert.deepEqual([undone.longs, undone.shorts], [liveBook.longs, liveBook.shorts], "restoring the saved-first snapshot puts the Book back");

  const bookSnaps = (await run("delete_saved", { kind: "book_snapshot" })).data.saved;
  assert.deepEqual(bookSnaps.map((x: Record<string, any>) => [x.date, x.note]), [["2026-12-24", "Before restoring 2026-12-24"], ["2026-12-24", "Before restoring 2026-12-05"], ["2026-12-05", "early"]], "the page's order: newest day first, then the newest saved");
  assert.match((await run("delete_saved", { kind: "book_snapshot", which: "2026-12-24" })).error!, /2 are labelled "2026-12-24": give its id/);
  const sGoneBook = (await run("delete_saved", { kind: "book_snapshot", which: "s_old" })).data;
  assert.deepEqual([sGoneBook.was, sGoneBook.left], [{ id: "s_old", date: "2026-12-05", note: "early", longs: 2, shorts: 0 }, 2]);
  assert.ok(!(site.prefs.get(SNAPS) as Record<string, any>[]).some((x) => x.id === "s_old"), "the page's delete: the list without it");
  site.prefs.set("reit-viz:book", bookStash);
  site.prefs.delete(SNAPS);

  // set_my_ranking: Weekly Ranks' own order, as the page loads, follows the group, puts an order in and saves it.
  fresh();
  const RANKS = "reit-viz:weekly-ranks:rankings";
  const ranksStash = site.prefs.get(RANKS);
  const oldMine = { label: "My Office", order: ["BBB", "AAA", "ZZZ"], pins: [["ZZZ", "AAA"], ["BBB", "AAA"]], ties: [], pinMeta: { "ZZZ>AAA": { at: "2026-12-01T00:00:00.000Z", note: "old" }, "BBB>AAA": { at: "2026-12-02T00:00:00.000Z" } }, tieMeta: {},
    log: [], snapshots: [], compareId: "", history: [{ date: "2026-12-20", order: ["BBB", "AAA", "ZZZ"] }], updatedAt: "2026-12-20T00:00:00.000Z" };
  const oldGone = { label: "Old list", order: ["AAA", "DDD"], pins: [], ties: [], pinMeta: {}, tieMeta: {}, log: [], snapshots: [], compareId: "", history: [] };
  site.prefs.set(RANKS, { v: 2, activeKey: "basket:b2", rankings: { "basket:b1": oldMine, "basket:gone1": oldGone }, migrated: { bloomberg: "2026-11-01T00:00:00.000Z" } });
  assert.match((await run("set_my_ranking", { ranking: "My Office", order: ["CCC"] })).error!, /not in My Office: CCC\. Add them to it first \(edit_list\)/);
  assert.match((await run("set_my_ranking", { ranking: "My Office", order: ["AAA", "aaa"] })).error!, /named more than once: AAA/);
  assert.match((await run("set_my_ranking", { ranking: "Nope", order: ["AAA"] })).error!, /no list or ranking "Nope"/);
  assert.match((await run("set_my_ranking", { ranking: "Auto Sub: Office", order: ["AAA"] })).error!, /the auto basket "Auto Sub: Office" has no ranking yet: rank it once on Weekly Ranks/);
  assert.equal(JSON.stringify((site.prefs.get(RANKS) as Record<string, any>).rankings["basket:b1"]), JSON.stringify(oldMine), "nothing refused is written");
  const myRanked = (await run("set_my_ranking", { ranking: "My Office", order: ["aaa"] })).data;
  assert.deepEqual(myRanked, { ranking: "My Office", key: "basket:b1", changed: true, names: 2, followed_group: { joined: 0, left: 1, pins_dropped: 1, ties_dropped: 0 },
    conflicts: ["BBB above AAA, but placed below"], top: [{ place: 1, ticker: "AAA", was: 2 }, { place: 2, ticker: "BBB", was: 1 }] }, "the pin the new order breaks, as the page marks it");
  const rb = site.prefs.get(RANKS) as Record<string, any>;
  const mine = rb.rankings["basket:b1"];
  assert.deepEqual([mine.order, mine.pins, Object.keys(mine.pinMeta), mine.history.map((p: { date: string }) => p.date)], [["AAA", "BBB"], [["BBB", "AAA"]], ["BBB>AAA"], ["2026-12-20", "2026-12-24"]],
    "the group followed (ZZZ and its pin gone), the order put in, today's order in the history");
  assert.deepEqual(mine.log.map((e: Record<string, any>) => [e.kind, e.a, e.b, e.op, e.src, e.note]), [["pin", "ZZZ", "AAA", "remove", "book", "old"]], "the dropped pin logged as the page logs it");
  assert.ok(mine.updatedAt > oldMine.updatedAt);
  assert.deepEqual([rb.activeKey, rb.migrated, rb.rankings["basket:gone1"]], ["basket:b2", { bloomberg: "2026-11-01T00:00:00.000Z" }, oldGone], "the rest of the store as it was");
  const myAgain = (await run("set_my_ranking", { ranking: "b1", order: ["AAA"] })).data;
  assert.deepEqual([myAgain.changed, JSON.stringify((site.prefs.get(RANKS) as Record<string, any>).rankings["basket:b1"])], [false, JSON.stringify(mine)], "the same order again: nothing to save, as on the page");
  const bookNow = site.prefs.get("reit-viz:book");
  site.prefs.set("reit-viz:book", { v: 1, longs: [{ t: "AAA", w: 5, note: "", at: "2026-11-02" }], shorts: [{ t: "BBB", w: null, note: "", at: "2026-12-01" }] });
  const shorts = (await run("set_my_ranking", { ranking: "book:short", order: ["BBB"] })).data;
  site.prefs.set("reit-viz:book", bookNow);
  assert.deepEqual([shorts.ranking, shorts.note, shorts.names], ["Long/Short Book · Shorts", "a new ranking of this group", 1]);
  const bs = (site.prefs.get(RANKS) as Record<string, any>).rankings["book:short"];
  assert.deepEqual([bs.label, bs.order, bs.pins, bs.history], ["Long/Short Book · Shorts", ["BBB"], [], [{ date: "2026-12-24", order: ["BBB"] }]]);
  const myGone = (await run("set_my_ranking", { ranking: "Old list", order: ["DDD"] })).data;
  assert.deepEqual([myGone.key, myGone.ranking, (site.prefs.get(RANKS) as Record<string, any>).rankings["basket:gone1"].order], ["basket:gone1", "Old list", ["DDD", "AAA"]], "a ranking whose list went: its own names");
  (site.prefs.get(RANKS) as Record<string, any>).rankings["basket:auto:sub:office"] = { ...oldGone, label: "Subindustry: Office", order: ["CCC", "BBB"] };
  const autoR = (await run("set_my_ranking", { ranking: "auto:sub:office", order: ["AAA"] })).data;
  assert.deepEqual([autoR.ranking, (site.prefs.get(RANKS) as Record<string, any>).rankings["basket:auto:sub:office"].order], ["Subindustry: Office", ["AAA", "CCC", "BBB"]], "an auto basket myRanked before keeps the label the page gave it");

  // set_rank_calls: the page's pins and ties on the same ranking (AAA, BBB; the pin BBB above AAA standing).
  const rankOf = () => (site.prefs.get(RANKS) as Record<string, any>).rankings["basket:b1"];
  assert.match((await run("set_rank_calls", { ranking: "My Office" })).error!, /give a call: pin, tie, unpin or untie/);
  assert.match((await run("set_rank_calls", { ranking: "My Office", pin: [{ above: "AAA", below: "aaa" }] })).error!, /AAA can't be pinned above or tied with itself/);
  assert.match((await run("set_rank_calls", { ranking: "My Office", tie: [{ a: "AAA", b: "CCC" }] })).error!, /not in My Office: CCC\. Add them to it first/);
  const callsBefore = JSON.stringify(rankOf());
  const calls1 = (await run("set_rank_calls", { ranking: "My Office", unpin: [{ above: "BBB", below: "AAA" }, { above: "AAA", below: "BBB" }], pin: [{ above: "aaa", below: "bbb", note: " first " }], tie: [{ a: "AAA", b: "BBB" }] })).data;
  assert.deepEqual(calls1, { ranking: "My Office", key: "basket:b1", changed: true, added: ["AAA above BBB", "AAA = BBB"], removed: ["BBB above AAA"], not_there: ["AAA above BBB"], now: { pins: 1, ties: 1 }, contradictions: [["AAA", "BBB"]] }, "a pin between two names tied: the page marks it a contradiction");
  const r1 = rankOf();
  assert.deepEqual([r1.order, r1.pins, r1.ties, Object.keys(r1.pinMeta), r1.pinMeta["AAA>BBB"].note, Object.keys(r1.tieMeta)], [["AAA", "BBB"], [["AAA", "BBB"]], [["AAA", "BBB"]], ["AAA>BBB"], "first", ["AAA≈BBB"]], "the order stays; the calls as the page makes them");
  assert.deepEqual(r1.log.slice(1).map((e: Record<string, any>) => [e.kind, e.a, e.b, e.op, e.src, e.note ?? null]), [["pin", "BBB", "AAA", "remove", "row", null], ["pin", "AAA", "BBB", "add", "row", "first"], ["tie", "AAA", "BBB", "add", "row", null]], "each logged, the note on the pin's add");
  assert.notEqual(JSON.stringify(r1), callsBefore);
  const calls2 = (await run("set_rank_calls", { ranking: "My Office", pin: [{ above: "AAA", below: "BBB" }] })).data;
  assert.deepEqual([calls2.changed, calls2.already_there], [false, ["AAA above BBB"]], "a call that stands, with no note: nothing to save");
  const calls3 = (await run("set_rank_calls", { ranking: "My Office", tie: [{ a: "BBB", b: "AAA", note: "same" }] })).data;
  assert.deepEqual([calls3.changed, calls3.noted], [true, ["BBB = AAA"]]);
  assert.deepEqual([rankOf().tieMeta["AAA≈BBB"].note, rankOf().log[rankOf().log.length - 1].note], ["same", "same"], "a tie's note either way round, on the call and its logged add");
  const calls4 = (await run("set_rank_calls", { ranking: "My Office", untie: [{ a: "BBB", b: "AAA" }] })).data;
  assert.deepEqual([calls4.removed, calls4.now, rankOf().log[rankOf().log.length - 1]].map((x) => JSON.parse(JSON.stringify(x))), [["BBB = AAA"], { pins: 1, ties: 0 }, { at: rankOf().log[rankOf().log.length - 1].at, kind: "tie", a: "AAA", b: "BBB", op: "remove", src: "row", note: "same" }], "the removal logged with the call's note");
  assert.equal("contradictions" in calls4 || "conflicts" in calls4, false, "nothing marked: the order keeps the one pin");
  const calls5 = (await run("set_rank_calls", { ranking: "My Office", pin: [{ above: "BBB", below: "AAA" }] })).data;
  assert.deepEqual([calls5.contradictions, calls5.conflicts], [[["AAA", "BBB"]], ["BBB above AAA, but placed below"]], "pins both ways: a circle, and one the order breaks");
  const calls6 = (await run("set_rank_calls", { ranking: "My Office", unpin: [{ above: "AAA", below: "BBB" }] })).data;
  assert.deepEqual(["contradictions" in calls6, calls6.conflicts, rankOf().order], [false, ["BBB above AAA, but placed below"], ["AAA", "BBB"]], "a call moves no row: set_my_ranking does");
  if (ranksStash === undefined) site.prefs.delete(RANKS); else site.prefs.set(RANKS, ranksStash);

  // save_scan_setup: the Scanner page's own template, its tests read by the engine first.
  fresh();
  assert.match((await run("save_scan_setup", { name: "Broken", conditions: ["boom(1) > 0"] })).error!, /unknown indicator boom/);
  assert.equal(sent("scanner-template-actions.saveScannerTemplate").length, 0, "a test the engine can't read saves nothing");
  assert.deepEqual((await run("save_scan_setup", { name: "washout", conditions: ["rsi(14) < 25"] })).data.already_there, { name: "Washout", saved_at: "2026-12-01T00:00:00.000Z" });
  assert.equal(sent("scanner-template-actions.saveScannerTemplate").length, 0);
  const tmpl = (await run("save_scan_setup", { name: " Oversold in an uptrend ", conditions: [" rsi(14) < 30", "close > sma(200)"], timeframe: "weekly", lookback_bars: 3 })).data;
  const tSent = sent("scanner-template-actions.saveScannerTemplate")[0].arg as Record<string, any>;
  assert.match(tSent.savedAt, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...tSent, savedAt: "" }, { kind: "template", name: "Oversold in an uptrend", conditions: ["rsi(14) < 30", "close > sma(200)"], combinationLogic: "AND", enableMixedTimeframe: false, timeframeGroups: [], interGroupLogic: "AND", timeframe: "1wk", lookbackDays: 3, savedAt: "" }, "app/scanner/page.tsx handleSaveTemplate");
  assert.deepEqual(sent("alert-scan-actions.scanTickers").at(-1)!.arg.timeframe, "1wk", "read on the template's own bars");
  assert.deepEqual(tmpl, { saved: true, name: "Oversold in an uptrend", tests: 2, logic: "AND", timeframe: "weekly", templates_now: 2 });
  assert.deepEqual((await run("save_scan_setup", { name: "WASHOUT", conditions: ["rsi(14) < 25"], logic: "OR", replace: true })).data, { saved: true, name: "Washout", replaced: true, tests: 1, logic: "OR", timeframe: "daily", templates_now: 2 });
  assert.deepEqual(site.scanTemplates.map((t) => [t.name, t.conditions.length]), [["Oversold in an uptrend", 2], ["Washout", 1]]);

  // save_ranking_template: the Ranking page's own body.
  fresh();
  assert.match((await run("save_ranking_template", { label: "X", metrics: ["P/FFO FY2", "Made Up"] })).error!, /not a metric the workbook stores: Made Up/);
  assert.match((await run("save_ranking_template", { label: "X", metrics: ["P/FFO FY2"], lower_is_better: ["Dividend Yield"] })).error!, /a metric the template doesn't rank on: Dividend Yield/);
  assert.deepEqual((await run("save_ranking_template", { label: "cheap and growing", metrics: ["P/FFO FY2"] })).data.already_there, { id: 1, label: "Cheap and growing" });
  assert.equal(site.runs.length, 0);
  const ranked = (await run("save_ranking_template", { label: "Cheap yield", metrics: ["P/FFO FY2", "Dividend Yield"], lower_is_better: ["P/FFO FY2"], weights: { "Dividend Yield": 2 }, revisions_metric: "P/FFO FY2" })).data;
  assert.deepEqual(posted("/api/ranking-templates"), [{ label: "Cheap yield", metrics: ["P/FFO FY2", "Dividend Yield"], showRevisions: true, revMetric: "P/FFO FY2", metricWeights: { "Dividend Yield": 2 }, metricDirections: { "P/FFO FY2": -1 } }], "pages/Ranking.tsx handleSaveTemplate: only the −1s and the weights that aren't 1");
  assert.deepEqual(ranked, { saved: true, id: 2, label: "Cheap yield", metrics: ["P/FFO FY2", "Dividend Yield"], lower_is_better: ["P/FFO FY2"], weights: { "Dividend Yield": 2 }, revisions_metric: "P/FFO FY2", templates_now: 2 });
  fresh();
  await run("save_ranking_template", { label: "Plain", metrics: ["P/FFO FY2"], weights: { "P/FFO FY2": 1 } });
  assert.deepEqual(posted("/api/ranking-templates"), [{ label: "Plain", metrics: ["P/FFO FY2"], showRevisions: false }], "all defaults: neither map is sent");

  // save_screener_preset: the Stock Screener's own "Save preset" body (lib/stockScreenerDefaults screenerPresetBody),
  // its conditions built as the page's editor row builds them (research_screen's Stock Screener's).
  fresh();
  const oneCond = [{ metric: "close", is: ">", value: 1 }];
  assert.match((await run("save_screener_preset", { label: "X" })).error!, /give conditions, or a template, one of the two/);
  assert.match((await run("save_screener_preset", { label: "X", template: SCREENER_TEMPLATES[0].name, conditions: oneCond })).error!, /give conditions, or a template, one of the two/);
  assert.match((await run("save_screener_preset", { label: "  ", conditions: oneCond })).error!, /the preset needs a label/);
  assert.match((await run("save_screener_preset", { label: "X", conditions: [{ metric: "Made Up", is: ">", value: 1 }] })).error!, /no workbook name carries "Made Up"/);
  assert.match((await run("save_screener_preset", { label: "X", conditions: [{ metric: "close", is: ">" }] })).error!, /conditions\[0\]: give one right side/);
  assert.deepEqual((await run("save_screener_preset", { label: "cheap OFFICES", conditions: oneCond })).data.already_there, { id: 1, label: "Cheap offices", conditions: 1 });
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  const preset = (await run("save_screener_preset", {
    label: " Cheap and above its average ",
    conditions: [{ metric: "P/FFO FY2", is: "<", percentile: 20, percentile_days: 504 }, { metric: "close", indicator: "SMA", indicator_period: 50, is: ">", versus_metric: "close", bars: "weekly", any_within_days: 21 }],
  })).data;
  const presetWant = screenerPresetBody("Cheap and above its average", [
    stockScreenCondition("a", { metric: "P/FFO FY2", operator: "<", percentile: 20, percentileDays: 504, freq: "daily" }),
    stockScreenCondition("b", { metric: "close", indicator: stockScreenIndicator("SMA", 50), operator: ">", versusMetric: "close", freq: "weekly", anyWithinDays: 21 }),
  ]);
  assert.deepEqual(posted("/api/screener-presets"), [presetWant], "pages/Screener.tsx handleSavePreset's body");
  assert.ok(presetWant!.conditions.every((c) => !("id" in c)) && presetWant!.conditions[1].freq === "weekly" && presetWant!.conditions[0].rightType === "percentile", "the page's own conditions, without their ids");
  assert.deepEqual({ ...preset, reads: typeof preset.reads }, { saved: true, id: 2, label: "Cheap and above its average", reads: "string", conditions: 2, frequency: "daily", presets_now: 2 });
  fresh();
  const tplPreset = (await run("save_screener_preset", { label: "Template", template: SCREENER_TEMPLATES[0].name })).data;
  assert.deepEqual(posted("/api/screener-presets"), [screenerPresetBody("Template", stockScreenTemplateConditions(SCREENER_TEMPLATES[0], (i) => `t${i}`))], "a ready-made screen as the page's Templates menu loads it");
  assert.deepEqual([tplPreset.template, tplPreset.conditions], [SCREENER_TEMPLATES[0].name, SCREENER_TEMPLATES[0].conditions.length]);
  fresh();
  await run("save_screener_preset", { label: "Monthly", conditions: oneCond, frequency: "monthly" });
  assert.equal(posted("/api/screener-presets")[0].conditions[0].freq, "monthly", "on the asked bars");
  // The page's save calls the same function and posts its answer; its delete is the POST route.
  const screenerSrc = fs.readFileSync("client/src/pages/Screener.tsx", "utf8").replace(/\r\n/g, "\n");
  assert.match(screenerSrc, /function handleSavePreset\(\) \{\n(?:\s*\/\/.*\n)*\s*const body = screenerPresetBody\(saveName, conditions\);\n\s*if \(!body\) return;\n\s*savePresetMut\.mutate\(body\);\n\s*\}/);
  assert.match(screenerSrc, /apiRequest\("POST", "\/api\/screener-presets", payload\)/);
  assert.match(screenerSrc, /apiRequest\("POST", `\/api\/screener-presets\/\$\{id\}\/delete`\)/);
  // delete_saved's screener_preset: the page's delete, one preset by its id.
  fresh();
  assert.deepEqual((await run("delete_saved", { kind: "screener_preset" })).data.saved.map((x: { id: number; label: string; conditions: number }) => [x.id, x.label, x.conditions]),
    [[2, "Cheap and above its average", 2], [1, "Cheap offices", 1], [4, "Monthly", 1], [3, "Template", SCREENER_TEMPLATES[0].conditions.length]]);
  const presetGone = (await run("delete_saved", { kind: "screener_preset", which: "cheap offices" })).data;
  assert.deepEqual([presetGone.deleted, presetGone.was.id, presetGone.left], [true, 1, 3]);
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/screener-presets/1/delete"], "the Stock Screener's own delete");

  // delete_saved: the kind's saved ones listed, one deleted by its page's own delete, by id or exact label.
  fresh();
  const tlist = (await run("delete_saved", { kind: "ranking_template" })).data;
  assert.deepEqual(tlist.saved.map((x: { id: number; label: string }) => [x.id, x.label]), [[1, "Cheap and growing"], [2, "Cheap yield"], [3, "Plain"]]);
  assert.equal(site.runs.length, 0, "a list changes nothing");
  assert.match((await run("delete_saved", { kind: "ranking_template", which: "nope" })).error!, /no ranking template "nope": the saved ones are Cheap and growing \(1\), Cheap yield \(2\), Plain \(3\)/);
  assert.match((await run("delete_saved", { kind: "ranking_template", which: 9 })).error!, /no ranking template with id 9/);
  assert.match((await run("delete_saved", { kind: "chart" })).error!, /kind/);
  site.templates.push({ id: 4, label: "plain" });
  assert.match((await run("delete_saved", { kind: "ranking_template", which: "PLAIN" })).error!, /2 are labelled "PLAIN": give its id \(3, 4\)/);
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  const tGone = (await run("delete_saved", { kind: "ranking_template", which: 4 })).data;
  assert.deepEqual([tGone.deleted, tGone.was.label, tGone.left], [true, "plain", 3]);
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/ranking-templates/4/delete"], "the Ranking page's own delete");
  fresh();
  assert.equal((await run("delete_saved", { kind: "ranking_template", which: "cheap yield" })).data.was.id, 2);
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/ranking-templates/2/delete"]);
  // A Scanner template: the Scanner's own delete, by the stored name.
  fresh();
  assert.deepEqual((await run("delete_saved", { kind: "scanner_template" })).data.saved.map((x: { name: string; tests: number }) => [x.name, x.tests]), [["Oversold in an uptrend", 2], ["Washout", 1]]);
  assert.match((await run("delete_saved", { kind: "scanner_template", which: 1 })).error!, /no scanner template with id 1/);
  assert.equal(sent("scanner-template-actions.deleteScannerTemplate").length, 0);
  const sGone = (await run("delete_saved", { kind: "scanner_template", which: "washout" })).data;
  assert.deepEqual(sent("scanner-template-actions.deleteScannerTemplate").map((c) => c.arg), ["Washout"], "the stored name, as the Scanner sends it");
  assert.deepEqual([sGone.was.name, sGone.left], ["Washout", 1]);
  assert.deepEqual(site.scanTemplates.map((t) => t.name), ["Oversold in an uptrend"]);
  // A Daily Ranks list: the page's own Remove, a DELETE, saying its saved days go with it.
  fresh();
  assert.deepEqual((await run("delete_saved", { kind: "daily_ranks_list" })).data.saved, [{ id: 1, name: "Office", group: "Office REITs", judging: "Trend", every_night: true, saved_days: 40, newest: "2026-12-23" }]);
  const dGone = (await run("delete_saved", { kind: "daily_ranks_list", which: "office" })).data;
  assert.deepEqual(site.runs, [{ path: "/api/daily-ranks/setups/1", body: { method: "DELETE" } }]);
  assert.deepEqual([dGone.was.saved_days, dGone.left], [40, 0]);
  // mark_nightly_read: the Nightly Screens page's three presses.
  fresh();
  assert.match((await run("mark_nightly_read", {})).error!, /give `hits`/);
  assert.match((await run("mark_nightly_read", { hits: [11], all: true })).error!, /one of hits, a filter or all, not hits and all/);
  assert.match((await run("mark_nightly_read", { all: true, direction: "long" })).error!, /not a filter and all/);
  assert.match((await run("mark_nightly_read", { screen: "nope" })).error!, /no nightly screen "nope"/);
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  assert.deepEqual((await run("mark_nightly_read", { hits: [11, 11, 12] })).data, { marked: "the 2 finds given", unread_left: 7 });
  await run("mark_nightly_read", { all: true });
  await run("mark_nightly_read", { screen: "3", direction: "short", search: " aaa " });
  await run("mark_nightly_read", { direction: "long" });
  assert.deepEqual(posted("/api/alerts/hits/read"), [{ ids: [11, 12] }, { all: true }, { filter: { alertId: 3, dir: "short", q: "aaa" } }, { filter: { dir: "long" } }], "the page's own bodies");

  // edit_inbox_channel: the Channels tab's New channel, Edit dialog and switches, drag and Delete.
  fresh();
  const sentTo = (fn: string) => saCalls.filter((x) => x.key === `inbox-actions.${fn}`).map((x) => x.args);
  assert.match((await run("edit_inbox_channel", { do: "create" })).error!, /a new channel needs a name/);
  assert.match((await run("edit_inbox_channel", { do: "create", name: "Tech", channel: "Office" })).error!, /do: create takes no channel/);
  assert.match((await run("edit_inbox_channel", { do: "create", name: "Tech", on: false })).error!, /do: create takes no on/);
  assert.match((await run("edit_inbox_channel", { do: "create", name: "Refused" })).error!, /making the channel: a channel named Refused already exists/);
  assert.deepEqual((await run("edit_inbox_channel", { do: "create", name: " Tech ", category: "Sectors", color: "sky" })).data,
    { created: { id: "c9", name: "Tech", category: "Sectors" }, note: "A channel receives nothing until a route or a rule points at it (route_inbox)." });
  assert.deepEqual(sentTo("createInboxChannel").slice(-1), [[{ name: " Tech ", category: "Sectors", color: "sky", description: "" }]], "the page's New channel, as typed");
  assert.match((await run("edit_inbox_channel", { do: "change" })).error!, /give `channel`/);
  assert.match((await run("edit_inbox_channel", { do: "change", channel: "nope" })).error!, /no channel "nope": the channels are Loose \(c3\), Office \(c2\), Daily \(c1\), Ops \(c4\)/);
  assert.match((await run("edit_inbox_channel", { do: "change", channel: "office", name: " " })).error!, /a channel's name can't be empty/);
  assert.match((await run("edit_inbox_channel", { do: "change", channel: "office", position: 1 })).error!, /do: change takes no position/);
  assert.deepEqual((await run("edit_inbox_channel", { do: "change", channel: "office", name: "Office ", category: " Sectors", color: "blue", muted: true })).data, { changed: false, channel: "Office" });
  assert.deepEqual(sentTo("updateInboxChannel"), [], "nothing that differs, nothing sent");
  assert.deepEqual((await run("edit_inbox_channel", { do: "change", channel: "office", name: "Offices", on: true, muted: true })).data,
    { changed: ["name", "on"], channel: { id: "c2", name: "Offices", category: "Sectors", color: "blue", on: true, muted: true } });
  assert.deepEqual(sentTo("updateInboxChannel"), [["c2", { name: "Offices", enabled: true }]], "only what differs, as the Edit dialog and the On switch send it");
  assert.deepEqual((await run("edit_inbox_channel", { do: "move", channel: "Office", position: 1 })).data, { moved: "Office", category: "Sectors", order: ["Office", "Daily"] });
  assert.deepEqual(sentTo("reorderInboxChannels"), [[[{ id: "c2", category: "Sectors", position: 0 }, { id: "c1", category: "Sectors", position: 1 }]]], "the category's whole order, as a drag saves it");
  assert.deepEqual((await run("edit_inbox_channel", { do: "move", channel: "Daily", position: 1 })).data, { changed: false, category: "Sectors", order: ["Daily", "Office"] });
  assert.deepEqual((await run("edit_inbox_channel", { do: "move", channel: "c3", position: 9 })).data, { changed: false, category: "Uncategorized", order: ["Loose"] });
  assert.match((await run("edit_inbox_channel", { do: "move", channel: "Ops" })).error!, /give `position`/);
  assert.equal(sentTo("reorderInboxChannels").length, 1);
  assert.match((await run("edit_inbox_channel", { do: "delete", channel: "Ops", name: "x" })).error!, /do: delete takes no name/);
  assert.deepEqual((await run("edit_inbox_channel", { do: "delete", channel: "ops" })).data,
    { deleted: "Ops", with_it: { rules: 2, routes: 0 }, note: "Its routes and rules went with it, and its alerts left it (they stay in All alerts). This can't be undone." });
  assert.deepEqual(sentTo("deleteInboxChannel"), [["c4"]]);

  // route_inbox: the Routing tab's cells and Copy column, and the rules tabs' add and remove.
  fresh();
  assert.match((await run("route_inbox", { do: "route", row: "Nowhere", timeframe: "daily", channel: "Ops" })).error!, /`row` must be one of the routing table's rows: Finance, ETFs, Pairs, General, Mining/);
  assert.match((await run("route_inbox", { do: "route", row: "Finance", timeframe: "weekly", channel: "Ops" })).error!, /`timeframe` must be one of the routing table's timeframes: hourly, daily/);
  assert.match((await run("route_inbox", { do: "route", row: "Finance", timeframe: "daily", rules: [{ kind: "all" }] })).error!, /do: route takes no rules/);
  assert.deepEqual((await run("route_inbox", { do: "route", row: "finance", timeframe: "hourly", channel: "Ops" })).data, { row: "Finance", timeframe: "hourly", channel: "Ops", was: "none" });
  assert.deepEqual((await run("route_inbox", { do: "route", row: "Finance", timeframe: "daily", channel: "daily" })).data, { changed: false, row: "Finance", timeframe: "daily", channel: "Daily" });
  assert.deepEqual((await run("route_inbox", { do: "route", row: "General", timeframe: "hourly" })).data, { row: "General", timeframe: "hourly", channel: "none", was: "Office" });
  assert.deepEqual(sentTo("setInboxRoute"), [["Finance", "hourly", "c4"], ["General", "hourly", ""]], "a cell's channel, or none to clear it");
  assert.match((await run("route_inbox", { do: "copy_column", from: "daily", to: "Daily" })).error!, /`from` and `to` are the same timeframe/);
  assert.deepEqual((await run("route_inbox", { do: "copy_column", from: "daily", to: "hourly" })).data, { copied: 3, from: "daily", to: "hourly", note: "Every cell of the hourly column was replaced by the daily column's." });
  assert.deepEqual(sentTo("copyInboxRoutes"), [["daily", "hourly"]]);

  fresh();
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office" })).error!, /give `rules`/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office", rules: [{ kind: "screen", value: "3", timeframes: ["daily"] }] })).error!, /a screen rule has no timeframes on the page/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office", rules: [{ kind: "pair", value: "AAA" }] })).error!, /a pair rule's value looks like T1\/T2/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office", rules: [{ kind: "system", value: "loud" }] })).error!, /a system rule's value is a level: info, warning, error/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office", rules: [{ kind: "screen", value: "Nope" }] })).error!, /no nightly screen "Nope": the screens are .*\(3\)/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Office", rules: [{ kind: "portfolio", value: "Nope" }] })).error!, /no list "Nope"/);
  assert.match((await run("route_inbox", { do: "add_rules", channel: "Daily", rules: [{ kind: "portfolio", value: "Scratch" }] })).error!, /Daily has a rule on a list that no longer exists \(gone\)/);
  assert.deepEqual(sentTo("setChannelRules"), [], "nothing refused is sent");
  const added = (await run("route_inbox", { do: "add_rules", channel: "Office", rules: [
    { kind: "ticker", value: "aaa", timeframes: ["daily", "hourly"] }, { kind: "pair", value: "aaa/ccc" }, { kind: "screen", value: site.screens.find((x) => x.id === 3)!.name },
    { kind: "system", value: "Warning", timeframes: ["monthly", "hourly", "daily", "weekly"] }, { kind: "portfolio", value: "core" },
  ] })).data;
  assert.deepEqual(sentTo("setChannelRules"), [
    ["c2", [{ kind: "ticker", value: "AAA", timeframes: [] }, { kind: "ticker", value: "AAA.X", timeframes: ["hourly", "daily"] }, { kind: "pair", value: "AAA.X/CCC", timeframes: [] }], ["ticker", "pair"]],
    ["c2", [{ kind: "screen", value: "3", timeframes: [] }, { kind: "screen", value: "3", timeframes: [] }], ["screen"]],
    ["c2", [{ kind: "system", value: "warning", timeframes: [] }], ["system"]],
    ["c2", [{ kind: "portfolio", value: "p1", timeframes: [] }], ["portfolio"]],
  ], "each tab's save: the channel's rules of its kinds, then the new ones, the timeframes in the checkboxes' order and all four as none");
  assert.deepEqual(added, {
    channel: "Office",
    saved: [{ kinds: ["ticker", "pair"], added: 2 }, { kinds: ["screen"], added: 0, already_there: 1 }, { kinds: ["system"], added: 1 }, { kinds: ["portfolio"], added: 1 }],
    spelled_as_the_alert_app_does: { AAA: "AAA.X" },
    rules_now: [
      { kind: "ticker", value: "AAA", timeframes: "all timeframes" }, { kind: "ticker", value: "AAA.X", timeframes: "hourly, daily" },
      { kind: "pair", value: "AAA.X/CCC", timeframes: "all timeframes" }, { kind: "screen", value: "3" },
      { kind: "system", value: "Skipped and failed", timeframes: "all timeframes" }, { kind: "portfolio", value: "p1" },
    ],
  });

  fresh();
  assert.match((await run("route_inbox", { do: "remove_rules", channel: "Daily", rules: [{ kind: "condition", value: "rsi(14)[-1] < 30", timeframes: ["daily"] }] })).error!,
    /Daily has no condition rule "rsi\(14\)\[-1\] < 30" on daily: its condition rules are price_level \(daily\), rsi\(14\)\[-1\] < 30 \(daily, weekly\)/);
  assert.deepEqual((await run("route_inbox", { do: "remove_rules", channel: "Daily", rules: [{ kind: "condition", value: "price_level" }, { kind: "portfolio", value: "gone" }] })).data.saved,
    [{ kinds: ["condition", "all"], removed: 1 }, { kinds: ["portfolio"], removed: 1 }], "a rule on a list deleted since is removed by its stored value, as the page's Remove does");
  assert.deepEqual((await run("route_inbox", { do: "remove_rules", channel: "Office", rules: [{ kind: "ticker", value: "aaa" }] })).data.saved, [{ kinds: ["ticker", "pair"], removed: 1 }],
    "a ticker saved as typed on the page matches as given, though the alert app spells the site's AAA as AAA.X");
  assert.deepEqual((await run("route_inbox", { do: "remove_rules", channel: "Ops", rules: [{ kind: "screen", value: "99" }] })).data.saved, [{ kinds: ["screen"], removed: 1 }]);
  assert.deepEqual(sentTo("setChannelRules"), [
    ["c1", [{ kind: "all", value: "", timeframes: [] }, { kind: "condition", value: "rsi(14)[-1] < 30", timeframes: ["daily", "weekly"] }], ["condition", "all"]],
    ["c1", [{ kind: "portfolio", value: "p1", timeframes: [] }], ["portfolio"]],
    ["c2", [], ["ticker", "pair"]],
    ["c4", [], ["screen"]],
  ], "the channel's rules of the tab's kinds but the one removed; never an empty kinds list, which would clear every kind");

  // merge_lists: the pairs listed; the page's Merge (one of the two names, whose members) and Keep both.
  fresh();
  const simPairs = (await run("merge_lists", {})).data;
  assert.deepEqual(simPairs.pairs, [{ imported: { id: "b2", name: "Scratch", names: 2 }, other: { id: "b1", name: "My Office", names: 2 }, shared: 1, overlap: 0.5 }]);
  assert.match((await run("merge_lists", { imported: "b2" })).error!, /give both `imported` and `other`/);
  assert.match((await run("merge_lists", { imported: "b2", other: "b1" })).error!, /say what to do/);
  assert.match((await run("merge_lists", { do: "merge" })).error!, /say which pair/);
  assert.match((await run("merge_lists", { imported: "b1", other: "b2", do: "merge" })).error!, /My Office and Scratch aren't a pair the page offers: the pairs are Scratch with My Office/);
  assert.match((await run("merge_lists", { imported: "nope", other: "b1", do: "keep_both" })).error!, /no saved list "nope"/);
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  const mergedL = (await run("merge_lists", { imported: "scratch", other: "My Office", do: "merge" })).data;
  assert.deepEqual(posted("/api/lists/merge"), [{ imported: "b2", other: "b1", name: "Scratch", members: "both" }], "the page's defaults: the imported list's name, both lists' names");
  assert.deepEqual(mergedL, { merged: true, list: { id: "b2", name: "Scratch", names: 3 }, deleted: { id: "b1", name: "My Office" }, members: "both" });
  fresh();
  await run("merge_lists", { imported: "b2", other: "b1", do: "merge", name: "other", members: "other" });
  assert.deepEqual(posted("/api/lists/merge"), [{ imported: "b2", other: "b1", name: "My Office", members: "other" }]);
  fresh();
  assert.equal((await run("merge_lists", { imported: "b2", other: "b1", do: "keep_both" })).data.kept_both, true);
  assert.deepEqual(posted("/api/lists/keep-both"), [{ imported: "b2", other: "b1" }]);

  // A Setups log: the page's Delete, the log and its month-ends.
  fresh();
  assert.deepEqual((await run("delete_saved", { kind: "setups_log" })).data.saved, [{ id: 3, name: "Office setups", names: 3, on: true, month_ends: 2, from: "2026-10-19" }]);
  assert.deepEqual([(await run("delete_saved", { kind: "setups_log", which: 3 })).data.was.month_ends], [2]);
  assert.deepEqual(site.runs.map((r) => r.path), ["/api/setups-log/3/delete"]);

  // set_setups_log: the page's Pause and Resume, and a new name, through its own update.
  fresh();
  assert.match((await run("set_setups_log", { log: 3 })).error!, /give `on` \(true or false\) or a new `name`/);
  assert.match((await run("set_setups_log", { log: "nope", on: false })).error!, /no Setups log "nope": the logs are Office setups \(3\)/);
  assert.match((await run("set_setups_log", { log: 9, on: false })).error!, /no Setups log 9/);
  assert.match((await run("set_setups_log", { log: 3, name: "  " })).error!, /the new name is empty/);
  assert.equal(site.runs.length, 0, "nothing refused is sent");
  const paused = (await run("set_setups_log", { log: "office SETUPS", on: false })).data;
  assert.deepEqual(posted("/api/setups-log/3/update"), [{ active: false }], "the page's Pause");
  assert.deepEqual([paused.on, paused.was.on, paused.note], [false, true, undefined]);
  fresh();
  const logRenamed = (await run("set_setups_log", { log: 3, name: " Office, wider " })).data;
  assert.deepEqual(posted("/api/setups-log/3/update"), [{ name: "Office, wider" }]);
  assert.deepEqual([logRenamed.name, logRenamed.was.name, logRenamed.on], ["Office, wider", "Office setups", true]);

  // log_setup: the group to the Setups log's own route, which answers a running twin.
  fresh();
  assert.match((await run("log_setup", {})).error!, /give tickers or a saved list, one of the two/);
  assert.match((await run("log_setup", { tickers: ["AAA", "ZZZQ", "BBB"] })).error!, /the site doesn't know ZZZQ/);
  assert.match((await run("log_setup", { tickers: ["AAA", "BBB"] })).error!, /spec needs 3–300 legs/);
  fresh();
  assert.deepEqual((await run("log_setup", { tickers: ["ccc", "AAA", "bbb"] })).data, { started: false, already_running: true, id: 3, name: "Office setups", names: 3, settings: { maDType: "EMA", maDLen: 50, maWType: "EMA", maWLen: 20, zMin: 1, aggregation: "mean", market: true }, since: "2026-10-19", next_month_end: "2026-12-31" });
  assert.deepEqual(posted("/api/setups-log"), [{ spec: { legs: ["CCC", "AAA", "BBB"] } }], "no settings sent: the route's defaults are the page's");
  fresh();
  const logged = (await run("log_setup", { name: " Wider ", tickers: ["AAA", "BBB", "CCC", "HELD"] })).data;
  assert.deepEqual(posted("/api/setups-log"), [{ name: "Wider", spec: { legs: ["AAA", "BBB", "CCC", "HELD"] } }]);
  assert.deepEqual([logged.started, logged.id, logged.name, logged.names, logged.since], [true, 4, "Wider", 4, "2026-12-24"]);
  await writer.close();
});

test("the real engine, where it is built (CI): an expression's line on bars, as the tool computes it", async (t) => {
  let file = "";
  try { file = engineFile(); } catch { /* not built here */ }
  if (!file) return t.skip("no engine.wasm (node scripts/build-engine.mjs needs Go)");
  const series = engineLine;
  const dates = Array.from({ length: 80 }, (_, i) => new Date(Date.UTC(2026, 0, 5) + i * 86_400_000).toISOString().slice(0, 10));
  const close = dates.map((_, i) => 100 + Math.sin(i / 4) * 5 + i * 0.1);
  const bars: Bars = { dates, open: close, high: close.map((c) => c + 1), low: close.map((c) => c - 1), close, volume: close.map(() => 1000) };
  const sma = await series("sma(5)", bars);
  const want = close.slice(-5).reduce((s, x) => s + x, 0) / 5;
  assert.ok(Math.abs(sma[79] - want) < 1e-9, `sma(5) ${sma[79]} vs ${want}`);
  const rsi = await series("rsi(14)", bars);
  assert.ok(rsi[79] > 0 && rsi[79] < 100);
  await assert.rejects(series("nope(1)", bars));
});

// ─── Batch 4 (docs/mcp-tools-sweep-plan.md §2): ten more read tools ──────────────────────────────────────────────

test("basket_index: a saved list as an index, with its own scheme, its weights and what it could price", async () => {
  // A list of this test's own: the tests before it edit the others.
  site.baskets.push({ id: "b9", name: "Index Test", tickers: ["aaa", "CCC"], weighting: "custom", customWeights: { AAA: 0.6, CCC: 0.4 }, pairs: [], alerts: { enabled: false } });
  site.asked.length = 0;
  const b = (await call("basket_index", { list: "index test", top: 1 })).data;
  // What the basket charts post: the list's own weighting, never a default of the tool's.
  assert.deepEqual(site.asked[0], { path: "/api/basket/series", q: { basket: { tickers: ["AAA", "CCC"], weighting: "custom", customWeights: { AAA: 0.6, CCC: 0.4 } } } });
  assert.deepEqual(site.asked[1], { path: "/api/basket/weights", q: { basket: { tickers: ["AAA", "CCC"], weighting: "custom", customWeights: { AAA: 0.6, CCC: 0.4 } } } }, "both routes are asked about the same basket");
  assert.deepEqual([b.list, b.names, b.as_of, b.value, b.weighting, b.rebalance], ["Index Test", 2, "2026-10-27", 399, "custom", "none"]);
  assert.deepEqual(b.weights, { on: "2026-10-27", held: 2, shown: 1, rows: [{ ticker: "AAA", weight_pct: 61.23 }] }, "the largest first, in percent");
  assert.deepEqual(b.weights_last_set, { on: "2026-01-01", why: "start" });
  assert.deepEqual(b.coverage, { asked: 2, from_workbook: 1, from_price_store: 1 });
  assert.equal(b.in_own_history.pct > 99, true, "a series that only rose ends at its high");
  assert.deepEqual([b.history.every, b.history.dates[b.history.dates.length - 1], b.history.values.length], ["month", "2026-10-27", 10]);
  assert.equal("candles" in b, false, "candles only when asked");
  // An earlier day reads the holdings as they stood then; names given are weighted equally.
  const then = (await call("basket_index", { tickers: ["aaa", "CCC"], as_of: "2026-06-30", every: "none" })).data;
  assert.deepEqual(site.asked[3].q, { basket: { tickers: ["AAA", "CCC"], weighting: "equal" }, asOf: "2026-06-30" });
  assert.deepEqual([then.list, then.weights.on, then.weights.rows, "history" in then], ["the names given", "2026-06-30", [{ ticker: "AAA", weight_pct: 55 }, { ticker: "CCC", weight_pct: 45 }], false]);
  // A metric is the members' weighted average, in the site's units: no weights to read.
  const y = (await call("basket_index", { list: "Index Test", metric: "Dividend Yield", every: "none" })).data;
  assert.deepEqual([y.metric, y.value, "weights" in y], ["Dividend Yield", 5.99, false], "a yield in percent, as every other tool says it");
  assert.deepEqual((await call("basket_index", { tickers: ["NOPE"] })).data, { list: "the names given", names: 1, note: "none of these names has prices", coverage: { asked: 1, from_workbook: 0, from_price_store: 0, no_prices: ["NOPE"] } });
  assert.match((await call("basket_index", { list: "nope" })).error!, /no saved list named "nope" \(there are: .*Index Test/);
  assert.match((await call("basket_index", {})).error!, /a saved list's name or tickers, one of the two/);
  assert.match((await call("basket_index", { list: "Index Test", tickers: ["AAA"] })).error!, /one of the two/);
  // Its last daily candles: the basket charts' own, read off the answer the index already came from (no other ask).
  site.asked.length = 0;
  const c = (await call("basket_index", { list: "Index Test", every: "none", candles: 2 })).data;
  assert.deepEqual(c.candles, { dates: ["2026-10-26", "2026-10-27"], open: [397.5, 398.5], high: [399, 400], low: [397, 398], close: [398, 399], volume: [1298.4, 1299.4] });
  assert.deepEqual(site.asked.map((x: { path: string }) => x.path), ["/api/basket/series", "/api/basket/weights"]);
  assert.equal((await call("basket_index", { tickers: ["AAA"], every: "none", candles: 750 })).data.candles.dates.length, 300, "no more than the index has");
  assert.match((await call("basket_index", { list: "Index Test", metric: "Dividend Yield", candles: 5 })).error!, /`candles` are the price index's: not with `metric`/);
  site.baskets.pop();
});

test("nightly_hits: what the nightly screens found, narrowed as the Inbox narrows it", async () => {
  site.asked.length = 0;
  const h = (await call("nightly_hits", {})).data;
  assert.deepEqual(site.asked[0], { path: "/api/alerts/hits", q: { limit: "100" } });
  assert.deepEqual([h.total, h.shown], [7, 2]);
  assert.deepEqual(h.hits[0], { id: 11, screen: "Slope turns", page: "ma-slope", run_at: "2026-12-23T22:45:10.000Z", on: "AAA", found: "▲ slope flip · EMA 50", points: "up", date: "2026-12-23", detail: "slope 0.41", read: false });
  assert.deepEqual(h.hits[1], { id: 12, screen: "Slope turns", page: "ma-slope", run_at: "2026-12-23T22:45:10.000Z", on: "AAA/BBB", found: "▼ slope flip · EMA 50", points: "down", read: true });
  site.screens.push({ id: 77, name: "Hits Test", screenId: "ma-slope", route: "/ma-slope", enabled: true, mode: "new", dataMode: "factset", cooldownDays: 5 });
  await call("nightly_hits", { screen: "hits test", unread_only: true, direction: "short", search: " aaa ", limit: 5 });
  assert.deepEqual(site.asked[1].q, { limit: "5", alertId: "77", unread: "1", dir: "short", q: "aaa" }, "a screen by its name, and the route's own filters");
  await call("nightly_hits", { screen: "77" });
  assert.deepEqual(site.asked[2].q, { limit: "100", alertId: "77" }, "or by its id");
  assert.match((await call("nightly_hits", { screen: "nope" })).error!, /no nightly screen "nope" \(there are: .*Hits Test/);
  site.screens.pop();
});

test("at most once a day: one rule for Add Alert, the edit page and edit_alert", async () => {
  const { isHourlyTimeframe, repeatWithinDayFor } = await import("../client/src/stock-alerts/viz/once-a-day/once-a-day");
  assert.deepEqual(["1h", "hourly", " 1H ", "60m", "1d", "daily", "1wk", "1mo", "", null, undefined].map(isHourlyTimeframe), [true, true, true, true, false, false, false, false, false, false, false]);
  // Stored the other way round: true only for an hourly alert whose box is unticked. Another timeframe never stores it.
  assert.deepEqual([repeatWithinDayFor("1h", true), repeatWithinDayFor("1h", false), repeatWithinDayFor("1d", false), repeatWithinDayFor("1wk", true)], [false, true, false, false]);
  const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, p), "utf8");
  const form = read("../client/src/stock-alerts/app/alerts/add/_components/AddAlertForm.tsx"), edit = read("../client/src/stock-alerts/app/alerts/[id]/edit/page.tsx");
  // Both pages show the box (hourly only: the component hides itself) and send what the rule says for the timeframe picked.
  assert.match(form, /<OnceADayCheckbox timeframe=\{timeframe\} checked=\{oncePerDay\} onChange=\{setOncePerDay\}/);
  assert.match(form, /repeatWithinDay: repeatWithinDayFor\(timeframe, store\.get\(addAlertOncePerDayAtom\)\)/);
  assert.match(edit, /React\.useState\(!alert\.repeatWithinDay\)/);
  assert.match(edit, /<OnceADayCheckbox timeframe=\{timeframe\} checked=\{oncePerDay\} onChange=\{setOncePerDay\}/);
  assert.match(edit, /repeatWithinDay: repeatWithinDayFor\(timeframe, oncePerDay\)/);
  assert.match(read("../client/src/stock-alerts/viz/once-a-day/OnceADayCheckbox.tsx"), /if \(!isHourlyTimeframe\(timeframe\)\) return null;/);
  // A new alert keeps the cap unless the box is unticked.
  assert.match(read("../client/src/stock-alerts/lib/store/add-alert.ts"), /addAlertOncePerDayAtom = atom<boolean>\(true\)/);
});

test("alert_history: the dashboard's counts, a stock's fires, an alert's checks", async () => {
  saCalls.length = 0;
  const dash = (await call("alert_history", { time_zone: "Europe/London" })).data;
  assert.deepEqual(saCalls.map((c) => c.key), ["audit-actions.getDashboardStatsFromServer", "audit-actions.getTriggerCountByDayFromServer", "alert-actions.getTopTriggeredAlerts"], "the reads that fail when the engine is down, not the dashboard's own that answer zeros");
  assert.deepEqual([saCalls[0].args, saCalls[1].args, saCalls[2].args], [["Europe/London"], [30, "Europe/London"], [30, 50]]);
  assert.deepEqual([dash.active_alerts, dash.watched_symbols, dash.fired_today, dash.fired_last_7d, dash.day_starts_in], [12, 9, 2, 5, "Europe/London"]);
  assert.deepEqual(dash.by_timeframe.fired_last_7d, { hourly: 0, daily: 5, weekly: 0, monthly: 0 });
  assert.deepEqual(dash.fires_by_day, { days: 30, total: 5, days_with_a_fire: 2, rows: [{ date: "2026-11-28", count: 2 }, { date: "2026-12-05", count: 3 }] }, "the days with a fire");
  assert.deepEqual(dash.most_fired_30d, [{ id: "a1", name: "RSI low · AAA", on: "AAA.X", timeframe: "daily", fires: 4 }, { id: "g1", name: "Groups · AAA/BBB", on: "AAA.X/BBB", timeframe: "1d", fires: null }]);
  site.engineDown = true;
  assert.match((await call("alert_history", {})).error!, /the alert engine: 14 UNAVAILABLE/, "an engine that doesn't answer is an error, never zero fires");
  site.engineDown = false;
  // A stock's fires, asked under the alert database's spelling; a Date from the wire is a UTC moment.
  saCalls.length = 0;
  const t = (await call("alert_history", { ticker: "aaa", all_checks: true, days: 14, limit: 20 })).data;
  assert.deepEqual(saCalls[saCalls.length - 1].args, ["AAA.X", { includeAllEvaluations: true, limit: 20, daysBack: 14 }]);
  assert.deepEqual([t.ticker, t.alert_symbol, t.looked_back, t.shown, t.fired], ["AAA", "AAA.X", "14 days", 2, 1]);
  assert.deepEqual(t.rows[0], { at: "2026-12-23T21:00:00.000Z", alert_id: "a1", alert: "RSI low · AAA", ticker: "AAA.X", timeframe: "daily", fired: true, why: "rsi(14) < 30" });
  assert.deepEqual(t.rows[1], { at: "2026-12-20T21:00:00.000Z", alert_id: "a1", alert: "RSI low · AAA", ticker: "AAA.X", timeframe: "daily", fired: false, no_prices: true, error: "No data available" });
  const all = (await call("alert_history", { ticker: "BBB" })).data;
  assert.deepEqual([saCalls[saCalls.length - 1].args[1].daysBack, all.looked_back, "alert_symbol" in all], [0, "all of it", false]);
  const one = (await call("alert_history", { alert_id: " a1 " })).data;
  assert.deepEqual([saCalls[saCalls.length - 1].args, one.alert_id, one.checks, one.fired, one.skipped], [["a1", 50], "a1", 4, 1, 2]);
  // A check skipped after the day's fire is said to be skipped, with why; never "no prices", which is a failed read.
  assert.deepEqual(one.rows[0], { at: "2026-12-23T22:00:00.000Z", alert_id: "a1", alert: "RSI low · AAA", ticker: "AAA.X", timeframe: "daily", fired: false, skipped: "already fired that day" });
  assert.deepEqual(one.rows[3], { at: "2026-12-19T22:00:00.000Z", alert_id: "a1", alert: "RSI low · AAA", ticker: "AAA.X", timeframe: "daily", fired: false, skipped: "already fired that day, or the alert was off" }, "a row from before the reason was kept");
  assert.ok(!("skipped" in t) && !("skipped" in t.rows[1]), "a check whose prices failed is not a skipped one");
  assert.match((await call("alert_history", { ticker: "AAA", alert_id: "a1" })).error!, /a ticker or an alert_id, not both/);
});

test("alert_monitoring: whether the checker ran, and what it couldn't read", async () => {
  saCalls.length = 0;
  const m = (await call("alert_monitoring", { errors: 1 })).data;
  assert.deepEqual(saCalls.map((c) => c.key), ["scheduler-actions.getSchedulerStatus", "audit-actions.getPerformanceMetrics", "audit-actions.getAuditLog", "audit-actions.getFailedPriceData", "scheduler-actions.getExchangeSchedule", "audit-actions.getAuditLog", "scheduler-actions.listQueueTasks"], "reads only: nothing that starts, stops or runs the scheduler");
  assert.deepEqual(saCalls[2].arg, { days: 7, page: 1, pageSize: 1, sortField: "timestamp", sortDirection: "desc", statusFilter: "skipped" }, "the checks not made, counted by the audit log's own filter");
  assert.deepEqual(saCalls[5].arg, { days: 7, page: 1, pageSize: 1, sortField: "timestamp", sortDirection: "desc", statusFilter: "error" }, "the Errors tab's own ask");
  assert.deepEqual([m.checker.status, m.checker.heartbeat, m.checker.last_run.exchange, m.checker.stopped], ["running", "2026-12-25T07:20:00.000Z", "NYSE", ["hourly"]]);
  assert.deepEqual(m.checker.queue, { size: 3, pending: 1, scheduled: 2, active: 0, retry: 0, archived: 0 });
  assert.deepEqual(m.checks, { days: 7, total: 400, got_prices: 390, got_prices_pct: 97.51, cache_hits_pct: 12.5, errors: 10, errors_pct: 2.5, skipped: 60, avg_ms: 41.23 });
  assert.deepEqual(m.prices_failed.most, [{ alert_id: "a9", ticker: "ZZZ.L", exchange: "LSE", timeframe: "daily", failures: 7, last: "2026-12-24T21:05:00.000Z" }]);
  assert.deepEqual([m.prices_failed.alerts, m.prices_failed.failures_pct, m.prices_failed.by_exchange], [1, 1.75, [{ exchange: "LSE", alerts: 1, failures: 7 }]]);
  // Only the exchanges an alert is tied to; one never run has no names priced, not minus one.
  assert.deepEqual([m.schedule.timeframe, m.schedule.alerts_no_job_checks, m.schedule.exchanges_with_alerts], ["daily", 1, 2]);
  assert.deepEqual(m.schedule.rows[0], { exchange: "New York Stock Exchange", code: "NYSE", alerts: 9, last_run: "2026-12-24", last_run_end: "2026-12-24T21:20:00Z", names_expected: 3000, names_priced: 2990, next_run: "2026-12-25T12:00:00.000Z", open_now: false });
  assert.deepEqual(m.schedule.rows[1], { exchange: "LSE", alerts: 1, last_run: null, last_run_end: null, names_expected: 900, names_priced: null, next_run: null, open_now: true });
  assert.deepEqual([m.failed_checks.total, m.failed_checks.rows[0].error, m.failed_checks.rows[0].at], [10, "No data available", "2026-12-24T21:05:00.000Z"]);
  saCalls.length = 0;
  const quiet = (await call("alert_monitoring", { days: 30, timeframe: "weekly", errors: 0 })).data;
  assert.deepEqual([saCalls.length, saCalls[1].arg, saCalls[4].arg, "failed_checks" in quiet], [6, 30, "weekly", false]);
  // The queue card's tab: that timeframe's tasks, counted by state (queueView), in the queue's order.
  assert.deepEqual(m.queue_tasks, {
    timeframe: "daily", scheduled: 1, pending: 0, active: 1, shown: 2,
    tasks: [{ exchange: "NYSE", state: "scheduled", job: "alerts:check", next_at: "2026-12-26T21:40:00.000Z" }, { exchange: "LSE", state: "active", job: "alerts:check", next_at: null }],
  });
  assert.deepEqual([quiet.queue_tasks.timeframe, quiet.queue_tasks.scheduled, quiet.queue_tasks.tasks.map((t: any) => t.exchange)], ["weekly", 1, ["TSE"]]);
  assert.equal(saCalls.at(-1)!.arg, "", "every queue, as the page asks");
});

test("setups_log: the logs, and one month-end's ranking and calls as the model wrote them", async () => {
  const all = (await call("setups_log", {})).data;
  assert.deepEqual([all.logs.length, all.logs[0].name, all.logs[0].names, all.logs[0].month_ends_logged, all.next_month_end], [1, "Office setups", 3, ["2026-10-30", "2026-11-30"], "2026-12-31"]);
  const e = (await call("setups_log", { log: "office setups", top: 5 })).data;
  assert.deepEqual([e.as_of, e.logged_late, e.names_read, e.left_out, e.calls_need_z_of, e.market_adjusted], ["2026-11-30", true, 3, ["HELD"], 1, true]);
  assert.deepEqual(e.horizons[0].ranking.rows, [{ place: 1, ticker: "AAA", score: 0.9 }, { place: 2, ticker: "CCC", score: 0.1 }, { place: 3, ticker: "BBB", score: -0.7 }], "the model's order, each with its own score");
  // A pair is signed toward its first leg: a negative edge is the second leg long. Under the call line is no call.
  assert.deepEqual(e.horizons[0].calls, { count: 2, shown: 2, rows: [{ long: "CCC", short: "BBB", edge_bp: 50.25, z: 2.2 }, { long: "AAA", short: "BBB", edge_bp: 35.5, z: 1.8 }] });
  assert.deepEqual([e.horizons[1].trading_days, e.horizons[1].model_month_ends, e.horizons[1].calls.count], [63, null, 0], "too little history: no calls");
  assert.equal((await call("setups_log", { log: "3", as_of: "2026-11-15" })).data.as_of, "2026-10-30", "the entry on or before the day");
  assert.match((await call("setups_log", { log: "3", as_of: "2026-01-01" })).data.note, /no entry on or before 2026-01-01/);
  assert.match((await call("setups_log", { log: "nope" })).error!, /no Setups log "nope" \(there are: Office setups\)/);
});

test("vs_models: the nightly job, and a ranking's newest reading from the job's own store", async () => {
  // Nothing saved yet: the job's state, and why there is nothing to read.
  const none = (await call("vs_models", {})).data;
  assert.deepEqual([none.rankings, none.data_mode, none.next_run], [[], "factset", "2026-12-25T23:15:00.000Z"]);
  assert.match(none.note, /no ranking saved yet/);
  // The job's own keys (server/vsModels): your rankings are one store for both data modes; its nightly readings are a
  // store a mode, FactSet's with the suffix and Bloomberg's without.
  const run = (date: string, rows: Record<string, number[]>) => ({ date, mode: "factset", kind: "live", at: `${date}T23:16:00.000Z`, cols: ["momentum", "value"], rows, by: "nightly" });
  site.prefs.set("reit-viz:weekly-ranks:rankings", { v: 2, activeKey: "basket:b1", rankings: { "basket:b1": { label: "My Office", order: ["BBB", "AAA", "CCC"] } } });
  site.prefs.set("reit-viz:weekly-ranks:model-runs-nightly@factset", {
    v: 1, runs: { "basket:b1": [run("2026-12-22", { AAA: [80, 90, 70] }), run("2026-12-23", { AAA: [75, 88, 62], BBB: [25, -1, 40], CCC: [-1, -1, -1] })] },
    status: { at: "2026-12-23T23:16:00.000Z", date: "2026-12-23", summary: "1 ranking run", rankings: { "basket:b1": "ok · 3 names · 2 models · 4s" } },
  });
  const list = (await call("vs_models", {})).data;
  assert.deepEqual(list.rankings, [{ key: "basket:b1", name: "My Office", names: 3, nights: 2, newest: "2026-12-23", last_night: "ok · 3 names · 2 models · 4s" }]);
  assert.deepEqual([list.last_summary, list.last_night], ["1 ranking run", { date: "2026-12-23", at: "2026-12-23T23:16:00.000Z" }]);
  const r = (await call("vs_models", { ranking: "my office" })).data;
  assert.deepEqual([r.ranking, r.as_of, r.made, r.models, r.nights, r.names], ["My Office", "2026-12-23", "live", ["momentum", "value"], 2, 3]);
  // The models' favourite first; −1 in the store is no reading; your own place beside it.
  assert.deepEqual(r.rows, [{ ticker: "AAA", consensus: 75, momentum: 88, value: 62, your_place: 2 }, { ticker: "BBB", consensus: 25, momentum: null, value: 40, your_place: 1 }, { ticker: "CCC", consensus: null, momentum: null, value: null, your_place: 3 }]);
  assert.equal((await call("vs_models", { ranking: "basket:b1", as_of: "2026-12-22" })).data.as_of, "2026-12-22");
  site.vsMode = "bloomberg";
  assert.deepEqual((await call("vs_models", {})).data.rankings, [{ key: "basket:b1", name: "My Office", names: 3, nights: 0, newest: null, last_night: null }], "the same rankings in another data mode, which has its own nights");
  assert.match((await call("vs_models", { ranking: "My Office" })).data.note, /the nightly job has no reading of it yet/);
  site.vsMode = "factset";
  assert.match((await call("vs_models", { ranking: "nope" })).error!, /no ranking "nope" \(there are: My Office\)/);
});

test("harsi_setup: your pullback read on stocks and pairs, by the site's own rule", async () => {
  site.asked.length = 0;
  const h = (await call("harsi_setup", { tickers: ["aaa", "HELD", "NOPE"], pairs: ["aaa / bbb"], as_of: "2026-12-01" })).data;
  assert.deepEqual(site.asked[0], { path: "/api/harsi-setup", q: { charts: [["AAA"], ["HELD"], ["NOPE"], ["AAA", "BBB"]], asOf: "2026-12-01" } });
  assert.deepEqual([h.as_of, h.charts, h.long_setups, h.short_setups], ["2026-12-01", 2, ["AAA"], []], "a setup is all four parts");
  assert.deepEqual(h.rows[0], {
    on: "AAA", day: "2026-12-01", week: "2026-12-18", weekly_harsi: 4.123, weekly_candle: "green", daily_harsi: -3.5,
    long: { setup: true, parts_met: 4, pulled_back: true, turning: true, trend_holds: true, daily: true, weekly_extreme: 31.23, extreme_weeks_ago: 5, red_week_ago: 1 },
    short: { setup: false, parts_met: 0, pulled_back: false, turning: false, trend_holds: false, daily: false, weekly_extreme: 31.23, extreme_weeks_ago: 5, green_week_ago: null },
    chart: `${base}/?ticker=AAA#/`,
  });
  assert.deepEqual([h.rows[1].on, h.rows[1].weekly_candle, h.rows[1].short.parts_met, h.rows[1].short.setup, "chart" in h.rows[1]], ["AAA/BBB", "red", 3, false, false], "a pair has no one chart to link");
  assert.deepEqual(h.no_reading, ["HELD: no finished week with a HARSI candle yet", "NOPE: NOPE: no prices: FMP has none"]);
  assert.match((await call("harsi_setup", { pairs: ["AAA"] })).error!, /"AAA" isn't a pair: write it A\/B/);
  assert.match((await call("harsi_setup", {})).error!, /give tickers, pairs or both/);
  assert.match((await call("harsi_setup", { tickers: ["A"], pairs: Array.from({ length: 100 }, (_, i) => `A/B${i}`) })).error!, /at most 100 charts a call \(got 101\): use start_job/);
});

test("tags: your own columns and the classifications you changed", async () => {
  const t = (await call("tags", {})).data;
  assert.deepEqual(t.columns, [
    { column: "Theme", names: 3, values: [{ value: "core", names: 2 }, { value: "tail", names: 1 }] },
    { column: "Notes", names: 1, values: [{ value: "watch", names: 1 }] },
  ], "an empty value is no tag");
  assert.deepEqual(t.reclassified, { names: 1, shown: 1, rows: [{ key: "HELD", subindustry: "Office REITs" }] }, "from the route's { overrides }");
  assert.deepEqual((await call("tags", { column: "theme", value: "CORE" })).data, { column: "Theme", value: "CORE", names: 2, shown: 2, rows: [{ key: "AAA", value: "core" }, { key: "BBB", value: "core" }] });
  assert.equal((await call("tags", { column: "Theme" })).data.names, 3);
  // A name's tags by column name (a deleted column's value isn't shown), and its classification change.
  assert.deepEqual((await call("tags", { tickers: ["aaa", "held", "ZZZ"] })).data.names, { AAA: { tags: { Theme: "core", Notes: "watch" }, reclassified: null }, HELD: { tags: {}, reclassified: { subindustry: "Office REITs" } }, ZZZ: { tags: {}, reclassified: null } });
  assert.match((await call("tags", { column: "nope" })).error!, /no tag column "nope" \(there are: Theme, Notes\)/);
});

test("listings: the alert database's exchanges, counts, names and classes", async () => {
  const ex = (await call("listings", {})).data;
  assert.deepEqual([ex.exchanges, ex.listings, ex.rows.map((r: { exchange: string }) => r.exchange)], [3, 3904, ["NYSE", "LSE", "XX"]], "the most listings first");
  assert.deepEqual(ex.rows[0], { exchange: "NYSE", name: "New York", listings: 3000, time_zone: "America/New_York", opens_local: "09:30", closes_local: "16:00", open_now: true, early_close_local: "13:00" });
  assert.deepEqual([ex.rows[1].holiday_today, ex.rows[2].checked_by_alerts], [true, false]);
  assert.equal((await call("listings", { exchanges: ["lse"] })).data.exchanges, 1);
  saCalls.length = 0;
  const filters = { exchanges: ["NYSE"], country: "US", asset_type: "Stocks", sectors: ["Real Estate"], industry_groups: ["x"] };
  assert.deepEqual((await call("listings", { show: "count", ...filters })).data, { listings: 321 });
  // The Stock Database page's own filter object (CountSymbolsFilters).
  assert.deepEqual(saCalls[0], { key: "stock-database-actions.countSymbolsByFilters", arg: saCalls[0].arg, args: [{ exchanges: ["NYSE"], country: "US", assetType: "Stocks", industry: { sectors: ["Real Estate"], industryGroups: ["x"] } }] });
  const names = (await call("listings", { show: "names", ...filters, limit: 2 })).data;
  assert.deepEqual([names.listings, names.shown, names.rows[0]], [3, 2, { symbol: "AAA.X", name: "Alpha Realty Inc", exchange: "NYSE", country: "US" }]);
  const cls = (await call("listings", { show: "classes", exchanges: ["NYSE"], sectors: ["Real Estate"] })).data;
  assert.deepEqual(saCalls[saCalls.length - 1].args, [{ exchanges: ["NYSE"] }, { sectors: ["Real Estate"] }], "the base filters, then the levels chosen");
  assert.deepEqual([cls.sectors, cls.subindustries, cls.industry_groups], [{ count: 1, values: ["Real Estate"] }, { count: 2, values: ["Office REITs", "Retail REITs"] }, { count: 0, values: [] }]);
  assert.match((await call("listings", { show: "count", country: "ZZ" })).error!, /the alert engine: 14 UNAVAILABLE/, "an action that answers { error } is an error, not a count of 0");
});

test("data_health: the site's own checks of its data in one answer", async () => {
  const d = (await call("data_health", {})).data;
  assert.deepEqual(d.workbook, { data_mode: "factset", names: 4, data_through: "2026-12-24", last_upload_day: "2026-12-11", prices_extended_through: "2026-12-24", names_extended: 3, names_not_extended: 1, last_updated: "2026-12-25T07:16:45.224Z" });
  assert.deepEqual(d.sources.macro, { series: 123, current: 122, overdue: ["DGS10"] });
  assert.deepEqual(d.sources.short_interest, { latest_settlement: "2026-12-15", names: 4, covered: 4, last_run: { at: "2026-12-25T07:16:18.311Z", ok: true, said: "no new reports" } });
  assert.deepEqual([d.sources.dollar_volume, d.sources.rate_sensitivity.through, d.sources.weekend_bars_dropped], [{ names: 9572, stale: 34, newest: "2026-12-24", last_error: null }, "2026-12-24", 0]);
  assert.deepEqual([d.series.names_stopped, d.series.series_stopped], [["HELD"], { series: 2, shown: 2, rows: [{ metric: "FFO (guidance NQ)", names: 2 }, { metric: "AFFO LTM", names: 1 }] }], "the series most names stopped on first");
  assert.deepEqual([d.series.ev_held_at, d.series.macro_calendars_needing_dates], [{ day: "2026-12-11", series: ["EV/EBITDA FY2"] }, [{ calendar: "CPI", last_date_held: "2026-12-10" }]]);
  assert.deepEqual([d.price_check.agree, d.price_check.differ_over_1pct, d.price_check.flags.step, d.price_check.with_an_issue], [9572, 1, 1, [{ ticker: "BBB", prices: "store", shared_days: 4000, days_over_1pct: 3, worst: { date: "2026-03-02", charts: 10, alert: 20, pct: 100 } }]]);
  // One series: the names it stopped on, the longest stopped first.
  assert.deepEqual((await call("data_health", { metric: "ffo (guidance nq)" })).data, { metric: "FFO (guidance NQ)", data_through: "2026-12-24", stopped_for: 2, rows: [{ ticker: "AAA", last_day: "2025-02-11" }, { ticker: "BBB", last_day: "2026-02-11" }] });
  assert.deepEqual((await call("data_health", { metric: "close" })).data.stopped_for, 0);
  const report = site.priceReport;
  site.priceReport = null;
  assert.deepEqual((await call("data_health", {})).data.price_check, { note: "no price check has run yet" });
  site.priceReport = report;
  // The alert price database's cards: hourly times are moments, the rest bar days; no counts, or the stack down, said so.
  assert.deepEqual(d.price_database, {
    hourly: { bars: 1200000, names: 900, first: "2021-12-27T14:30:00.000Z", last: "2026-12-24T20:30:00.000Z" }, daily: { bars: 9000000, names: 9600, first: "2003-01-02", last: "2026-12-24" },
    weekly: { bars: 1800000, names: 9600, first: "2003-01-03", last: "2026-12-19" }, monthly: { bars: 420000, names: 9600, first: "2003-01-31", last: "2026-11-30" },
  });
  site.dbStats = "empty";
  assert.equal((await call("data_health", {})).data.price_database.note, "the database answered no counts");
  site.dbStats = "down";
  const down = (await call("data_health", {})).data;
  assert.deepEqual([down.price_database, down.workbook.names], [{ error: "the alert engine: 14 UNAVAILABLE" }, 4], "the rest still answers");
  site.dbStats = "ok";
  // Data Management's "Workbook names' prices", by the panel's own rules (lib/workbookPricesView).
  assert.deepEqual(d.workbook_prices, {
    switch: "on", since: "2026-12-19T04:52:00.000Z", last_run: { at: "2026-12-26T22:15:00.000Z", ok: true, said: "the price update ran" }, checked_at: "2026-12-26T22:15:00.000Z",
    names: 5, pass: 2, held: 3, on_fmp_prices: 2, workbook_days_set_to_fmp: 120, days_kept_no_fmp_bar: 3,
    held_names: [
      { name: "BBB", why: ["a level change on 2021-06-01", "3 days over 1% apart"], decision: "workbook's prices", decided_at: "2026-12-24T10:00:00.000Z", fmp_prices_possible: true },
      { name: "CCC", why: ["another scale (×3)", "no workbook day the store also has"], decision: null, fmp_prices_possible: false },
      { name: "DDD", why: ["no listing"], decision: "FMP's (not possible: see why)", fmp_prices_possible: false },
    ],
  }, "the held names in the panel's order, with whether its \"Use FMP's prices\" is offered");
  assert.deepEqual((await call("data_health", { passing_names: true })).data.workbook_prices.passing, [
    { name: "AAA", symbol: "AAA.X", days_compared: 3900, largest_difference: { pct: 0.42, on: "2024-05-01" }, units: "×100 (pence)", step: { on: "2020-01-02", workbook_level_before: 12.3, after: 6.17 }, drawn_on: "FMP's prices" },
    { name: "ZED", symbol: "ZED", days_compared: 4000, largest_difference: null, units: "same", drawn_on: "FMP's prices" },
  ], "the names that pass, as the panel's table");
  const kept = site.workbookPrices;
  site.workbookPrices = { on: false, at: null, workbook: null, decisions: {}, lastRun: null };
  assert.deepEqual((await call("data_health", {})).data.workbook_prices, { switch: "off", last_run: null, note: "No check yet: it runs with the daily price update." });
  site.workbookPrices = "down";
  const wpDown = (await call("data_health", {})).data;
  assert.deepEqual([wpDown.workbook_prices, wpDown.workbook.names], [{ error: "the extension state couldn't be read" }, 4], "the rest still answers");
  site.workbookPrices = kept;
  // Its "Data sources": each upload, newest first, as old as the page counts, stale after its ten days.
  const up = d.uploads;
  assert.deepEqual({ ...up, rows: up.rows.map(({ uploaded_at, ...r }: Record<string, unknown>) => r) }, {
    workbooks: 2, stale_after_days: 10, names_stale: 1,
    rows: [{ workbook: "reits.xlsx", days_old: 2, stale: false, names: 2, size: "2.4 MB" }, { workbook: "old.xlsx", days_old: 30, stale: true, names: 1, size: "900 B" }],
  });
  assert.match(up.rows[0].uploaded_at, /^\d{4}-\d\d-\d\dT/);
  assert.ok(!("passing" in d.workbook_prices), "the passing names only when asked");
});

test("trying a screen: one run at a time, kept a quarter of an hour, nothing but its hits", async () => {
  let clock = Date.parse("2026-12-24T23:00:00Z");
  const ran: unknown[] = [];
  let release!: (o: TryOutcome) => void;
  const hit = (key: string, subject: string, direction: 1 | -1) => ({ key, subject, label: "flip", direction });
  const runs = new TryRuns<{ alertId: number } | { screenId: string; spec: unknown }>((job) => { ran.push(job); return new Promise<TryOutcome>((r) => { release = r; }); }, () => clock);
  const K = tryKey({ alertId: 3 });
  assert.equal(K, "alert:3");
  const adhoc = { screenId: "trend-template", spec: { targets: [{ ticker: "AAA", name: "Alpha" }], frame: "daily" } };
  assert.match(tryKey(adhoc), /^adhoc:[0-9a-f]{20}$/);
  assert.equal(tryKey(adhoc), tryKey(structuredClone(adhoc)), "the same spec is the same try");
  assert.notEqual(tryKey(adhoc), tryKey({ ...adhoc, spec: { ...adhoc.spec, frame: "weekly" } }));
  assert.equal(runs.get(K), null);
  assert.equal(runs.busy(), null);
  const started = runs.start(K, { alertId: 3 }, { dataDate: "2026-12-24" });
  assert.deepEqual(started, { key: "alert:3", status: "running", startedAt: "2026-12-24T23:00:00.000Z", finishedAt: null, dataDate: "2026-12-24", ms: 0 });
  clock += 5000;
  assert.deepEqual([runs.start(K, { alertId: 3 }, { dataDate: "2026-12-24", fresh: true }).ms, ran.length], [5000, 1], "asked again while it runs: the same run, even when a fresh one was asked for");
  assert.throws(() => runs.start(tryKey(adhoc), adhoc, { dataDate: "2026-12-24" }), /another screen is being tried/);
  const busy = runs.busy();
  release({ ok: true, ms: 5000, hits: [hit("A|1", "AAA", 1), hit("A|1", "AAA", 1), hit("B|-1", "BBB", -1)], note: null });
  await busy;
  assert.equal(runs.busy(), null, "a real run waits no longer");
  const done = runs.get(K)!;
  assert.deepEqual([done.status, done.hits!.map((h) => h.key), done.partial, done.ms, done.finishedAt], ["done", ["A|1", "B|-1"], false, 5000, "2026-12-24T23:00:05.000Z"], "one hit a key, as a stored run keeps them");
  assert.deepEqual([runs.start(K, { alertId: 3 }, { dataDate: "2026-12-24" }), ran.length], [done, 1], "asked again: the kept answer, not another run");
  runs.start(K, { alertId: 3 }, { dataDate: "2026-12-25" });
  assert.equal(ran.length, 2, "the data moved on a day: run again");
  const b2 = runs.busy();
  release({ ok: true, ms: 9000, hits: [hit("A|1", "AAA", 1)], resumeAt: 40, note: "reached 40 of 90 names" });
  await b2;
  assert.deepEqual([runs.get(K)!.partial, runs.get(K)!.note], [true, "reached 40 of 90 names"], "stopped on its budget: said so");
  runs.start(K, { alertId: 3 }, { dataDate: "2026-12-25", fresh: true });
  assert.equal(ran.length, 3, "fresh: run again");
  const b3 = runs.busy();
  release({ ok: false, ms: 100, error: "timed out after 10 min" });
  await b3;
  assert.deepEqual([runs.get(K)!.status, runs.get(K)!.error, runs.get(K)!.hits], ["failed", "timed out after 10 min", undefined]);
  runs.start(K, { alertId: 3 }, { dataDate: "2026-12-25" });
  assert.equal(ran.length, 4, "a failed try isn't an answer to keep");
  const b4 = runs.busy();
  release({ ok: true, ms: 1, hits: [] });
  await b4;
  runs.start(tryKey(adhoc), adhoc, { dataDate: "2026-12-25" });
  assert.deepEqual(ran[4], adhoc, "a given spec reaches the worker as given");
  const b5 = runs.busy();
  release({ ok: true, ms: 1, hits: [] });
  await b5;
  clock += TRY_KEPT_MS + 1;
  assert.deepEqual([runs.get(K), runs.get(tryKey(adhoc))], [null, null], "kept a quarter of an hour");
  const thrower = new TryRuns<number>(async () => { throw new Error("no worker"); }, () => clock);
  thrower.start("alert:9", 9, { dataDate: null });
  await thrower.busy();
  assert.deepEqual([thrower.get("alert:9")!.status, thrower.get("alert:9")!.error], ["failed", "no worker"]);
});

test("run_screen: a saved nightly screen run now, everything that passes, nothing saved", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_screen", arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const scr = site.screens[0];
  site.runs.length = 0;
  assert.match((await call({ screen: "nope" })).error!, /no nightly screen "nope" \(list_nightly_scans has them\)/);
  assert.match((await call({})).error!, /give a saved `screen`, or a `kind` with its names, one of the two/);
  assert.match((await call({ screen: 3, kind: "trend_template", tickers: ["AAA"] })).error!, /one of the two/);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 4200, note: null, hits: [
    { key: "AAA|1", subject: "AAA", label: "▲ slope flip · EMA 50", direction: 1, date: "2026-12-24", detail: "slope +0.4%" },
    { key: "BBB|-1", subject: "BBB", label: "▼ slope flip · EMA 50", direction: -1 },
    { key: "AAA/BBB|0", subject: "AAA/BBB", label: "flat", direction: 0 },
  ] };
  const got = (await call({ screen: scr.name.toUpperCase() })).data;
  assert.deepEqual({ ...got, started: "", finished: "" }, {
    screen: { id: scr.id, name: scr.name, kind: scr.screenId }, started: "", data_to: "2026-12-24", finished: "", seconds: 4,
    hits: 3, long: 1, short: 1, shown: 3,
    rows: [
      { subject: "AAA", label: "▲ slope flip · EMA 50", side: "long", date: "2026-12-24", detail: "slope +0.4%" },
      { subject: "BBB", label: "▼ slope flip · EMA 50", side: "short" },
      { subject: "AAA/BBB", label: "flat" },
    ],
    saved: "nothing: the nightly runs' record and the Inbox are as they were",
  });
  assert.deepEqual([site.tryPosts, site.tryJobs, site.runs.length], [[{ fresh: false }], [{ alertId: scr.id }], 0], "one try, and neither a run nor a save was asked of the site");
  assert.deepEqual((await call({ screen: scr.id, side: "short" })).data.rows, [{ subject: "BBB", label: "▼ slope flip · EMA 50", side: "short" }]);
  const found = (await call({ screen: scr.id, find: "aaa", limit: 1 })).data;
  assert.deepEqual([found.hits, found.matching, found.shown, found.rows.length, site.tryJobs.length], [3, 2, 1, 1, 1], "asked again: the kept run, narrowed");
  // A screen that outlasts the call: the answer says so, and the next call reads the same run.
  let open!: () => void;
  site.tryGate = new Promise<void>((r) => { open = r; });
  const waiting = (await call({ screen: scr.id, fresh: true })).data;
  assert.deepEqual([waiting.running, typeof waiting.seconds_so_far, site.tryJobs.length], [true, "number", 2]);
  assert.match(waiting.note, /call run_screen again/);
  site.tryOutcome = { ok: true, ms: 200_000, hits: [], resumeAt: 12, note: "reached 12 of 60 pairs" };
  open();
  site.tryGate = null;
  await tryRuns.busy();
  const later = (await call({ screen: scr.id })).data;
  assert.deepEqual([later.hits, later.partial, later.note, later.seconds, site.tryJobs.length], [0, true, "reached 12 of 60 pairs", 200, 2]);
  site.tryOutcome = { ok: false, ms: 600_000, error: "timed out after 10 min" };
  assert.match((await call({ screen: scr.id, fresh: true })).error!, /the screen failed after 600 s: timed out after 10 min/);

  // The Trend Template on names given: the page's own spec, its thresholds the page's defaults.
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 3100, hits: [{ key: "AAA|all", subject: "AAA", label: "passes all 8 Trend Template criteria", direction: 1, date: "2026-12-24", detail: "RS 91" }] };
  assert.match((await call({ kind: "trend_template" })).error!, /give tickers or a saved list, one of the two/);
  const tt = (await call({ kind: "trend_template", tickers: ["aaa", "GLOB", "AAA"] })).data;
  assert.deepEqual(site.tryPosts, [{ screenId: "trend-template", fresh: false, spec: {
    targets: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }], frame: "daily", params: { aboveLowPct: 30, withinHighPct: 25, rsMin: 70, slopeMonths: 1 }, mode: "all",
  } }], "pages/TrendTemplate.tsx getSpec, with TREND_TEMPLATE_DEFAULTS");
  assert.deepEqual([tt.screen, tt.hits, tt.rows], [
    { kind: "trend-template", names: 2, frame: "daily", passing: "all 8", params: { aboveLowPct: 30, withinHighPct: 25, rsMin: 70, slopeMonths: 1 } }, 1,
    [{ subject: "AAA", label: "passes all 8 Trend Template criteria", side: "long", date: "2026-12-24", detail: "RS 91" }],
  ]);
  await call({ kind: "trend_template", list: "My Office", frame: "weekly", near: true, params: { rs_min: 80 } });
  const near = site.tryPosts[1] as { spec: Record<string, any> };
  assert.deepEqual([near.spec.targets.map((x: { ticker: string }) => x.ticker), near.spec.frame, near.spec.mode, near.spec.params], [site.baskets[0].tickers, "weekly", "near", { aboveLowPct: 30, withinHighPct: 25, rsMin: 80, slopeMonths: 1 }]);
  assert.match((await call({ kind: "trend_template", tickers: ["AAA"], params: { rsMin: 80 } })).error!, /rsMin|Unrecognized/i, "a threshold the page doesn't have is refused, not dropped");
  await c.close();
});

/** run_page's arguments from a run's flat ones: `fresh` stays beside `run`, the run's own settings go under `settings`. */
function pageArgs(run: string, args: Record<string, unknown>): Record<string, unknown> {
  const { fresh, ...settings } = args;
  return { run, ...(fresh !== undefined ? { fresh } : {}), ...(Object.keys(settings).length ? { settings } : {}) };
}

test("pair_rank: Pair Rank run on names, the page's settings by name, each name's record", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("pair_rank", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const three = ["AAA", "BBB", "CCC"];
  assert.match((await call({})).error!, /give tickers or a saved list, one of the two/);
  assert.match((await call({ tickers: three, preset: "trend", judges: [{ id: "mom" }] })).error!, /a preset, judges or a composite, one of them/);
  assert.match((await call({ tickers: three, judges: [{ id: "mom" }], composite: "Mix" })).error!, /a preset, judges or a composite, one of them/);
  assert.match((await call({ tickers: three, composite: "Mix" })).error!, /no composite "Mix" saved on Pair Rank: none is saved \(save_pair_composite saves one\)/);
  assert.match((await call({ tickers: three, ladder: ["daily", "weekly"], frequency: "daily" })).error!, /frequency or ladder/);
  assert.match((await call({ tickers: three, min_group: 3 })).error!, /min_group goes with within/);
  assert.match((await call({ tickers: ["AAA", "BBB"] })).error!, /at least 3 names/);
  assert.match((await call({ tickers: three, preset: "nope" })).error!, /preset/i, "a preset the page doesn't have is refused");
  assert.match((await call({ tickers: three, judges: [{ id: "mom", colour: 1 }] })).error!, /colour|Unrecognized/i);
  // The run's answer as server/alerts/pageRuns.ts gives it.
  const data = {
    presetLabel: JUDGE_PRESETS[0].label, judges: [{ id: "mom", label: "Ratio momentum", weight: 1, sign: 1 }],
    settings: { aggregation: "mean", tau: 0.1, confMin: 0.5, freq: "daily", basis: "close", basisMode: "ratio", minBars: 126, combine: { rule: "mean", minAgree: 0, voteTau: 0.1 } },
    asked: 4, ranked: 3, lastDate: "2026-12-24", dropped: ["NEW"], leftOut: null,
    rows: [
      { t: "AAA", place: 1, score: 0.512345, wins: 2, losses: 0, neutral: 0, margin: 0.312345, agree: 1, best: "CCC", worst: "BBB", group: "", groupSize: 3, pooled: null },
      { t: "BBB", place: 2, score: 0.1, wins: 1, losses: 1, neutral: 0, margin: 0.05, agree: 1, best: "CCC", worst: "AAA", group: "", groupSize: 3, pooled: null },
      { t: "CCC", place: 3, score: -0.6, wins: 0, losses: 2, neutral: 0, margin: -0.4, agree: null, best: null, worst: "AAA", group: "", groupSize: 3, pooled: null },
    ],
    calls: [{ a: "AAA", b: "CCC", s: 0.612345 }], groups: null, consistency: 1, decidedPairs: 3, neutralPairs: 0,
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 3100, data };
  const got = (await call({ tickers: ["aaa", "BBB", "ccc", "NEW", "AAA"], calls: 1 })).data;
  assert.deepEqual(site.tryPosts, [{ screenId: "research-pair-rank", fresh: false, spec: { legs: ["AAA", "BBB", "CCC", "NEW"], cfg: {}, calls: 1 } }],
    "nothing asked: the run fills in the page's defaults (lib/pairRankSettings)");
  // A composite saved on the page, run as its Load sets it.
  const compPref = "reit-viz:pair-rank:composites", compWas = site.prefs.get(compPref);
  const mixSpecs = [{ id: "mom", weight: 2, sign: -1, params: { l1: 21 } }];
  site.prefs.set(compPref, { composites: [{ id: "cmp-a", name: "Mix", specs: mixSpecs, combine: { rule: "vote", minAgree: 0.5, voteTau: 0.1 }, savedAt: "2026-12-20T00:00:00.000Z" }, { id: "cmp-b", name: "Plain", specs: [{ id: "rsi", weight: 1, sign: 1 }], savedAt: "2026-12-21T00:00:00.000Z" }, { id: "cmp-c", name: "Empty", specs: [], savedAt: "2026-12-21T00:00:00.000Z" }] });
  const postsWas = [...site.tryPosts];
  site.tryPosts.length = 0;
  await call({ tickers: three, composite: "mix" });
  await call({ tickers: three, composite: "cmp-b" });
  assert.deepEqual(site.tryPosts.map((p) => p.spec.cfg), [{ composite: { specs: mixSpecs, combine: { rule: "vote", minAgree: 0.5, voteTau: 0.1 } } }, { composite: { specs: [{ id: "rsi", weight: 1, sign: 1 }] } }], "by name (case aside) or id; no combine stays the page's");
  assert.match((await call({ tickers: three, composite: "Empty" })).error!, /the composite "Empty" has no judges/);
  assert.match((await call({ tickers: three, composite: "nope" })).error!, /the saved ones are Mix \(cmp-a\), Plain \(cmp-b\), Empty \(cmp-c\)/);
  if (compWas === undefined) site.prefs.delete(compPref); else site.prefs.set(compPref, compWas);
  site.tryPosts.splice(0, site.tryPosts.length, ...postsWas);
  assert.deepEqual(got.rows[0], { place: 1, ticker: "AAA", score: 0.5123, won: 2, lost: 0, too_close: 0, average_margin: 0.3123, agreement: 1, best_pair: "CCC", worst_pair: "BBB" });
  assert.equal(got.rows[2].agreement, null, "no decided pair: nothing to agree with");
  assert.deepEqual(got.strongest_calls, [{ over: "AAA", under: "CCC", margin: 0.6123 }]);
  assert.deepEqual([got.judged_by, got.ranked, got.too_little_history, got.consistency, got.last_bar, got.data_to, got.seconds], [JUDGE_PRESETS[0].label, 3, ["NEW"], 1, "2026-12-24", "2026-12-24", 3]);
  assert.equal("left_out" in got || "groups" in got, false);
  assert.match(got.caution, /not shown that any judge predicts returns/);
  // Asked settings, by the page's own names.
  site.tryOutcome = { ok: true, ms: 10, data: {
    ...data, settings: { ...data.settings, within: { level: "subsector", minGroup: 3 } }, leftOut: { small: ["DDD"], unclassified: ["GLOB"] },
    groups: [{ label: "Office", size: 3, pairs: 3, consistency: 1, cyclic: 0, decided: 3 }], consistency: null,
    rows: data.rows.map((r) => ({ ...r, group: "Office", pooled: r.place })),
  } };
  const grouped = (await call({ list: "My Office", preset: "relval", within: "subsector", min_group: 3, aggregation: "copeland", min_bars: 252, include_forming: true, basis: "EV/EBITDA (FY1)", calls: 0 })).data;
  assert.deepEqual((site.tryPosts[1] as { spec: { legs: string[]; cfg: unknown } }).spec, {
    legs: site.baskets[0].tickers, calls: 0,
    cfg: { presetId: "relval", basis: "EV/EBITDA (FY1)", aggregation: "copeland", minBars: 252, partial: true, within: { level: "subsector", minGroup: 3 } },
  });
  assert.deepEqual(grouped.rows[0], { place: 1, ticker: "AAA", group: "Office", group_size: 3, pooled_place: 1, score: 0.5123, won: 2, lost: 0, too_close: 0, average_margin: 0.3123, agreement: 1, best_pair: "CCC", worst_pair: "BBB" });
  assert.deepEqual([grouped.groups, grouped.left_out, "strongest_calls" in grouped, "consistency" in grouped], [[{ group: "Office", names: 3, pairs: 3, consistency: 1 }], { group_too_small: ["DDD"], no_group: ["GLOB"] }, false, false]);
  await call({ tickers: three, judges: [{ id: "mom", params: { l1: 21 } }, { id: "rsi", sign: -1, weight: 0.5 }], ladder: ["weekly", "daily"], ladder_rule: "stack" });
  assert.deepEqual((site.tryPosts[2] as { spec: { cfg: unknown } }).spec.cfg, { judges: [{ id: "mom", params: { l1: 21 } }, { id: "rsi", sign: -1, weight: 0.5 }], ladder: { rungs: ["weekly", "daily"], rule: "stack" } });
  // A run that outlasts the call says so; a failed one says why.
  let open!: () => void;
  site.tryGate = new Promise<void>((r) => { open = r; });
  const waiting = (await call({ tickers: three, fresh: true })).data;
  assert.equal(waiting.running, true);
  assert.match(waiting.note, /call run_page again with the same arguments/);
  open();
  site.tryGate = null;
  await tryRuns.busy();
  site.tryOutcome = { ok: false, ms: 1000, error: "Pair Rank needs at least 3 names" };
  assert.match((await call({ tickers: ["AAA", "BBB", "ZZZ"], fresh: true })).error!, /the run failed after 1 s: Pair Rank needs at least 3 names/);
  const about = JSON.parse((await c.callTool({ name: "page_runs", arguments: { run: "pair_rank" } }) as { content: { text: string }[] }).content[0].text).about as string;
  for (const p of JUDGE_PRESETS) assert.ok(about.includes(`${p.id}: ${p.label.toLowerCase()}`), `the page's preset ${p.id} is offered by its label`);
  await c.close();
});

test("pair_rank_validate: Pair Rank's walk-forward on names, each set's record, the page's caution", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("pair_rank_validate", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const five = ["AAA", "BBB", "CCC", "DDD", "EEE"];
  assert.match((await call({ tickers: ["AAA", "BBB", "CCC", "DDD"] })).error!, /at least 5 legs to validate/);
  assert.match((await call({ tickers: five, all_presets: true, preset: "trend" })).error!, /leave preset and judges out/);
  assert.match((await call({ tickers: five, ladder: ["daily", "weekly"] })).error!, /the ladder's validation isn't in the connector yet/, "one bar size: a ladder is refused, not dropped");
  const ranking = (ic: number) => [
    { horizon: "1M", periods: 58, meanIc: ic, icT: 2.345678, hitRate: 0.62069, meanSpread: 0.0123456, annSpread: 0.1481472, spreadHit: 0.6 },
    { horizon: "3M", periods: 56, meanIc: ic / 2, icT: 1.1, hitRate: 0.55, meanSpread: 0.02, annSpread: 0.08, spreadHit: 0.5 },
  ];
  const stat = { mean: 0.01234, t: 1.234, tNW: 1.01, hit: 0.6, periods: 58 };
  const data = {
    presetLabel: JUDGE_PRESETS[0].label, judges: [{ id: "mom", label: "Ratio momentum", weight: 1, sign: 1 }], settings: { freq: "daily", basis: "close" }, years: 5,
    asked: 5, validated: 5, dropped: [], leftOut: null, groups: null,
    dates: { count: 60, first: "2022-01-31", last: "2026-11-30", every: "month-ends" }, horizons: ["1M", "3M"], best: 0,
    entries: [{
      label: JUDGE_PRESETS[0].label, presetId: "trend", tau: 0.1, confMin: 0.5, aggregation: "mean", names: 5, ms: 900, ranking: ranking(0.0812345),
      pairBook: { topKs: [10, 25], nameCap: 3, meanDecided: 8.04, meanExcessShare: 0.2345, horizons: [{ horizon: "1M", ic: { direct: stat, implied: stat, excess: stat }, top: { direct: [{ k: 10, ...stat, ann: 0.148 }] } }] },
      members: [{ label: "Ratio momentum", series: null, weight: 1, sign: 1, ranking: ranking(0.05) }],
      fit: { weights: [1, 0.4567], signs: [1, -1], members: ["mom", "maTrend"], oosIc: 0.0345, oosT: 1.5, oosPeriods: 40, inIc: 0.09 },
    }],
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 12_400, data };
  const got = (await call({ list: "Scratch", within: "subsector", years: 3, tickers: undefined })).error;
  assert.match(got!, /at least 5 legs/, "a saved list's names, counted as the page counts them");
  const out = (await call({ tickers: ["aaa", ...five.slice(1)] })).data;
  assert.deepEqual(site.tryPosts, [{ screenId: "research-pair-rank-validate", fresh: false, spec: { legs: five, cfg: {}, years: 5, allPresets: false } }], "the page's default five years");
  assert.deepEqual(out.sets[0].ranking[0], { horizon: "1M", dates: 58, mean_ic: 0.0812, ic_t: 2.35, ic_positive: 0.621, spread_per_period: 0.0123, spread_annual: 0.148, spread_positive: 0.6 });
  assert.deepEqual(out.sets[0].fitted_weights.proposal, [{ judge: "mom", weight: 1, sign: 1 }, { judge: "maTrend", weight: 0.457, sign: -1 }]);
  assert.deepEqual(out.sets[0].pair_book.horizons[0].top.direct, [{ pairs: 10, mean: 0.0123, t: 1.23, t_nw: 1.01, positive: 0.6, dates: 58, annual: 0.148 }]);
  assert.deepEqual([out.validated, out.dates.count, out.horizons, "strongest" in out.sets[0], out.seconds], [5, 60, ["1M", "3M"], false, 12]);
  assert.match(out.caution, /has not shown that any judge predicts returns/);
  await call({ tickers: five, all_presets: true, years: 2, frequency: "weekly", within: "sector", min_group: 3 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { legs: five, cfg: { freq: "weekly", within: { level: "sector", minGroup: 3 } }, years: 2, allPresets: true });
  await c.close();
});

test("pair_correlation, correlation_matrix, dislocation_scan: Correlation's tabs through a try, the page's own settings", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs(name, args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, data: { a: "AAA:close", b: "MACRO:DGS10", summary: { correlation: 0.31 } } };
  const pair = await call("pair_correlation", { a: "AAA", b: "MACRO:DGS10", window: 120, frequency: "weekly", lag: -3, sample: "5y", timeframes: true });
  assert.deepEqual(site.tryPosts[0], { screenId: "research-correlation-pair", fresh: false, spec: { a: "AAA", b: "MACRO:DGS10", window: 120, freq: "weekly", lag: -3, sample: "5y", timeframes: true } });
  assert.equal(pair.data.summary.correlation, 0.31, "the run's answer as it came");
  assert.match((await call("pair_correlation", { a: "AAA", b: "AAA" })).error!, /two different series/);
  assert.match((await call("pair_correlation", { a: "AAA", b: "x/../y" })).error!, /not a series/);
  assert.match((await call("pair_correlation", { a: "AAA", b: "BBB", mode: "ranks" })).error!, /invalid/i, "the page's modes only");

  site.tryOutcome = { ok: true, ms: 900, data: { path: "matrix", names: 2 } };
  await call("correlation_matrix", { list: "Scratch", metric: "P/FFO FY2", frequency: "monthly", clusters: 3 });
  assert.deepEqual(site.tryPosts[1], { screenId: "research-correlation-matrix", fresh: false, spec: { specs: site.baskets.find((b) => b.name === "Scratch")!.tickers.map((t) => `${t}:P/FFO FY2`), freq: "monthly", clusters: 3 } }, "a saved list's members on its metric");
  await call("correlation_matrix", { series: ["AAA", "BBB:Dividend Yield", "MACRO:DGS10", "AAA"] });
  assert.deepEqual((site.tryPosts[2] as { spec: { specs: string[] } }).spec.specs, ["AAA", "BBB:Dividend Yield", "MACRO:DGS10"]);
  assert.match((await call("correlation_matrix", { series: ["AAA"], list: "Scratch" })).error!, /one of the two/);
  assert.match((await call("correlation_matrix", { series: ["AAA", "BBB"], metric: "close" })).error!, /metric goes with a list/);
  assert.match((await call("correlation_matrix", { series: ["AAA"] })).error!, /two series or more/);

  site.tryOutcome = { ok: true, ms: 700, data: { path: "group", names: 3, rows: [] } };
  await call("dislocation_scan", { tickers: ["aaa", "BBB", "ZZZ"], mode: "spreadZ", base: "weekly", z: 2, top: 10 });
  assert.deepEqual(site.tryPosts[3], { screenId: "research-correlation-dislocation", fresh: false, spec: {
    names: [{ ticker: "AAA", inWorkbook: true, subindustry: "Office REITs" }, { ticker: "BBB", inWorkbook: true, subindustry: "Office REITs" }, { ticker: "ZZZ", inWorkbook: false }],
    mode: "spreadZ", zTh: 2, base: "weekly", top: 10,
  } }, "each name's workbook place and subindustry, as the tab's scope gives them");
  assert.match((await call("dislocation_scan", { tickers: ["AAA"] })).error!, /Need at least 2 tickers/);
  let open!: () => void;
  site.tryGate = new Promise<void>((r) => { open = r; });
  const waiting = (await call("dislocation_scan", { list: "Scratch", fresh: true })).data;
  assert.equal(waiting.running, true);
  assert.match(waiting.note, /call run_page again with the same arguments/);
  open();
  site.tryGate = null;
  await tryRuns.busy();
  site.tryOutcome = { ok: false, ms: 1000, error: "Need at least 2 tickers in scope." };
  assert.match((await call("pair_correlation", { a: "AAA", b: "CCC", fresh: true })).error!, /Need at least 2 tickers in scope/, "a failed run says why");
  await c.close();
});

test("analogs: the Analogs page through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("analogs", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 600, data: { subject: "AAA", horizons: ["1W"], sets: [] } };
  const out = (await call({ ticker: "aaa" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-analogs", fresh: false, spec: { ticker: "AAA", freq: "daily" } }, "the page's defaults are the run's");
  assert.equal(out.subject, "AAA");
  await call({ ticker: "AAA", frequency: "weekly", as_of: "2024-06-28", benchmark: "bbb", regime: false, conditions: [{ measure: "rsi", params: { period: 10, tf: "M" }, mode: "decile" }] });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", freq: "weekly", asOf: "2024-06-28", bench: "BBB", regime: null, conditions: [{ measure: "rsi", params: { period: 10, tf: "M" }, mode: "decile" }] });
  await call({ ticker: "AAA", pair_with: "ccc", regime: { series: "DGS10", mode: "level", level: 4 } });
  assert.deepEqual((site.tryPosts[2] as { spec: unknown }).spec, { ticker: "AAA", pairB: "CCC", freq: "daily", regime: { series: "DGS10", mode: "level", months: 3, level: 4 } });
  assert.match((await call({ ticker: "AAA", pair_with: "CCC", benchmark: "BBB" })).error!, /a pair is read on its own ratio/);
  assert.match((await call({ ticker: "AAA", benchmark: "BBB", outcome: "P/FFO FY2" })).error!, /benchmark is for price returns/);
  assert.match((await call({ ticker: "AAA", conditions: [{ measure: "rsi", size: 3 }] })).error!, /size|unrecognized/i, "a condition's unknown field is refused, not dropped");
  assert.match((await call({ ticker: "x/../y" })).error!, /not a ticker/);
  await c.close();
});

test("similar_setups: the Similar Setups page through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("similar_setups", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 600, data: { subject: "AAA", mode: "single", matched: 20 } };
  const D = { perName: false, algo: "knn", n: 20, exclusion: 252, lookbackBars: 0, dtwWindow: 60, kernelH: 0, regimeK: 5, consensus: false, matches: 20 };
  const out = (await call({ ticker: "aaa" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-similar-setups", fresh: false, spec: { ticker: "AAA", ...D } }, "the page's defaults are the run's");
  assert.equal(out.subject, "AAA");
  await call({ ticker: "aaa/bbb", algorithm: "kernel", neighbors: 50, kernel_h: 1.5, consensus: true, presets: ["Trend", "Momentum"] });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA/BBB", ...D, algo: "kernel", n: 50, kernelH: 1.5, consensus: true, presets: ["Trend", "Momentum"] });
  await call({ list: "scratch", per_name: true, features: ["ret20", "m:z252:P/FFO FY2"], exclude_last: 126, lookback: 1260 });
  assert.deepEqual((site.tryPosts[2] as { spec: unknown }).spec, { list: "Scratch", ...D, perName: true, features: ["ret20", "m:z252:P/FFO FY2"], exclusion: 126, lookbackBars: 1260 }, "the saved list by its own name");
  await call({ tickers: ["aaa", "bbb", "aaa"], algorithm: "regime", regime_k: 8 });
  assert.deepEqual((site.tryPosts[3] as { spec: unknown }).spec, { group: ["AAA", "BBB"], ...D, algo: "regime", regimeK: 8 });
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /give one of: ticker/);
  assert.match((await call({ ticker: "AAA", list: "Scratch" })).error!, /give one of/);
  assert.match((await call({ ticker: "AAA/BBB", pair_with: "CCC" })).error!, /A\/B or a ticker with pair_with/);
  assert.match((await call({ ticker: "AAA", per_name: true })).error!, /per_name goes with a list or tickers/);
  assert.match((await call({ ticker: "AAA", features: ["rsi99"] })).error!, /no feature "rsi99"/);
  assert.match((await call({ list: "nope" })).error!, /no basket named "nope"/);
  assert.match((await call({ ticker: "AAA", neighbors: 25 })).error!, /neighbors/, "only the page's choices");
  assert.match((await call({ ticker: "AAA", presets: ["Nope"] })).error!, /presets\.0/);
  assert.match((await call({ ticker: "x/../y" })).error!, /not a ticker/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("setups_screen: the Setups Screener through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("setups_screen", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 600, data: { names: 2, rows: [] } };
  const D = { algo: "knn", n: 20, exclusion: 252, dtwWindow: 60, kernelH: 0, regimeK: 5, bars: "daily", horizon: "3M", consensus: false, top: 50 };
  const out = (await call({ tickers: ["aaa", "bbb", "aaa"] })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-setups-screen", fresh: false, spec: { tickers: ["AAA", "BBB"], ...D } }, "the page's defaults are the run's");
  assert.equal(out.names, 2);
  await call({ list: "my office", consensus: true, presets: ["Trend"], horizon: "1Y", bars: "weekly", as_of: "2024-06-28", algorithm: "dtw", dtw_window: 120, top: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { tickers: ["AAA", "BBB"], ...D, algo: "dtw", dtwWindow: 120, bars: "weekly", asOf: "2024-06-28", horizon: "1Y", consensus: true, presets: ["Trend"], top: 5 }, "a saved list's names");
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /give tickers or a saved list/);
  assert.match((await call({ tickers: ["AAA"], list: "Scratch" })).error!, /give tickers or a saved list/);
  assert.match((await call({ tickers: ["AAA"], features: ["rsi99"] })).error!, /no feature "rsi99"/);
  assert.match((await call({ tickers: ["AAA"], kernel_h: 0.7 })).error!, /kernel_h/);
  assert.match((await call({ tickers: ["AAA"], horizon: "2Y" })).error!, /horizon/);
  assert.match((await call({ list: "nope" })).error!, /no basket named "nope"/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("sigma_snapshot: Sigma Snapshot through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("sigma_snapshot", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { mode: "live", names: 3, rows: [] } };
  const D = { mode: "live", freq: "daily", lookback: 90, horizon: 1, period: 5, sort: "absSigmaMove", dir: "desc", top: 100 };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-sigma-snapshot", fresh: false, spec: D }, "nothing asked: the whole workbook on the page's defaults");
  assert.equal(out.names, 3);
  await call({ tickers: ["aaa", "bbb", "aaa"], pairs: ["aaa/bbb"], list: "my office", mode: "period", period: 21, bars: "weekly", lookback: 252, metric: "P/FFO (FY1)", change: "level", sort: "percentile", dir: "asc", top: 10 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    mode: "period", tickers: ["AAA", "BBB"], pairs: ["AAA/BBB"], list: { name: "My Office", tickers: ["AAA", "BBB"] },
    freq: "weekly", lookback: 252, horizon: 1, period: 21, metric: "P/FFO (FY1)", change: "level", sort: "percentile", dir: "asc", top: 10,
  }, "names, pairs, a saved list's names, and the page's settings by name");
  const posts = site.tryPosts.length;
  assert.match((await call({ lookback: 45 })).error!, /lookback/);
  assert.match((await call({ horizon: 3 })).error!, /horizon/);
  assert.match((await call({ mode: "earnings" })).error!, /mode/);
  assert.match((await call({ change: "level" })).error!, /change is for a metric/);
  assert.match((await call({ pairs: ["AAA"] })).error!, /pairs/);
  assert.match((await call({ pairs: ["AAA/B%D"] })).error!, /not a ticker: B%D/);
  assert.match((await call({ list: "nope" })).error!, /no basket named "nope"/);
  assert.match((await call({ sort: "nope" })).error!, /sort/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("price_action: Price action through a try, the page's conditions by their own names, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("price_action", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { mode: "single", events: 12, stats: [] } };
  const D = { combine: "AND", bars: "daily", sort: "edge", dir: "desc", events: 50, top: 100 };
  const out = (await call({ ticker: "aaa" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-price-action", fresh: false, spec: { ticker: "AAA", ...D } }, "one name on the page's defaults");
  assert.equal(out.events, 12);
  const conditions = [{ type: "sigma", sigma: 1.5, sigmaDirection: "down" }, { type: "earnings", withinBars: 3 }];
  await call({ tickers: ["aaa", "bbb", "aaa"], conditions, combine: "OR", bars: "weekly", outcome: "P/FFO (FY1)", change: "level", horizon: 13, sort: "mean", dir: "asc", top: 10 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    tickers: ["AAA", "BBB"], conditions, combine: "OR", bars: "weekly", outcome: "P/FFO (FY1)", change: "level", horizon: 13, sort: "mean", dir: "asc", events: 50, top: 10,
  }, "a group, the page's conditions in its own field names, and its settings");
  await call({ list: "my office" });
  assert.deepEqual((site.tryPosts[2] as { spec: { list: unknown } }).spec.list, { name: "My Office", tickers: ["AAA", "BBB"] });
  await call({ ticker: "aaa", pair_with: "bbb" });
  assert.deepEqual((site.tryPosts[3] as { spec: Record<string, unknown> }).spec, { ticker: "AAA", pairB: "BBB", ...D });
  await call({ pairs: ["aaa/bbb"] });
  assert.deepEqual((site.tryPosts[4] as { spec: { pairs: unknown } }).spec.pairs, ["AAA/BBB"]);
  const posts = site.tryPosts.length;
  assert.match((await call({ ticker: "AAA", tickers: ["BBB"] })).error!, /one subject/);
  assert.match((await call({ pair_with: "BBB" })).error!, /pair_with goes with ticker/);
  assert.match((await call({ ticker: "AAA", change: "pct" })).error!, /change is for an outcome metric/);
  assert.match((await call({ ticker: "AAA", pair_with: "BBB", outcome: "P/FFO (FY1)" })).error!, /a pair stays on its ratio's price/);
  assert.match((await call({ pairs: ["AAA/B%D"] })).error!, /not a ticker: B%D/);
  assert.match((await call({ ticker: "A%A" })).error!, /not a ticker: A%A/);
  assert.match((await call({ conditions: [{ type: "nope" }] })).error!, /conditions\.0\.type/);
  assert.match((await call({ conditions: [{ type: "sigma", sigmaz: 2 }] })).error!, /no setting "sigmaz"/);
  assert.match((await call({ list: "nope" })).error!, /no basket named "nope"/);
  assert.match((await call({ sort: "nope" })).error!, /sort/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("rank_matrix: Rank Matrix through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("rank_matrix", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { names: 40, rows: [] } };
  const D = { levelCounts: true, minHave: 3, onlySplits: false, sort: "agreement", dir: "desc", validate: false, top: 100 };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-rank-matrix", fresh: false, spec: D }, "nothing asked: the whole workbook on the page's defaults");
  assert.equal(out.names, 40);
  const eight = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a1"];
  await call({ tickers: eight, columns: ["strength", "level"], level_counts: false, min_have: 2, only_splits: true, sort: "strength", dir: "asc", validate: true, top: 10 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    tickers: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8"], columns: ["strength", "level"], levelCounts: false, minHave: 2, onlySplits: true, sort: "strength", dir: "asc", validate: true, top: 10,
  }, "a group and the page's settings by name");
  await call({ list: "my office" });
  assert.deepEqual((site.tryPosts[2] as { spec: { list: unknown } }).spec.list, { name: "My Office", tickers: ["AAA", "BBB"] });
  const posts = site.tryPosts.length;
  assert.match((await call({ tickers: eight, list: "my office" })).error!, /one group/);
  assert.match((await call({ tickers: ["A1", "A2"] })).error!, /tickers/);
  assert.match((await call({ columns: ["nope"] })).error!, /columns/);
  assert.match((await call({ sort: "course" })).error!, /sort/);
  assert.match((await call({ min_have: 0 })).error!, /min_have/);
  assert.match((await call({ list: "nope" })).error!, /no basket named "nope"/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("rank_matrix_pairs: Rank Matrix's Pairs tab through a try, the tab's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("rank_matrix_pairs", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { pairs: 120, rows: [] } };
  const D = { peers: "subindustry", book: "newest", minHave: 2, onlyConflict: false, sort: "consensus", dir: "desc", validate: false, top: 100 };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-rank-matrix-pairs", fresh: false, spec: D }, "nothing asked: the whole workbook on the tab's defaults");
  assert.equal(out.pairs, 120);
  await call({ tickers: ["a1", "b2", "a1"], peers: "any", book: "2026-12-20", min_have: 1, only_conflicts: true, sort: "disloc", dir: "asc", validate: true, top: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    tickers: ["A1", "B2"], peers: "any", book: "2026-12-20", minHave: 1, onlyConflict: true, sort: "disloc", dir: "asc", validate: true, top: 5,
  }, "a group and the tab's settings by name");
  await call({ list: "my office", book: "none" });
  assert.deepEqual((site.tryPosts[2] as { spec: { list: unknown; book: string } }).spec.list, { name: "My Office", tickers: ["AAA", "BBB"] });
  const posts = site.tryPosts.length;
  assert.match((await call({ tickers: ["A1", "B2"], list: "my office" })).error!, /one group/);
  assert.match((await call({ tickers: ["A1"] })).error!, /tickers/);
  assert.match((await call({ peers: "all" })).error!, /peers/);
  assert.match((await call({ book: "latest" })).error!, /book/);
  assert.match((await call({ min_have: 5 })).error!, /min_have/);
  assert.match((await call({ sort: "chart" })).error!, /sort/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("ranking: Ranking's Table and Validate through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("ranking", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { ranked: 40, rows: [] } };
  const out = (await call({ template: "Ridge Ranker" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-ranking", fresh: false, spec: { template: "Ridge Ranker", level: "subindustry", reading: "value", top: 100, validate: false } }, "a template on the page's defaults");
  assert.equal(out.ranked, 40);
  await call({
    metrics: ["P/FFO FY2", "Dividend Yield"], weights: { "P/FFO FY2": 2 }, lower_is_better: ["P/FFO FY2"], as_of: "2026-06-30", avg_days: 5, history: 500, level: "industry",
    tickers: ["a1", "b2", "a1"], sort: "Dividend Yield", reading: "group_percentile", dir: "desc", top: 5, validate: { every: "quarterly", within: "sector", buckets: 3 },
  });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    metrics: ["P/FFO FY2", "Dividend Yield"], weights: { "P/FFO FY2": 2 }, lowerIsBetter: ["P/FFO FY2"], asOf: "2026-06-30", avgDays: 5, history: 500, level: "industry",
    tickers: ["A1", "B2"], sort: "Dividend Yield", reading: "group_percentile", dir: "desc", top: 5,
    validate: { years: 5, every: "quarterly", within: "sector", alpha: 1, tsWindow: 504, buckets: 3 },
  }, "metrics, weights, signs, a group and the Validate tab's settings by name, its defaults filled in");
  await call({ template: "Seasonal", list: "my office", validate: true });
  const sp = (site.tryPosts[2] as { spec: { list: unknown; validate: unknown } }).spec;
  assert.deepEqual(sp.list, { name: "My Office", tickers: ["AAA", "BBB"] });
  assert.equal(sp.validate, true);
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /a template or metrics/);
  assert.match((await call({ template: "Ridge Ranker", tickers: ["A1"], list: "my office" })).error!, /one group/);
  assert.match((await call({ template: "Ridge Ranker", level: "country" })).error!, /level/);
  assert.match((await call({ template: "Ridge Ranker", as_of: "June" })).error!, /as_of/);
  assert.match((await call({ template: "Ridge Ranker", reading: "rank" })).error!, /reading/);
  assert.match((await call({ template: "Ridge Ranker", validate: { years: 20 } })).error!, /validate/);
  assert.match((await call({ template: "Ridge Ranker", validate: { every: "daily" } })).error!, /validate/);
  assert.match((await call({ template: "Ridge Ranker", validate: { lambda: 1 } })).error!, /validate/);
  assert.match((await call({ template: "Ridge Ranker", weights: { "P/FFO FY2": -1 } })).error!, /weights/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("val_rerate: Re-rate and Residence's table through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("val_rerate", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { mode: "names", rows: [] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-val-rerate", fresh: false, spec: {
    metrics: ["P/FFO FY2"], anchor: "percent", move: 20, maType: "EMA", maPeriod: 200, maOn: "price", lookback: "5Y", basis: "trailing", horizon: "3M",
    families: ["rerate", "time"], tailBars: "daily", pairs: false, pairBasis: "price", sort: "rich", dir: "desc", top: 100,
  } }, "the page's defaults");
  assert.equal(out.mode, "names");
  await call({ metrics: ["P/FFO FY2", "Dividend Yield"], anchor: "indicator", ma_type: "HMA", ma_period: 50, ma_on: "metric", lookback: 900, basis: "expanding", horizon: "6M",
    families: ["level", "tails"], tail_bars: "monthly", pinned: ["A1/B2"], list: "my office", group: { level: "sector", name: "Office" }, sort: "z", sort_metric: "Dividend Yield", dir: "asc", top: 7 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    metrics: ["P/FFO FY2", "Dividend Yield"], anchor: "indicator", move: 20, maType: "HMA", maPeriod: 50, maOn: "metric", lookback: 900, basis: "expanding", horizon: "6M",
    families: ["level", "tails"], tailBars: "monthly", pairs: false, pairBasis: "price", pinned: ["A1/B2"],
    list: { name: "My Office", tickers: ["AAA", "BBB"] }, group: { level: "sector", name: "Office" }, sort: "z", sortMetric: "Dividend Yield", dir: "asc", top: 7,
  }, "the page's settings by name");
  await call({ pairs: true, pair_basis: "multiple", tickers: ["a1", "b2"] });
  assert.deepEqual((site.tryPosts[2] as { spec: { pairs: boolean; tickers: string[] } }).spec.tickers, ["A1", "B2"]);
  const posts = site.tryPosts.length;
  assert.match((await call({ tickers: ["A1"], list: "my office" })).error!, /one group/);
  assert.match((await call({ anchor: "levels" })).error!, /anchor/);
  assert.match((await call({ lookback: "4Y" })).error!, /lookback/);
  assert.match((await call({ lookback: 10 })).error!, /lookback/);
  assert.match((await call({ horizon: "2M" })).error!, /horizon/);
  assert.match((await call({ ma_type: "XMA" })).error!, /ma_type/);
  assert.match((await call({ families: ["bogus"] })).error!, /families/);
  assert.match((await call({ pinned: ["A1"] })).error!, /pinned/);
  assert.match((await call({ group: { level: "country", name: "US" } })).error!, /group/);
  assert.match((await call({ move: -100 })).error!, /move/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("bull_bear: the Workbench's Bull / Bear through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("bull_bear", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { view: "all names", rows: [] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-bull-bear", fresh: false, spec: {
    period: "FY1", band: "20/80", horizon: "12M", lookback: "10Y", peers: "subindustry", rateMove: "hist", widenBear: 1.5, anchors: false, sort: "rr", top: 100,
  } }, "the page's defaults");
  assert.equal(out.view, "all names");
  await call({ ticker: "aaa", period: "FY2", band: "10/90", horizon: "6M", lookback: "Max", peers: "sector", rate_move: 100, widen_bear: 1, anchors: true, sort: "m0", dir: "asc", top: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    period: "FY2", band: "10/90", horizon: "6M", lookback: "Max", peers: "sector", rateMove: 100, widenBear: 1, ticker: "aaa", anchors: true, sort: "m0", dir: "asc", top: 5,
  }, "the page's settings by name; the run reads the ticker against the workbook");
  await call({ list: "my office", group: { level: "sector", name: "Office" } });
  assert.deepEqual((site.tryPosts[2] as { spec: { list: unknown; group: unknown } }).spec.list, { name: "My Office", tickers: ["AAA", "BBB"] });
  await call({ tickers: ["a1", "b2"] });
  assert.deepEqual((site.tryPosts[3] as { spec: { tickers: string[] } }).spec.tickers, ["A1", "B2"]);
  const posts = site.tryPosts.length;
  assert.match((await call({ ticker: "AAA", list: "my office" })).error!, /one group/);
  assert.match((await call({ period: "FY3" })).error!, /period/);
  assert.match((await call({ band: "30/70" })).error!, /band/);
  assert.match((await call({ horizon: "2Y" })).error!, /horizon/);
  assert.match((await call({ lookback: "3Y" })).error!, /lookback/);
  assert.match((await call({ peers: "country" })).error!, /peers/);
  assert.match((await call({ rate_move: 75 })).error!, /rate_move/);
  assert.match((await call({ widen_bear: 2 })).error!, /widen_bear/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("attribution: the Workbench's Attribution through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("attribution", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { view: "table", rows: [] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-attribution", fresh: false, spec: {
    basis: "auto", period: "FY2", window: "1Y", rollAdjust: true, sort: "multipleShare", dir: "desc", top: 100,
  } }, "the page's defaults");
  assert.equal(out.view, "table");
  await call({ symbol: "aaa/bbb", basis: "FFO", period: "FY1", window: 40, frequency: "weekly", rolling: 13, roll_adjust: false });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    symbol: "aaa/bbb", basis: "FFO", period: "FY1", window: 40, frequency: "weekly", rolling: 13, rollAdjust: false, sort: "multipleShare", dir: "desc", top: 100,
  }, "the page's settings by name; the run reads the symbol (a pair too)");
  await call({ list: "my office", group: { level: "sector", name: "Office" }, window: "YTD", sort: "ticker", dir: "asc", top: 5 });
  const s2 = (site.tryPosts[2] as { spec: { list: unknown; group: unknown; window: string; sort: string } }).spec;
  assert.deepEqual([s2.list, s2.group, s2.window, s2.sort], [{ name: "My Office", tickers: ["AAA", "BBB"] }, { level: "sector", name: "Office" }, "YTD", "ticker"]);
  await call({ tickers: ["a1", "b2"] });
  assert.deepEqual((site.tryPosts[3] as { spec: { tickers: string[] } }).spec.tickers, ["A1", "B2"]);
  const posts = site.tryPosts.length;
  assert.match((await call({ symbol: "AAA", tickers: ["BBB"] })).error!, /one group/);
  assert.match((await call({ period: "FY3" })).error!, /period/);
  assert.match((await call({ basis: "NAV" })).error!, /basis/);
  assert.match((await call({ window: "2W" })).error!, /window/);
  assert.match((await call({ window: 1 })).error!, /window/);
  assert.match((await call({ frequency: "hourly" })).error!, /frequency/);
  assert.match((await call({ rolling: 1 })).error!, /rolling/);
  assert.match((await call({ sort: "nope" })).error!, /sort/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("rv_track_record: the Premium / Discount lens's verdict through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("rv_track_record", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { verdict: "Neutral", track_record: null } };
  const out = (await call({ ticker: "aaa" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-pd-verdict", fresh: false, spec: {
    compare: "peer", ticker: "AAA", level: "subindustry", weighting: "capWeighted", valMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth", band: 0.2,
  } }, "the lens's defaults");
  assert.equal(out.verdict, "Neutral");
  await call({ compare: "ticker", ticker: "aaa", vs: "bbb", band: 0.35, val_metric: "P/AFFO FY2", growth_metric: "FY1 FFO Growth" });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    compare: "ticker", ticker: "AAA", level: "subindustry", vs: "BBB", weighting: "capWeighted", valMetric: "P/AFFO FY2", growthMetric: "FY1 FFO Growth", band: 0.35,
  });
  await call({ compare: "basket", ticker: "aaa", list: "my office", level: "sector", peer_value: "Office" });
  const s2 = (site.tryPosts[2] as { spec: { list: unknown; level: string; peerValue: string } }).spec;
  assert.deepEqual([s2.list, s2.level, s2.peerValue], [{ name: "My Office", tickers: ["AAA", "BBB"] }, "sector", "Office"], "the run refuses peer_value off compare: peer");
  await call({ compare: "group", group_a: { level: "sector", name: "Office" }, group_b: { list: "my office" } });
  const s3 = (site.tryPosts[3] as { spec: { groupA: unknown; groupB: unknown } }).spec;
  assert.deepEqual([s3.groupA, s3.groupB], [{ level: "sector", name: "Office" }, { list: { name: "My Office", tickers: ["AAA", "BBB"] } }]);
  const posts = site.tryPosts.length;
  assert.match((await call({ compare: "pairs" })).error!, /compare/);
  assert.match((await call({ band: 0.3 })).error!, /band/);
  assert.match((await call({ level: "country" })).error!, /level/);
  assert.match((await call({ weighting: "mean" })).error!, /weighting/);
  assert.match((await call({ compare: "group", group_a: { level: "sector", list: "my office" } })).error!, /a level and name, or a list: not both/);
  assert.match((await call({ compare: "group", group_a: { tickers: ["AAA"] } })).error!, /group_a/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("metric_regression: Correlation's Regression tab through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("metric_regression", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { verdict: "The link isn't distinguishable from zero here.", names: [] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-regression", fresh: false, spec: {
    xKind: "metric", xMetric: "FFO FY2", xMacro: "DGS10", xTicker: "SPY", xTickerMetric: "close", yMetric: "P/FFO FY2", move: 1, names: "group",
    window: 1, lag: 0, peers: true, trim: 0.02, side: "all", fromYear: null, roll: true, top: 50,
  } }, "the panel's defaults");
  assert.equal(out.verdict, "The link isn't distinguishable from zero here.");
  assert.ok(out.data_to);
  await call({ x_kind: "macro", x_macro: "DGS10", y_metric: "close", move: 0.25, group: { level: "sector", name: "Office" }, focus: "aaa", window: 3, lag: -1, outliers: 0.05, side: "down", history: 10, vs_peers: false, roll: false, top: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    xKind: "macro", xMetric: "FFO FY2", xMacro: "DGS10", xTicker: "SPY", xTickerMetric: "close", yMetric: "close", move: 0.25, names: "group", focus: "aaa",
    group: { level: "sector", value: "Office" }, window: 3, lag: -1, peers: false, trim: 0.05, side: "down", fromYear: 10, roll: false, top: 5,
  });
  const onList = (await call({ list: "my office", x_change: "level", y_change: "pct" })).data;
  const s2 = (site.tryPosts[2] as { spec: { group: unknown; xChange: string; yChange: string } }).spec;
  assert.deepEqual([s2.group, s2.xChange, s2.yChange], [{ tickers: ["AAA", "BBB"] }, "level", "pct"]);
  assert.equal(onList.list, "My Office");
  await call({ tickers: ["aaa", "bbb", "ccc"] });
  assert.deepEqual((site.tryPosts[3] as { spec: { group: unknown } }).spec.group, { tickers: ["AAA", "BBB", "CCC"] });
  await call({ names: "one", focus: "bbb", x_kind: "ticker", x_ticker: "QQQ", x_ticker_metric: "close", x_ticker_change: "pct" });
  const s4 = (site.tryPosts[4] as { spec: Record<string, unknown> }).spec;
  assert.deepEqual([s4.names, s4.focus, s4.group, s4.xKind, s4.xTicker, s4.xTickerChange], ["one", "bbb", undefined, "ticker", "QQQ", "pct"]);
  const posts = site.tryPosts.length;
  assert.match((await call({ window: 2 })).error!, /window/);
  assert.match((await call({ lag: 4 })).error!, /lag/);
  assert.match((await call({ outliers: 0.03 })).error!, /outliers/);
  assert.match((await call({ side: "both" })).error!, /side/);
  assert.match((await call({ history: 7 })).error!, /history/);
  assert.match((await call({ x_kind: "basket" })).error!, /x_kind/);
  assert.match((await call({ list: "my office", tickers: ["AAA"] })).error!, /one group: tickers, list or group/);
  assert.match((await call({ names: "one", focus: "AAA", group: { level: "sector", name: "Office" } })).error!, /names: one reads focus alone/);
  assert.match((await call({ group: { level: "country", name: "US" } })).error!, /level/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("driver_scan: Correlation's Drivers tab through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("driver_scan", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { factors: 3, rows: [] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-driver-scan", fresh: false, spec: { ticker: "SPG", targetMode: "1d", includeMacro: true, includeBaskets: false, minObs: 60, top: 30 } }, "the page's defaults");
  assert.equal(out.factors, 3);
  await call({ ticker: "aaa", target: "21d", include_lists: true, include_macro: false, min_obs: 120, top: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "aaa", targetMode: "21d", includeMacro: false, includeBaskets: true, minObs: 120, top: 5 });
  await call({ list: "My Office", target: "price" });
  assert.deepEqual((site.tryPosts[2] as { spec: unknown }).spec, { basket: "My Office", targetMode: "price", includeMacro: true, includeBaskets: false, minObs: 60, top: 30 }, "a list by its name or id: the run looks it up as the page does");
  const posts = site.tryPosts.length;
  assert.match((await call({ ticker: "AAA", list: "My Office" })).error!, /a ticker or a list, one of the two/);
  assert.match((await call({ target: "2d" })).error!, /target/);
  assert.match((await call({ min_obs: 5 })).error!, /min_obs/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("pair_detail and pair_signals: Pairs › Compare through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (run: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs(run, args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { pair: "ESS/MAA", now: { z: 1.2 } } };
  const out = (await call("pair_detail", {})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-pair-detail", fresh: false, spec: {
    metricA: "close", every: "none", zWindow: 60, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52, statsFreq: "daily", distWindow: "all", distBins: 30,
  } }, "the page's defaults: the run fills in its starting pair");
  assert.equal(out.now.z, 1.2);
  assert.ok(out.data_to);
  await call("pair_detail", { a: "aaa", list_b: "My Office", metric: "P/FFO FY2", metric_b: "P/AFFO FY2", z_window: 20, stats_on: "weekly", dist_window: "3y", dist_bins: 12, dist_bars: "monthly", every: "month", years: 2 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    a: "aaa", listB: "My Office", metricA: "P/FFO FY2", metricB: "P/AFFO FY2", every: "month", years: 2, zWindow: 20, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52,
    statsFreq: "weekly", distWindow: "3y", distBins: 12, distBars: "monthly",
  });
  await call("pair_signals", { list_a: "My Office", b: "bbb", signal: "ols_z", analog_bars: "monthly" });
  assert.deepEqual(site.tryPosts[2], { screenId: "research-pair-signals", fresh: false, spec: { listA: "My Office", b: "bbb", metricA: "close", every: "none", signal: "ols_z", analogBars: "monthly" } });
  const posts = site.tryPosts.length;
  assert.match((await call("pair_detail", { a: "AAA", list_a: "My Office" })).error!, /leg A: a ticker or a list, one of the two/);
  assert.match((await call("pair_signals", { b: "AAA", list_b: "My Office" })).error!, /leg B: a ticker or a list, one of the two/);
  assert.match((await call("pair_detail", { z_window: 1 })).error!, /z_window/);
  assert.match((await call("pair_detail", { stats_on: "hourly" })).error!, /stats_on/);
  assert.match((await call("pair_detail", { dist_window: "2y" })).error!, /dist_window/);
  assert.match((await call("pair_detail", { dist_bins: 100 })).error!, /dist_bins/);
  assert.match((await call("pair_signals", { signal: "rsi" })).error!, /signal/);
  assert.match((await call("pair_signals", { every: "day" })).error!, /every/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("basket_performance: only the settings given reach the run, so a preset's stand; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("basket_performance", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { baskets: 12, period: "3M" } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-basket-performance", fresh: false, spec: {} }, "nothing given, nothing sent: the run starts from the page's defaults");
  assert.equal(out.baskets, 12);
  assert.ok(out.data_to);
  await call({ preset: "Year to date", sets: ["Sector", "My baskets"], period: "custom", custom_start: "2026-06-01", weighting: "equal", bench: "VNQ", sort_by: "move_z", dir: "asc", basket: "Office", metric: "P/AFFO FY2", limit: 5, splits: true, search: "of" });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { preset: "Year to date", sets: ["Sector", "My baskets"], period: "custom", custom_start: "2026-06-01", weighting: "equal", bench: "VNQ", sort_by: "move_z", dir: "asc", basket: "Office", metric: "P/AFFO FY2", limit: 5, splits: true, search: "of" });
  const posts = site.tryPosts.length;
  assert.match((await call({ period: "2Y" })).error!, /period/);
  assert.match((await call({ custom_start: "June" })).error!, /custom_start/);
  assert.match((await call({ weighting: "cap" })).error!, /weighting/);
  assert.match((await call({ sort_by: "alpha" })).error!, /sort_by/);
  assert.match((await call({ limit: 0 })).error!, /limit/);
  assert.match((await call({ sets: "Sector" })).error!, /sets/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("rates_forward: Rates Forward through a try, on the page's weekly points unless asked; its refusal", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("rates_forward", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { as_of: "2026-12-24", convexity: { score: 12.5, regime: "Mixed / Neutral" } } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-rates-forward", fresh: false, spec: { score_freq: "weekly", history: false } }, "the page's points as it opens");
  assert.equal(out.convexity.regime, "Mixed / Neutral");
  assert.ok(out.data_to);
  await call({ score_freq: "monthly", history: true });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { score_freq: "monthly", history: true });
  const posts = site.tryPosts.length;
  assert.match((await call({ score_freq: "hourly" })).error!, /score_freq/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("pair_ratios: Pair Rank's Ratios through a try, the tab's settings as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("pair_ratios", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { as_of: "2026-12-24", pairs: 3, rows: [{ pair: "A/B", z: 2.1 }] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], {
    screenId: "research-pair-ratios", fresh: false,
    spec: { metric: "close", lookback: "252", z: 2, extreme_only: false, sort_by: "zscore", limit: 25 },
  }, "the tab's settings as it opens; the legs left to the run");
  assert.equal(out.pairs, 3);
  assert.ok(out.data_to);
  await call({ list: "Office REITs", basket_legs: ["Retail"], basket_pairs_only: true, metric: "P/FFO FY2", lookback: "all", z: 1.5, extreme_only: true, sort_by: "change90", search: "AAA", filters: { z: { min: 1 } }, limit: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { list: "Office REITs", basket_legs: ["Retail"], basket_pairs_only: true, metric: "P/FFO FY2", lookback: "all", z: 1.5, extreme_only: true, sort_by: "change90", search: "AAA", filters: { z: { min: 1 } }, limit: 5 });
  const posts = site.tryPosts.length;
  assert.match((await call({ lookback: "30" })).error!, /lookback/);
  assert.match((await call({ z: 4 })).error!, /z/);
  assert.match((await call({ sort_by: "luck" })).error!, /sort_by/);
  assert.match((await call({ list: "x", tickers: ["UP1", "MID"] })).error!, /a list or tickers, one of the two/);
  assert.match((await call({ basket_pairs_only: true })).error!, /basket_pairs_only is for basket legs/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("guidance_walk: Event Lab's Guidance walk through a try, the page as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("guidance_walk", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { company: { ticker: "AAA", name: "A" }, family: "FFO/share", years: [{ fy: "FY26", pending: true }] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-guidance-walk", fresh: false, spec: { prints: true } }, "as the page opens: the company and metric left to the run");
  assert.equal(out.family, "FFO/share");
  assert.ok(out.data_to);
  await call({ ticker: "AAA", family: "Revenue", prints: false });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", family: "Revenue", prints: false }, "every setting given reaches the run");
  const posts = site.tryPosts.length;
  assert.match((await call({ family: "Dividends" })).error!, /family/);
  assert.match((await call({ ticker: "" })).error!, /ticker/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("ratings_verdict: the Ratings backtest through a try, as the modal opens and with its boxes set; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("ratings_verdict", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { ticker: "AAA", verdict: { side: "LONG", horizon: "63d" } } };
  const out = (await call({ ticker: "AAA" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-ratings-verdict", fresh: false, spec: { ticker: "AAA", bars: "daily", samples: 0 } }, "the modal as it opens: daily bars, its preset's settings left to the run");
  assert.equal(out.verdict.side, "LONG");
  assert.ok(out.data_to);
  await call({ ticker: "AAA", bars: "monthly", hi_pctile: 75, lo_pctile: 25, trend: 6, deadband: 1.5, step: 2, horizon: 6, samples: 40 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", bars: "monthly", hi_pctile: 75, lo_pctile: 25, trend: 6, deadband: 1.5, step: 2, horizon: 6, samples: 40 });
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /ticker/);
  assert.match((await call({ ticker: "AAA", bars: "weekly" })).error!, /bars/);
  assert.match((await call({ ticker: "AAA", hi_pctile: 49 })).error!, /hi_pctile/);
  assert.match((await call({ ticker: "AAA", lo_pctile: 0 })).error!, /lo_pctile/);
  assert.match((await call({ ticker: "AAA", trend: 2.5 })).error!, /trend/);
  assert.match((await call({ ticker: "AAA", step: 0 })).error!, /step/);
  assert.match((await call({ ticker: "AAA", samples: 5001 })).error!, /samples/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("si_verdict: the Short Interest backtest through a try, as the modal opens and with its source and boxes set; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("si_verdict", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { ticker: "AAA", verdict: { side: "SHORT", horizon: "63d" } } };
  const out = (await call({ ticker: "AAA" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-si-verdict", fresh: false, spec: { ticker: "AAA", source: "workbook", bars: "daily", samples: 0 } }, "the modal as it opens: the workbook's short interest, daily bars, its preset left to the run");
  assert.equal(out.verdict.side, "SHORT");
  assert.ok(out.data_to);
  await call({ ticker: "AAA", source: "finra", bars: "monthly", hi_pctile: 75, lo_pctile: 25, trend: 2, deadband: 0.2, step: 1, horizon: 6, samples: 40 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", source: "finra", bars: "monthly", hi_pctile: 75, lo_pctile: 25, trend: 2, deadband: 0.2, step: 1, horizon: 6, samples: 40 });
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /ticker/);
  assert.match((await call({ ticker: "AAA", source: "ortex" })).error!, /source/);
  assert.match((await call({ ticker: "AAA", bars: "weekly" })).error!, /bars/);
  assert.match((await call({ ticker: "AAA", hi_pctile: 49 })).error!, /hi_pctile/);
  assert.match((await call({ ticker: "AAA", trend: 2.5 })).error!, /trend/);
  assert.match((await call({ ticker: "AAA", samples: 5001 })).error!, /samples/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("spread_technicals: Yield Correlation's Spread TA through a try, as the tab opens and with its choices; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("spread_technicals", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { settings: { spread: "10y2y" }, newest: { spread_bps: 52 } } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-spread-technicals", fresh: false, spec: { spread: "10y2y", bars: 0 } }, "the tab as it opens: 10y-2y, its averages left to the run");
  assert.equal(out.newest.spread_bps, 52);
  await call({ spread: "5y2y", mas: ["ema_200", "tema_50"], bars: 30 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { spread: "5y2y", mas: ["ema_200", "tema_50"], bars: 30 });
  const posts = site.tryPosts.length;
  assert.match((await call({ spread: "30y10y" })).error!, /spread/);
  assert.match((await call({ mas: ["sma_30"] })).error!, /mas/);
  assert.match((await call({ mas: ["dema_200"] })).error!, /mas/, "dema and tema only on the short periods, as the tab offers them");
  assert.match((await call({ bars: 5001 })).error!, /bars/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("global_universe: Universe › Global's table through a try, as the page opens and with its filters, sort and groups; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("global_universe", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { listed: 9400, matched: 9400, rows: [{ ticker: "AAA" }] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-global-universe", fresh: false, spec: { sort: "marketCapMM", nested: true, limit: 50, groupBy: "none" } }, "the page as it opens");
  assert.equal(out.listed, 9400);
  await call({ filters: { sector: ["Real Estate"], industry: ["Office REITs", "Retail REITs"] }, search: "trust", tickers: ["ABC US"], reported_within_days: 30, sort: "reported", dir: "desc", group_by: "industry", nested: false, limit: 10 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, {
    filters: { sector: ["Real Estate"], industry: ["Office REITs", "Retail REITs"] }, search: "trust", tickers: ["ABC US"], sort: "reported", dir: "desc", nested: false, limit: 10,
    reportedWithinDays: 30, groupBy: "industry",
  }, "the tool's names become the run's");
  const posts = site.tryPosts.length;
  assert.match((await call({ filters: { nation: ["DE"] } })).error!, /filters|nation/);
  assert.match((await call({ reported_within_days: 5 })).error!, /reported_within_days/);
  assert.match((await call({ sort: "nope" })).error!, /sort/);
  assert.match((await call({ group_by: "nation" })).error!, /group_by/);
  assert.match((await call({ limit: 5001 })).error!, /limit/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("chart_patterns: Charts' Patterns panel through a try, the panel as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("chart_patterns", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { ticker: "AAA", detected: 3, drawn: [{ pattern: "double_top" }] } };
  const out = (await call({ ticker: "AAA" })).data;
  assert.deepEqual(site.tryPosts[0], {
    screenId: "research-chart-patterns", fresh: false,
    spec: { ticker: "AAA", timeframe: "daily", sensitivity: 60, max_patterns: 12, lookback_bars: 0, most_relevant: true, main_lines_only: true },
  }, "the panel's settings as it opens (lib/patternChoices) and Charts' Main lines only");
  assert.equal(out.drawn[0].pattern, "double_top");
  assert.ok(out.data_to);
  await call({ ticker: "AAA", timeframe: "weekly", sensitivity: 80, max_patterns: 0, lookback_bars: 250, patterns: ["cup_handle", "bull_flag"], most_relevant: false, main_lines_only: false, key_lookback: 40 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", timeframe: "weekly", sensitivity: 80, max_patterns: 0, lookback_bars: 250, patterns: ["cup_handle", "bull_flag"], most_relevant: false, main_lines_only: false, key_lookback: 40 }, "every setting given reaches the run");
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /ticker/);
  assert.match((await call({ ticker: "AAA", timeframe: "hourly" })).error!, /timeframe/);
  assert.match((await call({ ticker: "AAA", sensitivity: 101 })).error!, /sensitivity/);
  assert.match((await call({ ticker: "AAA", lookback_bars: 15 })).error!, /lookback_bars/);
  assert.match((await call({ ticker: "AAA", patterns: ["luck"] })).error!, /patterns/);
  assert.match((await call({ ticker: "AAA", key_lookback: 501 })).error!, /key_lookback/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("chart_similar_setups: Charts' Similar Setups panel through a try, the panel as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("chart_similar_setups", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { ticker: "AAA", bars: "daily", matches: [{ date: "2020-03-23", distance: 0.4 }] } };
  const out = (await call({ ticker: "AAA" })).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-chart-similar-setups", fresh: false, spec: { ticker: "AAA", bars: "daily", top_n: 20, exclude_last: "1Y", sort_dir: "desc" } },
    "the panel's settings as it opens (lib/chartSimilarDefaults)");
  assert.equal(out.matches[0].date, "2020-03-23");
  assert.ok(out.data_to);
  await call({ ticker: "AAA", bars: "weekly", top_n: 50, exclude_last: "3M", signals: ["rsi14", "vol30"], sort_by: "z:rsi14", sort_dir: "asc" });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { ticker: "AAA", bars: "weekly", top_n: 50, exclude_last: "3M", signals: ["rsi14", "vol30"], sort_by: "z:rsi14", sort_dir: "asc" }, "every setting given reaches the run");
  const posts = site.tryPosts.length;
  assert.match((await call({})).error!, /ticker/);
  assert.match((await call({ ticker: "AAA", top_n: 25 })).error!, /top_n/);
  assert.match((await call({ ticker: "AAA", exclude_last: "5Y" })).error!, /exclude_last/);
  assert.match((await call({ ticker: "AAA", bars: "hourly" })).error!, /bars/);
  assert.match((await call({ ticker: "AAA", signals: ["luck"] })).error!, /signals/);
  assert.match((await call({ ticker: "AAA", sort_by: "z:luck" })).error!, /sort_by/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("fundamental_drivers: Event Lab's Fundamental drivers through a try, the page's settings as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("fundamental_drivers", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 200, data: { scope: "AAA", reaction: "Reaction day", rows: [{ kpi: "Occupancy", t: 2.4 }] } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], {
    screenId: "research-fundamental-drivers", fresh: false,
    spec: { view: "ticker", measure: "yoy", horizon: "react", excess: false, benchmark: "SPY", control: true, min_n: 6, sort_by: "abst", sort_dir: "desc", limit: 25 },
  }, "the page's settings as it opens (lib/driverChoices); the company left to the run");
  assert.equal(out.rows[0].kpi, "Occupancy");
  assert.ok(out.data_to);
  await call({ view: "group", list: "Office", measure: "best", horizon: "d20", excess: true, benchmark: "XLRE", control: false, min_n: 8, sort_by: "n", sort_dir: "asc", limit: 5 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { view: "group", list: "Office", measure: "best", horizon: "d20", excess: true, benchmark: "XLRE", control: false, min_n: 8, sort_by: "n", sort_dir: "asc", limit: 5 }, "every setting given reaches the run");
  await call({ ticker: "AAA", metric: "P/FFO (FY1)", change: "pct" });
  assert.deepEqual((site.tryPosts[2] as { spec: Record<string, unknown> }).spec.metric, "P/FFO (FY1)");
  const posts = site.tryPosts.length;
  assert.match((await call({ measure: "luck" })).error!, /measure/);
  assert.match((await call({ horizon: "d1" })).error!, /horizon/);
  assert.match((await call({ benchmark: "QQQ" })).error!, /benchmark/);
  assert.match((await call({ min_n: 2 })).error!, /min_n/);
  assert.match((await call({ sort_by: "x" })).error!, /sort_by/);
  assert.match((await call({ tickers: ["AAA"] })).error!, /view: group/);
  assert.match((await call({ view: "group", ticker: "AAA" })).error!, /not ticker/);
  assert.match((await call({ view: "group", list: "Office", tickers: ["AAA"] })).error!, /one of the two/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("signal_rank: Live Signal Rank through a try, the panel's settings as it opens; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("signal_rank", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { as_of: "2026-12-24", names: { scanned: 3, with_a_live_pick: 1 } } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], {
    screenId: "research-signal-rank", fresh: false,
    spec: { bars: "daily", horizon: 21, live_bars: 5, min_trades: 8, max_per_year: 24, min_t: 1, rank_by: "expected", min_picks: 6, years: 5, limit: 25, picks: false },
  }, "the panel's settings as it opens; names and signals left to the run");
  assert.equal(out.names.with_a_live_pick, 1);
  assert.ok(out.data_to);
  await call({ list: "Office REITs", signals: ["a", "b"], bars: "weekly", horizon: 63, live_bars: 21, min_trades: 3, max_per_year: 250, min_t: 0.5, rank_by: "inSampleT", min_picks: 1, years: 20, limit: 5, picks: true });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { list: "Office REITs", signals: ["a", "b"], bars: "weekly", horizon: 63, live_bars: 21, min_trades: 3, max_per_year: 250, min_t: 0.5, rank_by: "inSampleT", min_picks: 1, years: 20, limit: 5, picks: true });
  const posts = site.tryPosts.length;
  assert.match((await call({ horizon: 7 })).error!, /horizon/);
  assert.match((await call({ bars: "monthly" })).error!, /bars/);
  assert.match((await call({ live_bars: 22 })).error!, /live_bars/);
  assert.match((await call({ min_t: 6 })).error!, /min_t/);
  assert.match((await call({ rank_by: "luck" })).error!, /rank_by/);
  assert.match((await call({ list: "x", tickers: ["UP1"] })).error!, /a list or tickers, one of the two/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("macro_regime: Macro Regime through a try, the page's confirmation as it opens, only the settings given; its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("macro_regime", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { as_of: "2026-11-01", regime: { now: "Reflation", tier: "Mild Reflation" } } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-macro-regime", fresh: false, spec: { confirm_months: 3, limit: 25, episodes: 12 } }, "the page's confirmation as it opens; names, metric and sort left to the run");
  assert.equal(out.regime.tier, "Mild Reflation");
  assert.ok(out.data_to);
  await call({ confirm_months: 6, list: "Office REITs", metric: "P/FFO FY2", change: "level", sort_by: "name", dir: "asc", limit: 5, episodes: 0 });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { confirm_months: 6, list: "Office REITs", metric: "P/FFO FY2", change: "level", sort_by: "name", dir: "asc", limit: 5, episodes: 0 });
  const posts = site.tryPosts.length;
  assert.match((await call({ confirm_months: 2 })).error!, /confirm_months/);
  assert.match((await call({ list: "x", tickers: ["UP1"] })).error!, /a list or tickers, one of the two/);
  assert.match((await call({ change: "pct" })).error!, /change is for a metric/);
  assert.match((await call({ stat: "alpha" })).error!, /stat/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("book_matrix: the Book's Matrix through a try, the page's settings, its refusals", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "run_page", arguments: pageArgs("book_matrix", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { longs: 2, shorts: 2, overall_long_vs_short: 0.41 } };
  const out = (await call({})).data;
  assert.deepEqual(site.tryPosts[0], { screenId: "research-book-matrix", fresh: false, spec: { shape: "ls", order: "book", weighting: "size", every: "none" } }, "the Matrix's view as it opens; the window and bars are the Book's own");
  assert.equal(out.overall_long_vs_short, 0.41);
  assert.ok(out.data_to);
  await call({ window: 504, freq: "weekly", shape: "all", order: "hedged", weighting: "equal", every: "month" });
  assert.deepEqual((site.tryPosts[1] as { spec: unknown }).spec, { window: 504, freq: "weekly", shape: "all", order: "hedged", weighting: "equal", every: "month" });
  const posts = site.tryPosts.length;
  assert.match((await call({ window: 90 })).error!, /window/);
  assert.match((await call({ freq: "monthly" })).error!, /freq/);
  assert.match((await call({ shape: "grid" })).error!, /shape/);
  assert.match((await call({ order: "alpha" })).error!, /order/);
  assert.match((await call({ weighting: "cap" })).error!, /weighting/);
  assert.equal(site.tryPosts.length, posts, "nothing refused reaches the worker");
  await c.close();
});

test("page_runs and run_page: one set for the pages outside Research, each run's settings read off its own schema", async () => {
  const { tokens } = await connect(await login());
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const json = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const list = (await json("page_runs", {})).data;
  assert.deepEqual(list.runs.map((r: { run: string }) => r.run), ["pair_rank", "pair_rank_validate", "pair_correlation", "correlation_matrix", "dislocation_scan", "analogs", "similar_setups", "setups_screen", "sigma_snapshot", "price_action", "rank_matrix", "rank_matrix_pairs", "ranking", "val_rerate", "bull_bear", "attribution", "rv_track_record", "metric_regression", "driver_scan", "pair_detail", "pair_signals", "book_matrix", "basket_performance", "rates_forward", "macro_regime", "signal_rank", "pair_ratios", "guidance_walk", "fundamental_drivers", "chart_similar_setups", "chart_patterns", "ratings_verdict", "si_verdict", "spread_technicals", "global_universe"]);
  assert.deepEqual(list.runs[0], { run: "pair_rank", page: "Pair Rank", at: "/pair-rank", does: PAGE_TOOLS[0].does });
  // A run's settings: their limits, choices and defaults are the schema's, which holds the page's.
  const pr = (await json("page_runs", { run: "PAIR_RANK" })).data;
  assert.equal(pr.run_with, "run_page");
  assert.deepEqual(pr.settings.calls, { type: "whole number", min: 0, max: 50, default: 10 });
  assert.deepEqual(pr.settings.preset, { type: "choice", choices: JUDGE_PRESETS.map((p) => p.id) });
  assert.deepEqual(Object.keys(pr.settings.judges.of.fields), ["id", "weight", "sign", "params"]);
  assert.equal(pr.settings.judges.at_most, 12);
  const an = (await json("page_runs", { run: "analogs" })).data;
  assert.deepEqual(an.settings.ticker, { type: "text", required: true });
  assert.deepEqual(an.settings.frequency, { type: "choice", choices: ["daily", "weekly", "monthly"], default: "daily" });
  assert.match(an.settings.conditions.of.fields.measure.what, /the page's measure id/);
  assert.equal(an.settings.regime.type, "one of");
  const ss = (await json("page_runs", { run: "similar_setups" })).data;
  assert.deepEqual(ss.settings.neighbors, { type: "choice", choices: [10, 20, 30, 50, 100], default: 20 }, "the page's choices for n");
  assert.deepEqual(ss.settings.algorithm, { type: "choice", choices: ["knn", "kernel", "dtw", "regime"], default: "knn" });
  assert.match(ss.settings.features.what, /default smaDist50, smaDist200, ret20, ret63, vol30, rsi14\): smaDist20, /);
  const sg = (await json("page_runs", { run: "sigma_snapshot" })).data;
  assert.deepEqual(sg.settings.lookback, { type: "choice", choices: [30, 60, 90, 180, 252, 504], default: 90, what: "bars σ is measured over" }, "the page's lookbacks");
  assert.deepEqual(sg.settings.mode, { type: "choice", choices: ["live", "period"], default: "live" });
  const pa = (await json("page_runs", { run: "price_action" })).data;
  assert.deepEqual(pa.settings.conditions.of.fields.type.choices, ["sigma", "high52", "low52", "gap", "earnings", "ex_dividend", "CPI", "NFP", "FOMC", "GDP", "month", "window", "fundamental", "metric"], "the page's condition types");
  assert.deepEqual(pa.settings.sort, { type: "choice", choices: ["edge", "mean", "median", "pUp", "baseMean", "events", "ticker", "name"], default: "edge" });
  const rm = (await json("page_runs", { run: "rank_matrix" })).data;
  assert.deepEqual(rm.settings.columns.of.choices, ["strength", "earnings", "pca", "seasonal", "analogs", "signal", "regime", "level", "harsi"], "the page's columns, in its order");
  assert.deepEqual(rm.settings.min_have, { type: "whole number", min: 1, max: 9, default: 3, what: "counted columns a name needs for Agreement" });
  const rmp = (await json("page_runs", { run: "rank_matrix_pairs" })).data;
  assert.deepEqual(rmp.settings.sort.choices, ["consensus", "split", "pair", "book", "disloc", "seasonal", "earnings"], "the tab's sorts but its chart column");
  assert.deepEqual(rmp.settings.peers, { type: "choice", choices: ["subindustry", "any"], default: "subindustry", what: "pairs of one sub-industry, or any two names" });
  const rk = (await json("page_runs", { run: "ranking" })).data;
  assert.equal(rk.settings.validate.type, "one of");
  assert.deepEqual(rk.settings.validate.options[1].fields.every, { type: "choice", choices: ["weekly", "monthly", "quarterly", "semi-annual", "annual"], default: "monthly", what: "how often it rebalances" }, "the tab's rebalance menu");
  assert.deepEqual(rk.settings.validate.options[1].fields.years, { type: "whole number", min: 1, max: 15, default: 5 }, "the tab's range and default");
  assert.deepEqual(rk.settings.reading.choices, ["value", "z", "own_percentile", "own_z", "group_percentile", "group_z"]);
  const vr = (await json("page_runs", { run: "val_rerate" })).data;
  assert.deepEqual(vr.settings.horizon, { type: "choice", choices: ["1M", "3M", "6M"], default: "3M", what: "the forward return after a tail" }, "the page's horizons and default");
  assert.equal(vr.settings.lookback.type, "one of");
  assert.equal(vr.settings.lookback.default, "5Y", "the page's 1,260 days");
  assert.deepEqual(vr.settings.anchor.choices, ["percent", "critical", "indicator"]);
  const bb = (await json("page_runs", { run: "bull_bear" })).data;
  assert.deepEqual(bb.settings.rate_move, { type: "choice", choices: ["hist", 50, 100], default: "hist", what: "the rates anchor's 10-year move: hist = its usual move over the horizon, or ± basis points" }, "the page's 10Y moves");
  assert.deepEqual(bb.settings.widen_bear.choices, [1, 1.25, 1.5]);
  assert.equal(bb.settings.widen_bear.default, 1.5, "the page's ×1.5");
  assert.deepEqual(bb.settings.band, { type: "choice", choices: ["10/90", "20/80", "25/75"], default: "20/80", what: "each anchor's bear and bull percentiles" });
  assert.deepEqual(bb.settings.horizon.choices, ["3M", "6M", "12M"]);
  assert.equal(bb.settings.horizon.default, "12M");
  assert.match((await json("page_runs", { run: "nope" })).error!, /no run "nope": one of pair_rank, pair_rank_validate, .*analogs/);
  // run_page refuses what a run doesn't take, naming the run's own settings, before anything reaches the worker.
  site.tryPosts.length = 0;
  assert.match((await json("run_page", { run: "pair_correlation", settings: { a: "AAA", b: "BBB", windw: 60 } })).error!,
    /pair_correlation's settings: no setting "windw"\. Its settings are a, b, mode, window, .* \(page_runs run: "pair_correlation"\)/);
  assert.match((await json("run_page", { run: "analogs", settings: { ticker: "AAA", conditions: [{ measure: "rsi", colour: 1 }] } })).error!, /conditions\.0: no setting "colour"/);
  assert.match((await json("run_page", { run: "analogs" })).error!, /analogs's settings: ticker: Required/);
  assert.match((await json("run_page", { run: "pair_rank", settings: { tickers: ["AAA", "BBB", "CCC"], calls: 99 } })).error!, /calls: Number must be less than or equal to 50/);
  assert.equal(site.tryPosts.length, 0, "nothing refused reaches the worker");
  const { tools } = await c.listTools();
  const desc = tools.find((t) => t.name === "run_page")!.description!;
  assert.ok(desc.includes(`The runs, by page: ${runsByPage()}.`), "run_page names every run by its page");
  assert.ok(runsByPage().startsWith("Pair Rank (pair_rank, pair_rank_validate, pair_ratios); Correlation (pair_correlation, correlation_matrix, dislocation_scan, metric_regression, driver_scan); "));
  assert.ok(runsByPage().endsWith("; Valuation Workbench (bull_bear, attribution, rv_track_record); Pairs (pair_detail, pair_signals); Long/Short Book (book_matrix); Basket Performance (basket_performance); Rates Forward (rates_forward); Macro Regime (macro_regime); Universal Hit-Rate (signal_rank); Event Lab (guidance_walk, fundamental_drivers); Charts (chart_similar_setups, chart_patterns); Ratings (ratings_verdict); Short Interest (si_verdict); Yield Correlation (spread_technicals); Universe (global_universe)"));
  for (const r of PAGE_TOOLS) assert.ok(new RegExp(`[(, ]${r.run}[,)]`).test(desc), `run_page names ${r.run}`);
  for (const [i, r] of PAGE_TOOLS.entries()) assert.equal(list.runs[i].does, r.does, `page_runs says what ${r.run} answers`);
  await c.close();
});

/** research_optimize's arguments from a page's flat ones: what every run is asked stays beside `page`, the page's
 *  own settings go under `settings`. */
const OPTIMIZE_COMMON = new Set(["tickers", "list", "frequency", "period", "target_return_pct", "top", "horizons", "fresh"]);
function optimizeArgs(page: string, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { page }, settings: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(args)) (OPTIMIZE_COMMON.has(key) ? out : settings)[key] = v;
  return Object.keys(settings).length ? { ...out, settings } : out;
}

test("research_optimize, MA Cross: the MA Crossover optimizer run on names, the page's own settings, its rows in percent", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("macross", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  // A side as server/alerts/research.ts answers it: fractions, one a horizon.
  const side = (cat: string, label: string, signals: number, score: number, best: string | null, up: boolean) => ({
    side: cat, label, signals, score, bestHorizon: best,
    summary: {
      count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each((up ? [1, 2, 3, 4, 5, 6] : [-1, -2, -3, -4, -5, -6]).map((v) => v * 0.0123456)),
      medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]), winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]),
      avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]),
    },
  });
  const data = { asked: 3, rows: [
    { ticker: "AAA", swept: 8, bestCategory: "Golden Cross", bestScore: 71.236, bars: 1801, from: "2020-01-31", to: "2026-12-24", configs: [
      { label: "SMA 50/200", config: {}, best: "Golden Cross", score: 71.236, now: "Golden Cross (active)", nowDetail: null,
        sides: [side("golden_cross", "Golden Cross", 8, 71.236, "3M", true), side("death_cross", "Death Cross", 0, 0, null, false)] },
    ] },
    { ticker: "GLOB", none: true },
    { ticker: "BBB", swept: 8, bestCategory: "Death Cross", bestScore: 40, bars: 1801, from: "2020-01-31", to: "2026-12-24", configs: [] },
  ] };
  assert.match((await call({})).error!, /give tickers or a saved list, one of the two/);
  assert.match((await call({ tickers: ["AAA"], list: "My Office" })).error!, /one of the two/);
  assert.match((await call({ tickers: ["AAA"], signal: "slope" })).error!, /signal/i, "a signal the tool doesn't run is refused");
  assert.match((await call({ tickers: ["AAA"], period: "ytd" })).error!, /period/i);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 2600, data };
  const got = (await call({ tickers: ["aaa", "GLOB", "bbb", "AAA"] })).data;
  // What the site was asked: the page's run settings (pages/MACrossoverOptimizer.tsx runOptimizer), each one the page's default.
  const D = MA_CROSS_DEFAULTS;
  const post = site.tryPosts[0] as { screenId: string; fresh: boolean; spec: { list: Record<string, any>[]; settings: Record<string, unknown>; datePreset: string; top: number } };
  assert.deepEqual([post.screenId, post.fresh, post.spec.datePreset, post.spec.top], ["research-ma-cross", false, D.datePreset, 3]);
  assert.deepEqual(post.spec.settings, {
    mode: "basket", pairTickerA: "", pairTickerB: "", timeframeMode: "daily", frequency: D.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel, scopeTypes: [...MA_TYPES],
    signalType: D.signalType, signalFamily: D.signalFamily, framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma,
    slopeLookback: D.slopeLookback, indicatorSource: D.indicatorSource, indicatorSourcePeriod: D.indicatorSourcePeriod, maType: D.maType, legA: D.legA, legB: D.legB,
    returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: D.minHold,
  });
  // Every setting the run reads is sent: lib/maCrossEngine MaCrossRunSettings, less the two the worker completes.
  const runSettings = /export interface MaCrossRunSettings \{([^}]+)\}/.exec(fs.readFileSync("client/src/lib/maCrossEngine.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...runSettings.matchAll(/(\w+):/g)].map((m) => m[1]).filter((k) => k !== "dateRange" && k !== "inputSelection").sort());
  // The names as the page's run list has them: a workbook name whole (the relative basis reads its classification), any other by its symbol.
  assert.deepEqual(post.spec.list.map((m) => [m.ticker, m.name, m.subindustry ?? null]), [["AAA", "Alpha Realty", "Office REITs"], ["GLOB", "GLOB", null], ["BBB", "Beta Office Trust", "Office REITs"]]);
  assert.deepEqual(got, {
    asked: { page: "macross", names: 3, signal: "crossover", ma_types: "all", frequency: "daily", period: "10y", target_return_pct: 5, min_hold_bars: 0, basis: "absolute" },
    data_to: "2026-12-24", seconds: 3,
    rows: [
      { ticker: "AAA", bars: 1801, from: "2020-01-31", to: "2026-12-24", configurations_swept: 8, best: [{ configuration: "SMA 50/200", score: 71.2, now: "Golden Cross (active)", sides: [
        { side: "Golden Cross", signals: 8, score: 71.2, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 6.173, median_return_pct: 2, went_its_way_pct: 70 },
        { side: "Death Cross", signals: 0, score: 0 },
      ] }] },
      { ticker: "BBB", bars: 1801, from: "2020-01-31", to: "2026-12-24", configurations_swept: 8, best: [] },
    ],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  assert.equal(site.runs.length, 0, "nothing was run as a screen or stored");
  // What was asked reaches the run; the rest stays the page's.
  const wide = (await call({ list: "My Office", signal: "price_cross", ma_types: "EMA", frequency: "weekly", period: "all", target_return_pct: 12.5, min_hold_bars: 10, top: 1, horizons: true })).data;
  const p2 = site.tryPosts[1] as typeof post;
  assert.deepEqual([p2.spec.list.map((m) => m.ticker), p2.spec.datePreset, p2.spec.top], [site.baskets[0].tickers, "all", 1]);
  assert.deepEqual(
    [p2.spec.settings.signalType, p2.spec.settings.scopeTypes, p2.spec.settings.frequency, p2.spec.settings.timeframeMode, p2.spec.settings.targetReturn, p2.spec.settings.minHold, p2.spec.settings.returnBasis, p2.spec.settings.peerLevel],
    ["price_cross", ["EMA"], "weekly", "weekly", 0.125, 10, "absolute", D.peerLevel]);
  // The relative basis: sent as asked, and a name without a peer group is named (its returns are its own).
  site.tryOutcome = { ok: true, ms: 2600, data: { asked: 2, rows: [{ ...data.rows[0], peers: true }, { ...data.rows[2], peers: false }] } };
  const rel = (await call({ tickers: ["AAA", "BBB"], basis: "relative" })).data;
  assert.deepEqual([(site.tryPosts.at(-1) as typeof post).spec.settings.returnBasis, rel.asked.basis, rel.no_peer_group, rel.rows.map((r: { ticker: string }) => r.ticker)], ["relative", "relative", ["BBB"], ["AAA", "BBB"]]);
  site.tryOutcome = { ok: true, ms: 2600, data };
  assert.equal(D.maScope, "all", "the page sweeps every type unless told one");
  assert.equal(wide.no_peer_group, undefined, "said only on the relative basis");
  assert.deepEqual(wide.rows[0].best[0].sides[0].horizons["6M"], { reached_target_pct: 75, average_return_pct: 7.407, median_return_pct: 2.4, went_its_way_pct: 72, average_high_pct: 14, average_low_pct: -6 });
  assert.deepEqual(Object.keys(wide.rows[0].best[0].sides[0].horizons), H);
  assert.equal(wide.rows[0].best[0].sides[1].horizons, undefined, "a side with no signals has no statistics");
  // A run that outlasts the call, one cut short, and one that failed.
  let open!: () => void;
  site.tryGate = new Promise<void>((r) => { open = r; });
  const waiting = (await call({ tickers: ["AAA"], fresh: true })).data;
  assert.deepEqual([waiting.running, waiting.asked.names, waiting.rows], [true, 1, undefined]);
  assert.match(waiting.note, /call research_optimize again with the same arguments/);
  site.tryOutcome = { ok: true, ms: 500_000, data: { asked: 1, rows: [] }, resumeAt: 0, note: "covered 0 of 1 names" };
  open();
  site.tryGate = null;
  await tryRuns.busy();
  const cut = (await call({ tickers: ["AAA"] })).data;
  assert.deepEqual([cut.partial, cut.note, cut.rows, cut.seconds], [true, "covered 0 of 1 names", [], 500]);
  site.tryOutcome = { ok: false, ms: 600_000, error: "timed out after 10 min" };
  assert.match((await call({ tickers: ["AAA"], fresh: true })).error!, /the run failed after 600 s: timed out after 10 min/);
  // Two calls at once: the worker takes one try at a time, so the second waits its turn and then runs.
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 1, rows: [] } };
  site.tryJobs.length = 0;
  let free!: () => void, go!: () => void;
  site.tryGate = new Promise<void>((r) => { free = r; });
  site.lookHold = new Promise<void>((r) => { go = r; });
  site.tryPosts.length = 0;
  const first = call({ tickers: ["AAA"], fresh: true, top: 4 });
  while (!site.tryJobs.length) await new Promise((r) => setTimeout(r, 2));
  const second = call({ tickers: ["BBB"], fresh: true, top: 5 });
  // The second was refused (the first holds the worker) and waits; then the first finishes and the looks go on.
  while (site.tryPosts.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(site.tryJobs.length, 1, "refused while the first runs");
  free();
  site.tryGate = null;
  await tryRuns.busy();
  go();
  site.lookHold = null;
  const [one, two] = await Promise.all([first, second]);
  assert.deepEqual([one.error, two.error, one.data.running ?? false, two.data.running ?? false, site.tryJobs.length], [null, null, false, false, 2], "both answered, one after the other");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, MA Cross's other signals: three averages, a stack, a combo, an average's turns and an indicator, each with the settings it reads", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("macross", { tickers: ["AAA"], ...args }) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const D = MA_CROSS_DEFAULTS;
  type Post = { spec: { settings: Record<string, any> } };
  const sent = () => (site.tryPosts.at(-1) as Post).spec.settings;
  const H = FORWARD_HORIZONS.map((h) => h.label), each = (v: number) => Object.fromEntries(H.map((h) => [h, v]));
  const side = (cat: string, label: string, direction: string, signals: number) => ({ side: cat, label, direction, signals, score: 61.234, bestHorizon: "1M",
    summary: { count: signals, hitRate: each(0.5), avgReturn: each(direction === "sell" ? -0.0234567 : 0.0234567), medianReturn: each(0.01), winRate: each(0.6), avgPeak: each(0.05), avgTrough: each(-0.04) } });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 1, rows: [{ ticker: "AAA", swept: 8, bestCategory: "Price > 3 MAs", bestScore: 61.234, bars: 2609, from: "2016-12-27", to: "2026-12-24", configs: [
    { label: "Px vs SMA 5/20/50", config: {}, best: "px3_bull", score: 61.234, now: "Above 3 MAs", nowDetail: null, sides: [side("px3_bull", "Price > 3 MAs", "buy", 31), side("px3_bear", "Price < 3 MAs", "sell", 28)] }] }] } };
  try {
    // Three averages: the signal and the type reach the run, the rest stays the page's; a side says which way it reads.
    const triple = (await call({ signal: "triple_price", ma_types: "SMA" })).data;
    assert.deepEqual([sent().signalType, sent().scopeTypes, sent().signalFamily, sent().slopeLookback, sent().indicatorSource, sent().indicatorSourcePeriod, sent().legA, sent().legB, sent().peerLevel],
      ["triple_price", ["SMA"], D.signalFamily, D.slopeLookback, D.indicatorSource, D.indicatorSourcePeriod, D.legA, D.legB, D.peerLevel]);
    assert.deepEqual(triple.asked, { page: "macross", names: 1, frequency: "daily", period: "10y", target_return_pct: 5, signal: "triple_price", ma_types: "SMA", min_hold_bars: 0, basis: "absolute" });
    assert.deepEqual(triple.rows[0].best[0], { configuration: "Px vs SMA 5/20/50", score: 61.2, now: "Above 3 MAs", sides: [
      { side: "Price > 3 MAs", reads: "buy", signals: 31, score: 61.2, best_horizon: "1M", reached_target_pct: 50, average_return_pct: 2.346, median_return_pct: 1, went_its_way_pct: 60 },
      { side: "Price < 3 MAs", reads: "sell", signals: 28, score: 61.2, best_horizon: "1M", reached_target_pct: 50, average_return_pct: -2.346, median_return_pct: 1, went_its_way_pct: 60 }] });
    assert.equal((await call({ signal: "ma_stack" })).data.asked.signal, "ma_stack");
    assert.deepEqual([sent().signalType, sent().scopeTypes], ["ma_stack", [...MA_TYPES]]);
    // A combo: two legs in the page's words, each the page's own leg object; no type to sweep.
    const combo = (await call({ signal: "combo", leg_a: " px<EMA20 ", leg_b: "T350 > SLSMA200", min_hold_bars: 5 })).data;
    assert.deepEqual([sent().signalType, sent().legA, sent().legB, sent().minHold, sent().maType],
      ["combo", { kind: "price_cross", maType: "EMA", fastPeriod: 20, slowPeriod: 200, polarity: "below" }, { kind: "ma_cross", maType: "T3", slowMaType: "SLSMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" }, 5, D.maType]);
    assert.deepEqual(combo.asked, { page: "macross", names: 1, frequency: "daily", period: "10y", target_return_pct: 5, signal: "combo", leg_a: "Px < EMA20", leg_b: "T350 > SLSMA200", min_hold_bars: 5, basis: "absolute" });
    const comboOwn = (await call({ signal: "combo" })).data;
    assert.deepEqual([sent().legA, sent().legB, comboOwn.asked.leg_a, comboOwn.asked.leg_b], [D.legA, D.legB, "Px > SMA50", "SMA50 > SMA200"]);
    // No answer carries a note of a page fault: the indicator's slope is read by its plain change now (lib/maSweep).
    for (const settings of [{ signal: "indicator_cross" }, { signal: "indicator_cross", indicator: "momentum", family: "all" }]) assert.equal("page_fault" in (await call(settings)).data, false);
    // An average's own turns: the family and the bars its slope is measured over.
    const slope = (await call({ signal: "slope_curvature", ma_types: "HMA", family: "all", slope_lookback: 12 })).data;
    assert.deepEqual([sent().signalType, sent().scopeTypes, sent().signalFamily, sent().slopeLookback], ["slope_curvature", ["HMA"], "all", 12]);
    assert.deepEqual(slope.asked, { page: "macross", names: 1, frequency: "daily", period: "10y", target_return_pct: 5, signal: "slope_curvature", ma_types: "HMA", family: "all", slope_lookback: 12, min_hold_bars: 0, basis: "absolute" });
    // An indicator against its average: its source and period too; the price has no period to say.
    const ind = (await call({ signal: "indicator_cross", indicator: "rsi", indicator_period: 14, family: "price_cross" })).data;
    assert.deepEqual([sent().signalType, sent().indicatorSource, sent().indicatorSourcePeriod, sent().signalFamily, sent().slopeLookback], ["indicator_cross", "rsi", 14, "price_cross", D.slopeLookback]);
    assert.deepEqual([ind.asked.indicator, ind.asked.indicator_period, ind.asked.family, ind.asked.slope_lookback], ["rsi", 14, "price_cross", 5]);
    const onPrice = (await call({ signal: "indicator_cross", indicator: "price" })).data;
    assert.deepEqual([sent().indicatorSource, onPrice.asked.indicator, "indicator_period" in onPrice.asked], ["price", "price", false]);
    // The peers' level on the relative basis, and an average's own parameters, said only where they were moved.
    const rel = (await call({ basis: "relative", peers_by: "sector", frama_fc: 4, frama_sc: 60, t3_vf: 0.3, alma_offset: 0.5, alma_sigma: 3 })).data;
    assert.deepEqual([sent().returnBasis, sent().peerLevel, sent().framaFC, sent().framaSC, sent().t3Vf, sent().almaOffset, sent().almaSigma], ["relative", "sector", 4, 60, 0.3, 0.5, 3]);
    assert.deepEqual(rel.asked, { page: "macross", names: 1, frequency: "daily", period: "10y", target_return_pct: 5, signal: "crossover", ma_types: "all", min_hold_bars: 0, basis: "relative", peers_by: "sector", frama_fc: 4, frama_sc: 60, t3_vf: 0.3, alma_offset: 0.5, alma_sigma: 3 });
    const one = (await call({ t3_vf: 0.5 })).data;
    assert.deepEqual([one.asked.t3_vf, "frama_fc" in one.asked, "peers_by" in one.asked, sent().framaFC, sent().almaSigma], [0.5, false, false, D.framaFC, D.almaSigma]);
    // What a signal doesn't read, a leg the page couldn't write and a number outside the page's inputs are refused before anything runs.
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ family: "all" }, /macross's settings: family: not read by crossover \(family is slope_curvature and indicator_cross's\)/],
      [{ signal: "price_cross", slope_lookback: 9, indicator: "rsi" }, /slope_lookback, indicator: not read by price_cross/],
      [{ signal: "slope_curvature", indicator_period: 20 }, /indicator_period: not read by slope_curvature \(indicator_period is indicator_cross's\)/],
      [{ signal: "triple_price", leg_a: "Px > EMA20" }, /leg_a: not read by triple_price \(leg_a is combo's\)/],
      [{ signal: "combo", ma_types: "EMA" }, /ma_types isn't read by combo: each leg names its own average/],
      [{ signal: "combo", leg_b: "SMA50 over SMA200" }, /leg_b: write a leg as the page does, "Px > SMA50" or "SMA50 > SMA200"/],
      [{ signal: "combo", leg_a: "Px > SMA1" }, /leg_a: write a leg as the page does/], [{ signal: "combo", leg_a: "Px > ZMA50" }, /leg_a: write a leg as the page does/],
      [{ peers_by: "sector" }, /peers_by is read on the relative basis: give basis relative with it/],
      [{ signal: "slope_curvature", slope_lookback: 0 }, /slope_lookback/], [{ signal: "slope_curvature", slope_lookback: 101 }, /slope_lookback/], [{ signal: "indicator_cross", indicator_period: 201 }, /indicator_period/],
      [{ signal: "indicator_cross", indicator: "macd" }, /indicator/], [{ signal: "slope_curvature", family: "trend" }, /family/], [{ signal: "ribbon" }, /signal/],
      [{ frama_fc: 0 }, /frama_fc/], [{ frama_sc: 501 }, /frama_sc/], [{ t3_vf: 1.5 }, /t3_vf/], [{ alma_offset: -0.1 }, /alma_offset/], [{ alma_sigma: 0.2 }, /alma_sigma/], [{ basis: "relative", peers_by: "country" }, /peers_by/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
    // A metric as the input series goes with the run (the page's Input Series), and is said back; the price by any name is no metric.
    const onMetric = (await call({ signal: "price_cross", ma_types: "SMA", metric: "Dividend Yield" })).data;
    assert.deepEqual([(site.tryPosts.at(-1) as { spec: Record<string, unknown> }).spec.metric, onMetric.asked.metric, sent().signalType], ["Dividend Yield", "Dividend Yield", "price_cross"]);
    for (const metric of ["close", "Close", "price"]) { const got = (await call({ metric })).data; assert.deepEqual(["metric" in (site.tryPosts.at(-1) as { spec: Record<string, unknown> }).spec, "metric" in got.asked], [false, false], metric); }
    // Projected bars: the averages on weeks or months, the signals on days. The page's own pair of fields for it.
    for (const [frequency, timeframeMode] of [["weekly_on_daily", "daily"], ["monthly_on_daily", "daily"], ["weekly", "weekly"], ["monthly", "monthly"]]) {
      const got = (await c.callTool({ name: "research_optimize", arguments: { page: "macross", tickers: ["AAA"], frequency } }) as { content: { text: string }[] });
      assert.deepEqual([sent().frequency, sent().timeframeMode, JSON.parse(got.content[0].text).asked.frequency], [frequency, timeframeMode, frequency]);
    }
    // A page whose run doesn't take them yet says which page does; a page without that frequency at all says what it offers.
    const refused = async (page: string, frequency: string) => { const r = await c.callTool({ name: "research_optimize", arguments: { page, tickers: ["AAA", "BBB", "CCC"], frequency } }) as { content: { text: string }[]; isError?: boolean }; return r.isError ? r.content[0].text : ""; };
    assert.match(await refused("harsi", "weekly_on_daily"), /harsi doesn't take weekly_on_daily here: daily, weekly, monthly \(the projected bars run on macross, rsi, roc\)/);
    assert.match(await refused("tva", "monthly_on_daily"), /tva doesn't take monthly_on_daily here: daily, weekly, monthly \(the projected bars run on macross, rsi, roc\)/);
    assert.match(await refused("pca", "weekly_on_daily"), /pca has no weekly_on_daily frequency: the page offers daily and weekly/);
  } finally { site.tryOutcome = { ok: true, ms: 1, hits: [] }; }
  // research_pages: every signal, each setting with the page's default and what reads it, and what stays the page's.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "macross" } })) as { content: { text: string }[] }).content[0].text).optimize;
  assert.deepEqual([Object.keys(pg.settings), pg.settings.signal.choices, pg.settings.signal.default, pg.settings.family.choices, pg.settings.family.default, pg.settings.indicator.choices, pg.settings.leg_a.default, pg.settings.leg_b.default,
    pg.settings.slope_lookback.default, pg.settings.indicator_period.default, pg.settings.peers_by.default, pg.settings.frama_sc.default, pg.settings.t3_vf.default],
    [["signal", "ma_types", "min_hold_bars", "basis", "peers_by", "metric", "family", "slope_lookback", "indicator", "indicator_period", "leg_a", "leg_b", "frama_fc", "frama_sc", "t3_vf", "alma_offset", "alma_sigma"],
      ["crossover", "price_cross", "triple_price", "ma_stack", "combo", "slope_curvature", "indicator_cross"], "crossover", ["price_cross", "slope", "curvature", "all"], "slope", ["roc", "rsi", "momentum", "price"], "Px > SMA50", "SMA50 > SMA200",
      5, 12, "subsector", 198, 0.7]);
  assert.deepEqual([pg.settings.metric.default, pg.every_run.frequencies, /another price series \(the open, a high\) as the input/.test(pg.not_offered), /metric as the input|W\/D/.test(pg.not_offered)],
    ["close", ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], true, false]);
  assert.match(pg.sweeps, /triple_price: the price moving above or below three averages at once \(8 sets of lengths/);
  assert.match(pg.sweeps, /combo: no sweep, one configuration of two conditions/);
  assert.match(pg.settings.leg_a.what, /\("Px > SMA50", "Px < EMA20"\).*\("SMA50 > SMA200", "EMA20 < SMA100"\); lengths 2 to 400/);
  assert.match(pg.not_offered, /^a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series \(the open, a high\) as the input, a return band in place of a target/);
  await c.close();
});

test("research_optimize, RSI Regime: the RSI Regime optimizer run on names, the page's own settings, its zones in percent", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("rsi", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  // A side as server/alerts/research.ts answers it: fractions, one a horizon, and the way the page reads it.
  const side = (cat: string, label: string, direction: string, signals: number, score: number, best: string | null) => ({
    side: cat, label, direction, signals, score, bestHorizon: best,
    summary: { count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
      winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) },
  });
  const data = { asked: 2, rows: [
    { ticker: "AAA", swept: 48, bestCategory: "Oversold Zone", bestScore: 66.44, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "RSI(14) 30/70", signal: "Neutral High", rsi: 61.23456 }, configs: [
      { label: "RSI(14) 30/70", config: { rsiPeriod: 14, oversoldLevel: 30, overboughtLevel: 70 }, best: "oversold", score: 66.44, sides: [
        side("oversold", "Oversold Zone", "buy", 9, 66.44, "3M"), side("neutral", "Neutral", "buy", 0, 0, null), side("overbought", "Overbought Zone", "sell", 11, 41.2, "1M"),
      ] },
    ] },
    { ticker: "GLOB", none: true },
  ] };
  assert.match((await call({})).error!, /give tickers or a saved list, one of the two/);
  assert.match((await call({ tickers: ["AAA"], signals: "cross" })).error!, /signals/i);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1900, data };
  const got = (await call({ tickers: ["aaa", "GLOB"] })).data;
  // What the site was asked: the page's run settings (pages/RSIRegimeOptimizer.tsx handleRunOptimizer), each one the page's default.
  const D = RSI_REGIME_DEFAULTS;
  const post = site.tryPosts[0] as { screenId: string; fresh: boolean; spec: { list: Record<string, any>[]; settings: Record<string, unknown>; datePreset: string; top: number } };
  assert.deepEqual([post.screenId, post.fresh, post.spec.datePreset, post.spec.top, post.spec.list.map((m) => [m.ticker, m.name])], ["research-rsi-regime", false, D.datePreset, 3, [["AAA", "Alpha Realty"], ["GLOB", "GLOB"]]]);
  assert.deepEqual(post.spec.settings, {
    runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: D.frequency, resampleMode: "daily",
    returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, runSignalMode: D.signalMode,
  });
  // Every setting the run reads is sent: lib/rsiRegimeEngine RsiRunSettings, less the two the worker completes.
  const runSettings = /export interface RsiRunSettings \{([^}]+)\}/.exec(fs.readFileSync("client/src/lib/rsiRegimeEngine.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...runSettings.matchAll(/(\w+):/g)].map((m) => m[1]).filter((k) => k !== "dateRange" && k !== "inputSelection").sort());
  assert.deepEqual(got, {
    asked: { page: "rsi", names: 2, signals: "zone", frequency: "daily", period: "10y", target_return_pct: 5 },
    data_to: "2026-12-24", seconds: 2,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 48,
      now: { configuration: "RSI(14) 30/70", rsi: 61.23, reading: "Neutral High" },
      best: [{ configuration: "RSI(14) 30/70", score: 66.4, sides: [
        { side: "Oversold Zone", reads: "buy", signals: 9, score: 66.4, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 },
        { side: "Overbought Zone", reads: "sell", signals: 11, score: 41.2, best_horizon: "1M", reached_target_pct: 40, average_return_pct: 3, median_return_pct: 1.2, went_its_way_pct: 60 },
      ] }],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  }, "a zone with no signal in the window is left out");
  // What was asked reaches the run.
  const wide = (await call({ list: "My Office", signals: "transition", frequency: "monthly", period: "all", target_return_pct: 10, top: 1, horizons: true })).data;
  const p2 = site.tryPosts[1] as typeof post;
  assert.deepEqual([p2.spec.list.map((m) => m.ticker), p2.spec.datePreset, p2.spec.top, p2.spec.settings.runSignalMode, p2.spec.settings.frequency, p2.spec.settings.resampleMode, p2.spec.settings.targetReturn],
    [site.baskets[0].tickers, "all", 1, "transition", "monthly", "monthly", 0.1]);
  assert.deepEqual(Object.keys(wide.rows[0].best[0].sides[0].horizons), H);
  site.tryOutcome = { ok: false, ms: 600_000, error: "timed out after 10 min" };
  assert.match((await call({ tickers: ["AAA"], fresh: true })).error!, /the run failed after 600 s: timed out after 10 min/);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Oscillators: the Oscillators optimizer run on names, the page's own settings, Stochastic or EWO", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("oscillators", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  const side = (cat: string, label: string, signals: number, score: number, best: string | null) => ({
    side: cat, label, direction: cat, signals, score, bestHorizon: best,
    summary: { count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
      winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) },
  });
  const row = (now: Record<string, unknown>, label: string, swept: number) => ({ asked: 2, rows: [
    { ticker: "AAA", swept, bestScore: 77.77, bars: 2513, from: "2016-12-27", to: "2026-12-24", now, configs: [
      { label, best: "buy", score: 77.77, sides: [side("buy", "Buy Signal", 23, 77.77, "3M"), side("sell", "Sell Signal", 19, 40, "1M")] },
    ] },
    { ticker: "GLOB", none: true },
  ] });
  assert.match((await call({})).error!, /give tickers or a saved list, one of the two/);
  assert.match((await call({ tickers: ["AAA"], family: "macd" })).error!, /family/i);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1400, data: row({ config: "Stoch(14,3,3) 20/80", signal: "Oversold", value: 12.34567 }, "Stoch(14,3,3) 20/80", 162) };
  const got = (await call({ tickers: ["aaa", "GLOB"] })).data;
  // What the site was asked: the page's runSettings (pages/Oscillators.tsx runOptimizer), each one the page's default.
  const D = OSCILLATORS_DEFAULTS;
  const post = site.tryPosts[0] as { screenId: string; fresh: boolean; spec: { family: string; list: Record<string, any>[]; settings: Record<string, unknown>; datePreset: string; top: number } };
  assert.deepEqual([post.screenId, post.fresh, post.spec.family, post.spec.datePreset, post.spec.top, post.spec.list], ["research-oscillators", false, D.subMode, D.datePreset, 3, [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }]]);
  assert.deepEqual(post.spec.settings, {
    frequency: D.frequency, stochSignalMode: D.stochSignalMode, closeOnly: false,
    returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: D.minHold, hourly: false,
  });
  // Every setting the sweeps read is sent (lib/oscillatorsRun OscRunSettings), and the page builds the same object.
  const runSettings = /export interface OscRunSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/oscillatorsRun.ts", "utf8"))![1].replace(/\/\*\*[\s\S]*?\*\//g, "");
  const fields = [...runSettings.matchAll(/(\w+): /g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(post.spec.settings).sort(), fields);
  const pageSettings = /const runSettings: OscRunSettings = \{([^}]+)\}/.exec(fs.readFileSync("client/src/pages/Oscillators.tsx", "utf8"))![1];
  assert.deepEqual(pageSettings.split(",").map((x) => x.trim().split(":")[0].trim()).sort(), fields);
  assert.deepEqual(got, {
    asked: { page: "oscillators", names: 2, family: "stoch", stoch_signals: "cross_out_of_band", close_only: false, frequency: "daily", period: "10y", target_return_pct: 5, min_hold_bars: 0 },
    data_to: "2026-12-24", seconds: 1,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 162,
      now: { configuration: "Stoch(14,3,3) 20/80", value: 12.35, reading: "Oversold" },
      best: [{ configuration: "Stoch(14,3,3) 20/80", score: 77.8, sides: [
        { side: "Buy Signal", reads: "buy", signals: 23, score: 77.8, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 },
        { side: "Sell Signal", reads: "sell", signals: 19, score: 40, best_horizon: "1M", reached_target_pct: 40, average_return_pct: 3, median_return_pct: 1.2, went_its_way_pct: 60 },
      ] }],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  // The EWO, and what was asked.
  site.tryOutcome = { ok: true, ms: 9000, data: row({ config: "EWO(5,34) thr 0.5%", signal: "Above +Thr", value: 1.2345678, valuePct: 2.3 }, "EWO(5,34) thr 0.5%", 22350) };
  const ewo = (await call({ list: "My Office", family: "ewo", stoch_signals: "k_crosses_d_in_zone", close_only: true, frequency: "weekly", period: "5y", target_return_pct: 8, min_hold_bars: 5, top: 1, horizons: true })).data;
  const p2 = site.tryPosts[1] as typeof post;
  assert.deepEqual([p2.spec.family, p2.spec.list.map((m) => m.ticker), p2.spec.datePreset, p2.spec.top, p2.spec.settings],
    ["ewo", site.baskets[0].tickers, "5y", 1, { frequency: "weekly", stochSignalMode: "k_crosses_d_in_zone", closeOnly: true, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: 0.08, minHold: 5, hourly: false }]);
  assert.deepEqual([ewo.asked, ewo.rows[0].configurations_swept, ewo.rows[0].now], [
    { page: "oscillators", names: site.baskets[0].tickers.length, family: "ewo", frequency: "weekly", period: "5y", target_return_pct: 8, min_hold_bars: 5 }, 22350,
    { configuration: "EWO(5,34) thr 0.5%", value: 1.235, value_pct_of_price: 2.3, reading: "Above +Thr" },
  ], "the Stochastic's own settings aren't echoed on an EWO run");
  assert.deepEqual(Object.keys(ewo.rows[0].best[0].sides[0].horizons), H);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, ROC: the ROC optimizer run on names, the page's own settings, its rate of change in percent", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("roc", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  const side = (cat: string, label: string, direction: string, signals: number, score: number, best: string | null) => ({
    side: cat, label, direction, signals, score, bestHorizon: best,
    summary: { count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
      winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) },
  });
  const data = { asked: 2, rows: [
    { ticker: "AAA", swept: 8, bestCategory: "ROC Cross Above 0 (Bull)", bestScore: 58.84, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "ROC(21) cross 0", signal: "ROC Above 0 (Bull)", roc: 0.0345678 }, configs: [
      { label: "ROC(21) cross 0", config: { signalType: "zero_cross", period: 21 }, best: "roc_zero_up", score: 58.84, sides: [
        side("roc_zero_up", "ROC Cross Above 0 (Bull)", "buy", 31, 58.84, "3M"), side("roc_zero_down", "ROC Cross Below 0 (Bear)", "sell", 0, 0, null),
      ] },
    ] },
    { ticker: "GLOB", none: true },
  ] };
  assert.match((await call({})).error!, /give tickers or a saved list, one of the two/);
  // A page's own settings are held to the page: a choice it doesn't have, and a setting it doesn't have, are refused and never dropped.
  assert.match((await call({ tickers: ["AAA"], signal: "crossover" })).error!, /roc's settings: signal: .*Its settings are signal, min_hold_bars, basis/s);
  assert.match((await call({ tickers: ["AAA"], ma_types: "EMA" })).error!, /roc's settings: no setting "ma_types"/);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 2100, data };
  const got = (await call({ tickers: ["aaa", "GLOB"] })).data;
  // What the site was asked: the page's runSettings (pages/ROCOptimizer.tsx runOptimize), each one the page's default.
  const D = ROC_DEFAULTS;
  const post = site.tryPosts[0] as { screenId: string; fresh: boolean; spec: { list: Record<string, any>[]; settings: Record<string, unknown>; datePreset: string; top: number } };
  assert.deepEqual([post.screenId, post.fresh, post.spec.datePreset, post.spec.top], ["research-roc", false, D.datePreset, 3]);
  assert.deepEqual(post.spec.settings, {
    mode: "basket", pairTickerA: "", pairTickerB: "", hourlyRun: false, timeframeMode: "daily", frequency: D.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel,
    signalType: D.signalType, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: D.minHold,
  });
  // Every setting the run reads is sent (lib/rocEngine RocOptimizeSettings, less the two the worker completes), and the page builds the same object.
  const runSettings = /export interface RocOptimizeSettings \{([^}]+)\}/.exec(fs.readFileSync("client/src/lib/rocEngine.ts", "utf8"))![1];
  const fields = [...runSettings.matchAll(/(\w+): /g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(post.spec.settings).sort(), fields.filter((f) => f !== "dateRange" && f !== "inputSelection"));
  const pageSettings = /const runSettings: RocOptimizeSettings = \{([^}]+)\}/.exec(fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8"))![1];
  assert.deepEqual(pageSettings.split(",").map((x) => x.trim().split(":")[0].trim()).filter(Boolean).sort(), fields);
  // The names as the page's run list has them: a workbook name whole (the relative basis reads its classification).
  assert.deepEqual(post.spec.list.map((m) => [m.ticker, m.name, m.subindustry ?? null]), [["AAA", "Alpha Realty", "Office REITs"], ["GLOB", "GLOB", null]]);
  assert.deepEqual(got, {
    asked: { page: "roc", names: 2, frequency: "daily", period: "10y", target_return_pct: 5, signal: "zero_cross", min_hold_bars: 1, basis: "absolute" },
    data_to: "2026-12-24", seconds: 2,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 8,
      now: { configuration: "ROC(21) cross 0", roc_pct: 3.457, reading: "ROC Above 0 (Bull)" },
      best: [{ configuration: "ROC(21) cross 0", score: 58.8, sides: [
        { side: "ROC Cross Above 0 (Bull)", reads: "buy", signals: 31, score: 58.8, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 },
      ] }],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  }, "a side with no signal in the window is left out");
  assert.equal(D.minHold, 1, "the ROC page's own minimum hold, not MA Cross's 0");
  // What was asked reaches the run; a fast/slow run's now carries the slow rate of change too.
  site.tryOutcome = { ok: true, ms: 2100, data: { asked: 1, rows: [{ ...data.rows[0], peers: false, now: { config: "ROC(10/50) cross", signal: "Fast ROC > Slow (Bull)", roc: 0.021, slowRoc: -0.0456 } }] } };
  const wide = (await call({ list: "My Office", signal: "fast_slow_cross", basis: "relative", min_hold_bars: 3, frequency: "weekly", period: "5y", target_return_pct: 7.5, top: 2, horizons: true })).data;
  const p2 = site.tryPosts[1] as typeof post;
  assert.deepEqual([p2.spec.list.map((m) => m.ticker), p2.spec.datePreset, p2.spec.top, p2.spec.settings.signalType, p2.spec.settings.returnBasis, p2.spec.settings.minHold, p2.spec.settings.frequency, p2.spec.settings.timeframeMode, p2.spec.settings.targetReturn],
    [site.baskets[0].tickers, "5y", 2, "fast_slow_cross", "relative", 3, "weekly", "weekly", 0.075]);
  assert.deepEqual([wide.rows[0].now, wide.no_peer_group], [{ configuration: "ROC(10/50) cross", roc_pct: 2.1, slow_roc_pct: -4.56, reading: "Fast ROC > Slow (Bull)" }, ["AAA"]]);
  assert.deepEqual(Object.keys(wide.rows[0].best[0].sides[0].horizons), H);
  // Every signal type the page's menu offers is one the tool takes, and the sweep reads the same words.
  const menu = [...fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8").matchAll(/<option value="(zero_cross|threshold_cross|threshold_reversion|fast_slow_cross|slope_curvature)">/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(menu)].sort(), [...ROC_SIGNAL_TYPES].sort());
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Slow Stochastic, TVA and Dual MA: each page's own run settings; a page with no period or target says so", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs(page, args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  const side = (cat: string, label: string, direction: string, signals: number, score: number, best: string | null) => ({
    side: cat, label, direction, signals, score, bestHorizon: best,
    summary: { count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
      winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) },
  });
  /** The fields an interface declares that a run must be sent (optional ones aside). */
  const fieldsOf = (file: string, name: string) => {
    const body = new RegExp(`export interface ${name} \\{([\\s\\S]+?)\\n\\}`).exec(fs.readFileSync(file, "utf8"))![1].replace(/\/\*\*[\s\S]*?\*\//g, "");
    return [...body.matchAll(/(\w+)(\??): /g)].filter((m) => !m[2]).map((m) => m[1]).sort();
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };

  // ── Slow Stochastic ──
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1100, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 720, bestScore: 61.5, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "KD Zone(14,3,3) OB80/OS20", signal: "K above D", k: 66.24, d: 60.812 }, configs: [
      { label: "KD Zone(14,3,3) OB80/OS20", config: { kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20 }, best: "buy", score: 61.5, signals: 41,
        sides: [side("buy", "Buy Signal", "buy", 22, 61.5, "3M"), side("sell", "Sell Signal", "sell", 0, 0, null)] },
    ] },
    { ticker: "GLOB", none: true },
  ] } };
  const slow = (await call("slowstoch", { tickers: ["aaa", "GLOB"] })).data;
  const S = SLOW_STOCH_DEFAULTS;
  const sp = site.tryPosts[0] as Post;
  assert.deepEqual([sp.screenId, sp.spec.datePreset, sp.spec.top, sp.spec.gridSize, sp.spec.list], ["research-slow-stoch", S.datePreset, 3, S.gridSize, [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }]]);
  assert.deepEqual(sp.spec.settings, { mode: "basket", frequency: S.frequency, freqKey: "daily", pairTickerA: "", pairTickerB: "" }, "closeOnly is sent only when on, as the page sends it");
  assert.deepEqual(sp.spec.opts, { kind: S.signalKind, targetReturn: S.targetReturn, returnMode: S.returnMode, bandMin: S.bandMin, bandMax: S.bandMax, minHold: S.minHold });
  // Every field the load and the sweep need is sent: the worker adds the date range, the price variant and the grid.
  assert.deepEqual(Object.keys(sp.spec.settings).sort(), fieldsOf("client/src/lib/slowStochEngine.ts", "SlowStochRunSettings").filter((f) => f !== "dateRange" && f !== "variant"));
  assert.deepEqual(Object.keys(sp.spec.opts).sort(), fieldsOf("client/src/lib/slowStochSweep.ts", "OptimizerOptions").filter((f) => f !== "grid"));
  assert.deepEqual(slow, {
    asked: { page: "slowstoch", names: 2, frequency: "daily", period: "10y", target_return_pct: 5, signal: "kd_cross_in_zone", grid: "deep", close_only: false, min_hold_bars: 1 },
    data_to: "2026-12-24", seconds: 1,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 720,
      now: { configuration: "KD Zone(14,3,3) OB80/OS20", k: 66.24, d: 60.81, reading: "K above D" },
      best: [{ configuration: "KD Zone(14,3,3) OB80/OS20", score: 61.5, signals: 41, sides: [
        { side: "Buy Signal", reads: "buy", signals: 22, score: 61.5, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 },
        { side: "Sell Signal", reads: "sell", signals: 0, score: 0 },
      ] }],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  await call("slowstoch", { list: "My Office", signal: "k_threshold", grid: "standard", close_only: true, min_hold_bars: 4, frequency: "weekly", period: "5y", target_return_pct: 8 });
  const sp2 = site.tryPosts[1] as Post;
  assert.deepEqual([sp2.spec.settings, sp2.spec.opts, sp2.spec.gridSize, sp2.spec.datePreset], [
    { mode: "basket", frequency: "weekly", freqKey: "weekly", pairTickerA: "", pairTickerB: "", closeOnly: true },
    { kind: "k_threshold", targetReturn: 0.08, returnMode: S.returnMode, bandMin: S.bandMin, bandMax: S.bandMax, minHold: 4 }, "standard", "5y"]);
  assert.match((await call("slowstoch", { tickers: ["AAA"], grid: "huge" })).error!, /slowstoch's settings: grid: /);

  // ── TVA: a skipped name comes with the page's reason ──
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, data: { asked: 3, rows: [
    { ticker: "AAA", swept: 162, bestScore: 69, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "Regime Flip · L=20 smo=5 m=5", signal: "BULL", os: 0.123456, bull: 1.234567, bear: -0.456789 }, configs: [
      { label: "Regime Flip · L=20 smo=5 m=5", config: { length: 20, smo: 5, mult: 5, threshold: 0, signalType: "regime" }, best: "long", score: 69, sides: [side("long", "long", "buy", 19, 69, "3M")] },
    ] },
    { ticker: "BBB", none: true, why: "no volume (workbook or alert price store)" },
    { ticker: "GLOB", none: true, why: "insufficient history" },
  ] } };
  const tva = (await call("tva", { tickers: ["AAA", "BBB", "GLOB"] })).data;
  const T = TVA_DEFAULTS;
  const tp = site.tryPosts[0] as Post;
  assert.deepEqual([tp.screenId, tp.spec.datePreset, tp.spec.enabledSignalTypes, tp.spec.targetReturn], ["research-tva", T.datePreset, ["regime", "threshold_cross"], T.targetReturn]);
  assert.deepEqual(tp.spec.settings, { runMode: "basket", resampleMode: "daily", frequency: T.frequency, pairTickerA: "", pairTickerB: "" });
  assert.deepEqual(Object.keys(tp.spec.settings).sort(), fieldsOf("client/src/lib/tvaEngine.ts", "TvaRunSettings").filter((f) => f !== "dateRange" && f !== "variant"));
  assert.deepEqual([tva.asked, tva.rows.length, tva.rows[0].now, tva.rows[0].best[0].sides, tva.too_little_history, tva.skipped], [
    { page: "tva", names: 3, frequency: "daily", period: "10y", target_return_pct: 5, regime: true, threshold_cross: true }, 1,
    { configuration: "Regime Flip · L=20 smo=5 m=5", oscillator: 0.1235, bull_pressure: 1.235, bear_pressure: -0.4568, reading: "BULL" },
    [{ side: "long", reads: "buy", signals: 19, score: 69, best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 }],
    undefined, [{ ticker: "BBB", why: "no volume (workbook or alert price store)" }, { ticker: "GLOB", why: "insufficient history" }],
  ]);
  await call("tva", { tickers: ["AAA"], regime: false, frequency: "monthly", target_return_pct: 10 });
  const tp2 = site.tryPosts[1] as Post;
  assert.deepEqual([tp2.spec.enabledSignalTypes, tp2.spec.settings.frequency, tp2.spec.settings.resampleMode, tp2.spec.targetReturn], [["threshold_cross"], "monthly", "monthly", 0.1]);
  assert.match((await call("tva", { tickers: ["AAA"], regime: false, threshold_cross: false })).error!, /tva's settings: no signal type is switched on/);
  // The divergence type is gone (it could not fire): asking for it is refused, not quietly taken.
  assert.match((await call("tva", { tickers: ["AAA"], divergence: true })).error!, /no setting "divergence"/);
  assert.equal(site.tryPosts.length, 2, "refused before anything is run");

  // ── Dual MA: a trade backtest, with no period and no target ──
  site.tryPosts.length = 0;
  const stats = { nTrades: 267, nWins: 127, hitRate: 0.475655, meanRet: 0.0246668, medianRet: -0.00118078, winRet: 0.0604137, lossRet: -0.0077608, profitFactor: 7.06162, totalReturn: 4.46366, annualReturn: 0.173498, annualVol: 0.262019, sharpe: 0.662158, maxDD: -0.0652855, timeInMarket: 0.675803, buyHoldReturn: -0.374371 };
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 2, rows: [
    { ticker: "AAA", grid: 24, kept: 10, bars: 3393, from: "2013-12-25", to: "2026-12-24", now: { config: "EMA50/WMA10 · Lookback Diff(10)", position: null, lastEntry: { side: "short", date: "2026-12-15", barsAgo: 8 } }, configs: [
      { label: "EMA50/WMA10 · Lookback Diff(10)", config: {}, stats },
      { label: "EMA50/WMA20 · Lookback Diff(5)", config: {}, stats: { ...stats, nTrades: 3, profitFactor: "inf", lossRet: null, sharpe: null, annualVol: null } },
    ] },
    { ticker: "BBB", grid: 24, kept: 10, bars: 400, from: "2025-05-01", to: "2026-12-24", now: null, configs: [] },
    { ticker: "GLOB", none: true },
  ] } };
  const dual = (await call("dualma", { tickers: ["AAA", "BBB", "GLOB"], top: 2 })).data;
  const dp = site.tryPosts[0] as Post;
  assert.deepEqual([dp.screenId, dp.spec.gridSize, dp.spec.top, "datePreset" in dp.spec], ["research-dual-ma", DUAL_MA_DEFAULT_CFG.gridSize, 2, false]);
  assert.deepEqual(dp.spec.settings, { mode: "basket", pairTickerA: "", pairTickerB: "", frequency: "daily", topK: DUAL_MA_DEFAULT_CFG.topK });
  const dualFields = fieldsOf("client/src/lib/dualMaEngine.ts", "DualMaOptimizeSettings");
  assert.deepEqual(Object.keys(dp.spec.settings).sort(), dualFields.filter((f) => f !== "dateRange" && f !== "inputSelection"));
  const dualPage = /const runSettings: DualMaOptimizeSettings = \{([^}]+)\}/.exec(fs.readFileSync("client/src/pages/DualMAOptimizer.tsx", "utf8"))![1];
  assert.deepEqual(dualPage.split(",").map((x) => x.trim().split(":")[0].trim()).filter(Boolean).sort(), dualFields, "the page builds the same object");
  assert.deepEqual(dual, {
    asked: { page: "dualma", names: 3, frequency: "daily", grid: "quick" },
    data_to: "2026-12-24", seconds: 0,
    rows: [
      { ticker: "AAA", bars: 3393, from: "2013-12-25", to: "2026-12-24", grid_size: 24,
        now: { configuration: "EMA50/WMA10 · Lookback Diff(10)", position: "flat", last_entry: { side: "short", date: "2026-12-15", bars_ago: 8 } },
        best: [
          { configuration: "EMA50/WMA10 · Lookback Diff(10)", sharpe: 0.662, trades: 267, win_rate_pct: 47.6, average_trade_pct: 2.467, median_trade_pct: -0.1181, average_win_pct: 6.041, average_loss_pct: -0.7761, profit_factor: 7.06,
            total_return_pct: 446.4, annual_return_pct: 17.35, annual_vol_pct: 26.2, max_drawdown_pct: -6.529, time_in_market_pct: 67.6, buy_and_hold_pct: -37.44 },
          { configuration: "EMA50/WMA20 · Lookback Diff(5)", sharpe: null, trades: 3, win_rate_pct: 47.6, average_trade_pct: 2.467, median_trade_pct: -0.1181, average_win_pct: 6.041, average_loss_pct: null, profit_factor: null, no_losing_trade: true,
            total_return_pct: 446.4, annual_return_pct: 17.35, annual_vol_pct: null, max_drawdown_pct: -6.529, time_in_market_pct: 67.6, buy_and_hold_pct: -37.44 },
        ] },
      { ticker: "BBB", bars: 400, from: "2025-05-01", to: "2026-12-24", grid_size: 24, now: null, best: [] },
    ],
    too_little_history: ["GLOB"],
    caution: "the best of a grid on one name's own past, picked after the fact: its Sharpe is the search's best, not what to expect, and it counts no costs",
  });
  await call("dualma", { tickers: ["AAA"], grid: "standard", frequency: "weekly" });
  assert.deepEqual([(site.tryPosts[1] as Post).spec.gridSize, (site.tryPosts[1] as Post).spec.settings.frequency], ["standard", "weekly"]);
  // What the page doesn't have is refused, not taken and dropped.
  assert.match((await call("dualma", { tickers: ["AAA"], period: "5y" })).error!, /dualma takes no period: the page has no date range: it reads every bar since 2000/);
  assert.match((await call("dualma", { tickers: ["AAA"], target_return_pct: 8 })).error!, /dualma takes no target return: it is a trade backtest/);
  assert.equal(site.tryPosts.length, 2);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, HARSI, Z-Score and Momentum: each page's own run settings, its rows, and a metric no name has", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs(page, args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  const side = (cat: string, label: string, direction: string, signals: number, score: number, best: string | null) => ({
    side: cat, label, direction, signals, score, bestHorizon: best,
    summary: { count: signals, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
      winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) },
  });
  const read = { best_horizon: "3M", reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 };
  /** The fields an interface declares that a run must be sent (optional ones aside). */
  const fieldsOf = (file: string, name: string) => {
    const body = new RegExp(`export interface ${name} \\{([\\s\\S]+?)\\n\\}`).exec(fs.readFileSync(file, "utf8"))![1].replace(/\/\*\*[\s\S]*?\*\//g, "");
    return [...body.matchAll(/(\w+)(\??): /g)].filter((m) => !m[2]).map((m) => m[1]).sort();
  };
  /** The fields the page puts in the object it hands its own run. */
  const pageFields = (file: string, type: string) => new RegExp(`const runSettings: ${type} = \\{([^}]+)\\}`).exec(fs.readFileSync(file, "utf8"))![1].split(",").map((x) => x.trim().split(":")[0].trim()).filter(Boolean).sort();
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };

  // ── HARSI ──
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 448, bestScore: 34, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "CL21 RSI5 OB15/OS-15", signal: "OB zone", rsi: 20.14, k: 13.66, d: 8.25, haClose: 62.8218 }, configs: [
      { label: "CL21 RSI5 OB15/OS-15", best: "buy", score: 34.456, sides: [side("buy", "Buy Signal", "buy", 112, 34.456, "3M"), side("sell", "Sell Signal", "sell", 118, 30, "3M")] },
    ] },
    { ticker: "GLOB", none: true },
  ] } };
  const harsi = (await call("harsi", { tickers: ["aaa", "GLOB"] })).data;
  const HD = HARSI_DEFAULTS;
  const hp = site.tryPosts[0] as Post;
  assert.deepEqual([hp.screenId, hp.spec.datePreset, hp.spec.gridSize, hp.spec.top, hp.spec.list], ["research-harsi", HD.datePreset, HD.gridSize, 3, [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }]]);
  assert.deepEqual(hp.spec.settings, { runMode: "basket", frequency: HD.frequency, resampleMode: "daily", pairTickerA: "", pairTickerB: "" });
  assert.deepEqual(hp.spec.params, { kind: HD.signalKind, rsiSmoothed: HD.rsiSmoothed, candleSmoothing: HD.candleSmoothing, stochFit: HD.stochFit, targetReturn: HD.targetReturn, returnMode: HD.returnMode, bandMin: HD.bandMin, bandMax: HD.bandMax, minHold: HD.minHold });
  assert.deepEqual(Object.keys(hp.spec.settings).sort(), fieldsOf("client/src/lib/harsiEngine.ts", "HarsiRunSettings").filter((f) => f !== "dateRange" && f !== "variant"));
  assert.deepEqual(Object.keys(hp.spec.params).sort(), fieldsOf("client/src/lib/harsiSweep.ts", "HarsiSweepParams").filter((f) => f !== "grid"));
  // The page's own optimizerParams are those fields too (the hourly bars-per-day aside, which the tool doesn't run).
  const pageParams = /const optimizerParams = \{([\s\S]+?)\n    \};/.exec(fs.readFileSync("client/src/pages/HarsiOptimizer.tsx", "utf8"))![1];
  assert.deepEqual([...pageParams.matchAll(/^\s{6}(\w+)[,:]/gm)].map((m) => m[1]).sort(), [...Object.keys(hp.spec.params), "grid"].sort());
  assert.deepEqual(harsi, {
    asked: { page: "harsi", names: 2, frequency: "daily", period: "10y", target_return_pct: 5, signal: "rsi_threshold", grid: "deep", min_hold_bars: 1 },
    data_to: "2026-12-24", seconds: 1,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 448,
      now: { configuration: "CL21 RSI5 OB15/OS-15", rsi: 20.14, k: 13.66, d: 8.25, reading: "OB zone" },
      best: [{ configuration: "CL21 RSI5 OB15/OS-15", score: 34.5, sides: [
        { side: "Buy Signal", reads: "buy", signals: 112, score: 34.5, ...read },
        { side: "Sell Signal", reads: "sell", signals: 118, score: 30, ...read },
      ] }],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  await call("harsi", { list: "My Office", signal: "ha_flip", grid: "standard", min_hold_bars: 3, frequency: "weekly", period: "5y", target_return_pct: 8 });
  const hp2 = site.tryPosts[1] as Post;
  assert.deepEqual([hp2.spec.params.kind, hp2.spec.params.minHold, hp2.spec.params.targetReturn, hp2.spec.gridSize, hp2.spec.settings.frequency, hp2.spec.settings.resampleMode, hp2.spec.datePreset], ["ha_flip", 3, 0.08, "standard", "weekly", "weekly", "5y"]);
  assert.match((await call("harsi", { tickers: ["AAA"], signal: "macd" })).error!, /harsi's settings: signal: /);

  // ── Z-Score: windows, not configurations; a metric no name has is said ──
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 10, bestScore: 47, bestWindow: 189, bars: 2513, from: "2016-12-27", to: "2026-12-24", configs: [
      { window: 189, score: 47, sides: [side("buy_breakout", "Buy (breakout)", "buy", 63, 29, "3M"), side("sell_breakout", "Sell (breakout)", "sell", 0, 0, null)] },
      { window: 63, d: 0.4, score: 41.26, sides: [side("buy_breakout", "Buy (breakout)", "buy", 12, 41.26, "3M")] },
    ] },
    { ticker: "GLOB", none: true },
  ] } };
  const zs = (await call("z", { tickers: ["AAA", "GLOB"] })).data;
  const Z = ZSCORE_DEFAULTS;
  const zp = site.tryPosts[0] as Post;
  assert.deepEqual([zp.screenId, zp.spec.datePreset, zp.spec.top], ["research-zscore", Z.datePreset, 3]);
  assert.deepEqual(zp.spec.settings, {
    mode: "basket", pairTickerA: "", pairTickerB: "", selectedMetric: Z.selectedMetric, freqKey: "daily", frequency: Z.frequency,
    buyThreshold: Z.buyThreshold, sellThreshold: Z.sellThreshold, targetReturn: Z.targetReturn, band: null, signalType: Z.signalType, transform: Z.transform,
  });
  const zFields = fieldsOf("client/src/lib/zscoreEngine.ts", "ZOptimizeSettings");
  assert.deepEqual(Object.keys(zp.spec.settings).sort(), zFields.filter((f) => f !== "dateRange"));
  assert.deepEqual(pageFields("client/src/pages/ZScoreOptimizer.tsx", "ZOptimizeSettings"), zFields, "the page builds the same object");
  assert.deepEqual(zs, {
    asked: { page: "z", names: 2, frequency: "daily", period: "10y", target_return_pct: 5, metric: "P/FFO LTM", signal: "breakout", buy_level: -2, sell_level: 2, transform: "none" },
    data_to: "2026-12-24", seconds: 0,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 10, best_window_bars: 189,
      best: [
        { window_bars: 189, score: 47, sides: [{ side: "Buy (breakout)", reads: "buy", signals: 63, score: 29, ...read }] },
        { window_bars: 63, frac_diff_d: 0.4, score: 41.3, sides: [{ side: "Buy (breakout)", reads: "buy", signals: 12, score: 41.3, ...read }] },
      ],
    }],
    too_little_history: ["GLOB"],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 2, rows: [{ ticker: "AAA", none: true }, { ticker: "BBB", none: true }] } };
  const lost = (await call("z", { tickers: ["AAA", "BBB"], metric: "P/Nonesuch", signal: "both", buy_level: -1.5, sell_level: 1.5, transform: "robustz", frequency: "weekly", period: "all", target_return_pct: 10 })).data;
  const zp2 = site.tryPosts[1] as Post;
  assert.deepEqual([zp2.spec.settings.selectedMetric, zp2.spec.settings.signalType, zp2.spec.settings.buyThreshold, zp2.spec.settings.sellThreshold, zp2.spec.settings.transform, zp2.spec.settings.frequency, zp2.spec.settings.freqKey, zp2.spec.settings.targetReturn, zp2.spec.datePreset],
    ["P/Nonesuch", "both", -1.5, 1.5, "robustz", "weekly", "weekly", 0.1, "all"]);
  assert.deepEqual([lost.rows, lost.too_little_history], [[], ["AAA", "BBB"]]);
  assert.match(lost.note_on_names, /no name asked for could be read on "P\/Nonesuch".*list_metrics/);
  assert.equal(zs.note_on_names, undefined, "said only when every name was skipped");
  assert.match((await call("z", { tickers: ["AAA"], buy_level: 2, sell_level: -2 })).error!, /z's settings: buy_level has to be under sell_level/);
  assert.match((await call("z", { tickers: ["AAA"], transform: "log" })).error!, /z's settings: transform: /);

  // ── Momentum ──
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 400, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 12, bestScore: 71, bestCategory: "Value Trap", revisions: true, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "Mom 3M × Rev 63d (FFO FY2)", signal: "Momentum Long" }, configs: [
      { label: "Mom 3M × Rev 63d (FFO FY2)", config: {}, best: "value_trap", score: 71, sides: [side("momentum_buy", "Momentum Long", "buy", 7, 40, "3M"), side("reversal_sell", "Overbought Fade", "sell", 0, 0, null), side("value_trap", "Value Trap", "sell", 24, 71, "3M")] },
    ] },
    { ticker: "BBB", swept: 4, bestScore: 55, bestCategory: "Momentum Long", revisions: false, bars: 2513, from: "2016-12-27", to: "2026-12-24", now: { config: "Mom 1M × Rev 63d (FFO FY2)", signal: "None" }, configs: [] },
  ] } };
  const mom = (await call("momentum", { tickers: ["AAA", "BBB"] })).data;
  const M = MOMENTUM_DEFAULTS;
  const mp = site.tryPosts[0] as Post;
  assert.deepEqual([mp.screenId, mp.spec.datePreset, mp.spec.top], ["research-momentum", M.datePreset, 3]);
  assert.deepEqual(mp.spec.settings, {
    runMode: "basket", pairTickerA: "", pairTickerB: "", inputSelection: M.inputSelection, frequency: M.frequency, freqKey: "daily",
    selectedRevMetric: M.selectedRevMetric, rollAdj: true, momThreshold: M.momThreshold, revThreshold: M.revThreshold,
    returnMode: M.returnMode, bandMin: M.bandMin, bandMax: M.bandMax, targetReturn: M.targetReturn, minHold: M.minHold,
  });
  const mFields = fieldsOf("client/src/lib/momentumEngine.ts", "MomOptimizeSettings");
  assert.deepEqual(Object.keys(mp.spec.settings).sort(), mFields.filter((f) => f !== "dateRange"));
  assert.deepEqual(pageFields("client/src/pages/MomentumOptimizer.tsx", "MomOptimizeSettings"), mFields, "the page builds the same object");
  assert.deepEqual(mom, {
    asked: { page: "momentum", names: 2, frequency: "daily", period: "10y", target_return_pct: 5, revision_metric: "FFO FY2", momentum_share: 0.2, revision_threshold_pct: 2, min_hold_bars: 0, roll_adjust: true },
    data_to: "2026-12-24", seconds: 0,
    rows: [
      { ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 12, estimate_read: true,
        now: { configuration: "Mom 3M × Rev 63d (FFO FY2)", reading: "Momentum Long" },
        best: [{ configuration: "Mom 3M × Rev 63d (FFO FY2)", score: 71, sides: [
          { side: "Momentum Long", reads: "buy", signals: 7, score: 40, ...read },
          { side: "Value Trap", reads: "sell", signals: 24, score: 71, ...read },
        ] }] },
      { ticker: "BBB", bars: 2513, from: "2016-12-27", to: "2026-12-24", configurations_swept: 4, estimate_read: false, now: { configuration: "Mom 1M × Rev 63d (FFO FY2)", reading: "None" }, best: [] },
    ],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  }, "a class no bar entered is left out");
  await call("momentum", { tickers: ["AAA"], revision_metric: "EPS FY1", momentum_share: 0.1, revision_threshold_pct: 5, min_hold_bars: 10, roll_adjust: false, frequency: "monthly", target_return_pct: 12 });
  const mp2 = site.tryPosts[1] as Post;
  assert.deepEqual([mp2.spec.settings.selectedRevMetric, mp2.spec.settings.momThreshold, mp2.spec.settings.revThreshold, mp2.spec.settings.minHold, mp2.spec.settings.rollAdj, mp2.spec.settings.frequency, mp2.spec.settings.freqKey, mp2.spec.settings.targetReturn],
    ["EPS FY1", 0.1, 0.05, 10, false, "monthly", "monthly", 0.12]);
  assert.match((await call("momentum", { tickers: ["AAA"], momentum_share: 0.8 })).error!, /momentum's settings: momentum_share: /);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Combo: the page's own run settings, each combination against its trigger alone, and why a name had none", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("combo", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const H = FORWARD_HORIZONS.map((h) => h.label);
  const each = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
  const summary = (count: number) => ({ count, hitRate: each([0.1, 0.2, 0.4, 0.55, 0.625, 0.75]), avgReturn: each([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), medianReturn: each([0.004, 0.008, 0.012, 0.016, 0.02, 0.024]),
    winRate: each([0.5, 0.52, 0.6, 0.61, 0.7, 0.72]), avgPeak: each([0.02, 0.03, 0.05, 0.07, 0.09, 0.14]), avgTrough: each([-0.01, -0.02, -0.03, -0.04, -0.05, -0.06]) });
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1400, data: { asked: 3, rows: [
    { ticker: "AAA", horizon: "3M", triggerSignals: 778, kept: 10, bars: 2513, from: "2016-12-27", to: "2026-12-24", combos: [
      { trigger: "Golden 20/50", kind: "golden_cross", direction: "buy", filters: ["RSI<40", "MA200↗"], signals: 17, baselineHitRate: 0.5, baselineSignals: 41, profitFactor: 2.3456, summary: summary(17) },
      { trigger: "Px↓MA50", kind: "price_below", direction: "sell", filters: [], signals: 64, baselineHitRate: 0.625, baselineSignals: 64, profitFactor: 99, summary: summary(64) },
    ] },
    { ticker: "BBB", none: true, why: "no trigger, alone or filtered, had 15 signals with an outcome at 3M" },
    { ticker: "GLOB", none: true },
  ] } };
  const got = (await call({ tickers: ["aaa", "BBB", "GLOB"] })).data;
  const D = COMBO_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.datePreset, post.spec.rankBy, post.spec.top], ["research-combo", D.datePreset, D.rankBy, 3]);
  assert.deepEqual(post.spec.settings, {
    runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: D.frequency, resampleMode: "daily",
    direction: D.direction, minSignals: D.minSignals, maxFilters: D.maxFilters, minLift: D.minLift, topN: D.topN, horizon: D.horizon, targetReturn: D.targetReturn, minHold: D.minHold,
  });
  // The settings a run is sent are the page's run settings, less what the worker adds on its own thread.
  const body = /export interface ComboOptimizeSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/comboEngine.ts", "utf8"))![1];
  const fields = [...body.matchAll(/(\w+): /g)].map((m) => m[1]).sort();
  const added = ["allFilters", "allTriggers", "dateRange", "inputSelection", "scoreWeights"];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), fields.filter((f) => !added.includes(f)));
  const pageSettings = /const runSettings: ComboOptimizeSettings = \{([^}]+)\}/.exec(fs.readFileSync("client/src/pages/ComboOptimizer.tsx", "utf8"))![1].split(",").map((x) => x.trim().split(":")[0].trim()).filter(Boolean).sort();
  assert.deepEqual(pageSettings, fields, "the page builds the same object");
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  const made = worker.slice(worker.indexOf("const combo: ResearchRun"), worker.indexOf("const horizon = settings.horizon"));
  for (const f of added) assert.ok(new RegExp(`\\b${f}: `).test(made), `the worker adds ${f}`);
  const read = { reached_target_pct: 62.5, average_return_pct: 5, median_return_pct: 2, went_its_way_pct: 70 };
  assert.deepEqual(got, {
    asked: { page: "combo", names: 3, frequency: "daily", period: "10y", target_return_pct: 5, direction: "both", max_filters: 2, horizon: "3M", min_signals: 15, min_lift_pct: 0, min_hold_bars: 1, rank_by: "composite" },
    data_to: "2026-12-24", seconds: 1,
    rows: [{
      ticker: "AAA", bars: 2513, from: "2016-12-27", to: "2026-12-24", horizon: "3M", trigger_signals: 778, combinations_kept: 10,
      best: [
        { trigger: "Golden 20/50", filters: ["RSI<40", "MA200↗"], reads: "buy", signals: 17, ...read, trigger_alone_reached_target_pct: 50, trigger_alone_signals: 41, lift_points: 12.5, profit_factor: 2.35 },
        { trigger: "Px↓MA50", filters: [], reads: "sell", signals: 64, ...read, trigger_alone_reached_target_pct: 62.5, trigger_alone_signals: 64, lift_points: 0, profit_factor: "no losing signal" },
      ],
    }],
    too_little_history: ["GLOB"],
    skipped: [{ ticker: "BBB", why: "no trigger, alone or filtered, had 15 signals with an outcome at 3M" }],
    caution: "the best of many configurations on one name's own past: a score on few signals is an anecdote",
  });
  // With every horizon: the page's horizon stays the one a combination is judged at.
  const wide = (await call({ tickers: ["AAA"], horizons: true })).data.rows[0].best[0];
  assert.deepEqual([Object.keys(wide.horizons), wide.horizons["6M"].reached_target_pct, wide.reached_target_pct], [H, 75, 62.5]);
  // What was asked reaches the run, in the page's units.
  site.tryPosts.length = 0;
  await call({ list: "My Office", direction: "sell", max_filters: 1, horizon: "1M", min_signals: 30, min_lift_pct: 5, min_hold_bars: 0, rank_by: "profitFactor", frequency: "weekly", period: "all", target_return_pct: 8, top: 20 });
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual([p2.spec.settings.direction, p2.spec.settings.maxFilters, p2.spec.settings.horizon, p2.spec.settings.minSignals, p2.spec.settings.minLift, p2.spec.settings.minHold, p2.spec.rankBy, p2.spec.settings.frequency, p2.spec.settings.resampleMode, p2.spec.datePreset, p2.spec.settings.targetReturn, p2.spec.settings.topN, p2.spec.top],
    ["sell", 1, "1M", 30, 5, 0, "profitFactor", "weekly", "weekly", "all", 0.08, D.topN, 20]);
  // Every name skipped: the likely reason is said.
  site.tryOutcome = { ok: true, ms: 200, data: { asked: 1, rows: [{ ticker: "AAA", none: true, why: "no trigger, alone or filtered, had 400 signals with an outcome at 3M" }] } };
  const empty = (await call({ tickers: ["AAA"], min_signals: 400 })).data;
  assert.deepEqual([empty.rows, empty.skipped.length, empty.note_on_names], [[], 1, "no combination on any name asked for had 400 signals: a lower min_signals, a longer period or fewer filters keeps more"]);
  for (const [bad, why] of [[{ horizon: "1W" }, /combo's settings: horizon: /], [{ max_filters: 3 }, /combo's settings: max_filters: /], [{ rank_by: "sharpe" }, /combo's settings: rank_by: /], [{ grid: "deep" }, /combo's settings: no setting "grid"/]] as const) {
    assert.match((await call({ tickers: ["AAA"], ...bad })).error!, why);
  }
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, MA Slope: the page's own deep-dive settings, an event study's row, its holdout, and what it doesn't take", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("maslope", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const hz = (labels: string[]) => labels.map((horizon, i) => ({ horizon, count: 25 - i, mean: -1.60586 - i, median: -3.01929, pUp: 0.36, base: 0.117869 }));
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 9800, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 216, ranked: 142, bars: 3393, from: "2013-12-25", to: "2026-12-24", horizon: "1M", configs: [
      { label: "KAMA 20", maType: "KAMA", period: 20, side: "down", edge: 2.36182, tStat: 1.60289, score: 1.67006, insufficient: false, rankN: 20, rankPUp: 0.35, rankMean: -2.29008, rankWindow: "train",
        nUp: 24, nDown: 25, eventsPerYear: 3.66409, holdout: { splitDate: "2023-02-01", trainN: 20, hoN: 5, hoEdge: -1.38652, hoT: -0.384463, confirmed: false },
        last: { direction: "down", date: "2026-01-23", barsSince: 240 }, horizons: hz(["1W", "2W", "1M", "2M", "3M", "6M"]) },
      { label: "T3 250", maType: "T3", period: 250, side: "up", edge: 0.8, tStat: 0.4, score: null, insufficient: true, rankN: 4, rankPUp: 0.75, rankMean: 1.1, rankWindow: "full",
        nUp: 4, nDown: 5, eventsPerYear: 0.7, holdout: null, last: null, horizons: hz(["1W", "2W", "1M", "2M", "3M", "6M"]) },
    ] },
    { ticker: "GLOB", none: true, why: "no price data" },
  ] } };
  const got = (await call({ tickers: ["aaa", "GLOB"], top: 2 })).data;
  const D = MA_SLOPE_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.freq, post.spec.metric, post.spec.primaryH, post.spec.top, post.spec.datePreset], ["research-ma-slope", D.freq, "close", 21, 2, undefined]);
  // "all" and "default" are the page's own empty lists, which its grid rule reads as every type and its default lengths.
  assert.deepEqual(post.spec.settings, { ddTypes: [], ddPeriods: [], det: { ...MA_SLOPE_DET_DEFAULTS }, minEvents: D.minEvents, holdoutPct: D.holdoutPct });
  // The settings a run is sent are what the page's grid rule takes, and the detection settings the engine's own.
  const grid = /export function deepDiveGrid\(\s+settings: \{([^}]+\{[^}]+\}[^}]*|[^}]+)\}/.exec(fs.readFileSync("client/src/lib/maSlopeSweep.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...grid.matchAll(/(\w+): /g)].map((m) => m[1]).sort());
  const params = /export interface MaSlopeParams \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/maSlope.ts", "utf8"))![1].replace(/\/\*\*[\s\S]*?\*\//g, "");
  assert.deepEqual(Object.keys(post.spec.settings.det).sort(), [...params.matchAll(/^\s+(\w+): /gm)].map((m) => m[1]).filter((f) => f !== "maType" && f !== "period").sort());
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.match(worker, /sw\.runDeepDiveSweep\(\{ data, \.\.\.sw\.deepDiveGrid\(spec\.settings, primaryH\) \}\)/, "the worker asks the page's grid rule");
  assert.deepEqual(got, {
    asked: { page: "maslope", names: 2, frequency: "daily", metric: "close", ma_types: "all", periods: "default", horizon: "1M", min_events: 10, holdout_pct: 30,
      slope_lookback: 3, measure: "diff", normalization: "ma", threshold_mode: "mad", threshold_k: 0.3, confirm_bars: 1, min_bars_between: 5, curvature: true, trend_filter: "off" },
    data_to: "2026-12-24", seconds: 10,
    rows: [{
      ticker: "AAA", bars: 3393, from: "2013-12-25", to: "2026-12-24", configurations_swept: 216, horizon: "1M", configurations_ranked: 142,
      best: [
        { configuration: "KAMA 20", turn: "down", reads: "sell", score: 1.67, turns: 20, edge_points: 2.36, t: 1.6, mean_return_pct: -2.29, went_up_pct: 35, read_on: "the bars before the holdout",
          holdout: { from: "2023-02-01", turns: 5, edge_points: -1.39, t: -0.384, held: false }, up_turns: 24, down_turns: 25, turns_a_year: 3.66,
          last_turn: { direction: "down", date: "2026-01-23", bars_ago: 240 } },
        { configuration: "T3 250", turn: "up", reads: "buy", too_few_turns: true, turns: 4, edge_points: 0.8, t: 0.4, mean_return_pct: 1.1, went_up_pct: 75, read_on: "every bar", up_turns: 4, down_turns: 5, turns_a_year: 0.7 },
      ],
    }],
    skipped: [{ ticker: "GLOB", why: "no price data" }],
    caution: "the best of many configurations on one name's own past: trust an edge the holdout confirmed over one it didn't, and neither on a handful of turns",
  });
  // A holdout with too few turns to judge says so: it is not a "no".
  site.tryOutcome = { ok: true, ms: 100, data: { asked: 1, rows: [{ ticker: "AAA", swept: 1, ranked: 1, bars: 3393, from: "2013-12-25", to: "2026-12-24", horizon: "1M", configs: [
    { label: "EMA 50", maType: "EMA", period: 50, side: "up", edge: 1, tStat: 1, score: 1, insufficient: false, rankN: 12, rankPUp: 0.5, rankMean: 1, rankWindow: "train", nUp: 14, nDown: 14, eventsPerYear: 2,
      holdout: { splitDate: "2023-02-01", trainN: 12, hoN: 2, hoEdge: 0.4, hoT: 0.2, confirmed: null }, last: null, horizons: hz(["1W", "2W", "1M", "2M", "3M", "6M"]) }] }] } };
  assert.deepEqual((await call({ tickers: ["AAA"] })).data.rows[0].best[0].holdout, { from: "2023-02-01", turns: 2, edge_points: 0.4, t: 0.2, held: "too few turns to say" });
  site.tryOutcome = { ok: true, ms: 9800, data: { asked: 1, rows: [{ ticker: "AAA", swept: 216, ranked: 142, bars: 3393, from: "2013-12-25", to: "2026-12-24", horizon: "1M", configs: [
    { label: "KAMA 20", maType: "KAMA", period: 20, side: "down", edge: 2.36182, tStat: 1.60289, score: 1.67006, insufficient: false, rankN: 20, rankPUp: 0.35, rankMean: -2.29008, rankWindow: "train",
      nUp: 24, nDown: 25, eventsPerYear: 3.66409, holdout: null, last: null, horizons: hz(["1W", "2W", "1M", "2M", "3M", "6M"]) }] }] } };
  // Every horizon, for the side read, over the whole history.
  const wide = (await call({ tickers: ["AAA"], horizons: true })).data.rows[0].best[0];
  assert.deepEqual([Object.keys(wide.horizons), wide.horizons["1M"]], [["1W", "2W", "1M", "2M", "3M", "6M"], { turns: 23, mean_return_pct: -3.61, median_return_pct: -3.02, went_up_pct: 36, every_bar_mean_pct: 0.118 }]);
  // What was asked reaches the run, in the page's units; a horizon is the bar size's own.
  site.tryPosts.length = 0;
  await call({ list: "My Office", frequency: "weekly", metric: "P/FFO LTM", ma_types: "ema, kama", periods: "20,50, 200", horizon: "3m", min_events: 5, holdout_pct: 0, slope_lookback: 5, measure: "regress", normalization: "atr",
    threshold_mode: "tstat", t_crit: 2.5, confirm_bars: 2, min_bars_between: 10, curvature: false, trend_filter: "counter" });
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual([p2.spec.freq, p2.spec.metric, p2.spec.primaryH], ["weekly", "P/FFO LTM", 13]);
  assert.deepEqual(p2.spec.settings, { ddTypes: ["EMA", "KAMA"], ddPeriods: [20, 50, 200], minEvents: 5, holdoutPct: 0,
    det: { slopeLookback: 5, measure: "regress", normalization: "atr", thresholdMode: "tstat", thresholdK: MA_SLOPE_DET_DEFAULTS.thresholdK, tCrit: 2.5, confirmBars: 2, minBarsBetween: 10, detectCurvature: false, trendFilter: "counter" } });
  await call({ tickers: ["AAA"], frequency: "monthly", horizon: "1Y" });
  assert.equal((site.tryPosts[1] as Post).spec.primaryH, 12);
  // What the page doesn't have isn't taken, and a setting that makes no sense is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ period: "5y" }, /maslope takes no period: the page has no date range/], [{ target_return_pct: 5 }, /maslope takes no target return: it is an event study/],
    [{ horizon: "1Y" }, /maslope's settings: horizon: no "1Y" on daily bars \(1W, 2W, 1M, 2M, 3M, 6M\)/], [{ frequency: "monthly", horizon: "1W" }, /no "1W" on monthly bars/],
    [{ ma_types: "EMA,VWMA" }, /maslope's settings: ma_types: no average type "VWMA"/], [{ periods: "20,abc" }, /maslope's settings: periods: "abc" is not a length/], [{ periods: "1" }, /periods: "1" is not a length from 2 to 400/],
    [{ holdout_pct: 25 }, /maslope's settings: holdout_pct: one of 0, 20, 30, 40/], [{ measure: "ols" }, /maslope's settings: measure: /], [{ grid: "deep" }, /maslope's settings: no setting "grid"/],
  ] as const) assert.match((await call({ tickers: ["AAA"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Range: the page's own single-run settings, its long and short ranges, the walk-forward's unseen part", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("range", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const band = (over: Record<string, unknown> = {}) => ({ parts: ["RSI(14) ≤ 31.2  (Q1/5)", "Px vs SMA(200) ≥ 12.0%  (Q5/5)"], hits: 94, winRate: 0.712766, meanReturn: 0.0451172, medianReturn: 0.0373581, lift: 0.0329793, tStat: 3.3012, lastDate: "2025-04-23", currentlyIn: true, ...over });
  const features = ["RSI(14)", "ROC(20)", "Stoch %K(14,3)", "EMA(50) slope(5)", "Px vs SMA(200)", "SMA(50) / SMA(200) spread"];
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 600, data: { asked: 2, rows: [
    { ticker: "AAA", bars: 3393, from: "2013-12-25", to: "2026-12-24", features, swept: 375, baselineMean: 0.0121379, baselineN: 3120, walkForward: false, longsFound: 100, shortsFound: 120,
      longs: [band()], shorts: [band({ parts: ["ROC(20) ≥ 6.2%  (Q5/5)", "EMA(50) slope(5) ≤ -1.6%  (Q1/5)"], hits: 48, winRate: 0.25, meanReturn: -0.0408, medianReturn: -0.0312, lift: -0.0529379, tStat: -4.1, lastDate: "2026-03-05", currentlyIn: false })] },
    { ticker: "GLOB", none: true, why: "Insufficient history for GLOB (need ≥252 daily bars)." },
  ] } };
  const got = (await call({ tickers: ["aaa", "GLOB"], top: 1 })).data;
  const D = RANGE_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.top, post.spec.datePreset], ["research-range", 1, undefined]);
  assert.deepEqual(post.spec.settings, { freqMode: "daily", horizonDays: D.horizonDays, bins: D.bins, comboSize: D.comboSize, minHits: D.minHits, minLiftPct: D.minLiftPct, walkForwardEnabled: D.walkForwardEnabled, trainPct: D.trainPct });
  // The settings a run is sent are the page's single-run settings, less what the worker adds on its own thread.
  const body = /export interface RangeSingleSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/rangeEngine.ts", "utf8"))![1];
  const fields = [...body.matchAll(/(\w+): /g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(post.spec.settings).sort(), fields.filter((f) => f !== "inputSelection" && f !== "activeIndicators"));
  const pageRun = /const run = await rangeSingleRun\(selectedTicker, \{([^}]+)\}/.exec(fs.readFileSync("client/src/pages/RangeOptimizer.tsx", "utf8"))![1].split(",").map((x) => x.trim()).filter(Boolean).sort();
  assert.deepEqual(pageRun, fields, "the page hands its run the same fields");
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.match(worker, /const settings = \{ \.\.\.spec\.settings, inputSelection: input\.DEFAULT_INPUT_SELECTION, activeIndicators \};/, "the worker adds the page's opening input and indicators");
  assert.deepEqual(got, {
    asked: { page: "range", names: 2, frequency: "daily", combo_size: 2, bins: 5, horizon_bars: 21, min_hits: 30, min_lift_pct: 1.5, walk_forward: false },
    data_to: "2026-12-24", seconds: 1,
    rows: [{
      ticker: "AAA", bars: 3393, from: "2013-12-25", to: "2026-12-24", configurations_swept: 375, indicators: features,
      every_bar: { bars: 3120, mean_return_pct: 1.21 }, long_ranges_found: 100, short_ranges_found: 120,
      long: [{ range: ["RSI(14) ≤ 31.2  (Q1/5)", "Px vs SMA(200) ≥ 12.0%  (Q5/5)"], bars_in_it: 94, mean_return_pct: 4.51, median_return_pct: 3.74, went_up_pct: 71.3, lift_points: 3.3, t: 3.3, last_in_it: "2025-04-23", in_it_now: true }],
      short: [{ range: ["ROC(20) ≥ 6.2%  (Q5/5)", "EMA(50) slope(5) ≤ -1.6%  (Q1/5)"], bars_in_it: 48, mean_return_pct: -4.08, median_return_pct: -3.12, went_up_pct: 25, lift_points: -5.29, t: -4.1, last_in_it: "2026-03-05", in_it_now: false }],
    }],
    skipped: [{ ticker: "GLOB", why: "Insufficient history for GLOB (need ≥252 daily bars)." }],
    caution: "the strongest of many ranges on one name's own past, found after the fact: without walk_forward nothing here was tested on bars it didn't see, and a range's bars are often consecutive days whose returns overlap, so its t overstates",
  });
  // Walk-forward: each range read again on the bars it wasn't found on, beside every bar's mean there.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 600, data: { asked: 1, rows: [{ ticker: "AAA", bars: 3393, from: "2013-12-25", to: "2026-12-24", features, swept: 375, baselineMean: 0.0121379, baselineN: 1800, walkForward: true, oosBaselineMean: 0.0084, oosBaselineN: 1320,
    longsFound: 1, shortsFound: 0, longs: [band({ oosHits: 40, oosMean: 0.0201, oosLift: 0.0117, oosWinRate: 0.6 })], shorts: [] }] } };
  const wf = (await call({ list: "My Office", walk_forward: true, train_pct: 60, combo_size: 3, bins: 10, horizon_bars: 63, min_hits: 50, min_lift_pct: 3, frequency: "weekly", top: 5 })).data;
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual([p2.spec.settings, p2.spec.top], [{ freqMode: "weekly", horizonDays: 63, bins: 10, comboSize: 3, minHits: 50, minLiftPct: 3, walkForwardEnabled: true, trainPct: 60 }, 5]);
  assert.deepEqual([wf.asked.train_pct, wf.rows[0].every_bar, wf.rows[0].long[0].unseen], [60, { bars: 1800, mean_return_pct: 1.21, unseen_bars: 1320, unseen_mean_return_pct: 0.84 }, { bars_in_it: 40, mean_return_pct: 2.01, lift_points: 1.17, went_up_pct: 60 }]);
  // What the page doesn't have isn't taken, and a choice it doesn't offer is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ period: "5y" }, /range takes no period: the page has no date range/], [{ target_return_pct: 5 }, /range takes no target return: a range's return at the horizon/],
    [{ bins: 7 }, /range's settings: bins: one of 3, 4, 5, 10/], [{ combo_size: 4 }, /range's settings: combo_size: one of 2, 3/], [{ horizon_bars: 30 }, /range's settings: horizon_bars: one of 5, 10, 21, 42, 63, 126/],
    [{ min_hits: 2 }, /range's settings: min_hits: /], [{ indicators: "rsi" }, /range's settings: no setting "indicators"/],
  ] as const) assert.match((await call({ tickers: ["AAA"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Pair Optimizer: the page's scan and its one pair, each pair's sides, and what a run says of its pairs", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("pairopt", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const per = (v: number) => Object.fromEntries(["1W", "2W", "1M", "2M", "3M", "6M"].map((h) => [h, v]));
  const sideRow = (side: string, direction: string, signals: number, score: number) => ({ side, label: side, signals, score, bestHorizon: "1M", direction,
    summary: { count: signals, hitRate: per(0.5), avgReturn: per(0.02), medianReturn: per(0.015), winRate: per(0.6), avgPeak: per(0.04), avgTrough: per(-0.03) } });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 2400, data: { asked: 3, summary: { pairs: 3, read: 3, scored: 1, groupBy: "subsector" }, rows: [
    { ticker: "AAA/BBB", legA: "AAA", legB: "BBB", score: 51, bestWindow: 504, bestHorizon: "6M", halfLife: 12.7, adfPValue: 0.01, hurst: 0.2194,
      sides: [sideRow("buy_breakout", "buy", 66, 39.4749), sideRow("sell_breakout", "sell", 0, 0)] },
  ] } };
  const got = (await call({ tickers: ["aaa", "bbb", "GLOB"] })).data;
  const D = PAIR_OPT_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.maxPairs, post.spec.datePreset], ["research-pair-opt", 20, undefined]);
  assert.deepEqual(post.spec.settings, { mode: D.mode, groupBy: D.groupBy, selectedMetric: D.selectedMetric, targetReturn: D.targetReturn, buyThreshold: D.buyThreshold, sellThreshold: D.sellThreshold,
    returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, spreadMethod: D.spreadMethod, signalType: D.signalType, frequency: D.frequency });
  // The run list carries each name's classification: the scan pairs names inside a group.
  assert.deepEqual(post.spec.list.map((m: { ticker: string; subindustry?: string }) => [m.ticker, m.subindustry ?? null]), [["AAA", "Office REITs"], ["BBB", "Office REITs"], ["GLOB", null]]);
  // The worker hands the page's analysis what the page's own run hands it, in its order.
  const page = fs.readFileSync("client/src/pages/PairOptimizer.tsx", "utf8").replace(/\s+/g, " ");
  assert.ok(page.includes('const result = await runAnalysis( sweepPool, tickerA, tickerB, selectedMetric, dates, targetReturn, buyThreshold, sellThreshold, returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null, spreadMethod, signalType, frequency );'), "manual mode's call");
  assert.ok(page.includes('const result = await runAnalysis( sweepPool, pA, pB, selectedMetric, dates, targetReturn, buyThreshold, sellThreshold, returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null, spreadMethod, signalType, frequency ); if (result && result.compositeScore > 0) slots[i] = result;'), "the scan's call, and what it keeps");
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.ok(worker.includes("eng.runPairAnalysis(ctx, a, b, st.selectedMetric, dates, st.targetReturn, st.buyThreshold, st.sellThreshold, band, st.spreadMethod, st.signalType, st.frequency)"));
  assert.ok(worker.includes('const band = st.returnMode === "band" ? { minReturn: st.bandMin, maxReturn: st.bandMax } : null;'), "the page's band rule");
  assert.ok(worker.includes("eng.scanPairsOf(list, st.groupBy)") && worker.includes("x.r && (manual || x.r.compositeScore > 0)"), "the page's pairs, and the ones it keeps");
  assert.deepEqual(got, {
    asked: { page: "pairopt", names: 3, frequency: "daily", target_return_pct: 5, metric: "P/FFO LTM", pairs: "groups", group_by: "subsector", max_pairs: 20, spread: "ratio", signal: "breakout", buy_level: -2, sell_level: 2 },
    data_to: "2026-12-24", seconds: 2,
    // A side with no signals isn't listed.
    rows: [{ ticker: "AAA/BBB", long_leg_on_a_buy: "AAA", short_leg_on_a_buy: "BBB", score: 51, best_window_bars: 504, best_horizon: "6M", half_life_bars: 12.7, adf_p: 0.01, hurst: 0.219,
      sides: [{ side: "buy_breakout", reads: "buy", signals: 66, score: 39.5, best_horizon: "1M", reached_target_pct: 50, average_return_pct: 2, median_return_pct: 1.5, went_its_way_pct: 60 }] }],
    pairs_read: 3, pairs_with_a_score: 1,
    caution: "the best window of several on one pair's own past, and in a scan the best pairs of many: a score on a few signals is an anecdote. Over a long history the hedged price nears zero where the second leg has far outrun the first, and a mean return on it is then huge: read median_return_pct and went_its_way_pct first",
  });
  // One pair: two names, A then B, with what was asked; a spread that doesn't revert has no half-life; a pair the
  // page has no result for is listed with why.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 2, summary: { pairs: 1, read: 1, scored: 1, groupBy: null }, rows: [
    { ticker: "BBB/AAA", legA: "BBB", legB: "AAA", score: 0, bestWindow: 21, bestHorizon: "1W", halfLife: null, adfPValue: 0.4, hurst: 0.61,
      sides: [sideRow("buy_reversion", "buy", 3, 0), sideRow("sell_reversion", "sell", 2, 0), sideRow("buy_reversion", "buy", 0, 0)] }] } };
  const one = (await call({ tickers: ["BBB", "AAA"], pairs: "pair", metric: "Dividend Yield", spread: "difference", signal: "reversion", buy_level: -1.5, sell_level: 1.5, group_by: "sector", frequency: "weekly", target_return_pct: 8 })).data;
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual(p2.spec.settings, { mode: "manual", groupBy: "sector", selectedMetric: "Dividend Yield", targetReturn: 0.08, buyThreshold: -1.5, sellThreshold: 1.5, returnMode: "threshold", bandMin: D.bandMin, bandMax: D.bandMax, spreadMethod: "difference", signalType: "reversion", frequency: "weekly" });
  assert.deepEqual(p2.spec.list.map((m: { ticker: string }) => m.ticker), ["BBB", "AAA"], "in the order given");
  assert.deepEqual(one.asked, { page: "pairopt", names: 2, frequency: "weekly", target_return_pct: 8, metric: "Dividend Yield", pairs: "pair", spread: "difference", signal: "reversion", buy_level: -1.5, sell_level: 1.5 });
  assert.deepEqual([one.rows[0].half_life_bars, one.rows[0].sides.map((x: { side: string }) => x.side), one.pairs_read, one.pairs_with_a_score], ["none", ["buy_reversion", "sell_reversion"], 1, 1]);
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 2, summary: { pairs: 1, read: 1, scored: 0, groupBy: null }, rows: [{ ticker: "AAA/GLOB", none: true, why: "the page has no result for this pair on P/FFO LTM: a leg without the metric or prices" }] } };
  const gone = (await call({ tickers: ["AAA", "GLOB"], pairs: "pair" })).data;
  assert.deepEqual([gone.rows, gone.skipped, gone.pairs_with_a_score], [[], [{ ticker: "AAA/GLOB", why: "the page has no result for this pair on P/FFO LTM: a leg without the metric or prices" }], 0]);
  // A scan whose pairs didn't score lists none, with the counts and no note on the names; max_pairs is sent.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 100, data: { asked: 3, summary: { pairs: 3, read: 3, scored: 0, groupBy: "sector" }, rows: [] } };
  const flat = (await call({ tickers: ["AAA", "BBB", "GLOB"], group_by: "sector", max_pairs: 7 })).data;
  assert.deepEqual([(site.tryPosts[0] as Post).spec.maxPairs, flat.asked.max_pairs, flat.rows, flat.pairs_read, flat.pairs_with_a_score, flat.note_on_names], [7, 7, [], 3, 0, undefined]);
  // A scan of names that share no group reads no pair, and says what would.
  site.tryOutcome = { ok: true, ms: 100, data: { asked: 2, summary: { pairs: 0, read: 0, scored: 0, groupBy: "subsector" }, rows: [] } };
  const apart = (await call({ tickers: ["AAA", "GLOB"] })).data;
  assert.deepEqual([apart.rows, apart.pairs_read, apart.note_on_names], [[], 0, "no two names asked for share a subsector: `pairs: pair` reads two names as one pair, and another group_by pairs more widely"]);
  // What the page doesn't have isn't taken, and what it can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ period: "5y" }, /pairopt takes no period: the page has no date range: it reads every day both legs have/], [{ buy_level: 2, sell_level: -2 }, /pairopt's settings: buy_level has to be under sell_level/],
    [{ spread: "log" }, /pairopt's settings: spread: /], [{ signal: "cross" }, /pairopt's settings: signal: /], [{ group_by: "country" }, /pairopt's settings: group_by: /],
    [{ max_pairs: 500 }, /pairopt's settings: max_pairs: /], [{ band_min: 5 }, /pairopt's settings: no setting "band_min"/],
    [{ pairs: "pair", tickers: ["AAA", "BBB", "GLOB"] }, /pairopt: one pair is two names, A then B, and 3 were given/], [{ pairs: "pair", tickers: ["AAA"] }, /pairopt: one pair is two names, A then B, and 1 was given/],
  ] as const) assert.match((await call({ tickers: ["AAA", "BBB"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, Fractal Trendline backtest: the page's scan settings, a name's rows by length and kind of cross, and why a name is skipped", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("autotl", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const per = (a: number, b: number) => ({ "1W": a, "2W": a, "1M": b, "2M": a, "3M": a, "6M": a });
  const line = (over: Record<string, unknown> = {}) => ({ n: 10, kind: "cross_above_upper", direction: "long", count: 64, nUsed: per(64, 63), hitRate: per(0.484375, 0.609375), avgReturn: per(0.00163746, 0.0144283), medReturn: per(-0.000399032, 0.0183933), lastSignalDate: "2025-04-15", barsSinceLast: 443, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 700, data: { asked: 2, rows: [
    { ticker: "AAA", swept: 4, found: 4, horizon: "1M", lines: [line(), line({ kind: "cross_below_lower", direction: "short", count: 49, nUsed: per(49, 49), hitRate: per(0.5, 0.55102), avgReturn: per(0.001, -0.00645892), medReturn: per(0.005, 0.00728066), lastSignalDate: "2026-01-21", barsSinceLast: 242 })] },
    { ticker: "GLOB", none: true, why: "only 120 bars" },
  ] } };
  const got = (await call({ tickers: ["aaa", "GLOB"], top: 2 })).data;
  const D = ATL_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.top, post.spec.datePreset, post.spec.primaryHorizon], ["research-auto-trendline", 2, undefined, D.primaryHorizon]);
  assert.deepEqual(post.spec.settings, { minBars: D.minBars, nValues: [D.n], minSignals: D.minSignals, enabledKinds: ["cross_above_upper", "cross_above_lower", "cross_below_upper", "cross_below_lower"], timeframe: D.timeframe, scopeMode: D.scopeMode });
  // The settings a run is sent are what the page hands its scan, less the input series, which the worker adds.
  const fields = /export interface AtlScanSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/autoTrendlineEngine.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...fields.matchAll(/(\w+): /g)].map((m) => m[1]).filter((f) => f !== "inputSelection").sort());
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.ok(worker.includes("const st = { ...spec.settings, inputSelection: input.DEFAULT_INPUT_SELECTION };"), "the worker adds the input the page opens on");
  assert.ok(worker.includes("eng.atlScanItem({ ticker: meta.ticker, name: meta.name }, st, { globalDates: [], baskets: [] })"), "and runs the page's scan of one name");
  assert.deepEqual(got, {
    asked: { page: "autotl", names: 2, frequency: "daily", length: 10, min_crosses: 5, min_bars: 252, horizon: "1M", crosses: ["breakout", "bounce", "rejection", "breakdown"] },
    data_to: "2026-12-24", seconds: 1,
    rows: [{ ticker: "AAA", configurations_swept: 4, rows_found: 4, best: [
      { length: 10, cross: "breakout", reads: "long", crosses: 64, horizon: "1M", crosses_with_an_outcome: 63, went_its_way_pct: 60.9, average_return_pct: 1.443, median_return_pct: 1.839, last_cross: "2025-04-15", bars_since: 443 },
      { length: 10, cross: "breakdown", reads: "short", crosses: 49, horizon: "1M", crosses_with_an_outcome: 49, went_its_way_pct: 55.1, average_return_pct: -0.6459, median_return_pct: 0.7281, last_cross: "2026-01-21", bars_since: 242 },
    ] }],
    skipped: [{ ticker: "GLOB", why: "only 120 bars" }],
    caution: "one length and one kind of cross on a name's own past, the best listed first, picked after the fact: with few crosses a share is an anecdote, and crosses close together share most of their forward window, so they aren't independent",
  });
  // A sweep reads the list's lengths by the page's rule; kinds switched off aren't read; the rest is sent as asked.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 700, data: { asked: 1, rows: [{ ticker: "AAA", swept: 6, found: 5, horizon: "3M", lines: [line({ n: 20 })] }] } };
  const sw = (await call({ list: "My Office", sweep: true, lengths: "8, 20 8,70", rejection: false, breakdown: false, min_crosses: 12, min_bars: 500, horizon: "3M", frequency: "weekly", top: 1, horizons: true })).data;
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual([p2.spec.settings, p2.spec.primaryHorizon, p2.spec.top], [{ minBars: 500, nValues: [8, 20, 50], minSignals: 12, enabledKinds: ["cross_above_upper", "cross_above_lower"], timeframe: "weekly", scopeMode: D.scopeMode }, "3M", 1]);
  assert.deepEqual(sw.asked, { page: "autotl", names: 2, frequency: "weekly", lengths: [8, 20, 50], min_crosses: 12, min_bars: 500, horizon: "3M", crosses: ["breakout", "bounce"] });
  assert.deepEqual([sw.rows[0].best[0].length, sw.rows[0].best[0].horizon, sw.rows[0].best[0].went_its_way_pct, Object.keys(sw.rows[0].best[0].horizons), sw.rows[0].best[0].horizons["1M"]],
    [20, "3M", 48.4, ["1W", "2W", "1M", "2M", "3M", "6M"], { crosses_with_an_outcome: 63, went_its_way_pct: 60.9, average_return_pct: 1.443, median_return_pct: 1.839 }]);
  // Every name skipped: the note points at the reasons.
  site.tryOutcome = { ok: true, ms: 100, data: { asked: 1, rows: [{ ticker: "AAA", none: true, why: "no kind of cross came 400 times or more" }] } };
  const none = (await call({ tickers: ["AAA"], min_crosses: 400 })).data;
  assert.deepEqual([none.rows, none.skipped, none.note_on_names], [[], [{ ticker: "AAA", why: "no kind of cross came 400 times or more" }], "nothing to list for any name asked for: `skipped` says why for each"]);
  // What the page doesn't have isn't taken, and what it can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ period: "5y" }, /autotl takes no period: the page has no date range: it reads every bar a name has/], [{ target_return_pct: 5 }, /autotl takes no target return: a cross is judged by whether the price then went the trade's way/],
    [{ breakout: false, bounce: false, rejection: false, breakdown: false }, /autotl's settings: no kind of cross is switched on/],
    [{ length: 1 }, /autotl's settings: length: /], [{ length: 51 }, /autotl's settings: length: /], [{ horizon: "1Y" }, /autotl's settings: horizon: /], [{ min_bars: 10 }, /autotl's settings: min_bars: /],
    [{ min_crosses: 0 }, /autotl's settings: min_crosses: /], [{ kinds: "breakout" }, /autotl's settings: no setting "kinds"/],
  ] as const) assert.match((await call({ tickers: ["AAA"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_optimize, PCA: the page's run settings, a row a name in each mode, and what the run says of the group", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_optimize", arguments: optimizeArgs("pca", args) }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const group = (over: Record<string, unknown> = {}) => ({ mode: "factors", names: 3, observations: 3392, from: "2013-12-26", to: "2026-12-24", variance: [0.412345, 0.2, 0.1], cumulative: [0.412345, 0.612345, 0.712345], components: 2, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 5, summary: group(), rows: [
    { ticker: "AAA", loadings: [0.453163, -0.490534] }, { ticker: "BBB", loadings: [0.57155, 0.0890253] }, { ticker: "CCC", loadings: [0.3, 0.1] },
    { ticker: "DDD", none: true }, { ticker: "GLOB", none: true, why: "not a workbook name: the page runs other names in its group run" },
  ] } };
  const got = (await call({ tickers: ["aaa", "BBB", "CCC", "DDD", "GLOB"], components: 2 })).data;
  const D = PCA_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  assert.deepEqual([post.screenId, post.spec.datePreset], ["research-pca", undefined]);
  assert.deepEqual(post.spec.settings, { mode: D.mode, selectedMetrics: [], weeklyRet: false, minObsEff: D.minObs, numComponents: 2, standardizeMode: D.standardizeMode, kClusters: D.kClusters });
  // The settings a run is sent are the fields the page's workbook run reads.
  const fields = /export interface PcaWorkbookSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/pcaRun.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...fields.matchAll(/(\w+): /g)].map((m) => m[1]).sort());
  assert.deepEqual(got, {
    asked: { page: "pca", names: 5, frequency: "daily", mode: "factors", components: 2, min_obs: 120, standardize: "correlation" },
    data_to: "2026-12-24", seconds: 1,
    rows: [{ ticker: "AAA", loadings: { PC1: 0.4532, PC2: -0.4905 } }, { ticker: "BBB", loadings: { PC1: 0.5716, PC2: 0.08903 } }, { ticker: "CCC", loadings: { PC1: 0.3, PC2: 0.1 } }],
    too_little_history: ["DDD"],
    skipped: [{ ticker: "GLOB", why: "not a workbook name: the page runs other names in its group run" }],
    group: { names_in: 3, observations: 3392, from: "2013-12-26", to: "2026-12-24", variance_explained_pct: [41.2, 20, 10], cumulative_pct: [41.2, 61.2, 71.2] },
    caution: "a description of one window of the past, not a forecast: components, clusters and loadings move when the window or the names change, and a component's sign is arbitrary. An s-score assumes the cumulative residual keeps reverting as it did in the window",
  });
  // Clustering on weekly returns: the page's weekly bar for min obs, each name's group, and the groups' sizes.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 3, summary: group({ mode: "clustering", clusterSizes: { 1: 2, 2: 1 } }), rows: [{ ticker: "AAA", loadings: [0.4, 0.1], cluster: 1 }, { ticker: "BBB", loadings: [0.5, 0.2], cluster: 1 }, { ticker: "CCC", loadings: [-0.3, 0.6], cluster: 2 }] } };
  const cl = (await call({ tickers: ["AAA", "BBB", "CCC"], mode: "clustering", clusters: 2, min_obs: 500, standardize: "covariance", frequency: "weekly", components: 2 })).data;
  assert.deepEqual((site.tryPosts[0] as Post).spec.settings, { mode: "clustering", selectedMetrics: [], weeklyRet: true, minObsEff: pcaMinObsEff(500, true), numComponents: 2, standardizeMode: "covariance", kClusters: 2 });
  assert.deepEqual([cl.asked, cl.rows[2], cl.group.names_in_each_cluster], [{ page: "pca", names: 3, frequency: "weekly", mode: "clustering", components: 2, min_obs: 500, standardize: "covariance", clusters: 2 }, { ticker: "CCC", loadings: { PC1: -0.3, PC2: 0.6 }, cluster: 2 }, { 1: 2, 2: 1 }]);
  // Residual: each name's s-score, half-life and factor betas; a residual that doesn't revert has neither.
  site.tryOutcome = { ok: true, ms: 900, data: { asked: 3, summary: group({ mode: "residual" }), rows: [
    { ticker: "CCC", loadings: [0.3, 0.1], sScore: 2.10898, halfLife: 11.9656, betas: [0.00269175, 0.00353052] }, { ticker: "AAA", loadings: [0.4, 0.1], sScore: null, halfLife: null, betas: [0.004, -0.001] }] } };
  const re = (await call({ tickers: ["AAA", "BBB", "CCC"], mode: "residual", components: 2 })).data;
  assert.deepEqual(re.rows, [{ ticker: "CCC", loadings: { PC1: 0.3, PC2: 0.1 }, s_score: 2.11, half_life_obs: 12, factor_betas: { PC1: 0.002692, PC2: 0.003531 } },
    { ticker: "AAA", loadings: { PC1: 0.4, PC2: 0.1 }, s_score: "none", half_life_obs: "none", factor_betas: { PC1: 0.004, PC2: -0.001 } }]);
  // Fundamentals: the metrics named (or the page's own), each name's scores and each metric's loadings.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 300, data: { asked: 3, summary: group({ mode: "fundamentals", from: null, to: null, observations: 3, metrics: ["P/FFO FY2", "Dividend Yield"], metricLoadings: [[0.7, 0.7], [-0.7, 0.7]], variance: [0.6, 0.4], cumulative: [0.6, 1] }),
    rows: [{ ticker: "AAA", scores: [1.2, -0.3] }, { ticker: "BBB", scores: [-1.1, 0.2] }, { ticker: "CCC", none: true, why: "over half its metrics are missing" }] } };
  const fu = (await call({ tickers: ["AAA", "BBB", "CCC"], mode: "fundamentals", metrics: "P/FFO FY2, Dividend Yield", components: 2 })).data;
  assert.deepEqual((site.tryPosts[0] as Post).spec.settings.selectedMetrics, ["P/FFO FY2", "Dividend Yield"]);
  assert.deepEqual([fu.asked, fu.rows, fu.skipped, fu.group], [
    { page: "pca", names: 3, frequency: "daily", mode: "fundamentals", components: 2, metrics: ["P/FFO FY2", "Dividend Yield"] },
    [{ ticker: "AAA", scores: { PC1: 1.2, PC2: -0.3 } }, { ticker: "BBB", scores: { PC1: -1.1, PC2: 0.2 } }], [{ ticker: "CCC", why: "over half its metrics are missing" }],
    { names_in: 3, observations: 3, variance_explained_pct: [60, 40], cumulative_pct: [60, 100], metric_loadings: { "P/FFO FY2": { PC1: 0.7, PC2: 0.7 }, "Dividend Yield": { PC1: -0.7, PC2: 0.7 } } },
  ]);
  assert.equal((await call({ tickers: ["AAA", "BBB", "CCC"], mode: "fundamentals" })).data.asked.metrics, "the page's own");
  assert.deepEqual((site.tryPosts.at(-1) as Post).spec.settings.selectedMetrics, [], "none named: the worker reads the page's own");
  // What the page doesn't have isn't taken, and what it can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ period: "5y" }, /pca takes no period: the page has no date range/], [{ target_return_pct: 5 }, /pca takes no target return: nothing is read against a target return/],
    [{ frequency: "monthly" }, /pca has no monthly frequency: the page offers daily and weekly/],
    [{ mode: "fundamentals", metrics: "P/FFO FY2" }, /pca's settings: fundamentals needs at least 2 metrics/],
    [{ mode: "scree" }, /pca's settings: mode: /], [{ components: 11 }, /pca's settings: components: /], [{ clusters: 1 }, /pca's settings: clusters: /], [{ min_obs: 5 }, /pca's settings: min_obs: /],
    [{ window: 250 }, /pca's settings: no setting "window"/], [{ tickers: ["AAA", "BBB"] }, /pca: it needs at least 3 names, and 2 were given/], [{ tickers: undefined, list: "My Office" }, /pca: it needs at least 3 names, and 2 were given/],
  ] as const) assert.match((await call({ tickers: ["AAA", "BBB", "CCC"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_screen, RSI Regime: the page's own saved spec for one configuration, the names firing it, and nothing saved", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, list, frequency, period, fired, within_bars, fresh, side, limit, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "rsi", ...(tickers ? { tickers } : {}), ...(list ? { list } : {}), ...(frequency ? { frequency } : {}), ...(period ? { period } : {}),
      ...(fired ? { fired } : {}), ...(within_bars != null ? { within_bars } : {}), ...(fresh ? { fresh } : {}), ...(side ? { side } : {}), ...(limit ? { limit } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const hit = (subject: string, direction: number, date: string, detail: string) => ({ key: `${subject}|x|${date}`, subject, label: "▲ RSI(14) 30/70 · Exit Oversold", direction, date, detail });
  const screensBefore = site.screens.length;
  const coverage = JSON.parse(fs.readFileSync("shared/mcpCoverage.json", "utf8")) as { research: Record<string, Record<string, any>> };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1400, hits: [hit("AAA", 1, "2026-12-22", "fired 2 bars ago"), hit("BBB", 1, "2026-12-24", "fired on the latest bar")] };
  const got = (await call({ tickers: ["aaa", "BBB", "GLOB"] })).data;
  const D = RSI_SCREEN_DEFAULTS;
  const post = site.tryPosts[0] as Post;
  // The nightly screen's own kind, tried: its spec is what the page's "Alert me" saves.
  assert.deepEqual([post.screenId, post.fresh, Object.keys(post.spec)], ["rsi-regime-signal", false, ["tickers", "combinedBasket", "datePreset", "rollingEnd", "settings", "screen", "firingFilter", "firingBars"]]);
  assert.deepEqual([post.spec.screen, post.spec.firingFilter, post.spec.firingBars, post.spec.datePreset, post.spec.rollingEnd, post.spec.combinedBasket],
    [rsiScreenOf(D.period, D.os, D.ob, D.category), "recent", D.firingBars, RSI_REGIME_DEFAULTS.datePreset, false, null]);
  assert.deepEqual(post.spec.tickers.map((m: { ticker: string; name: string; subindustry?: string }) => [m.ticker, m.name, m.subindustry ?? null]), [["AAA", "Alpha Realty", "Office REITs"], ["BBB", "Beta Office Trust", "Office REITs"], ["GLOB", "GLOB", null]]);
  const { dateRange, ...settings } = post.spec.settings;
  assert.deepEqual(settings, { runMode: "basket", pairTickerA: "", pairTickerB: "", inputSelection: { kind: "close", series: "close" }, frequency: "daily", resampleMode: "daily",
    returnMode: RSI_REGIME_DEFAULTS.returnMode, bandMin: RSI_REGIME_DEFAULTS.bandMin, bandMax: RSI_REGIME_DEFAULTS.bandMax, targetReturn: RSI_REGIME_DEFAULTS.targetReturn, runSignalMode: "transition" });
  assert.ok(dateRange && typeof dateRange === "object", "the preset's range, as the page's state holds it");
  // The fields the page's run reads are the ones the spec's settings carry.
  const fields = /export interface RsiRunSettings \{([\s\S]+?)\n\}/.exec(fs.readFileSync("client/src/lib/rsiRegimeEngine.ts", "utf8"))![1];
  assert.deepEqual(Object.keys(post.spec.settings).sort(), [...fields.matchAll(/(\w+): /g)].map((m) => m[1]).sort());
  assert.deepEqual(got, {
    asked: { page: "rsi", names: 3, frequency: "daily", period: "10y", rsi_period: 14, oversold: 30, overbought: 70, signal: "exit_oversold", fired: "recent", within_bars: 5 },
    configuration: "RSI(14) 30/70 · Exit Oversold", data_to: "2026-12-24", seconds: 1, firing: 2, long: 2, short: 0, shown: 2,
    rows: [{ ticker: "AAA", side: "long", fired_on: "2026-12-22", detail: "fired 2 bars ago" }, { ticker: "BBB", side: "long", fired_on: "2026-12-24", detail: "fired on the latest bar" }],
    saved: "nothing: no nightly screen was made, and the Inbox is as it was",
  });
  // Another configuration, the newest bar only, weekly, a saved list, one side.
  site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, hits: [hit("AAA", -1, "2026-12-25", "fired on the latest bar"), hit("BBB", 1, "2026-12-25", "fired on the latest bar")] };
  const wk = (await call({ list: "My Office", rsi_period: 7, oversold: 25, overbought: 75, signal: "overbought", fired: "latest_bar", frequency: "weekly", period: "5y", side: "short", fresh: true })).data;
  const p2 = site.tryPosts[0] as Post;
  assert.deepEqual([p2.fresh, p2.spec.screen, p2.spec.firingFilter, p2.spec.datePreset, p2.spec.settings.frequency, p2.spec.settings.resampleMode, p2.spec.settings.runSignalMode],
    [true, rsiScreenOf(7, 25, 75, "overbought"), "today", "5y", "weekly", "weekly", "zone"]);
  assert.deepEqual([wk.asked, wk.configuration, wk.firing, wk.short, wk.matching, wk.rows],
    [{ page: "rsi", names: 2, frequency: "weekly", period: "5y", rsi_period: 7, oversold: 25, overbought: 75, signal: "overbought", fired: "latest_bar" }, "RSI(7) 25/75 · Overbought Zone", 2, 1, 1,
      [{ ticker: "AAA", side: "short", fired_on: "2026-12-25", detail: "fired on the latest bar" }]]);
  // "Fired recently" takes its own count of bars.
  site.tryPosts.length = 0;
  const twelve = (await call({ tickers: ["AAA"], within_bars: 12 })).data;
  assert.deepEqual([(site.tryPosts[0] as Post).spec.firingFilter, (site.tryPosts[0] as Post).spec.firingBars, twelve.asked.fired, twelve.asked.within_bars], ["recent", 12, "recent", 12]);
  // Nothing was saved: the site has the nightly screens it had.
  assert.equal(site.screens.length, screensBefore);
  // What a screen can't take is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [bad, why] of [
    [{ signal: "golden_cross" }, /rsi's settings: signal: /], [{ rsi_period: 1 }, /rsi's settings: rsi_period: /], [{ oversold: 60 }, /rsi's settings: oversold: /], [{ overbought: 40 }, /rsi's settings: overbought: /],
    [{ signals: "zone" }, /rsi's settings: no setting "signals"\. Its settings are rsi_period, oversold, overbought, signal/],
    [{ fired: "latest_bar", within_bars: 3 }, /within_bars goes with fired: recent/], [{ tickers: undefined }, /give tickers or a saved list/],
  ] as const) assert.match((await call({ tickers: ["AAA"], ...bad })).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  // research_pages lists the page's Screen beside its Optimize, with the page's own defaults.
  const pages = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "rsi" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([pages.screen.run_with, pages.screen.every_run, Object.keys(pages.screen.settings), pages.screen.settings.signal.default, pages.screen.settings.rsi_period, pages.optimize.run_with], [
    "research_screen", { frequency: "daily", period: "10y", fired: "recent", within_bars: 5, frequencies: ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], periods: ["1y", "3y", "5y", "10y", "20y", "all"], fired_choices: ["recent", "latest_bar"] },
    ["rsi_period", "oversold", "overbought", "signal", "metric"], "exit_oversold", { default: 14, type: "number", what: "the RSI's period in bars (the page's sweep reads 7, 14 and 21)" }, "research_optimize"]);
  const all = JSON.parse(((await c.callTool({ name: "research_pages", arguments: {} })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual(all.screen_runs_on, SCREENS.map((x) => x.key));
  // The registry and the coverage list say the same, each page's kind is a nightly screen, and the tool's own
  // thread reads only defaults modules.
  // The hub lists no Screen for Dual MA, Z-Score and Combo (theirs is on the Evaluate tab), so the coverage list
  // has no Screen line for them: their nightly kinds say it.
  const EVAL_ONLY = ["combo", "dualma", "z"];
  assert.deepEqual(Object.entries(coverage.research).filter(([, x]) => x.screen?.is === "tool" && x.screen.tools.includes("research_screen")).map(([key]) => key).sort(), [...new Set(SCREENS.map((x) => x.hub ?? x.key))].filter((key) => !EVAL_ONLY.includes(key)).sort());
  for (const key of EVAL_ONLY) assert.ok(SCREENS.some((x) => x.key === key) && !coverage.research[key].screen, key);
  const adapters = fs.readFileSync("server/alerts/adapters.ts", "utf8");
  for (const x of SCREENS) {
    assert.ok(adapters.includes(`"${x.kind}": `), `${x.kind} is a nightly screen`);
    assert.deepEqual(Object.keys(x.settings.shape).sort(), Object.keys(x.doc).sort(), `${x.key}: a line for every setting`);
  }
  const src = fs.readFileSync("server/mcp/researchScreen.ts", "utf8");
  const mods = [...src.matchAll(/from "@\/lib\/(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(mods.filter((m) => !/Defaults$/.test(m)), ["forwardReturns"], "the tool reads no client module but defaults and the date presets");
  assert.deepEqual(impureDefaults(mods.filter((m) => /Defaults$/.test(m))), [], "each defaults module loads types and other defaults modules only");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_screen, Oscillators and Slow Stochastic: each page's own saved spec for the configuration asked for", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(side ? { side } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▼ x", direction: -1, date: "2026-12-23", detail: "fired 1 bar ago" }] };

  // Oscillators, the Stochastic: the page's defaults.
  const st = (await call("oscillators", {})).data;
  const { dateRange, ...oscSpec } = last().spec;
  assert.deepEqual([last().screenId, oscSpec], ["oscillators-signal", {
    tickerList: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }], combinedBasket: null, datePreset: "10y", rollingEnd: false, pairTickerA: "", pairTickerB: "",
    frequency: "daily", stochSignalMode: "cross_out_of_band", screen: { family: "stoch", kLen: 14, sk: 3, sd: 3, os: 20, ob: 80, label: "Stoch(14,3,3) 20/80" }, firingFilter: "recent", firingBars: 5,
  }]);
  assert.ok(dateRange && typeof dateRange === "object");
  assert.deepEqual([st.asked, st.configuration, st.firing, st.short, st.rows], [
    { page: "oscillators", names: 2, frequency: "daily", period: "10y", family: "stoch", k_period: 14, smooth_k: 3, smooth_d: 3, oversold: 20, overbought: 80, stoch_signals: "cross_out_of_band", fired: "recent", within_bars: 5 },
    "Stoch(14,3,3) 20/80", 1, 1, [{ ticker: "AAA", side: "short", fired_on: "2026-12-23", detail: "fired 1 bar ago" }]]);
  // Closes alone, the other signal, weekly, the newest bar.
  await call("oscillators", { k_period: 5, smooth_k: 1, smooth_d: 5, oversold: 25, overbought: 75, stoch_signals: "k_crosses_d_in_zone", close_only: true, frequency: "weekly", fired: "latest_bar" });
  assert.deepEqual([last().spec.screen, last().spec.stochSignalMode, last().spec.closeOnly, last().spec.frequency, last().spec.firingFilter],
    [{ family: "stoch", kLen: 5, sk: 1, sd: 5, os: 25, ob: 75, label: "Stoch close-only(5,1,5) 25/75" }, "k_crosses_d_in_zone", true, "weekly", "today"]);
  // The EWO: its own configuration, and no close-only switch saved for it.
  const ewo = (await call("oscillators", { family: "ewo", ewo_fast: 10, ewo_slow: 50, ewo_threshold_pct: 0.5, close_only: true, within_bars: 12 })).data;
  assert.deepEqual([last().spec.screen, last().spec.closeOnly, last().spec.firingBars, ewo.asked, ewo.configuration], [
    { family: "ewo", fast: 10, slow: 50, thr: 0.5, label: "EWO(10,50) thr 0.5%" }, undefined, 12,
    { page: "oscillators", names: 2, frequency: "daily", period: "10y", family: "ewo", ewo_fast: 10, ewo_slow: 50, ewo_threshold_pct: 0.5, fired: "recent", within_bars: 12 }, "EWO(10,50) thr 0.5%"]);

  // Slow Stochastic: the page's defaults, with the grid of one the page sweeps to record firing.
  const D = SLOW_STOCH_DEFAULTS;
  const ss = (await call("slowstoch", {})).data;
  const { dateRange: ssRange, ...ssSettings } = last().spec.settings;
  assert.deepEqual([last().screenId, Object.keys(last().spec), ssSettings, last().spec.screen, last().spec.opts, last().spec.firingFilter, last().spec.firingBars, last().spec.basketObj], [
    "slow-stoch-signal", ["tickerList", "basketObj", "datePreset", "rollingEnd", "settings", "screen", "opts", "firingFilter", "firingBars"],
    { mode: "basket", frequency: "daily", freqKey: "daily", pairTickerA: "", pairTickerB: "", variant: null },
    { kind: "kd_cross_in_zone", params: { kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20 }, label: "KD Zone(14,3,3) OB80/OS20 · K-D Cross in Zone" },
    { kind: "kd_cross_in_zone", grid: { kLength: [14], smoothK: [3], smoothD: [3], obThresholds: [80], osThresholds: [20] }, targetReturn: D.targetReturn, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: D.minHold },
    "recent", 5, null]);
  assert.ok(ssRange && typeof ssRange === "object");
  assert.deepEqual([ss.asked, ss.configuration], [{ page: "slowstoch", names: 2, frequency: "daily", period: "10y", signal: "kd_cross_in_zone", k_length: 14, smooth_k: 3, smooth_d: 3, overbought: 80, oversold: 20, min_hold_bars: 1, fired: "recent", within_bars: 5 }, "KD Zone(14,3,3) OB80/OS20 · K-D Cross in Zone"]);
  await call("slowstoch", { signal: "k_threshold", k_length: 21, smooth_k: 5, overbought: 75, oversold: 25, close_only: true, min_hold_bars: 3, frequency: "monthly", period: "all" });
  assert.deepEqual([last().spec.screen.label, last().spec.opts.kind, last().spec.opts.minHold, last().spec.settings.closeOnly, last().spec.settings.freqKey, last().spec.datePreset],
    ["K Thr(21,5) OB75/OS25 · K OB/OS Cross", "k_threshold", 3, true, "monthly", "all"]);
  // What a page can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [page, bad, why] of [
    ["oscillators", { family: "ewo", ewo_fast: 50, ewo_slow: 34 }, /oscillators's settings: ewo_fast has to be under ewo_slow/], ["oscillators", { family: "macd" }, /oscillators's settings: family: /],
    ["oscillators", { k_period: 1 }, /oscillators's settings: k_period: /], ["oscillators", { signal: "kd_cross" }, /oscillators's settings: no setting "signal"/],
    ["slowstoch", { signal: "cross_out_of_band" }, /slowstoch's settings: signal: /], ["slowstoch", { overbought: 40 }, /slowstoch's settings: overbought: /], ["slowstoch", { family: "stoch" }, /slowstoch's settings: no setting "family"/],
  ] as const) assert.match((await call(page, bad)).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_screen, ROC, TVA and HARSI: each page's own saved spec for the configuration asked for, and what to know of it", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(side ? { side } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▲ x", direction: 1, date: "2026-12-23", detail: "fired 1 bar ago" }] };
  const names = [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }];
  const isRange = (r: unknown) => assert.ok(r && typeof r === "object" && typeof (r as { end?: unknown }).end === "string");

  // ── ROC: the page's defaults, then each signal type's own configuration and name.
  const RD = ROC_DEFAULTS;
  const roc = (await call("roc", {})).data;
  const { dateRange: rocRange, ...rocSettings } = last().spec.settings;
  isRange(rocRange);
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.tickersToRun, last().spec.combinedBasket, rocSettings, last().spec.screen, last().spec.sweep, last().spec.firingFilter, last().spec.firingBars, last().spec.datePreset, last().spec.rollingEnd], [
    "roc-signal", ["tickersToRun", "combinedBasket", "datePreset", "rollingEnd", "settings", "screen", "sweep", "firingFilter", "firingBars"], names, null,
    { mode: "basket", pairTickerA: "", pairTickerB: "", inputSelection: { kind: "close", series: "close" }, timeframeMode: "daily", frequency: "daily", returnBasis: "absolute", peerLevel: RD.peerLevel },
    { config: { signalType: "zero_cross", period: 14 }, label: "ROC(14) cross 0" }, { returnMode: RD.returnMode, bandMin: RD.bandMin, bandMax: RD.bandMax, targetReturn: RD.targetReturn, minHold: RD.minHold }, "recent", 5, "10y", false]);
  assert.deepEqual([roc.asked, roc.configuration, roc.caution, roc.firing, roc.long, roc.rows], [
    { page: "roc", names: 2, frequency: "daily", period: "10y", signal: "zero_cross", roc_period: 14, min_hold_bars: 1, fired: "recent", within_bars: 5 }, "ROC(14) cross 0", undefined, 1, 1,
    [{ ticker: "AAA", side: "long", fired_on: "2026-12-23", detail: "fired 1 bar ago" }]]);
  for (const [settings, config, label, asked] of [
    [{ signal: "threshold_cross", roc_period: 20, threshold_pct: 10 }, { signalType: "threshold_cross", period: 20, threshold: 0.1 }, "ROC(20) cross ±+10.0%", { signal: "threshold_cross", roc_period: 20, threshold_pct: 10, min_hold_bars: 1 }],
    [{ signal: "threshold_reversion", threshold_pct: 2 }, { signalType: "threshold_reversion", period: 14, threshold: 0.02 }, "ROC(14) ±+2.0% reversion", { signal: "threshold_reversion", roc_period: 14, threshold_pct: 2, min_hold_bars: 1 }],
    [{ signal: "fast_slow_cross", roc_period: 10, slow_period: 30 }, { signalType: "fast_slow_cross", period: 10, slowPeriod: 30 }, "ROC fast=10 vs slow=30", { signal: "fast_slow_cross", roc_period: 10, slow_period: 30, min_hold_bars: 1 }],
    [{ signal: "slope_curvature", slope_lookback: 3, min_hold_bars: 4 }, { signalType: "slope_curvature", period: 14, slopeLookback: 3 }, "ROC(14) slope/curv lkb=3", { signal: "slope_curvature", roc_period: 14, slope_lookback: 3, min_hold_bars: 4 }],
  ] as [Record<string, unknown>, Record<string, unknown>, string, Record<string, unknown>][]) {
    const out = (await call("roc", { ...settings, frequency: "weekly", fired: "latest_bar" })).data;
    assert.deepEqual([last().spec.screen, last().spec.sweep.minHold, last().spec.settings.timeframeMode, last().spec.settings.frequency, last().spec.firingFilter, out.configuration],
      [{ config, label }, asked.min_hold_bars, "weekly", "weekly", "today", label]);
    assert.deepEqual(out.asked, { page: "roc", names: 2, frequency: "weekly", period: "10y", ...asked, fired: "latest_bar" });
    // A reversion's sides are its detector's own now (lib/rocSweep), so nothing is said of them.
    assert.equal(out.caution, undefined, String(settings.signal));
  }

  // ── TVA: the page's defaults, a threshold cross (the only signal that reads the threshold), and a divergence.
  const tva = (await call("tva", {})).data;
  const { dateRange: tvaRange, ...tvaSettings } = last().spec.settings;
  isRange(tvaRange);
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.tickerEntries, last().spec.combinedBasketDef, tvaSettings, last().spec.screen, last().spec.targetReturn, last().spec.firingFilter, last().spec.firingBars], [
    "tva-signal", ["tickerEntries", "combinedBasketDef", "datePreset", "rollingEnd", "settings", "screen", "targetReturn", "firingFilter", "firingBars"], names, null,
    { runMode: "basket", resampleMode: "daily", frequency: "daily", pairTickerA: "", pairTickerB: "", variant: null },
    { params: { length: 20, smo: 5, mult: 5, threshold: 0, signalType: "regime" }, label: "Regime Flip · L=20 smo=5 m=5" }, TVA_DEFAULTS.targetReturn, "recent", 5]);
  assert.deepEqual([tva.asked, tva.configuration, tva.caution], [{ page: "tva", names: 2, frequency: "daily", period: "10y", signal: "regime", length: 20, smoothing: 5, multiplier: 5, fired: "recent", within_bars: 5 }, "Regime Flip · L=20 smo=5 m=5", undefined]);
  const thr = (await call("tva", { signal: "threshold_cross", length: 30, smoothing: 3, multiplier: 7, threshold: 0.7, frequency: "monthly", within_bars: 3 })).data;
  assert.deepEqual([last().spec.screen, last().spec.settings.resampleMode, last().spec.settings.frequency, last().spec.firingBars, thr.asked.threshold, thr.configuration],
    [{ params: { length: 30, smo: 3, mult: 7, threshold: 0.7, signalType: "threshold_cross" }, label: "Threshold Cross · L=30 smo=3 m=7 k=0.7" }, "monthly", "monthly", 3, 0.7, "Threshold Cross · L=30 smo=3 m=7 k=0.7"]);
  // The divergence type is gone (it could not fire): it isn't a signal a screen can name.
  const triesTva = site.tryPosts.length;
  assert.match((await call("tva", { signal: "divergence" })).error ?? "", /signal/);
  assert.equal(site.tryPosts.length, triesTva);
  assert.equal("threshold" in (await call("tva", { signal: "regime", threshold: 0.9 })).data.asked, false, "only a threshold cross reads the threshold");

  // ── HARSI: the page's defaults, then each signal with what it reads; the rest is the deep grid's first value.
  const HD = HARSI_DEFAULTS;
  const harsi = (await call("harsi", {})).data;
  const { dateRange: harsiRange, ...harsiSettings } = last().spec.settings;
  isRange(harsiRange);
  const deep = (await import("../client/src/lib/harsiDefaults")).GRID_PRESETS.deep;
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.tickerList, last().spec.combinedBasket, harsiSettings, last().spec.screen, last().spec.firing, last().spec.firingFilter, last().spec.firingBars], [
    "harsi-signal", ["tickerList", "combinedBasket", "datePreset", "rollingEnd", "settings", "screen", "firing", "firingFilter", "firingBars"], names, null,
    { runMode: "basket", frequency: "daily", resampleMode: "daily", pairTickerA: "", pairTickerB: "", variant: null },
    { kind: "rsi_threshold", label: "CL14 RSI14 OB20/OS-20 · rsi_threshold", candleLength: 14, candleSmoothing: null, rsiLength: 14, stochLength: deep.stochLength[0], smoothK: deep.smoothK[0], smoothD: deep.smoothD[0], ob: 20, os: -20, confirmation: deep.confirmation[0], lookback: deep.compositeLookback[0],
      grid: { candleLength: [14], candleSmoothing: [deep.candleSmoothing[0]], rsiLength: [14], stochLength: [deep.stochLength[0]], smoothK: [deep.smoothK[0]], smoothD: [deep.smoothD[0]], obThresholds: [20], osThresholds: [-20], confirmation: [deep.confirmation[0]], compositeLookback: [deep.compositeLookback[0]] } },
    { candleSmoothing: HD.candleSmoothing, rsiSmoothed: HD.rsiSmoothed, stochFit: HD.stochFit }, "recent", 5]);
  assert.deepEqual([harsi.asked, harsi.configuration], [{ page: "harsi", names: 2, frequency: "daily", period: "10y", signal: "rsi_threshold", candle_length: 14, rsi_length: 14, overbought: 20, oversold: -20, candle_smoothing: 1, fired: "recent", within_bars: 5 }, "CL14 RSI14 OB20/OS-20 · rsi_threshold"]);
  for (const [settings, label, reads, screen] of [
    [{ signal: "stoch_kd_cross", candle_length: 10, rsi_length: 7, stoch_length: 21, smooth_k: 5, smooth_d: 2, overbought: 25, oversold: -30 }, "CL10 RSI7 Stoch21 K5/D2 OB25/OS-30 · stoch_kd_cross",
      { candle_length: 10, rsi_length: 7, stoch_length: 21, smooth_k: 5, smooth_d: 2, overbought: 25, oversold: -30, candle_smoothing: 1 }, { candleLength: 10, rsiLength: 7, stochLength: 21, smoothK: 5, smoothD: 2, ob: 25, os: -30, candleSmoothing: null }],
    [{ signal: "ha_flip", candle_length: 21, candle_smoothing: 4, confirmation: 2, rsi_length: 9 }, "CL21 Smooth4 Confirm2 · ha_flip", { candle_length: 21, candle_smoothing: 4, confirmation: 2 }, { candleLength: 21, candleSmoothing: 4, confirmation: 2, rsiLength: deep.rsiLength[0] }],
    [{ signal: "composite", lookback: 8, candle_smoothing: 3 }, "CL14 RSI14 Stoch14 K3/D3 OB20/OS-20 L8 · composite",
      { candle_length: 14, rsi_length: 14, stoch_length: 14, smooth_k: 3, smooth_d: 3, overbought: 20, oversold: -20, lookback: 8, candle_smoothing: 3 }, { lookback: 8, candleSmoothing: null, stochLength: 14 }],
  ] as [Record<string, unknown>, string, Record<string, unknown>, Record<string, unknown>][]) {
    const out = (await call("harsi", { ...settings, frequency: "weekly" })).data;
    const got = last().spec.screen as Record<string, unknown>;
    assert.deepEqual([out.configuration, got.label, got.kind, Object.fromEntries(Object.keys(screen).map((key) => [key, got[key]])), last().spec.firing.candleSmoothing, last().spec.settings.resampleMode],
      [label, label, settings.signal, screen, settings.candle_smoothing ?? 1, "weekly"]);
    assert.deepEqual(out.asked, { page: "harsi", names: 2, frequency: "weekly", period: "10y", signal: settings.signal, ...reads, fired: "recent", within_bars: 5 });
  }

  // What a page can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [page, bad, why] of [
    ["roc", { signal: "fast_slow_cross", roc_period: 50, slow_period: 50 }, /roc's settings: roc_period has to be under slow_period/], ["roc", { signal: "rsi" }, /roc's settings: signal: /], ["roc", { threshold: 0.05 }, /roc's settings: no setting "threshold"/],
    ["roc", { basis: "relative" }, /roc's settings: no setting "basis"/], ["tva", { signal: "zero_cross" }, /tva's settings: signal: /], ["tva", { length: 1 }, /tva's settings: length: /], ["tva", { mult: 5 }, /tva's settings: no setting "mult"/],
    ["harsi", { oversold: 20 }, /harsi's settings: oversold: /], ["harsi", { signal: "kd_cross" }, /harsi's settings: signal: /], ["harsi", { grid: "deep" }, /harsi's settings: no setting "grid"/],
  ] as const) assert.match((await call(page, bad)).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  // A fast and a slow period only have to make sense together on the signal that reads both.
  assert.equal((await call("roc", { roc_period: 50, slow_period: 50 })).error, null);
  // The date range and the ROC's period are two things, each with its own word.
  const both = (await call("roc", { roc_period: 30, period: "5y" })).data;
  assert.deepEqual([both.asked.period, both.asked.roc_period, last().spec.datePreset, last().spec.screen.config.period], ["5y", 30, "5y", 30]);
  // research_pages lists each page's Screen with its settings and the page's own defaults.
  const pagesOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  for (const [page, kind, keys, def] of [
    ["roc", "roc-signal", ["signal", "roc_period", "slow_period", "threshold_pct", "slope_lookback", "min_hold_bars", "metric"], { signal: "zero_cross", roc_period: 14, slow_period: 50, threshold_pct: 5, slope_lookback: 5, min_hold_bars: 1, metric: "close" }],
    ["tva", "tva-signal", ["signal", "length", "smoothing", "multiplier", "threshold"], { signal: "regime", length: 20, smoothing: 5, multiplier: 5, threshold: 0.5 }],
    ["harsi", "harsi-signal", ["signal", "candle_length", "rsi_length", "stoch_length", "smooth_k", "smooth_d", "overbought", "oversold", "candle_smoothing", "confirmation", "lookback"],
      { signal: "rsi_threshold", candle_length: 14, rsi_length: 14, stoch_length: 14, smooth_k: 3, smooth_d: 3, overbought: 20, oversold: -20, candle_smoothing: 1, confirmation: 0, lookback: 5 }],
  ] as [string, string, string[], Record<string, unknown>][]) {
    const sc = (await pagesOf(page)).screen;
    assert.deepEqual([sc.run_with, Object.keys(sc.settings), Object.fromEntries(Object.entries(sc.settings).map(([key, v]) => [key, (v as { default: unknown }).default])), sc.every_run.within_bars, sc.every_run.frequency, sc.every_run.period],
      ["research_screen", keys, def, 5, "daily", "10y"], page);
    assert.equal(SCREENS.find((p) => p.key === page)!.kind, kind);
    for (const key of keys) assert.ok(sc.settings[key].what.length > 10, `${page} ${key}`);
  }
  // No page's setting takes a word the tool's own arguments or the answer's `asked` use.
  for (const p of SCREENS) for (const key of Object.keys(p.settings.shape)) assert.ok(!["page", "names", "tickers", "list", "frequency", "period", "fired", "within_bars", "fresh", "side", "limit", "settings"].includes(key), `${p.key} ${key}`);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_screen, MA Cross, Gap Fill, Fibonacci and MA Slope: each page's own saved spec, and a scan that has no \"fired within\"", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side_kept, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(side_kept ? { side: side_kept } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▲ Golden Cross (3 bars ago)", direction: 1, detail: "SMA 50/200 · SMA50 $51.20 vs SMA200 $48.90 · daily" }, { key: "k2", subject: "GLOB", label: "open gap up 2.1% on 2026-12-01 · 1.0% to fill", direction: -1, date: "2026-12-01", detail: "fill level 10" }] };

  // ── MA Cross: the optimizer's run as the page holds it, and the configuration to read out of it.
  const ma = (await call("macross", {})).data;
  const { dateRange: maRange, ...maSettings } = last().spec.settings;
  assert.ok(maRange && typeof maRange.end === "string");
  const D = MA_CROSS_DEFAULTS;
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.list.map((x: { ticker: string }) => x.ticker), last().spec.combinedBasket, last().spec.datePreset, last().spec.rollingEnd, last().spec.screen, last().spec.firingFilter, maSettings], [
    "ma-cross-signal", ["list", "combinedBasket", "datePreset", "rollingEnd", "settings", "screen", "firingFilter"], ["AAA", "GLOB"], null, "10y", false, { label: "SMA 50/200", side: "long", signalType: "crossover" }, "fresh",
    { mode: "basket", pairTickerA: "", pairTickerB: "", inputSelection: { kind: "close", series: "close" }, timeframeMode: "daily", frequency: "daily", returnBasis: D.returnBasis, peerLevel: D.peerLevel, scopeTypes: ["SMA"],
      signalType: "crossover", signalFamily: D.signalFamily, framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma, slopeLookback: D.slopeLookback, indicatorSource: D.indicatorSource,
      indicatorSourcePeriod: D.indicatorSourcePeriod, maType: D.maType, legA: D.legA, legB: D.legB, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: 0 }]);
  // The run list carries the workbook's classification, as the page's does.
  assert.deepEqual([last().spec.list[0].name, last().spec.list[0].sector, last().spec.list[0].subindustry, last().spec.list[1]], ["Alpha Realty", "Real Estate", "Office REITs", { ticker: "GLOB", name: "GLOB" }]);
  // No "fired": the answer repeats the configuration and says what each name's signal is.
  assert.deepEqual([ma.asked, ma.configuration, ma.firing, ma.long, ma.short, ma.rows], [
    { page: "macross", names: 2, frequency: "daily", period: "10y", signal: "crossover", ma_type: "SMA", slow_type: "SMA", fast: 50, slow: 200, signal_side: "long", cross: "fresh", min_hold_bars: 0 }, "SMA 50/200 [long]", 2, 1, 1,
    [{ ticker: "AAA", side: "long", found: "▲ Golden Cross (3 bars ago)", detail: "SMA 50/200 · SMA50 $51.20 vs SMA200 $48.90 · daily" }, { ticker: "GLOB", side: "short", date: "2026-12-01", found: "open gap up 2.1% on 2026-12-01 · 1.0% to fill", detail: "fill level 10" }]]);
  // Two types: the sweep's every-type scope, where that configuration is; a price cross; standing; weekly bars.
  await call("macross", { ma_type: "EMA", slow_type: "SMA", fast: 20, slow: 100, signal_side: "short", cross: "standing", frequency: "weekly", period: "5y" });
  assert.deepEqual([last().spec.screen, last().spec.firingFilter, last().spec.settings.scopeTypes, last().spec.settings.timeframeMode, last().spec.settings.frequency, last().spec.datePreset],
    [{ label: "EMA20/SMA100", side: "short", signalType: "crossover" }, "state", [...MA_TYPES], "weekly", "weekly", "5y"]);
  const px = (await call("macross", { signal: "price_cross", ma_type: "HMA", length: 34, min_hold_bars: 3 })).data;
  assert.deepEqual([last().spec.screen, last().spec.settings.signalType, last().spec.settings.scopeTypes, last().spec.settings.minHold, px.configuration, px.asked.length, "fast" in px.asked],
    [{ label: "Price × HMA 34", side: "long", signalType: "price_cross" }, "price_cross", ["HMA"], 3, "Price × HMA 34 [long]", 34, false]);
  // The page's other five signals: each configuration by the name the sweep gives it, on the settings its signal reads.
  const shared = (over: Record<string, unknown> = {}) => ({ signalFamily: D.signalFamily, slopeLookback: D.slopeLookback, indicatorSource: D.indicatorSource, indicatorSourcePeriod: D.indicatorSourcePeriod, legA: D.legA, legB: D.legB,
    framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma, ...over });
  const sharedOf = (st: Record<string, unknown>) => Object.fromEntries(Object.keys(shared()).map((key) => [key, st[key]]));
  const others: [Record<string, unknown>, string, string[], Record<string, unknown>, Record<string, unknown>][] = [
    [{ signal: "triple_price" }, "Px vs SMA 50/100/200", ["SMA"], shared(), { signal: "triple_price", ma_type: "SMA", lengths: "50/100/200", signal_side: "long", cross: "fresh", min_hold_bars: 0 }],
    [{ signal: "triple_price", ma_type: "EMA", lengths: "10/50/200", signal_side: "short" }, "Px vs EMA 10/50/200", ["EMA"], shared(), { signal: "triple_price", ma_type: "EMA", lengths: "10/50/200", signal_side: "short", cross: "fresh", min_hold_bars: 0 }],
    [{ signal: "ma_stack", lengths: "5/20/50", cross: "standing" }, "SMA 5/20/50 stack", ["SMA"], shared(), { signal: "ma_stack", ma_type: "SMA", lengths: "5/20/50", with_price: false, signal_side: "long", cross: "standing", min_hold_bars: 0 }],
    [{ signal: "ma_stack", ma_type: "WMA", with_price: true }, "WMA 50/100/200 stack +Px", ["WMA"], shared(), { signal: "ma_stack", ma_type: "WMA", lengths: "50/100/200", with_price: true, signal_side: "long", cross: "fresh", min_hold_bars: 0 }],
    [{ signal: "combo" }, "Px > SMA50 ∧ SMA50 > SMA200", [...MA_TYPES], shared(), { signal: "combo", leg_a: "Px > SMA50", leg_b: "SMA50 > SMA200", signal_side: "long", cross: "fresh", min_hold_bars: 0 }],
    [{ signal: "combo", leg_a: "px<EMA20", leg_b: "T350 > SLSMA200", signal_side: "short" }, "Px < EMA20 ∧ T350 > SLSMA200", [...MA_TYPES],
      shared({ legA: { kind: "price_cross", maType: "EMA", fastPeriod: 20, slowPeriod: 200, polarity: "below" }, legB: { kind: "ma_cross", maType: "T3", slowMaType: "SLSMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" } }),
      { signal: "combo", leg_a: "Px < EMA20", leg_b: "T350 > SLSMA200", signal_side: "short", cross: "fresh", min_hold_bars: 0 }],
    // A slope or an indicator has no fresh cross: the spec is the page's, and the answer says it is read as standing.
    [{ signal: "slope_curvature" }, "SMA(50) Slope", ["SMA"], shared(), { signal: "slope_curvature", ma_type: "SMA", length: 50, family: "slope", slope_lookback: 5, signal_side: "long", cross: "standing", min_hold_bars: 0 }],
    [{ signal: "slope_curvature", ma_type: "HMA", length: 34, family: "curvature", slope_lookback: 8, t3_vf: 0.5 }, "HMA(34) Curvature", ["HMA"], shared({ signalFamily: "curvature", slopeLookback: 8, t3Vf: 0.5 }),
      { signal: "slope_curvature", ma_type: "HMA", length: 34, family: "curvature", slope_lookback: 8, signal_side: "long", cross: "standing", min_hold_bars: 0, t3_vf: 0.5 }],
    [{ signal: "indicator_cross" }, "ROC(12) × SMA50 Slope", ["SMA"], shared(), { signal: "indicator_cross", ma_type: "SMA", length: 50, family: "slope", slope_lookback: 5, indicator: "roc", indicator_period: 12, signal_side: "long", cross: "standing", min_hold_bars: 0 }],
    [{ signal: "indicator_cross", ma_type: "EMA", length: 20, family: "price_cross", indicator: "rsi", indicator_period: 9, cross: "standing" }, "RSI(9) × EMA20 Price Cross", ["EMA"], shared({ signalFamily: "price_cross", indicatorSource: "rsi", indicatorSourcePeriod: 9 }),
      { signal: "indicator_cross", ma_type: "EMA", length: 20, family: "price_cross", slope_lookback: 5, indicator: "rsi", indicator_period: 9, signal_side: "long", cross: "standing", min_hold_bars: 0 }],
    // On the price the indicator's period isn't read, and isn't said back.
    [{ signal: "indicator_cross", indicator: "price", family: "all" }, "Price × SMA50 All", ["SMA"], shared({ signalFamily: "all", indicatorSource: "price" }),
      { signal: "indicator_cross", ma_type: "SMA", length: 50, family: "all", slope_lookback: 5, indicator: "price", signal_side: "long", cross: "standing", min_hold_bars: 0 }],
  ];
  for (const [settings, label, scopeTypes, state, asked] of others) {
    const got = (await call("macross", settings)).data;
    const st = last().spec.settings, side = (settings.signal_side as string) ?? "long";
    assert.deepEqual([last().spec.screen, st.signalType, st.scopeTypes, sharedOf(st), st.maType, last().spec.firingFilter, got.configuration, got.asked],
      [{ label, side, signalType: settings.signal }, settings.signal, scopeTypes, state, D.maType, settings.cross === "standing" ? "state" : "fresh", `${label} [${side}]`, { page: "macross", names: 2, frequency: "daily", period: "10y", ...asked }], label);
    // Three readings under one name: said with the answer, and only there.
    assert.equal(/family all: each name's line is one of three readings/.test(got.caution ?? ""), settings.family === "all", label);
  }
  // Every name is one the sweep gives a configuration (lib/maSweep reads the same builders).
  const sweepSrc = fs.readFileSync("client/src/lib/maSweep.ts", "utf8");
  for (const call of ["configLabel: maComboLabel(legA, legB),", "configLabel: tripleConfigLabel(signalType, t, trip, withPrice),", "configLabel: maSlopeLabel(type, period, signalFamily),", "configLabel: maIndicatorCrossLabel(indLabel, type, period, signalFamily),",
    "export const tripleConfigLabel = maTripleLabel;", "const indLabel = indicatorLabel(spec);", "export const indicatorLabel = maIndicatorName;", "for (const trip of TRIPLE_PERIODS)", "export const TRIPLE_PERIODS = MA_TRIPLE_PERIODS;",
    "const variants = isStack ? [false, true] : [false];"]) assert.ok(sweepSrc.includes(call), call);
  assert.equal((sweepSrc.match(/for \(const period of PRICE_CROSS_PERIODS\)/g) ?? []).length, 3, "a price cross, a slope and an indicator sweep the same lengths");
  // What MA Cross's four tools share loads the page's defaults module and nothing else of the client.
  assert.deepEqual([...fs.readFileSync("server/mcp/maCrossSettings.ts", "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["zod", "@/lib/maCrossDefaults", "./researchInput"]);
  // The input series and the projected bars are one module for every page's entries, on the pages' own opening input.
  assert.deepEqual([...fs.readFileSync("server/mcp/researchInput.ts", "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["zod", "@/lib/optimizerInputDefaults", "@shared/metricChange"]);
  assert.deepEqual(impureDefaults(["optimizerInputDefaults"]), [], "the input the optimizers open on loads types only");
  // A metric as the input series: the page's Input Series in the run's state, and the spec's own `metric`, as "Alert me" saves them.
  const onYield = (await call("macross", { signal: "price_cross", length: 20, metric: "Dividend Yield" })).data;
  assert.deepEqual([last().spec.metric, last().spec.settings.inputSelection, last().spec.screen, onYield.asked.metric, onYield.configuration], ["Dividend Yield", { kind: "workbook", metric: "Dividend Yield" }, { label: "Price × SMA 20", side: "long", signalType: "price_cross" }, "Dividend Yield", "Price × SMA 20 [long]"]);
  for (const metric of ["close", "Close", "price"]) { const got = (await call("macross", { metric })).data; assert.deepEqual(["metric" in last().spec, last().spec.settings.inputSelection, "metric" in got.asked], [false, { kind: "close", series: "close" }, false], metric); }
  assert.ok(fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8").includes("maScope: optimizerMaScope, screen: screenCfg, firingFilter, metric: inputMetric,"), "the page saves its input metric with the screen");
  // Projected bars: the page's frequency and the bars its prices are read on.
  for (const [frequency, timeframeMode] of [["weekly_on_daily", "daily"], ["monthly_on_daily", "daily"]]) {
    const got = (await call("macross", { frequency })).data;
    assert.deepEqual([last().spec.settings.frequency, last().spec.settings.timeframeMode, got.asked.frequency], [frequency, timeframeMode, frequency]);
  }
  for (const [file, uses] of [["researchTools", "MA_SHARED_SHAPE"], ["researchScreen", "MA_CONFIG_SHAPE"], ["researchEvaluate", "maConfigEval"]]) assert.ok(fs.readFileSync(`server/mcp/${file}.ts`, "utf8").includes(uses), `${file} reads ${uses}`);
  // What the sweep doesn't read is refused before anything runs.
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ fast: 50, slow: 50 }, /fast has to be under slow/], [{ fast: 15 }, /fast: one of 10, 20, 50/], [{ slow: 150 }, /slow: one of 50, 100, 200/], [{ signal: "price_cross", length: 33 }, /an even length from 2 to 200/],
    [{ fired: "latest_bar" }, /macross takes no fired or within_bars: it reads each name's current signal/], [{ within_bars: 5 }, /takes no fired or within_bars/], [{ period: "2y" }, /macross has no "2y" period: one of 1y, 3y, 5y, 10y, 20y, all/],
    [{ side: "long" }, /no setting "side"/],
    // A setting moved off the page's default has to be one the signal reads.
    [{ length: 34 }, /length: not read by crossover \(length is price_cross and slope_curvature and indicator_cross's\)/], [{ signal: "price_cross", fast: 20 }, /fast: not read by price_cross \(fast is crossover's\)/],
    [{ signal: "price_cross", slow_type: "EMA" }, /slow_type: not read by price_cross/], [{ signal: "triple_price", with_price: true }, /with_price: not read by triple_price \(with_price is ma_stack's\)/],
    [{ signal: "ma_stack", length: 20 }, /length: not read by ma_stack/], [{ signal: "combo", ma_type: "EMA" }, /ma_type: not read by combo/], [{ lengths: "5/20/50" }, /lengths: not read by crossover \(lengths is triple_price and ma_stack's\)/],
    [{ family: "curvature" }, /family: not read by crossover \(family is slope_curvature and indicator_cross's\)/], [{ signal: "slope_curvature", indicator: "rsi" }, /indicator: not read by slope_curvature \(indicator is indicator_cross's\)/],
    [{ signal: "slope_curvature", leg_a: "Px > SMA20", indicator_period: 9 }, /indicator_period, leg_a: not read by slope_curvature/], [{ signal: "triple_price", lengths: "5/10/20" }, /lengths/],
    [{ signal: "combo", leg_a: "SMA50 = SMA200" }, /leg_a: write a leg as the page does, "Px > SMA50" or "SMA50 > SMA200"/], [{ signal: "combo", leg_b: "Px > SMA401" }, /leg_b: write a leg as the page does/],
    [{ signal: "slope_curvature", length: 33 }, /an even length from 2 to 200/], [{ signal: "wave" }, /signal/],
    // A metric no workbook name carries, and bars the page doesn't have.
    [{ metric: "P/E" }, /macross's settings: metric: no workbook name carries "P\/E" \(list_metrics gives the exact names\)/], [{ frequency: "quarterly" }, /macross has no quarterly frequency: the page offers daily and weekly and monthly and weekly_on_daily and monthly_on_daily/]] as [Record<string, unknown>, RegExp][]) assert.match((await call("macross", args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  // A page whose screen doesn't take the projected bars yet says which does.
  assert.match((await call("tva", { frequency: "weekly_on_daily" })).error ?? "", /tva doesn't take weekly_on_daily here: daily, weekly, monthly \(the projected bars run on rsi, roc, macross\)/);
  assert.match((await call("gapfill", { frequency: "monthly_on_daily" })).error ?? "", /gapfill doesn't take monthly_on_daily here: daily, weekly \(the projected bars run on rsi, roc, macross\)/);

  // ── Gap Fill: the names and the scan's settings; its own date presets; daily or weekly.
  const gap = (await call("gapfill", {})).data;
  assert.deepEqual([last().screenId, last().spec, gap.asked, gap.configuration], ["gap-fill", { items: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }], datePreset: "1y", minGapPct: 0.5, dirFilter: "both" },
    { page: "gapfill", names: 2, frequency: "daily", period: "1y", min_gap_pct: 0.5, direction: "both" }, "gaps ≥ 0.5%"]);
  const gw = (await call("gapfill", { frequency: "weekly", period: "3m", min_gap_pct: 3, direction: "down" })).data;
  assert.deepEqual([last().spec, gw.configuration], [{ items: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }], datePreset: "3m", minGapPct: 3, dirFilter: "down", bars: "weekly" }, "weekly down gaps ≥ 3%"]);
  for (const [args, why] of [[{ frequency: "monthly" }, /gapfill has no monthly frequency: the page offers daily and weekly/], [{ period: "20y" }, /gapfill has no "20y" period: one of 3m, 6m, 1y, 2y, 3y, 5y, 10y/], [{ fired: "recent" }, /gapfill takes no fired or within_bars: it lists the gaps still open/]] as [Record<string, unknown>, RegExp][])
    assert.match((await call("gapfill", args)).error ?? "", why, JSON.stringify(args));
  // The optimizers keep their own presets: a scanner's isn't theirs.
  assert.match((await call("rsi", { period: "3m" })).error ?? "", /rsi has no "3m" period: one of 1y, 3y, 5y, 10y, 20y, all/);

  // ── Fibonacci: names on the price; on-page percents become the engine's fractions.
  const fib = (await call("fib", {})).data;
  assert.deepEqual([last().screenId, last().spec, fib.asked.within_pct, fib.configuration], ["fib-levels", {
    targets: [{ key: "AAA", ticker: "AAA", name: "Alpha Realty" }, { key: "GLOB", ticker: "GLOB", name: "GLOB" }], datePreset: "5y", freq: "daily",
    fibCfg: { lookbackBars: 252, tolerancePct: 0.005, bounceThresholdPct: 0.015, bounceLookahead: 5, holdBars: 5, recentBounceBars: 10 },
    filters: { levelKind: "all", maxAbsDistPct: 3, minTouchesFilter: 0, onlyRecentBounces: false } }, 3, "names · daily · within 3%"]);
  const fb = (await call("fib", { frequency: "monthly", period: "10y", within_pct: 1, levels: "extension", min_touches: 2, only_recent_bounces: true, lookback_bars: 60, tolerance_pct: 1, bounce_pct: 4, bounce_lookahead: 3, hold_bars: 2, recent_bounce_bars: 6 })).data;
  assert.deepEqual([last().spec.freq, last().spec.datePreset, last().spec.fibCfg, last().spec.filters, fb.configuration], ["monthly", "10y",
    { lookbackBars: 60, tolerancePct: 0.01, bounceThresholdPct: 0.04, bounceLookahead: 3, holdBars: 2, recentBounceBars: 6 }, { levelKind: "extension", maxAbsDistPct: 1, minTouchesFilter: 2, onlyRecentBounces: true }, "names · monthly · within 1%"]);

  // ── MA Slope: the Scan on one fixed configuration; no date range; the horizon in the bar size's own bars.
  const sl = (await call("maslope", {})).data;
  assert.deepEqual([last().screenId, last().spec, sl.configuration, "period" in sl.asked, sl.asked.horizon], ["ma-slope", {
    targets: ["AAA", "GLOB"], universe: { kind: "list" }, freq: "daily", mode: { kind: "fixed", params: { ...MA_SLOPE_DET_DEFAULTS, maType: "EMA", period: 50 } }, freshBars: 3, primaryHorizonBars: 21, minEvents: 10, holdoutFrac: 0.3 },
    "EMA 50 · daily", false, "1M"]);
  await call("maslope", { frequency: "monthly", ma_type: "KAMA", length: 12, fresh_bars: 2, horizon: "1y", min_events: 5, holdout_pct: 0, threshold_mode: "tstat", t_crit: 2.5, curvature: false, trend_filter: "with" });
  assert.deepEqual([last().spec.freq, last().spec.mode, last().spec.freshBars, last().spec.primaryHorizonBars, last().spec.minEvents, last().spec.holdoutFrac], ["monthly",
    { kind: "fixed", params: { ...MA_SLOPE_DET_DEFAULTS, thresholdMode: "tstat", tCrit: 2.5, detectCurvature: false, trendFilter: "with", maType: "KAMA", period: 12 } }, 2, 12, 5, 0]);
  for (const [args, why] of [[{ horizon: "1y" }, /horizon: no "1y" on daily bars \(1W, 2W, 1M, 2M, 3M, 6M\)/], [{ horizon: "9M" }, /horizon: no "9M"/], [{ period: "5y" }, /maslope takes no period: the page has no date range/], [{ within_bars: 3 }, /its window is the scan's own: settings.fresh_bars/],
    [{ holdout_pct: 25 }, /one of 0, 20, 30, 40/]] as [Record<string, unknown>, RegExp][]) assert.match((await call("maslope", args)).error ?? "", why, JSON.stringify(args));

  // research_pages says which pages are scans and what each takes.
  const pg = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text).screen;
  const gp = await pg("gapfill"), mp = await pg("macross"), sp = await pg("maslope"), rp = await pg("rsi");
  assert.deepEqual([gp.run_with, gp.save_nightly_with, gp.every_run, Object.keys(gp.settings)], ["research_screen", "save_research_screen",
    { frequency: "daily", period: "1y", periods: ["3m", "6m", "1y", "2y", "3y", "5y", "10y"], fired: "none: it lists the gaps still open in the period, each with its date", frequencies: ["daily", "weekly"] }, ["min_gap_pct", "direction"]]);
  assert.deepEqual([mp.every_run.fired, "within_bars" in mp.every_run, "fired_choices" in mp.every_run, mp.settings.slow_type.default ?? null, mp.settings.cross.choices], ["none: it reads each name's current signal, fresh or standing: settings.cross", false, false, null, ["fresh", "standing"]]);
  assert.deepEqual([mp.settings.signal.choices, mp.settings.lengths.choices, mp.settings.lengths.default, mp.settings.with_price.default, mp.settings.family.choices, mp.settings.leg_a.default, mp.settings.leg_b.default, mp.settings.indicator.choices],
    [[...MA_SIGNAL_TYPES], MA_TRIPLE_PERIODS.map((x) => x.join("/")), "50/100/200", false, [...MA_SIGNAL_FAMILIES], "Px > SMA50", "SMA50 > SMA200", [...MA_INDICATOR_SOURCES]]);
  assert.deepEqual([sp.every_run.period, sp.every_run.fired], ["none: the page has no date range: it reads every bar the name has", "none: its window is the scan's own: settings.fresh_bars"]);
  assert.deepEqual([rp.every_run.fired, rp.every_run.fired_choices, rp.every_run.periods], ["recent", ["recent", "latest_bar"], ["1y", "3y", "5y", "10y", "20y", "all"]]);
  await c.close();
});

test("research_screen, the Reversion Scanner and Fractal Trendline: each page's own saved spec for what was asked", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▲ LONG · price_z in < -2", direction: 1, detail: "exp 20d 2.10% · worked 71% of the time · n 44" }] };

  // ── The Reversion Scanner: the names as a fixed list, singles or every pair, the pair rule.
  const sc = (await call("scanner", {})).data;
  assert.deepEqual([last().screenId, last().spec, sc.asked, sc.configuration, sc.rows, /showed no edge over the next 20 days/.test(sc.caution)], ["signal-scanner",
    { tickers: ["AAA", "GLOB"], mode: "singles", minN: 20, pairRule: { minN: 100, minTradeHit: 75, minMovePct: 3, top: 25 }, universe: { kind: "list" } },
    { page: "scanner", names: 2, frequency: "daily", mode: "singles", min_n: 20 }, "singles · 2 names", [{ ticker: "AAA", side: "long", found: "▲ LONG · price_z in < -2", detail: "exp 20d 2.10% · worked 71% of the time · n 44" }], true]);
  const wk = (await call("scanner", { frequency: "weekly", min_n: 40, tickers: ["AAA", "BBB", "GLOB"] })).data;
  assert.deepEqual([last().spec.bars, last().spec.minN, wk.configuration], ["weekly", 40, "singles · 3 names"]);
  const pr = (await call("scanner", { mode: "pairs", pair_min_samples: 60, pair_min_worked_pct: 65, pair_min_move_pct: 2, pair_top: 10, tickers: ["AAA", "BBB", "GLOB"] })).data;
  assert.deepEqual([last().spec, pr.asked, pr.configuration], [{ tickers: ["AAA", "BBB", "GLOB"], mode: "pairs", minN: 20, pairRule: { minN: 60, minTradeHit: 65, minMovePct: 2, top: 10 }, universe: { kind: "list" } },
    { page: "scanner", names: 3, frequency: "daily", mode: "pairs", min_n: 20, pair_min_samples: 60, pair_min_worked_pct: 65, pair_min_move_pct: 2, pair_top: 10 }, "pairs · 3 names"]);
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ mode: "pairs", frequency: "weekly" }, /pairs are scanned on daily bars/], [{ mode: "pairs", tickers: ["AAA"] }, /pairs need at least two names/],
    [{ mode: "pairs", tickers: Array.from({ length: 81 }, (_, k) => `N${k}`) }, /at most 80 names \(3160 pairs\) a call/], [{ frequency: "monthly" }, /scanner has no monthly frequency/], [{ period: "5y" }, /scanner takes no period/],
    [{ within_bars: 3 }, /scanner takes no fired or within_bars: it lists the names whose best bucket has a direction now/]] as [Record<string, unknown>, RegExp][]) assert.match((await call("scanner", args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  // Eighty names is still a pairs run.
  assert.equal((await call("scanner", { mode: "pairs", tickers: Array.from({ length: 80 }, (_, k) => `N${k}`) })).data.configuration, "pairs · 80 names");

  // ── Fractal Trendline: the page's list scope on the price, one length or a sweep, the kinds switched on, the
  // window a cross is live in.
  const tl = (await call("autotl", {})).data;
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.tickers.map((x: { ticker: string }) => x.ticker), last().spec.tickers[0].subindustry, last().spec.baskets, last().spec.settings, last().spec.colFilters, last().spec.primaryHorizon, last().spec.firingBars], [
    "auto-trendline", ["tickers", "baskets", "settings", "colFilters", "primaryHorizon", "firingBars"], ["AAA", "GLOB"], "Office REITs", [],
    { minBars: 252, nValues: [10], minSignals: 5, enabledKinds: ["cross_above_upper", "cross_above_lower", "cross_below_upper", "cross_below_lower"], timeframe: "daily", scopeMode: "basket", inputSelection: { kind: "close", series: "close" } }, null, "1M", 20]);
  assert.deepEqual([tl.asked, tl.configuration], [{ page: "autotl", names: 2, frequency: "daily", length: 10, crosses: ["breakout", "bounce", "rejection", "breakdown"], min_crosses: 5, min_bars: 252, horizon: "1M", fired: "recent", within_bars: 20 }, "n 10 · daily"]);
  const sw = (await call("autotl", { frequency: "monthly", within_bars: 3, sweep: true, lengths: "5 8 8 60", bounce: false, breakdown: false, min_crosses: 2, min_bars: 500, horizon: "3M" })).data;
  assert.deepEqual([last().spec.settings.nValues, last().spec.settings.enabledKinds, last().spec.settings.timeframe, last().spec.settings.minSignals, last().spec.settings.minBars, last().spec.primaryHorizon, last().spec.firingBars, sw.configuration, sw.asked.lengths, sw.asked.crosses, sw.asked.within_bars],
    [[5, 8, 50], ["cross_above_upper", "cross_below_upper"], "monthly", 2, 500, "3M", 3, "n 5,8,50 · monthly", [5, 8, 50], ["breakout", "rejection"], 3]);
  for (const [args, why] of [[{ fired: "latest_bar" }, /autotl has no latest_bar: the page's window starts at one bar: within_bars: 1/], [{ within_bars: 0 }, /autotl has no latest_bar/], [{ period: "5y" }, /autotl takes no period/],
    [{ breakout: false, bounce: false, rejection: false, breakdown: false }, /no kind of cross is switched on/], [{ horizon: "9M" }, /horizon/], [{ length: 1 }, /length/]] as [Record<string, unknown>, RegExp][]) assert.match((await call("autotl", args)).error ?? "", why, JSON.stringify(args));

  const pg = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text).screen;
  const ap = await pg("autotl"), sp = await pg("scanner");
  assert.deepEqual([ap.every_run.fired, ap.every_run.within_bars, ap.every_run.fired_choices, ap.every_run.period], ["recent", 20, ["recent"], "none: the page has no date range: it reads every bar a name has"]);
  assert.deepEqual([sp.every_run.fired, sp.every_run.frequencies, Object.keys(sp.settings)], ["none: it lists the names whose best bucket has a direction now", ["daily", "weekly"], ["mode", "min_n", "pair_min_samples", "pair_min_worked_pct", "pair_min_move_pct", "pair_top"]]);
  await c.close();
});

test("research_screen, the Pattern Screener: the page's own saved spec for the detectors asked for", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "pattern", tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▲ Bull Flag", direction: 1, date: "2026-12-22", detail: "conf 71%  · R² 0.82 · 5 touches · since 2026-11-20" }, { key: "k2", subject: "GLOB", label: "• Regression channel", direction: 0, date: "2026-12-24", detail: "conf 60%" }] };

  // The page's defaults: every pattern, the two channel types it opens with, the best hit a name.
  const d = (await call({})).data;
  assert.deepEqual([last().screenId, last().spec], ["pattern-screener", { items: [{ key: "AAA", label: "AAA", source: { kind: "ticker", ticker: "AAA" } }, { key: "GLOB", label: "GLOB", source: { kind: "ticker", ticker: "GLOB" } }], config: PATTERN_SCREEN_CONFIG, displayMode: "latest" }]);
  assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows], [
    { page: "pattern", names: 2, frequency: "daily", display: "latest", min_confidence_pct: 50, max_age_bars: 20, direction: "any", patterns: true, channels: true, sensitivity: 60 }, "2 names", 2, 1, 0,
    [{ ticker: "AAA", side: "long", date: "2026-12-22", found: "▲ Bull Flag", detail: "conf 71%  · R² 0.82 · 5 touches · since 2026-11-20" }, { ticker: "GLOB", date: "2026-12-24", found: "• Regression channel", detail: "conf 60%" }]]);
  // What was asked becomes the page's config: the bars, the patterns switched on, the channels, the table's filters.
  const q = (await call({ frequency: "monthly", display: "all", min_confidence_pct: 72.5, max_age_bars: 6, direction: "bear", pattern_types: ["head_shoulders", "double_top"], channel_types: ["log-regression"], sensitivity: 40, pivot_lookback: 3,
    pattern_min_r2: 0.7, pattern_min_touches: 5, pattern_min_bars: 10, pattern_max_bars: 60, pattern_lookback_bars: 240, channel_min_r2: 0.5, channel_min_containment: 0.85, channel_min_touches: 3, channel_stdev: 2.5, channel_max: 2, channel_lookbacks: "24, 60" })).data;
  assert.deepEqual([last().spec.config, last().spec.displayMode, q.asked.pattern_types, q.asked.channel_types], [{
    timeframe: "monthly", patternsEnabled: true, patternPivotLookback: 3, patternMinR2: 0.7, patternSensitivity: 40, patternMinTouches: 5, patternMinBars: 10, patternMaxBars: 60, patternLookbackBars: 240,
    patternEnabled: Object.fromEntries(PATTERN_DEFS.map((p) => [p.id, p.id === "head_shoulders" || p.id === "double_top"])), channelsEnabled: true, channelMinR2: 0.5, channelMinContainment: 0.85, channelMinTouches: 3, channelStdevMult: 2.5,
    channelMaxChannels: 2, channelLookbacks: [24, 60], channelTypes: { regression: false, parallel: false, "log-regression": true }, minConfidence: 0.725, maxAgeBars: 6, directionFilter: "bear" }, "all", ["head_shoulders", "double_top"], ["log-regression"]]);
  assert.deepEqual([(await call({ patterns: false })).data.asked.patterns, last().spec.config.patternsEnabled, last().spec.config.channelsEnabled], [false, false, true]);
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ pattern_types: ["bull_flag", "rounding_top"] }, /no pattern "rounding_top"/], [{ channel_types: ["curved"] }, /no channel "curved"/], [{ channel_lookbacks: "60, x" }, /channel_lookbacks: whole numbers of bars/],
    [{ patterns: false, channels: false }, /neither detector is on/], [{ pattern_min_bars: 200 }, /pattern_min_bars has to be under pattern_max_bars/], [{ max_age_bars: 0 }, /max_age_bars/], [{ direction: "up" }, /direction/],
    [{ period: "5y" }, /pattern takes no period: the page has no date range/], [{ within_bars: 5 }, /pattern takes no fired or within_bars: its window is the scan's own: settings.max_age_bars/]] as [Record<string, unknown>, RegExp][])
    assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "pattern" } })) as { content: { text: string }[] }).content[0].text).screen;
  assert.deepEqual([pg.run_with, pg.every_run.fired, pg.settings.pattern_types.type, pg.settings.direction.choices, pg.settings.channel_lookbacks.default], ["research_screen", "none: its window is the scan's own: settings.max_age_bars", "a list of text", ["any", "bull", "bear", "neutral"], "60,120,250,500"]);
  await c.close();
});

test("research_screen, Range: the page's own saved spec for the pool search asked for", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "range", tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}), ...(side ? { side } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 1200, hits: [
    { key: "AAA|long|RSI(14) Q1/5 (per-ticker) ∧ ROC(20) Q2/5 (per-ticker)", subject: "AAA", label: "▲ in long band #3: RSI(14) Q1/5 (per-ticker) ∧ ROC(20) Q2/5 (per-ticker)", direction: 1, detail: "21d mean 3.1% (lift 2.2pp) · win 61% · 240 hits · t 2.4" },
    { key: "GLOB|short|RSI(14) Q5/5 (per-ticker) ∧ ROC(20) Q5/5 (per-ticker)", subject: "GLOB", label: "▼ in short band #1: RSI(14) Q5/5 (per-ticker) ∧ ROC(20) Q5/5 (per-ticker)", direction: -1, detail: "21d mean -1.9% (lift -2.8pp) · win 41% · 180 hits · t -2.1" }] };

  // The page's defaults: the six indicators it opens with on the close, its own search settings, the top 25 bands a side.
  // As they cross the wire (a setting an indicator doesn't have isn't sent).
  const six = JSON.parse(JSON.stringify(rangeOpeningIndicators()));
  const d = (await call({})).data;
  assert.deepEqual([last().screenId, last().fresh, last().spec], ["range-bands", false, {
    tickers: ["AAA", "GLOB"], inputSelection: { kind: "ohlcv", series: "close" }, freqMode: "daily", activeIndicators: six,
    payload: { features: six, horizonDays: RANGE_DEFAULTS.horizonDays, bins: RANGE_DEFAULTS.bins, comboSize: RANGE_DEFAULTS.comboSize, minHits: RANGE_DEFAULTS.minHits, minLift: RANGE_DEFAULTS.minLiftPct / 100 }, topBands: 25 }]);
  assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows, /strongest of many found on these names' own past/.test(d.caution), d.saved], [
    { page: "range", names: 2, frequency: "daily", combo_size: 2, bins: 5, horizon_bars: 21, min_hits: 30, min_lift_pct: 1.5 }, "RSI(14) + ROC(20) + Stoch %K(14,3) + EMA(50) slope(5) + Px v · 21d", 2, 1, 1,
    [{ ticker: "AAA", side: "long", found: "▲ in long band #3: RSI(14) Q1/5 (per-ticker) ∧ ROC(20) Q2/5 (per-ticker)", detail: "21d mean 3.1% (lift 2.2pp) · win 61% · 240 hits · t 2.4" },
      { ticker: "GLOB", side: "short", found: "▼ in short band #1: RSI(14) Q5/5 (per-ticker) ∧ ROC(20) Q5/5 (per-ticker)", detail: "21d mean -1.9% (lift -2.8pp) · win 41% · 180 hits · t -2.1" }], true, "nothing: no nightly screen was made, and the Inbox is as it was"]);
  // The same indicators every call: the same spec, so a screen still running is read again by asking again.
  await call({});
  assert.equal(JSON.stringify(last().spec), JSON.stringify(site.tryPosts.at(-2)!.spec));
  // What was asked becomes the search's settings; the bars are the page's (a week, a month, or daily).
  const q = (await call({ frequency: "monthly", combo_size: 3, bins: 10, horizon_bars: 5, min_hits: 12, min_lift_pct: 0.75, side: "short" })).data;
  assert.deepEqual([last().spec.freqMode, last().spec.payload, last().spec.tickers, q.asked, q.configuration, q.matching, q.rows.map((r: { ticker: string }) => r.ticker)], [
    "monthly", { features: six, horizonDays: 5, bins: 10, comboSize: 3, minHits: 12, minLift: 0.0075 }, ["AAA", "GLOB"],
    { page: "range", names: 2, frequency: "monthly", combo_size: 3, bins: 10, horizon_bars: 5, min_hits: 12, min_lift_pct: 0.75 }, "RSI(14) + ROC(20) + Stoch %K(14,3) + EMA(50) slope(5) + Px v · 5d", 1, ["GLOB"]]);
  assert.equal((await call({ frequency: "weekly" })).data.asked.frequency, "weekly");
  assert.equal(last().spec.freqMode, "weekly");
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ combo_size: 4 }, /combo_size: one of 2, 3/], [{ bins: 6 }, /bins: one of 3, 4, 5, 10/], [{ horizon_bars: 7 }, /horizon_bars: one of 5, 10, 21, 42, 63, 126/], [{ min_hits: 2 }, /min_hits/], [{ min_lift_pct: -1 }, /min_lift_pct/],
    [{ walk_forward: true }, /no setting "walk_forward"/], [{ period: "5y" }, /range takes no period: the page has no date range/], [{ fired: "latest_bar" }, /range takes no fired or within_bars: it lists the names whose newest bar sits in one of the top 25 long or short bands/],
    [{ within_bars: 5 }, /range takes no fired or within_bars/]] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "range" } })) as { content: { text: string }[] }).content[0].text).screen;
  assert.deepEqual([pg.run_with, pg.every_run.fired, pg.every_run.period, pg.every_run.frequencies, Object.keys(pg.settings), pg.settings.bins.default, pg.settings.min_lift_pct.default],
    ["research_screen", "none: it lists the names whose newest bar sits in one of the top 25 long or short bands", "none: the page has no date range: it reads every bar each name has", ["daily", "weekly", "monthly"],
      ["combo_size", "bins", "horizon_bars", "min_hits", "min_lift_pct"], 5, 1.5]);
  await c.close();
});

test("research_screen, Macro Sensitivity: the page's own saved spec, with the factor's entry read off the catalog", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "macrosens", tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}), ...(side ? { side } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 700, hits: [
    { key: "AAA|hi", subject: "AAA", label: "▲ rolling β to DGS10 at a high (96th pctile)", direction: 1, date: "2026-12-18", detail: "rolling β -2.10 (range -9.40 … -1.80, median -5.20) · ctrl SPY" },
    { key: "GLOB|lo", subject: "GLOB", label: "▼ rolling β to DGS10 at a low (4th pctile)", direction: -1, date: "2026-12-18", detail: "rolling β -8.90 (range -9.40 … -1.80, median -5.20) · ctrl SPY" }] };
  const dgs10 = { id: "DGS10", label: "10-Year Treasury Yield", category: "Rates", unit: "%", freq: "D", cached: true, lastUpdate: "2026-12-25T02:41:35.639Z", lastObs: "2026-12-22" };

  // The page's defaults: the 10-year yield on weekly bars over five years, SPY beside it, the page's own windows.
  const d = (await call({})).data;
  assert.deepEqual([last().screenId, last().spec], ["macro-sensitivity", {
    targets: ["AAA", "GLOB"], settings: { factorSource: "macro", macroId: "DGS10", factorTicker: "TLT", factorMeta: dgs10, effFreq: "weekly", marketSym: "SPY", lag: 0, lookback: "5y", effRoll: 52, effRegime: 26 }, factorName: "DGS10", hiPctile: 90, loPctile: 10 }]);
  assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows, d.caution], [
    { page: "macrosens", names: 2, frequency: "weekly", period: "5y", factor: "DGS10", market_control: "SPY", lag: 0 }, "DGS10 · weekly", 2, 1, 1,
    [{ ticker: "AAA", side: "long", date: "2026-12-18", found: "▲ rolling β to DGS10 at a high (96th pctile)", detail: "rolling β -2.10 (range -9.40 … -1.80, median -5.20) · ctrl SPY" },
      { ticker: "GLOB", side: "short", date: "2026-12-18", found: "▼ rolling β to DGS10 at a low (4th pctile)", detail: "rolling β -8.90 (range -9.40 … -1.80, median -5.20) · ctrl SPY" }], undefined]);
  // A monthly series read on weekly bars is read on months, as the page does; the id is the catalog's own spelling.
  const m = (await call({ factor: "cpiaucsl", market_control: "none", lag: 2, regime_window: 4, period: "all" })).data;
  assert.deepEqual([last().spec.settings, last().spec.factorName, m.configuration, m.asked, /CPIAUCSL prints monthly/.test(m.caution)], [
    { factorSource: "macro", macroId: "CPIAUCSL", factorTicker: "TLT", factorMeta: { id: "CPIAUCSL", label: "Consumer Price Index", category: "Inflation", unit: "index", freq: "M", cached: true, lastUpdate: null, lastObs: "2026-11-01" },
      effFreq: "monthly", marketSym: null, lag: 2, lookback: "all", effRoll: 36, effRegime: 4 }, "CPIAUCSL", "CPIAUCSL · monthly",
    { page: "macrosens", names: 2, frequency: "weekly", period: "all", factor: "CPIAUCSL", market_control: "none", lag: 2, regime_window: 4 }, true]);
  // A symbol as the factor, a symbol of one's own as the control, quarters, a typed window.
  const t = (await call({ factor_ticker: "hyg", market_control: "iwm", frequency: "quarterly", period: "10y", roll_window: 16, side: "long" })).data;
  assert.deepEqual([last().spec.settings, last().spec.factorName, t.configuration, t.asked, t.matching, t.rows.length], [
    { factorSource: "ticker", macroId: "DGS10", factorTicker: "HYG", factorMeta: null, effFreq: "quarterly", marketSym: "IWM", lag: 0, lookback: "10y", effRoll: 16, effRegime: 2 }, "HYG", "HYG · quarterly",
    { page: "macrosens", names: 2, frequency: "quarterly", period: "10y", factor_ticker: "HYG", market_control: "IWM", lag: 0, roll_window: 16 }, 1, 1]);
  assert.equal((await call({ frequency: "daily", market_control: "vnq" })).data.asked.market_control, "VNQ");
  assert.deepEqual([last().spec.settings.effFreq, last().spec.settings.marketSym, last().spec.settings.effRoll, last().spec.settings.effRegime], ["daily", "VNQ", 252, 126]);
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ factor: "NOPE" }, /factor: no series "NOPE" in the macro catalog \(macro_series lists them\)/], [{ factor_ticker: "spy" }, /the factor is also the market control/], [{ lag: 30 }, /lag/], [{ roll_window: 5 }, /roll_window/],
    [{ regime_window: 0 }, /regime_window/], [{ y_metric: "P/FFO" }, /no setting "y_metric"/], [{ period: "2y" }, /macrosens has no "2y" period: one of 1y, 3y, 5y, 10y, all/],
    [{ fired: "latest_bar" }, /macrosens takes no fired or within_bars: it lists the names whose rolling β stands in the top or bottom tenth of its own history now/]] as [Record<string, unknown>, RegExp][])
    assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  // Quarters are this page's alone: another page refuses them.
  const other = await c.callTool({ name: "research_screen", arguments: { page: "rsi", tickers: ["AAA"], frequency: "quarterly" } }) as { content: { text: string }[]; isError?: boolean };
  assert.match(other.isError ? other.content[0].text : "", /rsi has no quarterly frequency: the page offers daily and weekly and monthly/);
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "macrosens" } })) as { content: { text: string }[] }).content[0].text).screen;
  assert.deepEqual([pg.run_with, pg.every_run.frequencies, pg.every_run.periods, pg.every_run.period, pg.every_run.frequency, Object.keys(pg.settings), pg.settings.factor.default, pg.settings.market_control.default],
    ["research_screen", ["daily", "weekly", "monthly", "quarterly"], ["1y", "3y", "5y", "10y", "all"], "5y", "weekly", ["factor", "factor_ticker", "market_control", "lag", "roll_window", "regime_window"], "DGS10", "SPY"]);
  await c.close();
});

test("research_screen, Levels & Trendlines: the page's own saved spec for the detectors asked for, and the window as the page's Lookback", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "levels", tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}), ...(side ? { side } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 2100, hits: [
    { key: "AAA|level|Horizontal|up|2026-12-22", subject: "AAA", label: "▲ Horizontal break", direction: 1, date: "2026-12-22", detail: "level 41.20 · close 41.85 · now 2.1% away · score 0.81 · vol 1.6×" },
    { key: "GLOB|trendline|Trendline (support)|down|2026-12-18", subject: "GLOB", label: "▼ Trendline (support) break", direction: -1, date: "2026-12-18", detail: "line 96.40 · close 95.10 · pivots 2026-09-03 → 2026-11-12 · now -2.4% away" }] };
  const openSr = { ...LEVELS_SR_CONFIG, tolerancePct: 0.005, bounceThresholdPct: 0.015, bounceLookahead: 5, holdBars: 5, minTouches: 3, pivotLeft: 5, pivotRight: 5, enableHorizontal: true, enableMA: true, enableFib: true, maTypes: LEVELS_SR_CONFIG.maTypes, maPeriods: [20, 50, 100, 200] };
  const openTl = { tvPivotPeriod: 20, tvPivotCount: 3, tvMaxLines: 3, tvTolPct: 0, tvKeepBrokenBars: 250, topN: 3, filterBrokenLines: false };

  // The page's defaults: every detector but the MACD levels, three years of daily bars, breaks within 20 bars.
  const d = (await call({})).data;
  assert.deepEqual([last().screenId, last().spec], ["levels-breakouts", {
    items: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }], universe: { kind: "list" }, datePreset: "3y", dateRange: null,
    params: { anyLevelScan: true, scanTrendlines: true, scanDonchian: true, donchianNs: [20, 55, 252], scanSqueeze: true, squeezePctile: 20, scanPatterns: true, patternSens: 60, breakPctUi: 0.5, includeCurrent: false, scanHorizontal: true, scanMacdSr: false,
      macdSrConfig: { fast: 12, slow: 26, signal: 9, oscMa: "EMA", sigMa: "EMA", breakRule: "wick" }, lookback: 20, timeframe: "daily", srConfig: openSr, trendlineConfig: openTl, topN: 3, minScore: 0, source: "universe" } }]);
  assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows], [
    { page: "levels", names: 2, frequency: "daily", period: "3y", detectors: ["horizontal", "ma_levels", "fib_levels", "trendlines", "donchian", "squeeze", "patterns"], break_pct: 0.5, min_score: 0, donchian_lengths: [20, 55, 252], squeeze_pctile: 20,
      pattern_sensitivity: 60, ma_types: LEVELS_SR_CONFIG.maTypes, ma_periods: [20, 50, 100, 200], top_lines: 3, fired: "recent", within_bars: 20 }, "Levels breakouts · universe (2)", 2, 1, 1,
    [{ ticker: "AAA", side: "long", fired_on: "2026-12-22", found: "▲ Horizontal break", detail: "level 41.20 · close 41.85 · now 2.1% away · score 0.81 · vol 1.6×" },
      { ticker: "GLOB", side: "short", fired_on: "2026-12-18", found: "▼ Trendline (support) break", detail: "line 96.40 · close 95.10 · pivots 2026-09-03 → 2026-11-12 · now -2.4% away" }]]);
  // The newest bar alone is the page's Lookback of 1; a window is its Lookback in bars.
  assert.deepEqual([(await call({ fired: "latest_bar" })).data.asked.fired, last().spec.params.lookback, (await call({ within_bars: 5, frequency: "monthly", period: "10y" })).data.asked.within_bars, last().spec.params.lookback, last().spec.params.timeframe, last().spec.datePreset],
    ["latest_bar", 1, 5, 5, "monthly", "10y"]);
  // One kind of detector alone names the screen as the page names it; what was asked becomes the page's state.
  const only = async (args: Record<string, unknown>) => (await call({ horizontal: false, ma_levels: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false, ...args })).data.configuration;
  assert.deepEqual([await only({ trendlines: true }), await only({ horizontal: true }), await only({ macd_levels: true }), await only({ squeeze: true })], ["Trendline breaks · universe (2)", "Level breaks · universe (2)", "MACD S/R breaks · universe (2)", "Levels breakouts · universe (2)"]);
  const q = (await call({ fib_levels: false, patterns: false, donchian_lengths: "252, 20", squeeze_pctile: 10, macd_levels: true, macd_fast: 8, macd_slow: 21, macd_signal: 5, macd_osc_ma: "SMA", macd_break: "close", break_pct: 1.25, min_score: 0.4, top_lines: 5,
    sr_tolerance_pct: 1, sr_bounce_pct: 3, sr_bounce_lookahead: 8, sr_hold_bars: 4, sr_min_touches: 2, sr_pivot_left: 7, sr_pivot_right: 6, ma_types: ["EMA", "KAMA"], ma_periods: "200,50", line_pivot_period: 10, line_pivot_count: 4, line_tolerance_pct: 0.5,
    hide_broken_lines: true, pattern_sensitivity: 40 })).data;
  assert.deepEqual([last().spec.params, q.asked.detectors, q.asked.macd, q.asked.ma_periods, "pattern_sensitivity" in q.asked], [{
    anyLevelScan: true, scanTrendlines: true, scanDonchian: true, donchianNs: [20, 252], scanSqueeze: true, squeezePctile: 10, scanPatterns: false, patternSens: 40, breakPctUi: 1.25, includeCurrent: false, scanHorizontal: true, scanMacdSr: true,
    macdSrConfig: { fast: 8, slow: 21, signal: 5, oscMa: "SMA", sigMa: "EMA", breakRule: "close" }, lookback: 20, timeframe: "daily",
    srConfig: { ...openSr, tolerancePct: 0.01, bounceThresholdPct: 0.03, bounceLookahead: 8, holdBars: 4, minTouches: 2, pivotLeft: 7, pivotRight: 6, enableFib: false, maTypes: ["EMA", "KAMA"], maPeriods: [50, 200] },
    trendlineConfig: { ...openTl, tvPivotPeriod: 10, tvPivotCount: 4, tvTolPct: 0.005, topN: 5, filterBrokenLines: true }, topN: 5, minScore: 0.4, source: "universe" },
    ["horizontal", "ma_levels", "trendlines", "donchian", "squeeze", "macd_levels"], "8/21/5, close", [50, 200], false]);
  const tries = site.tryPosts.length;
  for (const [args, why] of [[{ horizontal: false, ma_levels: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false }, /no detector is switched on/], [{ donchian_lengths: "20, 100" }, /donchian_lengths: any of 20, 55, 252/],
    [{ ma_periods: "30" }, /ma_periods: any of 10, 20, 50, 100, 150, 200/], [{ ma_periods: " " }, /ma_periods/], [{ ma_types: ["VWMA"] }, /ma_types/], [{ macd_fast: 30 }, /macd_fast has to be under macd_slow/], [{ break_pct: 11 }, /break_pct/], [{ min_score: 2 }, /min_score/],
    [{ within_bars: 0 }, /within_bars counts from 1 here/], [{ period: "all" }, /levels has no "all" period: one of 3m, 6m, 1y, 2y, 3y, 5y, 10y/], [{ frequency: "quarterly" }, /levels has no quarterly frequency/], [{ metric: "P/FFO" }, /no setting "metric"/]] as [Record<string, unknown>, RegExp][])
    assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "levels" } })) as { content: { text: string }[] }).content[0].text).screen;
  assert.deepEqual([pg.run_with, pg.every_run.fired, pg.every_run.within_bars, pg.every_run.fired_choices, pg.every_run.period, pg.every_run.periods, Object.keys(pg.settings).length, pg.settings.macd_levels.default, pg.settings.ma_types.type],
    ["research_screen", "recent", 20, ["recent", "latest_bar"], "3y", ["3m", "6m", "1y", "2y", "3y", "5y", "10y"], 33, false, "a list of text"]);
  await c.close();
});

test("research_screen, the Valuation Screener: each tab's own saved spec, the names with their peer class, and a tab under its page", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "HELD", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}), ...(side ? { side } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;

  // ── Premium ÷ Discount: each name with its peer class off its workbook row; a name off the workbook has none.
  site.tryOutcome = { ok: true, ms: 900, hits: [
    { key: "AAA|Attractive", subject: "AAA", label: "Attractive vs Office REITs (P/FFO FY2 vs Dividend Yield)", direction: 1, detail: "premium gap -6.2 · growth gap 0.4 · score 1.31 · premium low for its growth gap" },
    { key: "HELD|Expensive", subject: "HELD", label: "Expensive vs Retail REITs (P/FFO FY2 vs Dividend Yield)", direction: -1, detail: "premium gap 8.0 · growth gap -0.2 · score -1.10 · premium high for its growth gap" }] };
  const d = (await call("valscreen", { growth_metric: "Dividend Yield" })).data;
  assert.deepEqual([last().screenId, last().spec], ["pd-screener", {
    // HELD's class is the one it was reclassified to (the saved override), as the tab reads it.
    items: [{ ticker: "AAA", name: "Alpha Realty", subindustry: "Office REITs" }, { ticker: "HELD", name: "Held On Workbook", subindustry: "Office REITs" }, { ticker: "GLOB", name: "GLOB" }],
    settings: { peerDimension: "subindustry", valuationMetricSel: "P/FFO FY2", growthMetricSel: "Dividend Yield", sigmaFactor: 0.2 }, verdicts: ["Attractive", "Expensive"], colFilters: {} }]);
  assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows[0], d.rows[1].side], [
    { page: "valscreen", names: 3, frequency: "daily", valuation_metric: "P/FFO FY2", growth_metric: "Dividend Yield", peers_by: "subindustry", band: 0.2, verdict: "all" }, "P/FFO FY2 vs Dividend Yield · Attractive/Expensive", 2, 1, 1,
    { ticker: "AAA", side: "long", found: "Attractive vs Office REITs (P/FFO FY2 vs Dividend Yield)", detail: "premium gap -6.2 · growth gap 0.4 · score 1.31 · premium low for its growth gap" }, "short"]);
  const q = (await call("valscreen", { valuation_metric: "Dividend Yield", growth_metric: "P/FFO FY2", peers_by: "sector", band: 0.5, verdict: "Neutral" })).data;
  assert.deepEqual([last().spec.settings, last().spec.verdicts, last().spec.items[0], q.configuration], [{ peerDimension: "sector", valuationMetricSel: "Dividend Yield", growthMetricSel: "P/FFO FY2", sigmaFactor: 0.5 }, ["Neutral"],
    { ticker: "AAA", name: "Alpha Realty", sector: "Real Estate" }, "Dividend Yield vs P/FFO FY2 · Neutral"]);
  let tries = site.tryPosts.length;
  // The growth metric the tab opens on isn't in this workbook: the screen says so and runs nothing.
  for (const [args, why] of [[{}, /growth_metric: no workbook name carries "FY2 FFO Growth" \(list_metrics gives the exact names\)/], [{ valuation_metric: "P/E", growth_metric: "Dividend Yield" }, /valuation_metric: no workbook name carries "P\/E"/],
    [{ growth_metric: "Dividend Yield", band: 0.01 }, /band/], [{ growth_metric: "Dividend Yield", verdict: "Cheap" }, /verdict/], [{ growth_metric: "Dividend Yield", peers_by: "country" }, /peers_by/],
    [{ growth_metric: "Dividend Yield", period: "5y" }, /valscreen takes no period: the tab has no date range/], [{ growth_metric: "Dividend Yield", frequency: "weekly" }, /valscreen has no weekly frequency: the page offers daily/],
    [{ growth_metric: "Dividend Yield", fired: "latest_bar" }, /valscreen takes no fired or within_bars: it lists the names whose verdict now is one asked for/]] as [Record<string, unknown>, RegExp][])
    assert.match((await call("valscreen", args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);

  // ── Attribution: the preset's condition, the tab's settings, the names as a frozen list.
  site.tryOutcome = { ok: true, ms: 1500, hits: [{ key: "AAA|compression|2026-12-21", subject: "AAA", label: "entered Compression", direction: 0, date: "2026-12-21", detail: "FFO FY2 · mult -6.1% · est 1.8% · own hist 14× median 2.2%" }] };
  const a = (await call("valattr", {})).data;
  assert.deepEqual([last().screenId, last().spec], ["attribution-screener", { targets: ["AAA", "HELD", "GLOB"], universe: { kind: "list" }, groupField: "subindustry", basisMode: "auto", basisPeriod: "FY2", windowDays: 63, threshold: 0.6, horizon: 63,
    measure: "peers", lookbackYears: null, cond: ATTR_PRESETS[0].cond, enterDays: 5 }]);
  assert.deepEqual([a.asked, a.configuration, a.firing, a.long, a.short, a.rows], [
    { page: "valattr", names: 3, frequency: "daily", period: "all", preset: "compression", basis: "auto", basis_period: "FY2", window_days: 63, threshold: 0.6, horizon_days: 63, measure: "peers", group_by: "subindustry" }, "Compression", 1, 0, 0,
    [{ ticker: "AAA", date: "2026-12-21", found: "entered Compression", detail: "FFO FY2 · mult -6.1% · est 1.8% · own hist 14× median 2.2%" }]]);
  const b = (await call("valattr", { preset: "xderate", basis: "EPRA", basis_period: "LTM", window_days: 252, threshold: 0.8, horizon_days: 126, measure: "drift", group_by: "industry", period: "5y" })).data;
  assert.deepEqual([last().spec, b.configuration, b.asked.period], [{ targets: ["AAA", "HELD", "GLOB"], universe: { kind: "list" }, groupField: "industry", basisMode: "EPRA", basisPeriod: "LTM", windowDays: 252, threshold: 0.8, horizon: 126, measure: "drift",
    lookbackYears: 5, cond: ATTR_PRESETS.find((x) => x.key === "xderate")!.cond, enterDays: 5 }, "Extreme de-rating", "5y"]);
  tries = site.tryPosts.length;
  for (const [args, why] of [[{ preset: "custom" }, /preset/], [{ window_days: 30 }, /window_days: one of 21, 63, 126, 252/], [{ horizon_days: 5 }, /horizon_days: one of 21, 63, 126, 252/], [{ threshold: 1 }, /threshold/], [{ basis: "NAV" }, /basis/],
    [{ measure: "sector" }, /measure/], [{ period: "3y" }, /valattr has no "3y" period: one of 5y, 10y, all/], [{ frequency: "weekly" }, /valattr has no weekly frequency: the page offers daily/], [{ within_bars: 3 }, /valattr takes no fired or within_bars: it lists the names that entered a state within 5 bars/],
    [{ states: ["compression"] }, /no setting "states"/]] as [Record<string, unknown>, RegExp][]) assert.match((await call("valattr", args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);

  // research_pages shows the page's two screens: its own, and the tab, by either key.
  const pages = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  const pg = await pages("valscreen"), viaTab = await pages("valattr");
  assert.deepEqual([pg.page, pg.screen.page, pg.screen.run_with, Object.keys(pg.screen.settings), pg.screen.every_run.frequencies, pg.screen_tabs.map((t: { page: string }) => t.page), pg.screen_tabs[0].name, Object.keys(pg.screen_tabs[0].settings),
    pg.screen_tabs[0].every_run.periods, pg.screen_tabs[0].settings.preset.default, viaTab.page, viaTab.screen_tabs[0].page], [
    "valscreen", "valscreen", "research_screen", ["valuation_metric", "growth_metric", "peers_by", "band", "verdict"], ["daily"], ["valattr"], "Attribution",
    ["preset", "basis", "basis_period", "window_days", "threshold", "horizon_days", "measure", "group_by"], ["5y", "10y", "all"], "compression", "valscreen", "valattr"]);
  assert.equal((await pages("rsi")).screen_tabs, undefined, "a page with one screen lists no tabs");
  await c.close();
});

test("research_screen, the Stock Screener: conditions as the editor row builds them, the names the run takes, and the verdict filter", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "stock", tickers: tickers ?? ["AAA", "HELD", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 700, hits: [{ key: "AAA", subject: "AAA", label: "matches RSI(14) of close < 30", detail: "RSI(14) of close < 30: 27.41" }] };

  // A price condition reads every name: the one off the workbook goes as price-only, as the page marks it.
  const rsi = [{ metric: "close", indicator: "RSI", is: "<", value: 30 }];
  const d = (await call({ conditions: rsi })).data;
  const rsiCond = { id: "c1", leftMetric: "close", operator: "<", rightType: "value", rightValue: 30, lookbackDays: 252, unitsV: 2, leftIndicator: { type: "RSI", period: 14 } };
  assert.deepEqual([last().screenId, last().spec], ["stock-screener", { tickers: [{ ticker: "AAA", subindustry: "Office REITs" }, { ticker: "HELD", subindustry: "Office REITs" }, { ticker: "GLOB", priceOnly: true }],
    conditions: [rsiCond], labels: ["RSI(14) of close < 30"], rv: null }]);
  assert.deepEqual([d.asked, d.configuration, d.caution, d.firing, d.long, d.short, d.rows], [{ page: "stock", names: 3, frequency: "daily", conditions: rsi, rv_filter: "all" }, "RSI(14) of close < 30", undefined, 1, 0, 0,
    [{ ticker: "AAA", found: "matches RSI(14) of close < 30", detail: "RSI(14) of close < 30: 27.41" }]]);

  // Every right side, "any in" a stretch, the call's bars with one condition on its own, and the verdict filter. A
  // workbook metric leaves the name off the workbook out, and the answer says so.
  const three = [{ metric: "P/FFO FY2", is: "<", percentile: 20, percentile_days: 504 },
    { metric: "close", indicator: "SMA", indicator_period: 50, is: "crosses_above", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 200, any_within_days: 63, bars: "daily" },
    { metric: "Dividend Yield", is: ">=", value: 4.5 }];
  const e = (await call({ conditions: three, frequency: "weekly", rv_filter: "attractive", rv_peers_by: "industry", rv_growth_metric: "Dividend Yield", rv_band: 0.25 })).data;
  const labels = ["[W] P/FFO FY2 < 20th pctile (2Y)", "SMA(50) of close crosses ↑ SMA(200) of close (any in 3M)", "[W] Dividend Yield ≥ 4.5"];
  assert.deepEqual(last().spec, { tickers: [{ ticker: "AAA", industry: "Equity REITs" }, { ticker: "HELD", industry: "Equity REITs" }],
    conditions: [
      // What an edit doesn't touch stays as a new condition has it (its value of 15).
      { id: "c1", leftMetric: "P/FFO FY2", operator: "<", rightType: "percentile", rightValue: 15, lookbackDays: 504, unitsV: 2, rightPercentile: 20, freq: "weekly" },
      { id: "c2", leftMetric: "close", operator: "crosses_above", rightType: "metric", rightValue: 15, lookbackDays: 252, unitsV: 2, leftIndicator: { type: "SMA", period: 50 }, rightMetric: "close", rightIndicator: { type: "SMA", period: 200 },
        lookbackMode: "preset", lookbackPresetDays: 63 },
      { id: "c3", leftMetric: "Dividend Yield", operator: ">=", rightType: "value", rightValue: 4.5, lookbackDays: 252, unitsV: 2, freq: "weekly" },
    ], labels, rv: { filter: "attractive", dimension: "industry", valMetric: "P/FFO FY2", growthMetric: "Dividend Yield", band: 0.25 } });
  assert.equal(e.caution, "a condition here reads a workbook metric, so names off the workbook were left out before the screen ran, as the page leaves them out; any_within_days reads a series' own last bars: a name whose series stopped is still read on them, so check a row's date");
  assert.deepEqual([e.asked, e.configuration, /names off the workbook were left out/.test(e.caution)], [
    { page: "stock", names: 3, frequency: "weekly", conditions: three, rv_filter: "attractive", rv_peers_by: "industry", rv_valuation_metric: "P/FFO FY2", rv_growth_metric: "Dividend Yield", rv_band: 0.25 }, labels.join(" ∧ ").slice(0, 80), true]);

  // A template, as the page loads it, on the call's bars; an indicator's period opens on the indicator's own.
  const t = (await call({ template: "RSI Oversold", frequency: "monthly" })).data;
  assert.deepEqual([last().spec.conditions, last().spec.labels, last().spec.tickers.length, t.asked, t.configuration], [[{ ...rsiCond, freq: "monthly" }], ["[M] RSI(14) of close < 30"], 3,
    { page: "stock", names: 3, frequency: "monthly", template: "RSI Oversold", rv_filter: "all" }, "[M] RSI(14) of close < 30"]);
  assert.equal((await call({ template: "Value + Yield" })).data.caution, "a condition here reads a workbook metric, so names off the workbook were left out before the screen ran, as the page leaves them out");
  assert.deepEqual([last().spec.conditions.map((x: { id: string; leftMetric: string; rightValue: number; unitsV: number }) => [x.id, x.leftMetric, x.rightValue, x.unitsV]), last().spec.tickers.map((x: { ticker: string }) => x.ticker)],
    [[["c1", "P/FFO FY2", 14, 2], ["c2", "Dividend Yield", 4, 2]], ["AAA", "HELD"]]);
  // A price field needs no workbook name to carry it.
  assert.equal((await call({ conditions: [{ metric: "volume", is: ">", versus_metric: "Volume", versus_indicator: "SMA" }] })).error, null);
  assert.deepEqual([last().spec.conditions[0].leftMetric, last().spec.conditions[0].rightMetric, last().spec.tickers.length], ["volume", "Volume", 3]);
  await call({ conditions: [{ metric: "close", indicator: "ATR", is: ">", versus_metric: "close", versus_indicator: "BB Upper" }] });
  assert.deepEqual([last().spec.conditions[0].leftIndicator, last().spec.conditions[0].rightIndicator], [{ type: "ATR", period: 14 }, { type: "BB Upper", period: 20 }]);

  // What can't be read as a row would hold it is refused, and nothing runs.
  const tries = site.tryPosts.length;
  const ok = { metric: "close", is: "<", value: 1 };
  for (const [args, why] of [
    [{}, /give conditions, or a template, one of the two/], [{ conditions: [ok], template: "High Yield" }, /give conditions, or a template, one of the two/], [{ template: "Nope" }, /template/],
    [{ conditions: [{ metric: "close", is: "<" }] }, /conditions\[0\]: give one right side: value, versus_metric or percentile/], [{ conditions: [ok, { ...ok, percentile: 20 }] }, /conditions\[1\]: give one right side/],
    [{ conditions: [{ ...ok, indicator_period: 9 }] }, /conditions\[0\]: indicator_period goes with indicator/], [{ conditions: [{ ...ok, versus_indicator: "SMA" }] }, /versus_indicator goes with versus_metric/],
    [{ conditions: [{ metric: "close", is: "<", versus_metric: "close", versus_indicator_period: 9 }] }, /versus_indicator_period goes with versus_indicator/], [{ conditions: [{ ...ok, percentile_days: 252 }] }, /percentile_days goes with percentile/],
    [{ conditions: [{ metric: "close", is: "<", percentile: 20, percentile_days: 100 }] }, /conditions\.0\.percentile_days: one of 21, 63, 126, 252, 504, 1260/], [{ conditions: [{ ...ok, any_within_days: 30 }] }, /any_within_days: one of 21, 63, 126, 252, 504, 1260, 99999/],
    [{ conditions: [{ ...ok, is: "==" }] }, /conditions\.0\.is/], [{ conditions: [{ ...ok, indicator: "None" }] }, /conditions\.0\.indicator/], [{ conditions: [{ ...ok, sourceType: "alert" }] }, /conditions/],
    [{ conditions: [{ metric: "close", is: "<", percentile: 100 }] }, /percentile/], [{ conditions: Array.from({ length: 9 }, () => ok) }, /conditions/], [{ conditions: [] }, /conditions/],
    [{ conditions: [{ ...ok, metric: "P/E" }] }, /conditions\[0\]\.metric: no workbook name carries "P\/E" \(list_metrics gives the exact names; price fields are close, open, high, low, volume\)/],
    [{ conditions: [{ metric: "close", is: ">", versus_metric: "NAV" }] }, /conditions\[0\]\.versus_metric: no workbook name carries "NAV"/],
    // The verdict's metrics are read only when the filter is on: its opening growth metric isn't in this workbook.
    [{ conditions: [ok], rv_filter: "expensive" }, /rv_growth_metric: no workbook name carries "FY2 FFO Growth"/], [{ conditions: [ok], rv_band: 0.3 }, /rv_band: one of 0.25, 0.5, 0.75, 1/], [{ conditions: [ok], rv_filter: "cheap" }, /rv_filter/],
    [{ conditions: [ok], period: "1y" }, /stock takes no period: a condition reads the latest bar, or any bar within its own any_within_days/], [{ conditions: [ok], fired: "latest_bar" }, /stock takes no fired or within_bars/],
    [{ conditions: [ok], within_bars: 3 }, /stock takes no fired or within_bars/], [{ conditions: [ok], frequency: "quarterly" }, /stock has no quarterly frequency/],
  ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
  assert.equal(site.tryPosts.length, tries);

  // research_pages lists a condition's fields, each by what it takes.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "stock" } })) as { content: { text: string }[] }).content[0].text);
  const each = pg.screen.settings.conditions.each;
  assert.deepEqual([pg.page, pg.screen.run_with, Object.keys(pg.screen.settings), pg.screen.settings.conditions.type, Object.keys(each), each.is, each.value, each.indicator.choices.length, each.indicator.choices.includes("None"), each.percentile_days.type,
    pg.screen.settings.rv_band, pg.screen.settings.template.choices.length, pg.screen.every_run.period], [
    "stock", "research_screen", ["template", "conditions", "rv_filter", "rv_peers_by", "rv_valuation_metric", "rv_growth_metric", "rv_band"], "a list of objects",
    ["metric", "indicator", "indicator_period", "is", "value", "versus_metric", "versus_indicator", "versus_indicator_period", "percentile", "percentile_days", "any_within_days", "bars"],
    { choices: [">", "<", ">=", "<=", "crosses_above", "crosses_below"], type: "choice" }, { type: "number" }, 24, false, "number",
    { default: 0.5, type: "number", what: pg.screen.settings.rv_band.what }, 10, "none: a condition reads the latest bar, or any bar within its own any_within_days"]);
  await c.close();
});

test("research_screen, Universal Hit-Rate: the page's Run builds the library first, then the setups firing now are read from it", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page: "universal", tickers: tickers ?? ["AAA", "CCC", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const setup = (subject: string, signalId: string, direction: string, firingNow = true) => ({ key: `${subject}|${signalId}|p|${direction}`, subject, mode: "single", family: "technical", signalId, signalLabel: "RSI oversold", presetId: "p", paramsLabel: "(14, 30)",
    direction, horizon: "3M", hitRate: 0.7, winRate: 0.6, avgReturn: 4.2, medianReturn: 3.9, tStat: 2.4, occurrences: 31, freqPerYear: 4.4, firstSignalDate: "2015-03-02", lastSignalDate: "2026-12-22", lastSignalBarsAgo: 2, firingNow,
    allHorizons: [], recentSignalDates: [] });
  const lib = [setup("AAA", "tech.rsi_os", "long"), setup("AAA", "tech.macd_x", "short", false), setup("CCC", "tech.rsi_os", "long"), setup("GLOB", "tech.rsi_os", "long", false)];
  const resolved = { ...UNIVERSAL_SETTINGS, enabledSignalIds: ["tech.rsi_os", "tech.macd_x"] };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-universal-sweep"] = { rows: lib, settings: resolved, names: 3, signals: 2 };
  site.tryOutcome = { ok: true, ms: 1200, hits: [
    { key: "AAA|tech.rsi_os|p|long|2026-12-22", subject: "AAA", label: "▲ RSI oversold (14, 30) (long)", direction: 1, date: "2026-12-22", detail: "3M hit 70% · avg 4.20% · t 2.4 · 31 times · 2 bars ago" },
    { key: "CCC|tech.rsi_os|p|long|2026-12-22", subject: "CCC", label: "▲ RSI oversold (14, 30) (long)", direction: 1, date: "2026-12-22", detail: "3M hit 70% · avg 4.20% · t 2.4 · 31 times · 2 bars ago" }] };
  try {
    // The page's opening settings: the sweep on the names (the one off the workbook as price-only), then the nightly
    // kind on the library it answered, slim, with the settings the rows were built with.
    const d = (await call({})).data;
    const [sweep, screen] = site.tryPosts as Post[];
    assert.deepEqual([site.tryPosts.length, sweep.screenId, sweep.spec, screen.screenId, screen.spec], [2, "research-universal-sweep", { tickers: ["AAA", "CCC", "GLOB"], priceOnly: ["GLOB"], settings: UNIVERSAL_SETTINGS },
      "universal-screener", { rows: lib, settings: resolved }]);
    assert.deepEqual([d.asked, d.configuration, d.firing, d.long, d.short, d.rows[0]], [
      { page: "universal", names: 3, frequency: "daily", horizon: "3M", hit_rate_pct: 50, target_pct: 5, qualified_setups: 4, names_with_one: 3 }, "4 setups", 2, 2, 0,
      { ticker: "AAA", side: "long", date: "2026-12-22", found: "▲ RSI oversold (14, 30) (long)", detail: "3M hit 70% · avg 4.20% · t 2.4 · 31 times · 2 bars ago" }]);

    // Neither run is forced again unless asked: `fresh` goes to the library's run and to the screen's.
    assert.deepEqual([sweep.fresh === true, screen.fresh === true], [false, false]);
    site.tryPosts.length = 0;
    await c.callTool({ name: "research_screen", arguments: { page: "universal", tickers: ["AAA", "CCC", "GLOB"], fresh: true } });
    assert.deepEqual((site.tryPosts as Post[]).map((x) => [x.screenId, x.fresh]), [["research-universal-sweep", true], ["universal-screener", true]]);

    // Weekly bars take the page's weekly knobs (its own switch), and each value given is set as the page's inputs set it.
    site.tryPosts.length = 0;
    await call({ frequency: "weekly", horizon: "6M", hit_rate_pct: 62.5, target_pct: 8, min_occurrences: 12, firing_within_bars: 3, families: ["technical", "valuation"], signals: ["tech.rsi_os"] });
    assert.deepEqual((site.tryPosts[0] as Post).spec.settings, { ...UNIVERSAL_SETTINGS, barMode: "weekly", cooldown: 2, firingLookbackBars: 3, freqFloorPerYear: 2, valuationFreqFloorPerYear: 1, minOccurrences: 12,
      horizon: "6M", hitRateThreshold: 0.625, targetPct: 8, families: ["technical", "valuation"], enabledSignalIds: ["tech.rsi_os"] });
    site.tryPosts.length = 0;
    await call({ frequency: "monthly", horizon: "1M", min_per_year: 0.5 });
    assert.deepEqual((site.tryPosts[0] as Post).spec.settings, { ...UNIVERSAL_SETTINGS, barMode: "monthly", cooldown: 1, firingLookbackBars: 2, freqFloorPerYear: 0.5, valuationFreqFloorPerYear: 0.25, minOccurrences: 5, horizon: "1M" });

    // What the page wouldn't run is refused before anything does.
    let tries = site.tryPosts.length;
    for (const [args, why] of [[{ frequency: "monthly", horizon: "2W" }, /monthly bars have no 2W horizon: 1M or longer/], [{ frequency: "monthly" }, null], [{ horizon: "2M" }, /horizon/], [{ hit_rate_pct: 120 }, /hit_rate_pct/],
      [{ families: ["pair"] }, /families: one or more of technical, event, valuation, fundamental/], [{ families: [] }, /families/], [{ firing_within_bars: 0 }, /firing_within_bars/], [{ min_occurrences: 0 }, /min_occurrences/],
      [{ period: "5y" }, /universal takes no period: a setup's record is read over each name's whole history/], [{ fired: "latest_bar" }, /universal takes no fired or within_bars: firing_within_bars says/], [{ mode: "pair" }, /no setting "mode"/],
      [{ frequency: "quarterly" }, /universal has no quarterly frequency/]] as [Record<string, unknown>, RegExp | null][]) {
      const r = await call(args);
      if (why) { assert.match(r.error ?? "", why, JSON.stringify(args)); assert.equal(site.tryPosts.length, tries, JSON.stringify(args)); }
      else { assert.equal(r.error, null); tries = site.tryPosts.length; }
    }

    // A library that can't be screened: nothing qualified, or more setups than a screen re-detects. The screen isn't tried.
    for (const [rows, why] of [[[], /no setup qualified on these names: lower hit_rate_pct, min_occurrences or min_per_year, or read more signals/],
      [new Array(10001).fill(0).map((_, i) => ({ ...lib[0], key: `k${i}` })), /10001 setups qualified, over the 10000 a screen re-detects/]] as [unknown[], RegExp][]) {
      site.tryData["research-universal-sweep"] = { rows, settings: resolved };
      const before = site.tryPosts.length;
      assert.match((await call({ tickers: ["AAA", "BBB"], hit_rate_pct: rows.length ? 51 : 52 })).error ?? "", why);
      assert.deepEqual((site.tryPosts.slice(before) as Post[]).map((x) => x.screenId), ["research-universal-sweep"]);
    }

    // The library still being built: the answer says so, and the screen waits for it.
    delete site.tryData["research-universal-sweep"];
    let open!: () => void;
    site.tryGate = new Promise<void>((r) => { open = r; });
    const posts = site.tryPosts.length;
    const going = (await call({ tickers: ["AAA"], hit_rate_pct: 77 })).data;
    assert.deepEqual([going.running, going.configuration, /library is still being built/.test(going.note), going.rows, (site.tryPosts.slice(posts) as Post[]).map((x) => x.screenId)], [true, "its library is still being built", true, undefined, ["research-universal-sweep"]]);
    open(); site.tryGate = null;
  } finally { delete site.tryData["research-universal-sweep"]; site.tryGate = null; site.tryOutcome = { ok: true, ms: 1, hits: [] }; }

  // research_pages: the page's Screen, and that its library is built first.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "universal" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([pg.page, pg.screen.run_with, Object.keys(pg.screen.settings), pg.screen.settings.horizon.choices, pg.screen.settings.hit_rate_pct.default, pg.screen.settings.families.type, pg.screen.every_run.period],
    ["universal", "research_screen", ["horizon", "hit_rate_pct", "target_pct", "min_occurrences", "min_per_year", "firing_within_bars", "families", "signals"], ["1W", "2W", "1M", "3M", "6M", "1Y"], 50, "a list of text",
      "none: a setup's record is read over each name's whole history"]);
  await c.close();
});

test("research_evaluate: a page's Evaluate on the configuration its Screen takes, each name's record shaped from the run's own", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { page: "rsi", tickers: ["aaa", "GLOB", "CCC"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const tool = (await c.listTools()).tools.find((x) => x.name === "research_evaluate")!;
  assert.deepEqual([tool.annotations?.readOnlyHint, (tool.description ?? "").length >= 40 && (tool.description ?? "").length <= 1200], [true, true]);
  // The run's answer as the worker gives it: fractions for the rates, percent for the returns, every signal oldest first.
  const horizon = (h: string, count: number) => ({ horizon: h, count, hitRate: 0.6666666, winRate: 0.5, avgReturn: 2.123456, medianReturn: 1.5, stdReturn: 4.25, tStat: 1.23456, avgTrough: -3.14159 });
  const signal = (n: number, date: string) => ({ n, date, entry: 41.123456, returns: { "1W": 1.234567, "2W": -0.5, "1M": 3, "3M": n === 3 ? null : 7.5, "6M": null, "1Y": null }, hit: { "1W": false, "2W": false, "1M": true, "3M": n !== 3, "6M": false, "1Y": false } });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-rsi-evaluate"] = { asked: 3, rows: [
    { ticker: "AAA", bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 3, first: "2019-03-04", last: "2026-11-30", horizons: ["1W", "2W", "1M", "3M", "6M", "1Y"].map((h, i) => horizon(h, 3 - Math.floor(i / 2))),
      record: [signal(1, "2019-03-04"), signal(2, "2022-06-17"), signal(3, "2026-11-30")], total: 15.000001, totalOver: 2 },
    { ticker: "GLOB", none: true },
    { ticker: "CCC", bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: ["1W", "2W", "1M", "3M", "6M", "1Y"].map((h) => ({ ...horizon(h, 0), hitRate: 0, winRate: 0, avgReturn: 0, medianReturn: 0, stdReturn: 0, tStat: 0, avgTrough: 0 })),
      record: [], total: null, totalOver: 0 }] };
  try {
    // The page's own defaults: its Screen's configuration, the Evaluate tab's side, target and wait.
    const d = (await call({})).data;
    assert.deepEqual([last().screenId, last().fresh === true, last().spec], ["research-rsi-evaluate", false, {
      list: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }, { ticker: "CCC", name: "Gamma Towers" }], datePreset: "10y",
      settings: { frequency: "daily", evalSignalMode: "exit_oversold", evalRsiPeriod: 14, evalOsLevel: 30, evalObLevel: 70, evalSide: "long", targetReturn: 0.05, minHold: 0, inputMetric: null } }]);
    assert.deepEqual([d.asked, d.configuration, d.too_little_history, d.rows.map((r: { ticker: string }) => r.ticker)], [
      { page: "rsi", names: 3, frequency: "daily", period: "10y", side: "long", target_return_pct: 5, min_hold_bars: 0, rsi_period: 14, oversold: 30, overbought: 70, signal: "exit_oversold" },
      (await c.callTool({ name: "research_screen", arguments: { page: "rsi", tickers: ["AAA"] } }).then((r) => JSON.parse((r as { content: { text: string }[] }).content[0].text).configuration)), ["GLOB"], ["AAA", "CCC"]]);
    const row = d.rows[0];
    assert.deepEqual([row.bars, row.from, row.to, row.signals, row.first_signal, row.last_signal, row.total_3m_pct, row.total_over_signals], [2515, "2016-12-27", "2026-12-24", 3, "2019-03-04", "2026-11-30", 15, 2]);
    // Rates in percent, returns as they are, four figures.
    assert.deepEqual(row.horizons[0], { horizon: "1W", signals: 3, hit_rate_pct: 66.67, win_rate_pct: 50, avg_return_pct: 2.123, median_return_pct: 1.5, std_pct: 4.25, t_stat: 1.23, avg_worst_against_pct: -3.142 });
    assert.deepEqual(row.horizons.map((h: { horizon: string; signals: number }) => [h.horizon, h.signals]), [["1W", 3], ["2W", 3], ["1M", 2], ["3M", 2], ["6M", 1], ["1Y", 1]]);
    // The signals newest first, each with the horizons it hit; one too young for a horizon has no return there.
    assert.deepEqual(row.record, [
      { n: 3, date: "2026-11-30", entry: 41.123456, return_pct: { "1W": 1.235, "2W": -0.5, "1M": 3, "3M": null, "6M": null, "1Y": null }, hit: ["1M"] },
      { n: 2, date: "2022-06-17", entry: 41.123456, return_pct: { "1W": 1.235, "2W": -0.5, "1M": 3, "3M": 7.5, "6M": null, "1Y": null }, hit: ["1M", "3M"] },
      { n: 1, date: "2019-03-04", entry: 41.123456, return_pct: { "1W": 1.235, "2W": -0.5, "1M": 3, "3M": 7.5, "6M": null, "1Y": null }, hit: ["1M", "3M"] }]);
    assert.deepEqual([row.record_shown, d.rows[1].signals, d.rows[1].record, d.rows[1].total_3m_pct], [undefined, 0, [], null]);
    // Fewer signals shown: the newest, and the answer says how many; none: the table alone.
    const two = (await call({ signals: 2 })).data.rows[0];
    assert.deepEqual([two.record.map((x: { n: number }) => x.n), two.record_shown, two.signals], [[3, 2], 2, 3]);
    const three = (await call({ signals: 3 })).data.rows[0];
    assert.deepEqual([three.record.length, three.record_shown], [3, undefined], "every signal shown: nothing to say of a limit");
    assert.equal((await call({ signals: 0 })).data.rows[0].record, undefined);

    // What was asked reaches the page's state, each in its own units; the configuration is the Screen's.
    await call({ frequency: "weekly", period: "5y", side: "short", target_return_pct: 7.5, min_hold_bars: 10, fresh: true, settings: { signal: "overbought", rsi_period: 21, oversold: 25, overbought: 80 } });
    assert.deepEqual([last().fresh, last().spec.datePreset, last().spec.settings], [true, "5y", { frequency: "weekly", evalSignalMode: "overbought", evalRsiPeriod: 21, evalOsLevel: 25, evalObLevel: 80, evalSide: "short", targetReturn: 0.075, minHold: 10, inputMetric: null }]);

    // Refused before anything runs.
    const tries = site.tryPosts.length;
    // A configuration the page's Screen refuses is refused here in the Screen's words (RSI Regime has none of its own: one is lent to it).
    const lent = SCREENS.find((x) => x.key === "rsi")!;
    lent.refuse = (v) => (v.oversold === 33 ? "an oversold level of 33 is not one the page reads" : undefined);
    try {
      assert.match((await call({ settings: { oversold: 33 } })).error ?? "", /rsi's settings: an oversold level of 33 is not one the page reads/);
      assert.ok(!(await call({ settings: { oversold: 32 } })).error);
    } finally { delete lent.refuse; }
    assert.equal(site.tryPosts.length, tries + 1);
    site.tryPosts.length = tries;
    for (const [args, why] of [[{ settings: { signal: "nope" } }, /rsi's settings: signal/], [{ settings: { fast: 5 } }, /no setting "fast"\. Its settings are rsi_period, oversold, overbought, signal/], [{ tickers: [] }, /give tickers or a saved list/],
      [{ list: "My Office" }, /give tickers or a saved list/], [{ page: "valscreen" }, /page/], [{ frequency: "quarterly" }, /frequency/], [{ period: "7y" }, /period/], [{ side: "flat" }, /side/], [{ target_return_pct: 0 }, /target_return_pct/],
      [{ min_hold_bars: -1 }, /min_hold_bars/], [{ tickers: new Array(21).fill(0).map((_, i) => `T${i}`) }, /20/]] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries);
    // A saved list's members.
    await c.callTool({ name: "research_evaluate", arguments: { page: "rsi", list: "My Office" } });
    assert.deepEqual(last().spec.list.map((m: { ticker: string }) => m.ticker), ["AAA", "BBB"]);

    // Still running: the answer says so.
    delete site.tryData["research-rsi-evaluate"];
    let open!: () => void;
    site.tryGate = new Promise<void>((r) => { open = r; });
    const going = (await call({ tickers: ["BBB"], min_hold_bars: 3 })).data;
    assert.deepEqual([going.running, going.rows, /call research_evaluate again with the same arguments/.test(going.note), going.asked.min_hold_bars], [true, undefined, true, 3]);
    open(); site.tryGate = null;
  } finally { delete site.tryData["research-rsi-evaluate"]; site.tryGate = null; }

  // research_pages: the page's Evaluate with the Screen's settings and the tab's own opening values.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "rsi" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([pg.evaluate.run_with, Object.keys(pg.evaluate.settings), pg.evaluate.settings.signal.default, pg.evaluate.every_run, JSON.stringify(pg.evaluate.settings) === JSON.stringify(pg.screen.settings)], [
    "research_evaluate", ["rsi_period", "oversold", "overbought", "signal", "metric"], "exit_oversold",
    { frequency: "daily", frequencies: ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], period: "10y", periods: ["1y", "3y", "5y", "10y", "20y", "all"], side: "long", target_return_pct: 5, min_hold_bars: 0 }, true]);
  // A tab's Evaluate is listed under its hub page, named by the tab's own `page` (the Valuation Screener's is its
  // Attribution tab's study).
  const other = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "valscreen" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([other.page, other.evaluate.run_with, other.evaluate.page, other.screen.page, pg.evaluate.page], ["valscreen", "research_evaluate", "valattr", "valscreen", undefined]);

  // The registry and the lists agree: a page is in EVALUATE exactly when the coverage list names the tool for it, its
  // run is one the worker has, and its configuration is a Screen entry's.
  const research = (JSON.parse(fs.readFileSync("shared/mcpCoverage.json", "utf8")) as { research: Record<string, { evaluate?: { is: string; tools?: string[] } }> }).research;
  // (A tab's entry stands for its hub page, the coverage list's line.)
  assert.deepEqual(Object.entries(research).filter(([, v]) => v.evaluate?.tools?.includes("research_evaluate")).map(([key]) => key).sort(), EVALUATE.map((x) => SCREENS.find((q) => q.key === x.key)!.hub ?? x.key).sort());
  // Every page's Evaluate is run by a tool now: none is left to build.
  assert.deepEqual(Object.entries(research).filter(([, v]) => v.evaluate && v.evaluate.is !== "tool").map(([key]) => key), []);
  // A run of its own for each, but a page whose Evaluate is its Run's table: that one is its Screen's library run.
  for (const x of EVALUATE) assert.ok(RESEARCH[x.kind] && SCREENS.some((q) => q.key === x.key) && (x.table ? SCREENS.find((q) => q.key === x.key)!.library?.kind === x.kind : /^research-[a-z-]+-evaluate$/.test(x.kind)), x.key);
  const src = fs.readFileSync("server/mcp/researchEvaluate.ts", "utf8");
  const mods = [...src.matchAll(/from "@\/lib\/(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(mods.filter((m) => !/Defaults$/.test(m)), [], "the tool reads no client module but defaults");
  assert.deepEqual(impureDefaults(mods), [], "each defaults module loads types and other defaults modules only");
  await c.close();
});

test("research_evaluate, Slow Stochastic, TVA, Oscillators and ROC: each page's Evaluate tab's state from what was asked, one wait where the page has one, and the page's own note for a name it couldn't read", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { tickers: ["AAA"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const kinds = ["research-slow-stoch-evaluate", "research-tva-evaluate", "research-oscillators-evaluate", "research-roc-evaluate"];
  const row = { ticker: "AAA", bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  for (const k of kinds) site.tryData[k] = { asked: 1, rows: [row] };
  try {
    // Each page's defaults: its Screen's configuration with the Evaluate tab's side, the page's target and its wait.
    for (const [page, kind, settings, configuration] of [
      ["slowstoch", kinds[0], { freqKey: "daily", stochCloseOnly: false, evalSignalKind: "kd_cross_in_zone", evalKLength: 14, evalSmoothK: 3, evalSmoothD: 3, evalOBThr: 80, evalOSThr: 20, evalSide: "long", targetReturn: 0.05, minHold: 1 }, /^KD Zone\(14,3,3\) OB80\/OS20/],
      ["tva", kinds[1], { resampleMode: "daily", signalType: "regime", length: 20, smo: 5, mult: 5, threshold: 0.5, evalSide: "long", targetReturn: 0.05, minHold: 0 }, /20/],
      ["oscillators", kinds[2], { frequency: "daily", ht: "daily", closeOnlyRun: false, subMode: "stoch", stochSignalMode: "cross_out_of_band", stochK: 14, stochSmoothK: 3, stochSmoothD: 3, stochOS: 20, stochOB: 80,
        ewoFast: 5, ewoSlow: 34, ewoThreshPct: 0, evalSide: "long", targetReturn: 0.05, minHold: 0 }, /14/],
      ["roc", kinds[3], { frequency: "daily", timeframeMode: "daily", signalType: "zero_cross", period: 14, slowPeriod: 50, threshold: 0.05, slopeLookback: 5, evalSide: "long", targetReturn: 0.05, minHold: 1, inputMetric: null }, /14/],
    ] as [string, string, Record<string, unknown>, RegExp][]) {
      const d = (await call({ page })).data;
      assert.deepEqual([last().screenId, last().spec], [kind, { list: [{ ticker: "AAA", name: "Alpha Realty" }], datePreset: "10y", settings }], page);
      assert.match(d.configuration, configuration, page);
      assert.deepEqual([d.asked.page, d.asked.side, d.asked.target_return_pct, d.asked.min_hold_bars, d.rows.length], [page, "long", 5, settings.minHold, 1], page);
    }
    // What was asked reaches each page's state in the page's own words and units.
    await call({ page: "slowstoch", frequency: "weekly", period: "5y", side: "short", target_return_pct: 8, settings: { signal: "k_threshold", k_length: 21, smooth_k: 5, smooth_d: 1, overbought: 75, oversold: 25, close_only: true } });
    assert.deepEqual([last().spec.datePreset, last().spec.settings], ["5y", { freqKey: "weekly", stochCloseOnly: true, evalSignalKind: "k_threshold", evalKLength: 21, evalSmoothK: 5, evalSmoothD: 1, evalOBThr: 75, evalOSThr: 25, evalSide: "short", targetReturn: 0.08, minHold: 1 }]);
    await call({ page: "tva", frequency: "monthly", side: "short", target_return_pct: 2.5, min_hold_bars: 4, settings: { signal: "threshold_cross", length: 30, smoothing: 10, multiplier: 7, threshold: 0.9 } });
    assert.deepEqual(last().spec.settings, { resampleMode: "monthly", signalType: "threshold_cross", length: 30, smo: 10, mult: 7, threshold: 0.9, evalSide: "short", targetReturn: 0.025, minHold: 4 });
    await call({ page: "oscillators", frequency: "weekly", side: "short", min_hold_bars: 6, settings: { family: "ewo", ewo_fast: 8, ewo_slow: 21, ewo_threshold_pct: 0.5, stoch_signals: "k_crosses_d_in_zone", close_only: true, k_period: 5 } });
    assert.deepEqual(last().spec.settings, { frequency: "weekly", ht: "weekly", closeOnlyRun: true, subMode: "ewo", stochSignalMode: "k_crosses_d_in_zone", stochK: 5, stochSmoothK: 3, stochSmoothD: 3, stochOS: 20, stochOB: 80,
      ewoFast: 8, ewoSlow: 21, ewoThreshPct: 0.5, evalSide: "short", targetReturn: 0.05, minHold: 6 });
    await call({ page: "roc", frequency: "monthly", period: "all", settings: { signal: "fast_slow_cross", roc_period: 10, slow_period: 30, threshold_pct: 2, slope_lookback: 3 } });
    assert.deepEqual([last().spec.datePreset, last().spec.settings], ["all", { frequency: "monthly", timeframeMode: "monthly", signalType: "fast_slow_cross", period: 10, slowPeriod: 30, threshold: 0.02, slopeLookback: 3, evalSide: "long", targetReturn: 0.05, minHold: 1, inputMetric: null }]);

    // One wait: where the page's Screen takes min_hold_bars as a setting (the page's one Min Hold), either word sets it.
    for (const args of [{ min_hold_bars: 7 }, { settings: { min_hold_bars: 7 } }, { min_hold_bars: 7, settings: { min_hold_bars: 7 } }]) {
      for (const page of ["slowstoch", "roc"]) {
        const d = (await call({ page, ...args })).data;
        assert.deepEqual([last().spec.settings.minHold, d.asked.min_hold_bars], [7, 7], `${page} ${JSON.stringify(args)}`);
      }
    }
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "slowstoch", min_hold_bars: 7, settings: { min_hold_bars: 9 } }, /slowstoch has one wait, and min_hold_bars was given twice with two values: give it once/],
      [{ page: "roc", min_hold_bars: 0, settings: { min_hold_bars: 1 } }, /roc has one wait/],
      // A page whose Screen has no such setting takes the wait as the tool's own word alone.
      [{ page: "tva", settings: { min_hold_bars: 4 } }, /no setting "min_hold_bars"\. Its settings are signal, length, smoothing, multiplier, threshold/],
      [{ page: "oscillators", settings: { min_hold_bars: 4 } }, /no setting "min_hold_bars"/],
      // A configuration the page's Screen refuses is refused here in the Screen's words.
      [{ page: "oscillators", settings: { family: "ewo", ewo_fast: 34, ewo_slow: 34 } }, /oscillators's settings: ewo_fast has to be under ewo_slow/],
      [{ page: "roc", settings: { signal: "fast_slow_cross", roc_period: 50, slow_period: 50 } }, /roc's settings: roc_period has to be under slow_period/],
      [{ page: "slowstoch", settings: { signal: "kd" } }, /slowstoch's settings: signal/], [{ page: "tva", frequency: "hourly" }, /frequency/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");

    // A name the page couldn't read: its own note where it wrote one, apart from a name with too little history.
    site.tryData[kinds[1]] = { asked: 3, rows: [row, { ticker: "BBB", none: true, why: "No daily volume for BBB — TVA needs volume (neither the workbook nor the alert price store has any)." }, { ticker: "CCC", none: true }] };
    const d = (await call({ page: "tva", tickers: ["AAA", "BBB", "CCC"] })).data;
    assert.deepEqual([d.rows.map((r: { ticker: string }) => r.ticker), d.too_little_history, d.not_evaluated],
      [["AAA"], ["CCC"], [{ ticker: "BBB", why: "No daily volume for BBB — TVA needs volume (neither the workbook nor the alert price store has any)." }]]);
    site.tryData[kinds[1]] = { asked: 2, rows: [row, { ticker: "BBB", none: true, why: "Pick a ticker first." }] };
    const noted = (await call({ page: "tva", tickers: ["AAA", "BBB"] })).data;
    assert.deepEqual(["too_little_history" in noted, noted.not_evaluated], [false, [{ ticker: "BBB", why: "Pick a ticker first." }]]);
    site.tryData[kinds[1]] = { asked: 1, rows: [row] };
    const clean = (await call({ page: "tva" })).data;
    assert.deepEqual(["too_little_history" in clean, "not_evaluated" in clean], [false, false]);
  } finally { for (const k of kinds) delete site.tryData[k]; }

  // research_pages: each page's Evaluate with its Screen's settings and the tab's own opening values.
  const pageOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  for (const [page, hold, frequencies] of [["slowstoch", 1, ["daily", "weekly", "monthly"]], ["tva", 0, ["daily", "weekly", "monthly"]], ["oscillators", 0, ["daily", "weekly", "monthly"]], ["roc", 1, ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]]] as [string, number, string[]][]) {
    const pg = await pageOf(page);
    assert.deepEqual([pg.evaluate.run_with, pg.evaluate.every_run, JSON.stringify(pg.evaluate.settings) === JSON.stringify(pg.screen.settings), /Hit Conditions panel/.test(pg.evaluate.not_offered)],
      ["research_evaluate", { frequency: "daily", frequencies, period: "10y", periods: ["1y", "3y", "5y", "10y", "20y", "all"], side: "long", target_return_pct: 5, min_hold_bars: hold }, true, true], page);
  }
  // The tool's own imports stay the pages' pure defaults modules.
  const src = fs.readFileSync("server/mcp/researchEvaluate.ts", "utf8");
  assert.deepEqual([...src.matchAll(/from "(@\/lib\/[^"]+)"/g)].map((m) => m[1]).sort(), ["@/lib/attributionScreenDefaults", "@/lib/comboDefaults", "@/lib/dualMaDefaults", "@/lib/gapAnalysisDefaults", "@/lib/harsiDefaults", "@/lib/maCrossDefaults", "@/lib/maSlopeDefaults", "@/lib/momentumDefaults", "@/lib/oscillatorsDefaults", "@/lib/rocDefaults", "@/lib/rsiRegimeDefaults", "@/lib/slowStochDefaults", "@/lib/tvaDefaults", "@/lib/zscoreDefaults"]);
});

test("research_evaluate, HARSI, Z-Score, Momentum and Combo: each page's Evaluate tab's state from what was asked, and one side where the page's Screen already reads one", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { tickers: ["AAA"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const kinds = ["research-harsi-evaluate", "research-zscore-evaluate", "research-momentum-evaluate", "research-combo-evaluate"];
  const row = { ticker: "AAA", bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 };
  const combo = await import("@/lib/comboSweep");
  const buy = combo.buildTriggers().find((t) => t.direction === "buy")!.label, sell = combo.buildTriggers().find((t) => t.direction === "sell")!.label, filters = combo.buildFilters().map((f) => f.label);
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  for (const k of kinds) site.tryData[k] = { asked: 1, rows: [row] };
  try {
    // Each page's defaults: its Screen's configuration with the Evaluate tab's side, the page's target and its wait.
    for (const [page, kind, args, settings] of [
      ["harsi", kinds[0], {}, { resampleMode: "daily", candleSmoothing: 1, rsiSmoothed: true, stochFit: 80, evalSignalKind: "rsi_threshold", evalCandleLen: 14, evalRsiLen: 14, evalStochLen: 14, evalSmoothK: 3, evalSmoothD: 3,
        evalObThreshold: 20, evalOsThreshold: -20, evalConfirmation: 0, evalCompositeLookback: 5, evalSide: "long", targetReturn: 0.05, minHold: 1 }],
      ["z", kinds[1], {}, { selectedMetric: "P/FFO LTM", frequency: "daily", freqKey: "daily", transform: "none", evalFracDiffD: 0.4, evalSignalType: "breakout", evalWindow: 63, evalThreshold: 2, evalSide: "long", targetReturn: 0.05, evalHold: 0 }],
      ["momentum", kinds[2], {}, { frequency: "daily", freqKey: "daily", rollAdj: true, signalMode: "momentum", momentumLookback: 63, evalThreshold: 0.05, evalRevLookback: 63, evalRevMetric: "FFO FY2", evalSide: "long", targetReturn: 0.05, minHold: 0 }],
      // Combo opens with no trigger picked: one has to be named, and its own side is the side read.
      ["combo", kinds[3], { settings: { trigger: sell } }, { evalTriggerKey: sell, evalFilterKeys: [], evalDirection: "short", frequency: "daily", targetReturn: 0.05, minHold: 1, horizon: "3M" }],
    ] as [string, string, Record<string, unknown>, Record<string, unknown>][]) {
      const d = (await call({ page, ...args })).data;
      assert.deepEqual([last().screenId, last().spec], [kind, { list: [{ ticker: "AAA", name: "Alpha Realty" }], datePreset: "10y", settings }], page);
      assert.deepEqual([d.asked.page, d.asked.side, d.asked.min_hold_bars, d.rows.length, typeof d.configuration], [page, page === "combo" ? "short" : "long", page === "harsi" || page === "combo" ? 1 : 0, 1, "string"], page);
    }
    // What was asked reaches each page's state in the page's own words and units.
    await call({ page: "harsi", frequency: "weekly", period: "5y", side: "short", target_return_pct: 8, min_hold_bars: 4, settings: { signal: "composite", candle_length: 28, rsi_length: 7, stoch_length: 21, smooth_k: 1, smooth_d: 5, overbought: 30, oversold: -15, candle_smoothing: 5, confirmation: 2, lookback: 10 } });
    assert.deepEqual([last().spec.datePreset, last().spec.settings], ["5y", { resampleMode: "weekly", candleSmoothing: 5, rsiSmoothed: true, stochFit: 80, evalSignalKind: "composite", evalCandleLen: 28, evalRsiLen: 7, evalStochLen: 21, evalSmoothK: 1, evalSmoothD: 5,
      evalObThreshold: 30, evalOsThreshold: -15, evalConfirmation: 2, evalCompositeLookback: 10, evalSide: "short", targetReturn: 0.08, minHold: 4 }]);
    await call({ page: "z", frequency: "monthly", min_hold_bars: 3, settings: { metric: "Dividend Yield", transform: "fracdiff", frac_diff_d: 0.3, window: 126, level: 1.5, signal: "both", signal_side: "short" } });
    assert.deepEqual(last().spec.settings, { selectedMetric: "Dividend Yield", frequency: "monthly", freqKey: "monthly", transform: "fracdiff", evalFracDiffD: 0.3, evalSignalType: "both", evalWindow: 126, evalThreshold: 1.5, evalSide: "short", targetReturn: 0.05, evalHold: 3 });
    await call({ page: "momentum", frequency: "weekly", target_return_pct: 2.5, settings: { mode: "revision", lookback_days: 126, threshold_pct: -2, signal_side: "short", rev_metric: "FFO FY1", rev_lookback_days: 21 } });
    assert.deepEqual(last().spec.settings, { frequency: "weekly", freqKey: "weekly", rollAdj: true, signalMode: "revision", momentumLookback: 126, evalThreshold: -0.02, evalRevLookback: 21, evalRevMetric: "FFO FY1", evalSide: "short", targetReturn: 0.025, minHold: 0 });
    await call({ page: "combo", period: "all", min_hold_bars: 9, settings: { trigger: buy, filters: [filters[0], filters[3]] } });
    assert.deepEqual([last().spec.datePreset, last().spec.settings], ["all", { evalTriggerKey: buy, evalFilterKeys: [filters[0], filters[3]], evalDirection: "long", frequency: "daily", targetReturn: 0.05, minHold: 9, horizon: "3M" }]);

    // One side: where the page's Screen takes signal_side (the Evaluate tab's Side), `side` and it are one word.
    for (const [page, state, extra] of [["z", "evalSide", {}], ["momentum", "evalSide", {}], ["combo", "evalDirection", { trigger: buy }]] as [string, string, Record<string, unknown>][]) {
      for (const args of [{ side: "short", settings: { ...extra } }, { settings: { ...extra, signal_side: "short" } }, { side: "short", settings: { ...extra, signal_side: "short" } }]) {
        const d = (await call({ page, ...args })).data;
        assert.deepEqual([last().spec.settings[state], d.asked.side, d.asked.signal_side], ["short", "short", "short"], `${page} ${JSON.stringify(args)}`);
      }
    }
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "z", side: "long", settings: { signal_side: "short" } }, /z reads one side, and side and signal_side were given with two values: give it once/],
      [{ page: "combo", side: "short", settings: { trigger: buy, signal_side: "long" } }, /combo reads one side/],
      // A page whose Screen has no such setting takes the side as the tool's own word alone.
      [{ page: "harsi", settings: { signal_side: "short" } }, /no setting "signal_side"/],
      // A configuration the page's Screen refuses is refused here in the Screen's words.
      [{ page: "combo" }, /combo's settings: trigger/], [{ page: "combo", settings: { trigger: "No Such Trigger" } }, /combo's settings: trigger/],
      [{ page: "combo", settings: { trigger: buy, filters: ["No Such Filter"] } }, /combo's settings: no filter "No Such Filter": the filters are /],
      [{ page: "z", settings: { transform: "sigmoid" } }, /z's settings: transform/], [{ page: "momentum", settings: { mode: "carry" } }, /momentum's settings: mode/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");
  } finally { for (const k of kinds) delete site.tryData[k]; }

  // research_pages: each page's Evaluate with its Screen's settings; where the side is the configuration's, it says so.
  const pageOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  for (const [page, hold, sided] of [["harsi", 1, false], ["z", 0, true], ["momentum", 0, true], ["combo", 1, true]] as [string, number, boolean][]) {
    const pg = await pageOf(page);
    assert.deepEqual([pg.evaluate.run_with, pg.evaluate.every_run.side, pg.evaluate.every_run.side_is, pg.evaluate.every_run.min_hold_bars, pg.evaluate.every_run.target_return_pct, JSON.stringify(pg.evaluate.settings) === JSON.stringify(pg.screen.settings)],
      ["research_evaluate", "long", sided ? "the configuration's signal_side: either word sets it" : undefined, hold, 5, true], page);
  }
});

test("research_evaluate, MA Cross and Dual MA: MA Cross on its Screen's configuration less what is the Screen's alone, and Dual MA's backtest with no side, target or wait", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { tickers: ["AAA"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const row = { ticker: "AAA", bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 };
  const legA = { kind: "price_cross", maType: "SMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" }, legB = { kind: "ma_cross", maType: "SMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" };
  const maState = (over: Record<string, unknown>) => ({ frequency: "daily", returnBasis: "absolute", peerLevel: "subsector", signalType: "crossover", maType: "SMA", evalSlowMaType: "SMA", evalFastPeriod: 50, evalSlowPeriod: 200, evalMidPeriod: 100, evalWithPrice: false,
    legA, legB, signalFamily: "slope", slopeLookback: 5, indicatorSource: "roc", indicatorSourcePeriod: 12, framaFC: 1, framaSC: 198, t3Vf: 0.7, almaOffset: 0.85, almaSigma: 6, evalSide: "long", targetReturn: 0.05, minHold: 0, inputMetric: null, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-ma-cross-evaluate"] = { asked: 1, rows: [row] };
  try {
    // MA Cross's defaults: the Evaluate tab as it opens, on the page's own returns.
    const d = (await call({ page: "macross" })).data;
    assert.deepEqual([last().screenId, last().spec], ["research-ma-cross-evaluate", { list: [{ ticker: "AAA", name: "Alpha Realty" }], datePreset: "10y", settings: maState({}) }]);
    assert.deepEqual([d.asked.side, d.asked.signal_side, d.asked.min_hold_bars, "cross" in d.asked, d.configuration], ["long", "long", 0, false, "SMA 50/200 [long]"]);
    // What was asked reaches the tab's state: a crossover's two lengths and types, a price cross's one length.
    await call({ page: "macross", frequency: "weekly", period: "5y", side: "short", target_return_pct: 8, min_hold_bars: 6, settings: { ma_type: "EMA", slow_type: "SMA", fast: 20, slow: 100 } });
    assert.deepEqual([last().spec.datePreset, last().spec.settings], ["5y", maState({ frequency: "weekly", maType: "EMA", evalSlowMaType: "SMA", evalFastPeriod: 20, evalSlowPeriod: 100, evalSide: "short", targetReturn: 0.08, minHold: 6 })]);
    await call({ page: "macross", settings: { signal: "price_cross", ma_type: "HMA", length: 34, signal_side: "short", min_hold_bars: 3 } });
    assert.deepEqual(last().spec.settings, maState({ signalType: "price_cross", maType: "HMA", evalSlowMaType: "HMA", evalFastPeriod: 34, evalSide: "short", minHold: 3 }));
    // The other five signals: three averages' lengths, a stack's price, a combo's legs, a slope's and an indicator's own.
    for (const [settings, over, configuration] of [
      [{ signal: "triple_price", ma_type: "EMA", lengths: "10/50/200" }, { signalType: "triple_price", maType: "EMA", evalSlowMaType: "EMA", evalFastPeriod: 10, evalMidPeriod: 50, evalSlowPeriod: 200 }, "Px vs EMA 10/50/200 [long]"],
      [{ signal: "ma_stack", lengths: "5/20/50", with_price: true, signal_side: "short" }, { signalType: "ma_stack", evalFastPeriod: 5, evalMidPeriod: 20, evalSlowPeriod: 50, evalWithPrice: true, evalSide: "short" }, "SMA 5/20/50 stack +Px [short]"],
      [{ signal: "combo", leg_a: "Px < EMA20", leg_b: "T350 > SLSMA200" }, { signalType: "combo", legA: { kind: "price_cross", maType: "EMA", fastPeriod: 20, slowPeriod: 200, polarity: "below" }, legB: { kind: "ma_cross", maType: "T3", slowMaType: "SLSMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" } }, "Px < EMA20 ∧ T350 > SLSMA200 [long]"],
      [{ signal: "slope_curvature", ma_type: "HMA", length: 34, family: "all", slope_lookback: 8, alma_sigma: 4 }, { signalType: "slope_curvature", maType: "HMA", evalSlowMaType: "HMA", evalFastPeriod: 34, signalFamily: "all", slopeLookback: 8, almaSigma: 4 }, "HMA(34) All [long]"],
      [{ signal: "indicator_cross", length: 20, family: "price_cross", indicator: "momentum", indicator_period: 10 }, { signalType: "indicator_cross", evalFastPeriod: 20, signalFamily: "price_cross", indicatorSource: "momentum", indicatorSourcePeriod: 10 }, "Momentum(10) × SMA20 Price Cross [long]"],
    ] as [Record<string, unknown>, Record<string, unknown>, string][]) {
      const got = (await call({ page: "macross", settings })).data;
      assert.deepEqual([last().spec.settings, got.configuration], [maState(over), configuration], configuration);
      assert.equal("page_fault" in got, false, configuration);
    }
    assert.equal("page_fault" in (await call({ page: "macross", settings: { signal: "indicator_cross" } })).data, false);
    // The tab's state holds every key the page's own Evaluate hands its run.
    const evalPage = fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8");
    const handed = /maCrossEvaluateRun\(\{ ([^}]+) \}\)/.exec(evalPage)![1].split(", ");
    assert.deepEqual(handed.filter((key) => !(key in maState({})) && !["mode", "pairTickerA", "pairTickerB", "selectedTicker", "tickers", "basketTickers", "basketMode", "baskets", "inputSelection", "dateRange"].includes(key)), []);
    // (`inputMetric` is the run's word for the page's `inputSelection` on a metric.)
    assert.deepEqual(Object.keys(maState({})).filter((key) => !handed.includes(key)), ["inputMetric"]);
    assert.ok(fs.readFileSync("server/alerts/research.ts", "utf8").includes('inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency,'));
    // A metric as the input series, and the projected bars.
    const evMetric = (await call({ page: "macross", frequency: "weekly_on_daily", settings: { signal: "price_cross", length: 20, metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().spec.settings, evMetric.asked.metric, evMetric.asked.frequency], [maState({ frequency: "weekly_on_daily", signalType: "price_cross", evalFastPeriod: 20, inputMetric: "Dividend Yield" }), "Dividend Yield", "weekly_on_daily"]);
    await call({ page: "macross", frequency: "monthly_on_daily", settings: { metric: "Close" } });
    assert.deepEqual(last().spec.settings, maState({ frequency: "monthly_on_daily" }));
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      // The Screen's own question is refused, not ignored.
      [{ page: "macross", settings: { cross: "standing" } }, /macross's Evaluate doesn't read cross: an Evaluate reads every crossing; fresh or standing is the Screen's question/],
      [{ page: "macross", settings: { cross: "fresh" } }, /doesn't read cross/],
      [{ page: "macross", settings: { fast: 50, slow: 50 } }, /macross's settings: fast has to be under slow/], [{ page: "macross", settings: { fast: 15 } }, /macross's settings: fast: one of 10, 20, 50/],
      [{ page: "macross", side: "long", settings: { signal_side: "short" } }, /macross reads one side/], [{ page: "macross", min_hold_bars: 2, settings: { min_hold_bars: 4 } }, /macross has one wait/],
      [{ page: "macross", settings: { signal: "ma_stack", fast: 20 } }, /macross's settings: fast: not read by ma_stack/], [{ page: "macross", settings: { signal: "combo", leg_a: "Px > Px" } }, /macross's settings: leg_a: write a leg as the page does/],
      [{ page: "macross", settings: { signal: "indicator_cross", with_price: true } }, /with_price: not read by indicator_cross/],
      [{ page: "macross", settings: { metric: "P/E" } }, /macross's settings: metric: no workbook name carries "P\/E"/], [{ page: "tva", frequency: "weekly_on_daily" }, /tva doesn't take weekly_on_daily here: daily, weekly, monthly \(the projected bars run on rsi, roc, macross\)/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");

    // Dual MA: a backtest. No date range in the spec (the page reads every bar since 2000), and no side, target or wait.
    const stats = { nTrades: 3, nWins: 2, hitRate: 0.666667, meanRet: 0.0412345, medianRet: 0.03, winRet: 0.08, lossRet: -0.036, profitFactor: 4.44444, totalReturn: 0.1287654, annualReturn: 0.0123456, annualVol: 0.2, sharpe: 0.61728,
      maxDD: -0.223456, timeInMarket: 0.456789, buyHoldReturn: 1.5 };
    const trade = (n: number, side: string, entry: string, exit: string, ret: number) => ({ n, side, entry, exit, entryPrice: 40.123456, exitPrice: 42.5, bars: 30 + n, ret });
    site.tryData["research-dual-ma-evaluate"] = { asked: 3, rows: [
      { ticker: "AAA", bars: 6780, from: "2000-01-03", to: "2026-12-24", stats, trades: [trade(1, "long", "2003-03-10", "2003-05-01", 0.08), trade(2, "short", "2011-08-04", "2011-09-20", -0.036), trade(3, "long", "2026-11-02", "2026-12-24", 0.0812345)] },
      { ticker: "GLOB", none: true },
      { ticker: "CCC", bars: 6780, from: "2000-01-03", to: "2026-12-24", stats: { ...stats, nTrades: 0, nWins: 0, hitRate: null, meanRet: null, medianRet: null, winRet: null, lossRet: null, profitFactor: null, totalReturn: 0, sharpe: null, annualVol: null }, trades: [] }] };
    const dm = (await call({ page: "dualma", tickers: ["AAA", "GLOB", "CCC"] })).data;
    assert.deepEqual([last().screenId, last().spec], ["research-dual-ma-evaluate", { list: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }, { ticker: "CCC", name: "Gamma Towers" }],
      settings: { frequency: "daily", biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 20, slopeMethod: "diff", slopeLookback: 5, slopeMinPct: 0.001, allowShort: true } }]);
    assert.deepEqual(dm.asked, { page: "dualma", names: 3, frequency: "daily", bias_type: "EMA", bias_length: 50, trigger_type: "WMA", trigger_length: 20, slope: "diff", slope_lookback: 5, allow_short: true });
    assert.deepEqual([dm.rows.map((r: { ticker: string }) => r.ticker), dm.too_little_history, /closed at the newest bar/.test(dm.caution)], [["AAA", "CCC"], ["GLOB"], true]);
    // The statistics in percent, the trades newest first.
    assert.deepEqual(dm.rows[0], { ticker: "AAA", bars: 6780, from: "2000-01-03", to: "2026-12-24", trades: 3, wins: 2, win_rate_pct: 66.67, avg_trade_pct: 4.123, median_trade_pct: 3, avg_win_pct: 8, avg_loss_pct: -3.6, profit_factor: 4.444,
      total_return_pct: 12.88, buy_hold_return_pct: 150, annual_return_pct: 1.235, annual_vol_pct: 20, sharpe: 0.617, max_drawdown_pct: -22.35, time_in_market_pct: 45.68,
      record: [{ n: 3, side: "long", entry: "2026-11-02", exit: "2026-12-24", bars: 33, entry_price: 40.123456, exit_price: 42.5, return_pct: 8.123 }, { n: 2, side: "short", entry: "2011-08-04", exit: "2011-09-20", bars: 32, entry_price: 40.123456, exit_price: 42.5, return_pct: -3.6 },
        { n: 1, side: "long", entry: "2003-03-10", exit: "2003-05-01", bars: 31, entry_price: 40.123456, exit_price: 42.5, return_pct: 8 }] });
    assert.deepEqual([dm.rows[1].trades, dm.rows[1].win_rate_pct, dm.rows[1].record], [0, null, []]);
    const one = (await call({ page: "dualma", signals: 1 })).data.rows[0];
    assert.deepEqual([one.record.map((x: { n: number }) => x.n), one.record_shown], [[3], 1]);
    const all = (await call({ page: "dualma", signals: 3 })).data.rows[0];
    assert.deepEqual([all.record.length, all.record_shown], [3, undefined], "every trade shown: nothing to say of a limit");
    assert.equal((await call({ page: "dualma", signals: 0 })).data.rows[0].record, undefined);
    // What was asked reaches the tab's state: the slope floor from percent, and the bars.
    await call({ page: "dualma", frequency: "weekly", fresh: true, settings: { bias_type: "SMA", bias_length: 100, trigger_type: "EMA", trigger_length: 10, slope: "diff_pct", slope_lookback: 10, slope_min_pct: 0.5, allow_short: false } });
    assert.deepEqual([last().fresh, last().spec.settings], [true, { frequency: "weekly", biasMAType: "SMA", biasLen: 100, triggerMAType: "EMA", triggerLen: 10, slopeMethod: "diff_pct", slopeLookback: 10, slopeMinPct: 0.005, allowShort: false }]);
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "dualma", side: "short" }, /dualma has no side: Dual MA's Evaluate is a backtest of the configuration's own entries and exits/], [{ page: "dualma", target_return_pct: 5, min_hold_bars: 3 }, /dualma has no target_return_pct, min_hold_bars: /],
      [{ page: "dualma", period: "5y" }, /dualma has no period: the page has no date range: it reads every bar since 2000/], [{ page: "dualma", settings: { bias_length: 20, trigger_length: 20 } }, /dualma's settings: trigger_length has to be under bias_length/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
  } finally { delete site.tryData["research-ma-cross-evaluate"]; delete site.tryData["research-dual-ma-evaluate"]; }

  // research_pages: MA Cross lists its Screen's settings less `cross`; Dual MA says it has no side, target or wait.
  const pageOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  const ma = await pageOf("macross"), dual = await pageOf("dualma");
  assert.deepEqual([Object.keys(ma.evaluate.settings), Object.keys(ma.screen.settings).includes("cross"), ma.evaluate.every_run.side_is, ma.evaluate.every_run.min_hold_bars],
    [["signal", "ma_type", "slow_type", "fast", "slow", "length", "lengths", "with_price", "metric", "family", "slope_lookback", "indicator", "indicator_period", "leg_a", "leg_b", "frama_fc", "frama_sc", "t3_vf", "alma_offset", "alma_sigma", "signal_side", "min_hold_bars"], true, "the configuration's signal_side: either word sets it", 0]);
  assert.deepEqual([dual.evaluate.every_run, JSON.stringify(dual.evaluate.settings) === JSON.stringify(dual.screen.settings)],
    [{ frequency: "daily", frequencies: ["daily", "weekly", "monthly"], period: null, period_note: "the page has no date range: it reads every bar since 2000", no_side_target_or_wait: "Dual MA's Evaluate is a backtest of the configuration's own entries and exits: longs, and shorts where allow_short is on" }, true]);
});

test("research tools on pairs and on the names as one basket: MA Cross's four tools take them, and a page that doesn't says which does", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie, "ticked");
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const pairRow = (label: string) => ({ ticker: label, name: label, pairA: label.split("/")[0], pairB: label.split("/")[1] });
  const side = { side: "price_above", label: "Price Above", signals: 4, score: 55, bestHorizon: "1M", summary: { count: 4, hitRate: {}, avgReturn: {}, medianReturn: {}, winRate: {}, avgPeak: {}, avgTrough: {} } };
  const optRow = (ticker: string) => ({ ticker, swept: 100, bestCategory: "Price Above", bestScore: 55, bars: 2515, from: "2016-12-27", to: "2026-12-24", configs: [{ label: "Price × SMA 20", config: {}, best: "Price Above", score: 55, now: null, nowDetail: null, sides: [side] }] });
  const evalRow = (ticker: string) => ({ ticker, bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 });
  const takesNone = /price of A over the price of B/;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  try {
    // ── research_optimize on pairs: the page's Pair Combo mode, each pair its row with its legs.
    site.tryData["research-ma-cross"] = { asked: 3, rows: [optRow("AAA/BBB"), { ticker: "CCC/DDD", none: true }, optRow("GLOB/AAA")] };
    const op = (await run("research_optimize", { page: "macross", pairs: ["aaa/bbb", "AAA/BBB", " ccc / ddd ", "GLOB/aaa"], settings: { signal: "price_cross", ma_types: "SMA" } })).data;
    assert.deepEqual([last().screenId, last().spec.list, last().spec.settings.mode, "combinedBasket" in last().spec, last().spec.settings.frequency, last().spec.settings.timeframeMode],
      ["research-ma-cross", [pairRow("AAA/BBB"), pairRow("CCC/DDD"), pairRow("GLOB/AAA")], "pairCombo", false, "daily", "daily"], "a pair said twice is one pair; legs are tickers as any other argument takes them");
    assert.deepEqual([op.asked.pairs, "names" in op.asked, "as_basket" in op.asked, op.rows.map((r: { ticker: string }) => r.ticker), op.too_little_history], [3, false, false, ["AAA/BBB", "GLOB/AAA"], ["CCC/DDD"]]);
    assert.match(op.read_on, takesNone);
    // No pair with a year of days on both legs: said as that.
    site.tryData["research-ma-cross"] = { asked: 1, rows: [{ ticker: "AAA/BBB", none: true }] };
    assert.equal((await run("research_optimize", { page: "macross", pairs: ["AAA/BBB"], fresh: true })).data.note_on_names, "no pair asked for has a year of days on which both legs have a price");

    // ── research_optimize on the names as one basket: the page's Basket › combined, one row, the basket's definition.
    site.tryData["research-ma-cross"] = { asked: 1, rows: [optRow("BASKET:BBB+AAA+GLOB")] };
    const ob = (await run("research_optimize", { page: "macross", tickers: ["bbb", "AAA", "GLOB", "BBB"], as_basket: true, frequency: "weekly_on_daily" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings.mode, last().spec.settings.frequency], [[{ ticker: "BASKET:BBB+AAA+GLOB", name: "BASKET:BBB+AAA+GLOB" }], { name: "BBB+AAA+GLOB", tickers: ["BBB", "AAA", "GLOB"] }, "basket", "weekly_on_daily"]);
    assert.deepEqual([ob.asked.names, ob.asked.as_basket, "pairs" in ob.asked, ob.rows.map((r: { ticker: string }) => r.ticker)], [3, true, false, ["BASKET:BBB+AAA+GLOB"]]);
    assert.match(ob.read_on, /the names as one index \(the page's combined basket\): equal weights at its start, then held/);
    // A saved list as one basket: its names.
    await run("research_optimize", { page: "macross", list: "My Office", as_basket: true });
    assert.deepEqual(last().spec.combinedBasket, { name: "AAA+BBB", tickers: ["AAA", "BBB"] });
    site.tryData["research-ma-cross"] = { asked: 1, rows: [{ ticker: "BASKET:AAA+BBB", none: true }] };
    assert.equal((await run("research_optimize", { page: "macross", list: "My Office", as_basket: true, fresh: true })).data.note_on_names, "the basket has under a year of bars");
    // as_basket: false is names each on their own, as before: no basket, the page's list mode, no line about the series.
    site.tryData["research-ma-cross"] = { asked: 2, rows: [optRow("AAA"), optRow("BBB")] };
    const each = (await run("research_optimize", { page: "macross", tickers: ["AAA", "BBB"], as_basket: false, settings: { signal: "price_cross", ma_types: "EMA" } })).data;
    assert.deepEqual([last().spec.settings.mode, "combinedBasket" in last().spec, last().spec.list.map((x: { ticker: string }) => x.ticker), each.asked.names, "as_basket" in each.asked, "read_on" in each], ["basket", false, ["AAA", "BBB"], 2, false, false]);

    // What isn't a pair, what doesn't go with one, and a page that takes neither: refused before anything runs.
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "macross", pairs: ["AAA/BBB"], tickers: ["CCC"] }, /pairs go alone: no tickers or list with them/], [{ page: "macross", pairs: ["AAA/BBB"], list: "My Office" }, /pairs go alone/],
      [{ page: "macross", pairs: ["AAA/BBB"], as_basket: true }, /as_basket goes with tickers or a list: a pair is one series already/],
      [{ page: "macross", pairs: ["AAA"] }, /pairs: "AAA" isn't a pair: write it A\/B, two different tickers/], [{ page: "macross", pairs: ["AAA/AAA"] }, /"AAA\/AAA" isn't a pair/], [{ page: "macross", pairs: ["AAA/BBB/CCC"] }, /"AAA\/BBB\/CCC" isn't a pair/],
      [{ page: "macross", pairs: ["AAA/ "] }, /isn't a pair/], [{ page: "macross", pairs: ["AAA/B?B"] }, /isn't a pair/],
      [{ page: "macross", pairs: Array.from({ length: 41 }, (_, i) => `AAA/P${i}`) }, /at most 40 pairs a call \(got 41\): use start_job for up to 400/],
      [{ page: "macross", pairs: ["AAA/BBB"], frequency: "weekly" }, /macross: pairs run on daily bars: the page offers no other frequency for them \(asked for weekly\)/],
      [{ page: "macross", pairs: ["AAA/BBB"], frequency: "weekly_on_daily" }, /pairs run on daily bars/],
      [{ page: "macross", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /macross: pairs run on the price: no metric with them \(the page ignores one there\)/],
      [{ page: "macross", pairs: ["AAA/BBB"], settings: { basis: "relative" } }, /macross: pairs run on its own returns: basis relative reads a name's workbook peers, and a pair has none/],
      [{ page: "macross", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /macross: a basket runs on the price: no metric with it/],
      [{ page: "macross", tickers: ["AAA", "BBB"], as_basket: true, settings: { basis: "relative" } }, /a basket runs on its own returns: basis relative reads a name's workbook peers, and a basket has none/],
      [{ page: "macross", tickers: ["AAA", "aaa"], as_basket: true }, /a basket needs two names at least/],
      [{ page: "macross", as_basket: true }, /give tickers or a saved list, one of the two/],
      [{ page: "tva", pairs: ["AAA/BBB"] }, /tva doesn't take pairs here: names each on their own \(pairs run on macross, rsi, roc\)/],
      [{ page: "tva", tickers: ["AAA", "BBB"], as_basket: true }, /tva doesn't take the names as one basket here: names each on their own \(a basket runs on macross, rsi, roc\)/],
      [{ page: "harsi", pairs: ["AAA/BBB"] }, /harsi doesn't take pairs here/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_optimize", args)).error ?? "", why, JSON.stringify(args).slice(0, 120));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");

    // ── research_screen: the spec the page's "Alert me" saves in each mode (lib/maCrossDefaults maCrossScreenSpec).
    site.tryOutcome = { ok: true, ms: 700, hits: [{ key: "AAA/BBB|Price × SMA 20|buy", subject: "AAA/BBB", label: "▲ Price Above", direction: 1, detail: "Price × SMA 20 · $1.04 vs SMA20 $1.01" }] };
    const sp = (await run("research_screen", { page: "macross", pairs: ["AAA/BBB", "CCC/AAA"], settings: { signal: "price_cross", length: 20, cross: "standing" } })).data;
    assert.deepEqual([last().screenId, last().spec.list, last().spec.combinedBasket, last().spec.settings.mode, last().spec.screen], ["ma-cross-signal", [pairRow("AAA/BBB"), pairRow("CCC/AAA")], null, "pairCombo", { label: "Price × SMA 20", side: "long", signalType: "price_cross" }]);
    assert.deepEqual([sp.asked.pairs, "names" in sp.asked, sp.firing, sp.rows.map((r: { ticker: string }) => r.ticker), sp.configuration], [2, false, 1, ["AAA/BBB"], "Price × SMA 20 [long]"]);
    assert.match(sp.read_on, takesNone);
    site.tryOutcome = { ok: true, ms: 700, hits: [{ key: "k", subject: "BASKET:AAA+CCC+GLOB", label: "▼ Price Below", direction: -1, detail: "Price × SMA 20" }] };
    const sb = (await run("research_screen", { page: "macross", tickers: ["AAA", "CCC", "GLOB"], as_basket: true, frequency: "weekly", settings: { signal: "price_cross", length: 20, cross: "standing", signal_side: "short" } })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings.mode, last().spec.settings.frequency], [[{ ticker: "BASKET:AAA+CCC+GLOB", name: "BASKET:AAA+CCC+GLOB" }], { name: "AAA+CCC+GLOB", tickers: ["AAA", "CCC", "GLOB"] }, "basket", "weekly"]);
    assert.deepEqual([sb.asked.names, sb.asked.as_basket, sb.rows.map((r: { ticker: string }) => r.ticker)], [3, true, ["BASKET:AAA+CCC+GLOB"]]);
    assert.match(sb.read_on, /the names as one index/);
    const screened = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "macross", pairs: ["AAA/BBB"], frequency: "monthly" }, /macross: pairs run on daily bars/], [{ page: "macross", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/],
      [{ page: "macross", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/], [{ page: "macross", pairs: ["AAA-BBB"] }, /"AAA-BBB" isn't a pair/],
      [{ page: "macross", pairs: Array.from({ length: 301 }, (_, i) => `AAA/P${i}`) }, /at most 300 pairs a call \(got 301\): use start_job for up to 3000/],
      [{ page: "tva", pairs: ["AAA/BBB"] }, /tva doesn't take pairs here: names each on their own \(pairs run on rsi, roc, macross\)/], [{ page: "gapfill", tickers: ["AAA", "BBB"], as_basket: true }, /gapfill doesn't take the names as one basket here: names each on their own \(a basket runs on rsi, roc, macross\)/],
    ] as [Record<string, unknown>, RegExp][]) {
      assert.match((await run("research_screen", args)).error ?? "", why, JSON.stringify(args).slice(0, 120));
      // The save reads what was asked the same way: the same refusal, and nothing saved.
      assert.match((await run("save_research_screen", args)).error ?? "", why, `save ${JSON.stringify(args).slice(0, 120)}`);
    }
    assert.equal(site.tryPosts.length, screened);

    // ── save_research_screen: what "Alert me" posts, and the page's state to reopen in that mode.
    type Saved = { id: number; name: string; screenId: string; route: string; presetKey: string; config: Record<string, any>; spec: Record<string, any>; mode: string };
    const maReopen = { signalFamily: MA_CROSS_DEFAULTS.signalFamily, slopeLookback: MA_CROSS_DEFAULTS.slopeLookback, indicatorSource: MA_CROSS_DEFAULTS.indicatorSource, indicatorSourcePeriod: MA_CROSS_DEFAULTS.indicatorSourcePeriod,
      legA: MA_CROSS_DEFAULTS.legA, legB: MA_CROSS_DEFAULTS.legB, framaFC: MA_CROSS_DEFAULTS.framaFC, framaSC: MA_CROSS_DEFAULTS.framaSC, t3Vf: MA_CROSS_DEFAULTS.t3Vf, almaOffset: MA_CROSS_DEFAULTS.almaOffset, almaSigma: MA_CROSS_DEFAULTS.almaSigma };
    const before = site.screens.length;
    site.tryOutcome = { ok: true, ms: 700, hits: [{ key: "k", subject: "BBB/CCC", label: "▲ Golden Cross", direction: 1, detail: "SMA 50/200" }] };
    const savedPairs = (await run("save_research_screen", { page: "macross", pairs: ["BBB/CCC", "GLOB/BBB"], name: "Pairs · golden cross" })).data;
    const sv = site.screens.at(-1) as Saved;
    assert.deepEqual([savedPairs.saved, site.screens.length, sv.screenId, sv.route, sv.presetKey, sv.name, sv.mode, sv.spec.list, sv.spec.combinedBasket, sv.spec.settings.mode],
      [true, before + 1, "ma-cross-signal", "/ma-crossover", "optimizer:ma", "Pairs · golden cross", "new", [pairRow("BBB/CCC"), pairRow("GLOB/BBB")], null, "pairCombo"]);
    assert.deepEqual(sv.config, { mode: "pairCombo", pairCombo: { pairs: [{ a: "BBB", b: "CCC" }, { a: "GLOB", b: "BBB" }] }, frequency: "daily", inputSelection: { kind: "close", series: "close" }, signalType: "crossover", minHold: 0, optimizerMaScope: "SMA", ...maReopen });
    assert.deepEqual(sv.spec, last().spec, "the spec saved is the one the screen ran");
    assert.match(savedPairs.reopens, /open \/ma-crossover in its Pair Combo mode on these 2 pairs and daily bars/);
    assert.deepEqual([savedPairs.asked.pairs, savedPairs.firing_now], [2, 1]);
    site.tryOutcome = { ok: true, ms: 700, hits: [] };
    const savedBasket = (await run("save_research_screen", { page: "macross", tickers: ["BBB", "CCC", "GLOB"], as_basket: true, frequency: "monthly_on_daily", settings: { signal: "price_cross", length: 10 } })).data;
    const sw = site.screens.at(-1) as Saved;
    assert.deepEqual([savedBasket.saved, sw.name, sw.spec.list, sw.spec.combinedBasket, sw.spec.settings.mode], [true, "MA Cross · Price × SMA 10 [long]", [{ ticker: "BASKET:BBB+CCC+GLOB", name: "BASKET:BBB+CCC+GLOB" }], { name: "BBB+CCC+GLOB", tickers: ["BBB", "CCC", "GLOB"] }, "basket"]);
    assert.deepEqual(sw.config, { mode: "basket", basketTickers: ["BBB", "CCC", "GLOB"], basketMode: "combined", frequency: "monthly_on_daily", inputSelection: { kind: "close", series: "close" }, signalType: "price_cross", minHold: 0, optimizerMaScope: "SMA", ...maReopen });
    assert.match(savedBasket.reopens, /open \/ma-crossover on these 3 names as one combined basket and monthly_on_daily bars/);
    // Each key of that state is one the page's own restore reads, and each value one it takes.
    const page = fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8"), picker = fs.readFileSync("client/src/lib/usePairComboPicker.tsx", "utf8");
    for (const line of ['if (s.mode === "single" || s.mode === "universe" || s.mode === "pair" || s.mode === "pairCombo" || s.mode === "basket") setMode(s.mode);', "if (s.pairCombo) pairCombo.hydrate(s.pairCombo);",
      'if (s.basketMode === "stocks" || s.basketMode === "combined") setBasketMode(s.basketMode);']) assert.ok(page.includes(line), line);
    // The picker takes explicit pairs by `a` and `b`, reads them before its legs' combinations, and leaves its legs alone when none are given.
    for (const line of ["if (Array.isArray(s?.legs)) {", ".filter((p: any) => p && (p.tickerA || p.a) && (p.tickerB || p.b))", ".map((p: any) => normalizePair(p.tickerA ?? p.a, p.tickerB ?? p.b))", "? manualPairs.length > 0\n      ? manualPairs\n      : comboPairs"]) assert.ok(picker.includes(line), line);
    assert.deepEqual(["legs" in sv.config.pairCombo, "basketTickers" in sv.config, "basketMode" in sv.config], [false, false, false], "the legs and the basket the browser keeps are left as they are");
    // The page's own saved state carries its pair list too, in that mode alone (until 2026-12-27 it saved none, and
    // a screen saved on the page reopened on whatever legs the browser held): the picker's legs and its explicit pairs.
    assert.ok(page.includes('...(mode === "pairCombo" ? { pairCombo: pairCombo.serialize() } : {}),'), "the page saves its pair list in Pair Combo mode");
    assert.match(page, /universePin\.serialize, basketSourceId,\n\s+pairCombo\.serialize,\n\s+\]\n\s+\);\n\n\s+const restoreState = useCallback\(/, "and the saved state follows the list");
    assert.ok(picker.includes("() => ({ legs, pairs: manualPairs }),"), "what the picker saves is what its hydrate reads");
    // "Alert me" and the preset bar save that state less what belongs to a session: the pair list stays in.
    const presetInputs = page.slice(page.indexOf("const capturePresetInputs = useCallback(() => {"), page.indexOf("const applyPresetInputs"));
    assert.ok(presetInputs.includes("const all = captureState();") && !presetInputs.includes("pairCombo"), "the preset keeps the pair list");
    // Oscillators and Combo had the same gap (a restore that reads a pair list nothing saved): each saves it in that mode alone.
    const osc = fs.readFileSync("client/src/pages/Oscillators.tsx", "utf8"), combo = fs.readFileSync("client/src/pages/ComboOptimizer.tsx", "utf8");
    for (const line of ['...(mode === "pairCombo" ? { pairCombo: pairComboPicker.serialize() } : {}),', "if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);", "universePin.serialize, pickedMetric, inputSelection, stochCloseOnly, pairComboPicker.serialize]"]) assert.ok(osc.includes(line), `Oscillators: ${line}`);
    // Combo's picker is made after its saved state is defined, so both ways go through its ref.
    for (const line of ['...(runMode === "pairCombo" && pairComboPickerRef.current?.serialize ? { pairCombo: pairComboPickerRef.current.serialize() } : {}),', "if (pairComboPickerRef.current?.hydrate && state.pairCombo) pairComboPickerRef.current.hydrate(state.pairCombo);", "pairComboPickerRef.current = pairCombo;"]) assert.ok(combo.includes(line), `Combo: ${line}`);
    // Neither page's preset strips it.
    assert.ok(!osc.slice(osc.indexOf("const presetCaptureInputs"), osc.indexOf("const presetCaptureInputs") + 600).includes("pairCombo") && !combo.slice(combo.indexOf("const captureInputsForPreset"), combo.indexOf("const captureInputsForPreset") + 900).includes("pairCombo"));
    // Every optimizer page with a Pair Combo picker now saves its list: none restores one it never wrote.
    for (const f of fs.readdirSync("client/src/pages").filter((x) => x.endsWith(".tsx"))) {
      const src0 = fs.readFileSync(`client/src/pages/${f}`, "utf8");
      if (!src0.includes("usePairComboPicker(") || !/\.hydrate\((state|saved|s)\.(pairCombo|pc)\)/.test(src0)) continue;
      assert.match(src0, /(pairCombo|pc): [A-Za-z.?]*\.serialize\(\)/, `${f} saves the pair list its restore reads`);
    }
    // The reopen state on names each on their own is what it was.
    const x = SCREENS.find((q) => q.key === "macross")!;
    assert.deepEqual(scopePreset(x, ["AAA", "BBB"], "daily"), { mode: "basket", basketTickers: ["AAA", "BBB"], basketMode: "stocks", frequency: "daily", inputSelection: { kind: "close", series: "close" } });
    assert.deepEqual(scopePreset(x, ["AAA", "BBB"], "daily", { kind: "names" }), scopePreset(x, ["AAA", "BBB"], "daily"));

    // ── research_evaluate: a pair is the page's Pair mode on its legs; a basket goes with the run as the page's combined basket.
    site.tryData["research-ma-cross-evaluate"] = { asked: 2, rows: [evalRow("AAA/CCC"), { ticker: "CCC/GLOB", none: true }] };
    const ep = (await run("research_evaluate", { page: "macross", pairs: ["AAA/CCC", "ccc/glob"], settings: { signal: "price_cross", length: 20 } })).data;
    assert.deepEqual([last().screenId, last().spec.list, "combinedBasket" in last().spec, last().spec.settings.frequency, last().spec.settings.signalType], ["research-ma-cross-evaluate", [pairRow("AAA/CCC"), pairRow("CCC/GLOB")], false, "daily", "price_cross"]);
    assert.deepEqual([ep.asked.pairs, "names" in ep.asked, ep.rows.map((r: { ticker: string }) => r.ticker), ep.too_little_history, ep.configuration], [2, false, ["AAA/CCC"], ["CCC/GLOB"], "Price × SMA 20 [long]"]);
    assert.match(ep.read_on, takesNone);
    site.tryData["research-ma-cross-evaluate"] = { asked: 1, rows: [evalRow("BASKET:AAA+CCC")] };
    const eb = (await run("research_evaluate", { page: "macross", tickers: ["AAA", "CCC"], as_basket: true, frequency: "weekly", side: "short" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings.frequency, last().spec.settings.evalSide], [[{ ticker: "BASKET:AAA+CCC", name: "BASKET:AAA+CCC" }], { name: "AAA+CCC", tickers: ["AAA", "CCC"] }, "weekly", "short"]);
    assert.deepEqual([eb.asked.names, eb.asked.as_basket, eb.rows.map((r: { ticker: string }) => r.ticker)], [2, true, ["BASKET:AAA+CCC"]]);
    assert.match(eb.read_on, /the names as one index/);
    // More names than an Evaluate reads one by one are still one basket.
    await run("research_evaluate", { page: "macross", tickers: Array.from({ length: 25 }, (_, i) => `N${i}`), as_basket: true });
    assert.equal(last().spec.combinedBasket.tickers.length, 25);
    const evaluated = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "macross", pairs: ["AAA/BBB"], frequency: "weekly" }, /macross: pairs run on daily bars/], [{ page: "macross", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/],
      [{ page: "macross", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/],
      [{ page: "macross", pairs: Array.from({ length: 21 }, (_, i) => `AAA/P${i}`) }, /at most 20 pairs a call \(got 21\): use start_job for up to 200/],
      [{ page: "macross", pairs: ["AAA/BBB"], tickers: ["AAA"] }, /pairs go alone/],
      [{ page: "dualma", pairs: ["AAA/BBB"] }, /dualma doesn't take pairs here: names each on their own \(pairs run on rsi, roc, macross\)/], [{ page: "tva", tickers: ["AAA", "BBB"], as_basket: true }, /tva doesn't take the names as one basket here: names each on their own \(a basket runs on rsi, roc, macross\)/],
      [{ page: "universal", pairs: ["AAA/BBB"] }, /universal doesn't take pairs here/], [{ page: "fib", tickers: ["AAA", "BBB"], as_basket: true }, /fib doesn't take the names as one basket here/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_evaluate", args)).error ?? "", why, JSON.stringify(args).slice(0, 120));
    assert.equal(site.tryPosts.length, evaluated);
  } finally { delete site.tryData["research-ma-cross"]; delete site.tryData["research-ma-cross-evaluate"]; site.tryOutcome = { ok: true, ms: 1, hits: [] }; }

  // The runs hand the page's own run what the page hands it: the basket to the item run, a pair as the page's Pair mode.
  const research = fs.readFileSync("server/alerts/research.ts", "utf8"), adapters = fs.readFileSync("server/alerts/adapters.ts", "utf8");
  assert.ok(research.includes("const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => runMaSweep(p) });"), "the Optimize run");
  assert.ok(adapters.includes("const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => runMaSweep(p) });"), "the nightly screen, as it stood");
  // One rule for every page's Evaluate handler: a pair's row is the page's Pair mode on its legs, a basket its Basket on "combined".
  assert.ok(research.includes('return meta.pairA && meta.pairB ? { [modeKey]: "pair", pairTickerA: meta.pairA, pairTickerB: meta.pairB, selectedTicker: "", basketTickers: [], basketMode: "separate" }'));
  assert.ok(research.includes(': basket ? { [modeKey]: "basket", pairTickerA: "", pairTickerB: "", selectedTicker: "", basketTickers: basket, basketMode: "combined" }'));
  assert.ok(research.includes('...(evaluateScope(spec, ticker, meta, "mode") as') && research.includes('...(evaluateScope(spec, ticker, meta, "runMode") as'), "MA Cross's mode and RSI Regime's runMode");
  // One reading of the arguments for the four tools.
  for (const file of ["researchTools", "researchScreen", "researchEvaluate"]) {
    const text = fs.readFileSync(`server/mcp/${file}.ts`, "utf8");
    for (const uses of ["...SUBJECT_IN,", "await readSubject(k, a, a.page, p.subjects, TAKERS,", "subjectRefusal(p.subjects, subject, c, s)", "subjectMetas(subject) ??", "...subjectNote(subject)"]) assert.ok(text.includes(uses), `${file}: ${uses}`);
  }

  // How many series a run reads, what the answer says back, and which pages of a registry take each.
  const two: Subject = { kind: "pairs", pairs: [{ a: "A", b: "B", label: "A/B" }, { a: "C", b: "D", label: "C/D" }] }, one: Subject = { kind: "basket", def: { name: "A+B+C", tickers: ["A", "B", "C"] } }, plain: Subject = { kind: "names" };
  assert.deepEqual([subjectCount(two, []), subjectCount(one, ["A", "B", "C"]), subjectCount(plain, ["A", "B", "C"])], [2, 1, 3]);
  assert.deepEqual([subjectAsked(two, []), subjectAsked(one, ["A", "B", "C"]), subjectAsked(plain, ["A", "B", "C"])], [{ pairs: 2 }, { names: 3, as_basket: true }, { names: 3 }]);
  const rule = { limits: "", refuse: () => undefined };
  assert.deepEqual(subjectTakers([{ key: "p", subjects: { pairs: rule } }, { key: "b", subjects: { basket: rule } }, { key: "none" }, { key: "both", subjects: { pairs: rule, basket: rule } }]), { pairs: ["p", "both"], basket: ["b", "both"] });

  // research_pages: which pages take them, and on a page what each runs on.
  const pages = JSON.parse(((await c.callTool({ name: "research_pages", arguments: {} })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([pages.pairs_run_on, pages.baskets_run_on], [["macross", "rsi", "roc"], ["macross", "rsi", "roc"]]);
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "macross" } })) as { content: { text: string }[] }).content[0].text);
  for (const verb of ["optimize", "screen", "evaluate"]) {
    assert.deepEqual(Object.keys(pg[verb].also_takes), ["pairs", "as_basket"], verb);
    assert.match(pg[verb].also_takes.pairs, /^in place of tickers or a list: pairs written "A\/B", each read as one series, the price of A over the price of B; daily bars only, on the price \(no metric\) and its own returns \(no relative basis\)$/);
    assert.match(pg[verb].also_takes.as_basket, /^true, with tickers or a list: the names as one basket, read as one series \(equal weights at its start, then held\); any of the page's bars, on the price \(no metric\)/);
    assert.ok(!/(^|, )pairs( and ratios)?,|a combined basket|the names as one basket/.test(pg[verb].not_offered), `${verb}: ${pg[verb].not_offered}`);
    assert.match(pg[verb].not_offered, /a weighted or rebalanced basket, weekly or monthly bars on pairs/);
  }
  const tva = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "tva" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual(["also_takes" in tva.optimize, "also_takes" in tva.screen, "also_takes" in tva.evaluate], [false, false, false]);
  // The arguments are on each tool, said in its schema.
  const tools = (await c.listTools()).tools;
  for (const name of ["research_optimize", "research_screen", "save_research_screen", "research_evaluate"]) {
    const props = (tools.find((t) => t.name === name)!.inputSchema as { properties: Record<string, { description?: string }> }).properties;
    assert.match(props.pairs.description ?? "", /pairs, each written "A\/B" and read as one series, the price of A over the price of B/, name);
    assert.match(props.as_basket.description ?? "", /the names as one equal-weighted basket, read as one series/, name);
  }
  await c.close();
});

test("research tools, ROC widened: a metric, projected bars, pairs on every day both legs have, and the names as one basket on its four tools", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie, "ticked");
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const pairRow = (label: string) => ({ ticker: label, name: label, pairA: label.split("/")[0], pairB: label.split("/")[1] });
  const optRow = (ticker: string) => ({ ticker, swept: 8, bestCategory: "ROC Cross Above 0", bestScore: 50, bars: 2515, from: "2016-12-27", to: "2026-12-24", now: { config: "ROC(14) cross 0", signal: "ROC Above 0 (Bull)", roc: 0.012 }, configs: [] });
  const evalRow = (ticker: string) => ({ ticker, bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 });
  const D = ROC_DEFAULTS;
  const optState = (over: Record<string, unknown> = {}) => ({ mode: "basket", pairTickerA: "", pairTickerB: "", hourlyRun: false, timeframeMode: "daily", frequency: "daily", returnBasis: "absolute", peerLevel: D.peerLevel, signalType: "zero_cross",
    returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: 0.05, minHold: 1, ...over });
  const evalState = (over: Record<string, unknown> = {}) => ({ frequency: "daily", timeframeMode: "daily", signalType: "zero_cross", period: 14, slowPeriod: 50, threshold: 0.05, slopeLookback: 5, evalSide: "long", targetReturn: 0.05, minHold: 1, inputMetric: null, ...over });
  const NO_PERIOD = "none: the page reads a pair on every day both legs have: its date range isn't applied to pairs";
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  try {
    // ── research_optimize. A metric goes with the run and is said back; the price by any of its names is no metric.
    site.tryData["research-roc"] = { asked: 2, rows: [optRow("AAA"), { ticker: "GLOB", none: true, why: 'no "Dividend Yield" on this name, or under a year of it' }] };
    const om = (await run("research_optimize", { page: "roc", tickers: ["AAA", "GLOB"], settings: { metric: "Dividend Yield", basis: "relative" } })).data;
    assert.deepEqual([last().screenId, last().spec.metric, last().spec.settings, "combinedBasket" in last().spec, om.asked.metric, om.asked.period, om.skipped],
      ["research-roc", "Dividend Yield", optState({ returnBasis: "relative" }), false, "Dividend Yield", "10y", [{ ticker: "GLOB", why: 'no "Dividend Yield" on this name, or under a year of it' }]]);
    for (const metric of ["close", "Close", "price"]) { const got = (await run("research_optimize", { page: "roc", tickers: ["AAA"], settings: { metric }, fresh: true })).data; assert.deepEqual(["metric" in last().spec, "metric" in got.asked], [false, false], metric); }
    site.tryData["research-roc"] = { asked: 1, rows: [{ ticker: "GLOB", none: true, why: "x" }] };
    assert.match((await run("research_optimize", { page: "roc", tickers: ["GLOB"], settings: { metric: "Dividend Yield" } })).data.note_on_names, /^no name asked for could be read on "Dividend Yield"/);
    // Projected bars: the page's frequency, and the bars its prices are read on (daily).
    site.tryData["research-roc"] = { asked: 1, rows: [optRow("AAA")] };
    for (const [frequency, timeframeMode] of [["weekly_on_daily", "daily"], ["monthly_on_daily", "daily"], ["weekly", "weekly"], ["monthly", "monthly"]]) {
      const got = (await run("research_optimize", { page: "roc", tickers: ["AAA"], frequency, settings: { signal: "threshold_cross" } })).data;
      assert.deepEqual([last().spec.settings, got.asked.frequency], [optState({ frequency, timeframeMode, signalType: "threshold_cross" }), frequency]);
    }
    // Pairs: the page's Pair Combo rows, with no period (the page applies none to a pair). A basket: its "combined".
    site.tryData["research-roc"] = { asked: 2, rows: [optRow("AAA/BBB"), { ticker: "CCC/GLOB", none: true }] };
    const opx = (await run("research_optimize", { page: "roc", pairs: ["aaa/bbb", "CCC/GLOB"] })).data;
    assert.deepEqual([last().spec.list, last().spec.settings, "combinedBasket" in last().spec, opx.asked.pairs, opx.asked.period, opx.too_little_history], [[pairRow("AAA/BBB"), pairRow("CCC/GLOB")], optState({ mode: "pairCombo" }), false, 2, NO_PERIOD, ["CCC/GLOB"]]);
    assert.match(opx.read_on, /the price of A over the price of B/);
    site.tryData["research-roc"] = { asked: 1, rows: [optRow("BASKET:AAA+BBB+CCC")] };
    const ob = (await run("research_optimize", { page: "roc", tickers: ["AAA", "BBB", "CCC"], as_basket: true, frequency: "weekly_on_daily", period: "5y" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings, last().spec.datePreset, ob.asked.as_basket, ob.asked.period, ob.rows.map((r: { ticker: string }) => r.ticker)],
      [[{ ticker: "BASKET:AAA+BBB+CCC", name: "BASKET:AAA+BBB+CCC" }], { name: "AAA+BBB+CCC", tickers: ["AAA", "BBB", "CCC"] }, optState({ frequency: "weekly_on_daily" }), "5y", true, "5y", ["BASKET:AAA+BBB+CCC"]]);
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "roc", pairs: ["AAA/BBB"], frequency: "weekly" }, /roc: pairs run on daily bars: the page offers no other frequency for them \(asked for weekly\)/],
      [{ page: "roc", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /roc: pairs run on the price: no metric with them \(the page ignores one there\)/],
      [{ page: "roc", pairs: ["AAA/BBB"], settings: { basis: "relative" } }, /roc: pairs run on its own returns: basis relative reads a name's workbook peers, and a pair has none/],
      [{ page: "roc", pairs: ["AAA/BBB"], period: "5y" }, /roc: no period with pairs: the page reads a pair on every day both legs have: its date range isn't applied to pairs/],
      [{ page: "roc", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /roc: a basket runs on the price: no metric with it/],
      [{ page: "roc", tickers: ["AAA", "BBB"], as_basket: true, settings: { basis: "relative" } }, /roc: a basket runs on its own returns: basis relative reads a name's workbook peers, and a basket has none/],
      [{ page: "roc", tickers: ["AAA"], frequency: "hourly" }, /frequency/i], [{ page: "roc", tickers: ["AAA"], settings: { metric: "" } }, /metric/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_optimize", args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");

    // ── research_screen: the spec the page's "Alert me" saves (lib/rocDefaults rocScreenSpec) in each case.
    site.tryOutcome = { ok: true, ms: 600, hits: [{ key: "Dividend Yield|AAA|x", subject: "AAA", label: "▲ ROC(14) cross 0", direction: 1, date: "2026-12-22", detail: "on Dividend Yield · fired 2 bars ago" }] };
    const sm = (await run("research_screen", { page: "roc", tickers: ["AAA", "CCC"], frequency: "weekly_on_daily", settings: { metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().screenId, last().spec.metric, last().spec.settings.inputSelection, last().spec.settings.frequency, last().spec.settings.timeframeMode, last().spec.settings.mode, last().spec.combinedBasket, sm.asked.metric, sm.asked.frequency, sm.asked.period],
      ["roc-signal", "Dividend Yield", { kind: "workbook", metric: "Dividend Yield" }, "weekly_on_daily", "daily", "basket", null, "Dividend Yield", "weekly_on_daily", "10y"]);
    // On the projected bars the page reads the week still forming: said with the answer, and what it does to a nightly screen.
    assert.match(sm.caution, /^on these bars the page reads the week \(month\) still forming as if it had closed: .*; a nightly screen saved on them can post the same cross again each night of that week$/);
    const plainScreen = (await run("research_screen", { page: "roc", tickers: ["AAA", "CCC"], settings: { metric: "close" } })).data;
    assert.deepEqual(["metric" in last().spec, last().spec.settings.inputSelection, "caution" in plainScreen], [false, { kind: "close", series: "close" }, false]);
    for (const frequency of ["weekly", "monthly"]) assert.equal("caution" in (await run("research_screen", { page: "roc", tickers: ["AAA"], frequency })).data, false, frequency);
    assert.match((await run("research_screen", { page: "roc", tickers: ["AAA"], frequency: "monthly_on_daily" })).data.caution, /still forming/);
    site.tryOutcome = { ok: true, ms: 600, hits: [{ key: "k", subject: "AAA/CCC", label: "▲ x", direction: 1, date: "2026-12-22", detail: "fired 2 bars ago" }] };
    const sp = (await run("research_screen", { page: "roc", pairs: ["AAA/CCC", "GLOB/AAA"] })).data;
    assert.deepEqual([last().spec.tickersToRun, last().spec.settings.mode, last().spec.combinedBasket, sp.asked.pairs, sp.asked.period, sp.rows.map((r: { ticker: string }) => r.ticker)], [[pairRow("AAA/CCC"), pairRow("GLOB/AAA")], "pairCombo", null, 2, NO_PERIOD, ["AAA/CCC"]]);
    site.tryOutcome = { ok: true, ms: 600, hits: [] };
    const sb = (await run("research_screen", { page: "roc", tickers: ["AAA", "CCC", "GLOB"], as_basket: true, frequency: "monthly" })).data;
    assert.deepEqual([last().spec.tickersToRun, last().spec.combinedBasket, last().spec.settings.mode, last().spec.settings.timeframeMode, sb.asked.as_basket, sb.asked.period],
      [[{ ticker: "BASKET:AAA+CCC+GLOB", name: "BASKET:AAA+CCC+GLOB" }], { name: "AAA+CCC+GLOB", tickers: ["AAA", "CCC", "GLOB"] }, "basket", "monthly", true, "10y"]);
    const screened = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "roc", tickers: ["AAA"], settings: { metric: "P/E" } }, /roc's settings: metric: no workbook name carries "P\/E" \(list_metrics gives the exact names\)/],
      [{ page: "roc", pairs: ["AAA/BBB"], frequency: "weekly_on_daily" }, /roc: pairs run on daily bars/], [{ page: "roc", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/],
      [{ page: "roc", pairs: ["AAA/BBB"], period: "3y" }, /roc: no period with pairs: the page reads a pair on every day both legs have/],
      [{ page: "roc", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/], [{ page: "roc", tickers: ["AAA"], frequency: "quarterly" }, /roc has no quarterly frequency: the page offers daily and weekly and monthly and weekly_on_daily and monthly_on_daily/],
    ] as [Record<string, unknown>, RegExp][]) {
      assert.match((await run("research_screen", args)).error ?? "", why, JSON.stringify(args));
      assert.match((await run("save_research_screen", args)).error ?? "", why, `save ${JSON.stringify(args)}`);
    }
    assert.equal(site.tryPosts.length, screened);

    // ── save_research_screen: the page's state to reopen with, in the keys its restore reads.
    type Saved = { name: string; screenId: string; presetKey: string; config: Record<string, any>; spec: Record<string, any> };
    site.tryOutcome = { ok: true, ms: 600, hits: [] };
    await run("save_research_screen", { page: "roc", tickers: ["BBB", "CCC"], frequency: "weekly_on_daily", settings: { metric: "Dividend Yield", signal: "threshold_cross", min_hold_bars: 3 }, name: "ROC on yield, weekly" });
    const onMetric = site.screens.at(-1) as Saved;
    assert.deepEqual([onMetric.screenId, onMetric.presetKey, onMetric.spec.metric, onMetric.config],
      ["roc-signal", "optimizer:roc", "Dividend Yield", { mode: "basket", basketTickers: ["BBB", "CCC"], basketMode: "stocks", frequency: "weekly_on_daily", inputSelection: { kind: "workbook", metric: "Dividend Yield" }, signalType: "threshold_cross", minHold: 3 }]);
    await run("save_research_screen", { page: "roc", pairs: ["BBB/CCC", "AAA/GLOB"], name: "ROC pairs" });
    const onPairs = site.screens.at(-1) as Saved;
    assert.deepEqual([onPairs.spec.tickersToRun, onPairs.spec.settings.mode, onPairs.config],
      [[pairRow("BBB/CCC"), pairRow("AAA/GLOB")], "pairCombo", { mode: "pairCombo", pairCombo: { pairs: [{ a: "BBB", b: "CCC" }, { a: "AAA", b: "GLOB" }] }, frequency: "daily", inputSelection: { kind: "close", series: "close" }, signalType: "zero_cross", minHold: 1 }]);
    await run("save_research_screen", { page: "roc", tickers: ["BBB", "CCC", "GLOB"], as_basket: true, name: "ROC basket" });
    const onBasket = site.screens.at(-1) as Saved;
    assert.deepEqual([onBasket.spec.combinedBasket, onBasket.config], [{ name: "BBB+CCC+GLOB", tickers: ["BBB", "CCC", "GLOB"] },
      { mode: "basket", basketTickers: ["BBB", "CCC", "GLOB"], basketMode: "combined", frequency: "daily", inputSelection: { kind: "close", series: "close" }, signalType: "zero_cross", minHold: 1 }]);
    const page = fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8");
    for (const line of ['data.mode === "pairCombo" ||', "if (data.pairCombo) pairComboState.hydrate(data.pairCombo);", 'if (data.basketMode === "stocks" || data.basketMode === "combined")', 'data.frequency.endsWith("_on_daily") || data.frequency === "monthly_on_daily" || data.frequency === "hourly"',
      "const sel = parseInputSelection(data.inputSelection); // all current + legacy shapes", "pairCombo: pairComboState.serialize(),", "if (data.signalType) setSignalType(data.signalType);", 'if (typeof data.minHold === "number") setMinHold(data.minHold);',
      // What the page's own "Alert me" saves: the run list in each mode, the basket, and the metric of its Input Series.
      "tickersToRun, combinedBasket, range: alertRange(dateRange, datePreset, createDateRangeFromPreset as any),", "firingFilter, firingBars, metric: inputMetric,", "const inputMetric = runOnPriceMode ? null : inputMetricOf(inputSelection);"]) assert.ok(page.includes(line), line);

    // ── research_evaluate: the Evaluate tab's state, the Input Series as `inputMetric`, a pair as its row, a basket with the run.
    site.tryData["research-roc-evaluate"] = { asked: 1, rows: [evalRow("AAA")] };
    const em = (await run("research_evaluate", { page: "roc", tickers: ["AAA"], frequency: "monthly_on_daily", settings: { metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().screenId, last().spec.settings, "combinedBasket" in last().spec, em.asked.metric, em.asked.frequency, em.asked.period], ["research-roc-evaluate", evalState({ frequency: "monthly_on_daily", inputMetric: "Dividend Yield" }), false, "Dividend Yield", "monthly_on_daily", "10y"]);
    assert.match(em.bars_note, /^on these bars the page reads the week \(month\) still forming as if it had closed: .*closes back$/);
    assert.equal("bars_note" in (await run("research_evaluate", { page: "roc", tickers: ["AAA"], frequency: "weekly" })).data, false);
    site.tryData["research-roc-evaluate"] = { asked: 1, rows: [evalRow("AAA/CCC")] };
    const ep = (await run("research_evaluate", { page: "roc", pairs: ["AAA/CCC"], settings: { roc_period: 20 } })).data;
    assert.deepEqual([last().spec.list, last().spec.settings, "combinedBasket" in last().spec, ep.asked.pairs, ep.asked.period], [[pairRow("AAA/CCC")], evalState({ period: 20 }), false, 1, NO_PERIOD]);
    site.tryData["research-roc-evaluate"] = { asked: 1, rows: [evalRow("BASKET:AAA+CCC")] };
    const eb = (await run("research_evaluate", { page: "roc", tickers: ["AAA", "CCC"], as_basket: true, frequency: "weekly" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings.frequency, last().spec.settings.timeframeMode, eb.asked.as_basket, eb.asked.period],
      [[{ ticker: "BASKET:AAA+CCC", name: "BASKET:AAA+CCC" }], { name: "AAA+CCC", tickers: ["AAA", "CCC"] }, "weekly", "weekly", true, "10y"]);
    const evaluated = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "roc", tickers: ["AAA"], settings: { metric: "P/E" } }, /roc's settings: metric: no workbook name carries "P\/E"/], [{ page: "roc", pairs: ["AAA/BBB"], frequency: "weekly" }, /roc: pairs run on daily bars/],
      [{ page: "roc", pairs: ["AAA/BBB"], period: "1y" }, /roc: no period with pairs: the page reads a pair on every day both legs have/],
      [{ page: "roc", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/], [{ page: "roc", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_evaluate", args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, evaluated);
  } finally { delete site.tryData["research-roc"]; delete site.tryData["research-roc-evaluate"]; site.tryOutcome = { ok: true, ms: 1, hits: [] }; }

  // The runs hand the page's own code its Input Series, its basket, and a pair as the page's own mode.
  const research = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.ok(research.includes("const slot = await eng.runRocItem(m, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => sw.runRocSweep(p) });"));
  assert.ok(research.includes('...(evaluateScope(spec, ticker, meta, "mode") as { mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; basketTickers: string[]; basketMode: string }),\n    filteredByUniverse: [], userBaskets: [],'));
  assert.ok(research.includes('inputSelection: s.inputMetric ? { kind: "workbook", metric: s.inputMetric } : input.defaultInputSelection, dateRange, frequency: s.frequency, timeframeMode: s.timeframeMode, hourlyRun: false,'));

  // research_pages: the setting, the bars and what else each run takes.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "roc" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([Object.keys(pg.optimize.settings), pg.optimize.settings.metric.default, pg.optimize.every_run.frequencies, pg.screen.settings.metric.default], [["signal", "min_hold_bars", "basis", "metric"], "close", ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], "close"]);
  for (const verb of ["optimize", "screen", "evaluate"]) {
    assert.deepEqual(Object.keys(pg[verb].also_takes), ["pairs", "as_basket"], verb);
    assert.match(pg[verb].also_takes.pairs, verb === "optimize" ? /; daily bars only, on the price \(no metric\) and its own returns \(no relative basis\), every day both legs have \(no period\)$/ : /; daily bars only, on the price \(no metric\), every day both legs have \(no period\)$/);
    assert.match(pg[verb].also_takes.as_basket, verb === "optimize" ? /; any of the page's bars, on the price \(no metric\) and its own returns \(no relative basis\)$/ : /; any of the page's bars, on the price \(no metric\)$/);
    assert.ok(!/metric as the input|a combined basket|(^|, )pairs,|W\/D/.test(pg[verb].not_offered), `${verb}: ${pg[verb].not_offered}`);
    assert.match(pg[verb].not_offered, /^hourly bars, a weighted or rebalanced basket, weekly or monthly bars on pairs/);
  }
  // RSI Regime and MA Cross apply the date range to a pair: no such rule there, and a period goes with pairs.
  for (const page of ["rsi", "macross"]) { const other = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text); assert.ok(!/no period/.test(other.optimize.also_takes.pairs), page); }
  site.tryData["research-rsi-regime"] = { asked: 1, rows: [] };
  try {
    const onRsi = await run("research_optimize", { page: "rsi", pairs: ["AAA/BBB"], period: "5y" });
    assert.deepEqual([onRsi.error, onRsi.data.asked.period, (site.tryPosts.at(-1) as Post).spec.datePreset], [null, "5y", "5y"]);
    assert.equal((await run("research_optimize", { page: "rsi", pairs: ["AAA/BBB"] })).data.asked.period, "10y");
  } finally { delete site.tryData["research-rsi-regime"]; }
  await c.close();
});

test("research tools, RSI Regime widened: a metric as the input, projected bars, pairs and the names as one basket on its four tools", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie, "ticked");
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const pairRow = (label: string) => ({ ticker: label, name: label, pairA: label.split("/")[0], pairB: label.split("/")[1] });
  const optRow = (ticker: string) => ({ ticker, swept: 48, bestCategory: "Oversold Zone", bestScore: 50, bars: 2515, from: "2016-12-27", to: "2026-12-24", now: { config: "RSI(14) 30/70", signal: "Neutral", rsi: 51.2 }, configs: [] });
  const evalRow = (ticker: string) => ({ ticker, bars: 2515, from: "2016-12-27", to: "2026-12-24", signals: 0, first: null, last: null, horizons: [], record: [], total: null, totalOver: 0 });
  const D = RSI_REGIME_DEFAULTS;
  const optState = (over: Record<string, unknown> = {}) => ({ runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: "daily", resampleMode: "daily", returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: 0.05, runSignalMode: "zone", ...over });
  const evalState = (over: Record<string, unknown> = {}) => ({ frequency: "daily", evalSignalMode: "exit_oversold", evalRsiPeriod: 14, evalOsLevel: 30, evalObLevel: 70, evalSide: "long", targetReturn: 0.05, minHold: 0, inputMetric: null, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  try {
    // ── research_optimize. A metric goes with the run and is said back; the price by any of its names is no metric.
    site.tryData["research-rsi-regime"] = { asked: 2, rows: [optRow("AAA"), { ticker: "GLOB", none: true, why: 'no "Dividend Yield" on this name, or under a year of it' }] };
    const om = (await run("research_optimize", { page: "rsi", tickers: ["AAA", "GLOB"], settings: { metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().screenId, last().spec.metric, last().spec.settings, "combinedBasket" in last().spec, om.asked.metric, om.skipped], ["research-rsi-regime", "Dividend Yield", optState(), false, "Dividend Yield", [{ ticker: "GLOB", why: 'no "Dividend Yield" on this name, or under a year of it' }]]);
    for (const metric of ["close", "Close", "price"]) { const got = (await run("research_optimize", { page: "rsi", tickers: ["AAA"], settings: { metric }, fresh: true })).data; assert.deepEqual(["metric" in last().spec, "metric" in got.asked], [false, false], metric); }
    site.tryData["research-rsi-regime"] = { asked: 1, rows: [{ ticker: "GLOB", none: true, why: "x" }] };
    assert.match((await run("research_optimize", { page: "rsi", tickers: ["GLOB"], settings: { metric: "Dividend Yield" } })).data.note_on_names, /^no name asked for could be read on "Dividend Yield"/);
    // Projected bars: the page's frequency, and the bars its prices are resampled to (daily).
    site.tryData["research-rsi-regime"] = { asked: 1, rows: [optRow("AAA")] };
    for (const [frequency, resampleMode] of [["weekly_on_daily", "daily"], ["monthly_on_daily", "daily"], ["weekly", "weekly"], ["monthly", "monthly"]]) {
      const got = (await run("research_optimize", { page: "rsi", tickers: ["AAA"], frequency, settings: { signals: "transition" } })).data;
      assert.deepEqual([last().spec.settings, got.asked.frequency], [optState({ frequency, resampleMode, runSignalMode: "transition" }), frequency]);
    }
    // Pairs: the page's Pair Combo rows. A basket: its Basket on "combined", on any of the page's bars.
    site.tryData["research-rsi-regime"] = { asked: 2, rows: [optRow("AAA/BBB"), { ticker: "CCC/GLOB", none: true }] };
    const opx = (await run("research_optimize", { page: "rsi", pairs: ["aaa/bbb", "CCC/GLOB"] })).data;
    assert.deepEqual([last().spec.list, last().spec.settings, "combinedBasket" in last().spec, opx.asked.pairs, opx.too_little_history], [[pairRow("AAA/BBB"), pairRow("CCC/GLOB")], optState({ runMode: "pairCombo" }), false, 2, ["CCC/GLOB"]]);
    assert.match(opx.read_on, /the price of A over the price of B/);
    site.tryData["research-rsi-regime"] = { asked: 1, rows: [optRow("BASKET:AAA+BBB+CCC")] };
    const ob = (await run("research_optimize", { page: "rsi", tickers: ["AAA", "BBB", "CCC"], as_basket: true, frequency: "weekly_on_daily" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings, ob.asked.as_basket, ob.rows.map((r: { ticker: string }) => r.ticker)],
      [[{ ticker: "BASKET:AAA+BBB+CCC", name: "BASKET:AAA+BBB+CCC" }], { name: "AAA+BBB+CCC", tickers: ["AAA", "BBB", "CCC"] }, optState({ frequency: "weekly_on_daily" }), true, ["BASKET:AAA+BBB+CCC"]]);
    const tries = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "rsi", pairs: ["AAA/BBB"], frequency: "weekly" }, /rsi: pairs run on daily bars: the page offers no other frequency for them \(asked for weekly\)/],
      [{ page: "rsi", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /rsi: pairs run on the price: no metric with them \(the page ignores one there\)/],
      [{ page: "rsi", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /rsi: a basket runs on the price: no metric with it/],
      [{ page: "rsi", tickers: ["AAA"], frequency: "hourly" }, /frequency/i], [{ page: "rsi", tickers: ["AAA"], settings: { metric: "" } }, /metric/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_optimize", args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, tries, "refused before anything runs");

    // ── research_screen: the spec the page's "Alert me" saves (lib/rsiRegimeDefaults rsiScreenSpec) in each case.
    site.tryOutcome = { ok: true, ms: 600, hits: [{ key: "Dividend Yield|AAA|x", subject: "AAA", label: "▲ RSI(14) 30/70 · Exit Oversold on Dividend Yield", direction: 1, date: "2026-12-22", detail: "fired 2 bars ago" }] };
    const sm = (await run("research_screen", { page: "rsi", tickers: ["AAA", "CCC"], frequency: "weekly_on_daily", settings: { metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().screenId, last().spec.metric, last().spec.settings.inputSelection, last().spec.settings.frequency, last().spec.settings.resampleMode, last().spec.settings.runMode, last().spec.combinedBasket, sm.asked.metric, sm.asked.frequency],
      ["rsi-regime-signal", "Dividend Yield", { kind: "workbook", metric: "Dividend Yield" }, "weekly_on_daily", "daily", "basket", null, "Dividend Yield", "weekly_on_daily"]);
    await run("research_screen", { page: "rsi", tickers: ["AAA", "CCC"], settings: { metric: "close" } });
    assert.deepEqual(["metric" in last().spec, last().spec.settings.inputSelection], [false, { kind: "close", series: "close" }]);
    site.tryOutcome = { ok: true, ms: 600, hits: [{ key: "k", subject: "AAA/CCC", label: "▲ x", direction: 1, date: "2026-12-22", detail: "fired 2 bars ago" }] };
    const sp = (await run("research_screen", { page: "rsi", pairs: ["AAA/CCC", "GLOB/AAA"] })).data;
    assert.deepEqual([last().spec.tickers, last().spec.settings.runMode, last().spec.combinedBasket, sp.asked.pairs, sp.rows.map((r: { ticker: string }) => r.ticker)], [[pairRow("AAA/CCC"), pairRow("GLOB/AAA")], "pairCombo", null, 2, ["AAA/CCC"]]);
    site.tryOutcome = { ok: true, ms: 600, hits: [] };
    const sb = (await run("research_screen", { page: "rsi", tickers: ["AAA", "CCC", "GLOB"], as_basket: true, frequency: "monthly" })).data;
    assert.deepEqual([last().spec.tickers, last().spec.combinedBasket, last().spec.settings.runMode, last().spec.settings.resampleMode, sb.asked.as_basket], [[{ ticker: "BASKET:AAA+CCC+GLOB", name: "BASKET:AAA+CCC+GLOB" }], { name: "AAA+CCC+GLOB", tickers: ["AAA", "CCC", "GLOB"] }, "basket", "monthly", true]);
    const screened = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "rsi", tickers: ["AAA"], settings: { metric: "P/E" } }, /rsi's settings: metric: no workbook name carries "P\/E" \(list_metrics gives the exact names\)/],
      [{ page: "rsi", pairs: ["AAA/BBB"], frequency: "weekly_on_daily" }, /rsi: pairs run on daily bars/], [{ page: "rsi", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/],
      [{ page: "rsi", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/], [{ page: "rsi", tickers: ["AAA"], frequency: "quarterly" }, /rsi has no quarterly frequency: the page offers daily and weekly and monthly and weekly_on_daily and monthly_on_daily/],
    ] as [Record<string, unknown>, RegExp][]) {
      assert.match((await run("research_screen", args)).error ?? "", why, JSON.stringify(args));
      assert.match((await run("save_research_screen", args)).error ?? "", why, `save ${JSON.stringify(args)}`);
    }
    assert.equal(site.tryPosts.length, screened);

    // ── save_research_screen: the page's state to reopen with, in the keys its restore reads.
    type Saved = { name: string; screenId: string; presetKey: string; config: Record<string, any>; spec: Record<string, any> };
    site.tryOutcome = { ok: true, ms: 600, hits: [] };
    await run("save_research_screen", { page: "rsi", tickers: ["BBB", "CCC"], frequency: "weekly_on_daily", settings: { metric: "Dividend Yield", signal: "enter_oversold" }, name: "RSI on yield, weekly" });
    const onMetric = site.screens.at(-1) as Saved;
    assert.deepEqual([onMetric.screenId, onMetric.presetKey, onMetric.spec.metric, onMetric.config],
      ["rsi-regime-signal", "optimizer:rsi-regime", "Dividend Yield", { mode: "basket", basketTickers: ["BBB", "CCC"], basketMode: "stocks", frequency: "weekly_on_daily", inputSelection: { kind: "workbook", metric: "Dividend Yield" } }]);
    await run("save_research_screen", { page: "rsi", pairs: ["BBB/CCC", "AAA/GLOB"], name: "RSI pairs" });
    const onPairs = site.screens.at(-1) as Saved;
    assert.deepEqual([onPairs.spec.tickers, onPairs.spec.settings.runMode, onPairs.config], [[pairRow("BBB/CCC"), pairRow("AAA/GLOB")], "pairCombo", { mode: "pairCombo", pairCombo: { pairs: [{ a: "BBB", b: "CCC" }, { a: "AAA", b: "GLOB" }] }, frequency: "daily", inputSelection: { kind: "close", series: "close" } }]);
    await run("save_research_screen", { page: "rsi", tickers: ["BBB", "CCC", "GLOB"], as_basket: true, name: "RSI basket" });
    const onBasket = site.screens.at(-1) as Saved;
    assert.deepEqual([onBasket.spec.combinedBasket, onBasket.config], [{ name: "BBB+CCC+GLOB", tickers: ["BBB", "CCC", "GLOB"] }, { mode: "basket", basketTickers: ["BBB", "CCC", "GLOB"], basketMode: "combined", frequency: "daily", inputSelection: { kind: "close", series: "close" } }]);
    const page = fs.readFileSync("client/src/pages/RSIRegimeOptimizer.tsx", "utf8");
    for (const line of ['state.mode === "pairCombo" ||', "if (state.pairCombo) pairComboPicker.hydrate(state.pairCombo);", 'if (state.basketMode === "stocks" || state.basketMode === "combined")', 'state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily" ||',
      "const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes", "pairCombo: pairComboPicker.serialize(),",
      // What the page's own "Alert me" saves: the run list in each mode, the basket, and the metric of its Input Series.
      "tickers, combinedBasket, range: alertRange(dateRange, datePreset, (createDateRangeFromPreset as any)),", "screen: lastScreen, firingFilter, firingBars, metric: inputMetricOf(inputSelection),"]) assert.ok(page.includes(line), line);

    // ── research_evaluate: the Evaluate tab's state, the Input Series as `inputMetric`, a pair as its row, a basket with the run.
    site.tryData["research-rsi-evaluate"] = { asked: 1, rows: [evalRow("AAA")] };
    const em = (await run("research_evaluate", { page: "rsi", tickers: ["AAA"], frequency: "monthly_on_daily", settings: { metric: "Dividend Yield" } })).data;
    assert.deepEqual([last().screenId, last().spec.settings, "combinedBasket" in last().spec, em.asked.metric, em.asked.frequency], ["research-rsi-evaluate", evalState({ frequency: "monthly_on_daily", inputMetric: "Dividend Yield" }), false, "Dividend Yield", "monthly_on_daily"]);
    site.tryData["research-rsi-evaluate"] = { asked: 1, rows: [evalRow("AAA/CCC")] };
    const ep = (await run("research_evaluate", { page: "rsi", pairs: ["AAA/CCC"], settings: { signal: "neutral" } })).data;
    assert.deepEqual([last().spec.list, last().spec.settings, "combinedBasket" in last().spec, ep.asked.pairs], [[pairRow("AAA/CCC")], evalState({ evalSignalMode: "neutral" }), false, 1]);
    site.tryData["research-rsi-evaluate"] = { asked: 1, rows: [evalRow("BASKET:AAA+CCC")] };
    const eb = (await run("research_evaluate", { page: "rsi", tickers: ["AAA", "CCC"], as_basket: true, frequency: "weekly" })).data;
    assert.deepEqual([last().spec.list, last().spec.combinedBasket, last().spec.settings.frequency, eb.asked.as_basket], [[{ ticker: "BASKET:AAA+CCC", name: "BASKET:AAA+CCC" }], { name: "AAA+CCC", tickers: ["AAA", "CCC"] }, "weekly", true]);
    const evaluated = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "rsi", tickers: ["AAA"], settings: { metric: "P/E" } }, /rsi's settings: metric: no workbook name carries "P\/E"/], [{ page: "rsi", pairs: ["AAA/BBB"], frequency: "weekly" }, /rsi: pairs run on daily bars/],
      [{ page: "rsi", pairs: ["AAA/BBB"], settings: { metric: "Dividend Yield" } }, /pairs run on the price: no metric with them/], [{ page: "rsi", tickers: ["AAA", "BBB"], as_basket: true, settings: { metric: "Dividend Yield" } }, /a basket runs on the price: no metric with it/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await run("research_evaluate", args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, evaluated);
  } finally { delete site.tryData["research-rsi-regime"]; delete site.tryData["research-rsi-evaluate"]; site.tryOutcome = { ok: true, ms: 1, hits: [] }; }

  // The runs hand the page's own code its Input Series and its basket.
  const research = fs.readFileSync("server/alerts/research.ts", "utf8");
  assert.ok(research.includes("const r = await eng.runRsiRegimeItem(meta, settings, null, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => sw.runRsiRegimeSweep(p) });"));
  assert.ok(research.includes('dateRange: fr.createDateRangeFromPreset(spec.datePreset), inputSelection: metric ? { kind: "workbook", metric } : input.defaultInputSelection };'));

  // research_pages: the setting, the bars and what else each run takes.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "rsi" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([Object.keys(pg.optimize.settings), pg.optimize.settings.metric.default, pg.optimize.every_run.frequencies, pg.screen.settings.metric.default], [["signals", "metric"], "close", ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], "close"]);
  for (const verb of ["optimize", "screen", "evaluate"]) {
    assert.deepEqual(Object.keys(pg[verb].also_takes), ["pairs", "as_basket"], verb);
    assert.match(pg[verb].also_takes.pairs, /; daily bars only, on the price \(no metric\)$/);
    assert.match(pg[verb].also_takes.as_basket, /; any of the page's bars, on the price \(no metric\)$/);
    assert.ok(!/metric as the input|a combined basket|(^|, )pairs,|W\/D/.test(pg[verb].not_offered), `${verb}: ${pg[verb].not_offered}`);
    assert.match(pg[verb].not_offered, /^hourly bars, a weighted or rebalanced basket, weekly or monthly bars on pairs/);
  }
  await c.close();
});

test("research_evaluate, MA Slope: the deep dive on one configuration, each side's table and turns, and the conditioners; no side, target, wait or date range", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { page: "maslope", tickers: ["AAA"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const det = { slopeLookback: 3, measure: "diff", normalization: "ma", thresholdMode: "mad", thresholdK: 0.3, tCrit: 2, confirmBars: 1, minBarsBetween: 5, detectCurvature: true, trendFilter: "off" };
  const hz = (horizon: string, count: number, mean: number | null) => ({ horizon, count, mean, median: mean == null ? null : mean / 2, pUp: mean == null ? null : 0.6123456, p25: mean == null ? null : -1.23456, p75: mean == null ? null : 3.45678, base: 0.812345, edge: mean == null ? null : mean - 0.812345, t: mean == null ? null : 1.987654 });
  const turn = (date: string, slope: number) => ({ date, slope, fwd: { "1W": 1.234567, "1M": -2.345678, "6M": null } });
  const split = (n: number, hit: number | null, mean: number | null) => ({ n, hit, mean });
  const row = {
    ticker: "AAA", bars: 3391, from: "2013-12-27", to: "2026-12-24", horizon: "1M", label: "EMA 50", maType: "EMA", period: 50, side: "down",
    edge: 1.049583, tStat: 0.674931, score: 0.497896, insufficient: false, rankN: 9, rankPUp: 0.444444, rankMean: -0.23456, rankWindow: "train", nUp: 11, nDown: 12, eventsPerYear: 1.709876,
    holdout: { splitDate: "2022-11-04", trainN: 9, hoN: 3, hoEdge: -0.5123456, hoT: -0.345678, confirmed: false }, last: { direction: "up", date: "2026-01-26", barsSince: 230 },
    studies: [
      { side: "up", events: 3, horizons: [hz("1W", 3, 0.512345), hz("1M", 3, 1.98765), hz("6M", 0, null)], log: [turn("2026-01-26", 12.34567), turn("2021-03-01", 8.1), turn("2015-06-10", 3.3)] },
      { side: "down", events: 1, horizons: [hz("1W", 1, -0.7)], log: [turn("2024-08-05", -6.54321)] },
      { side: "curvUp", events: 0, horizons: [hz("1W", 0, null)], log: [] },
    ],
    conditioners: [
      { side: "up", nTrain: 9, nHoldout: 2, rows: [
        { id: "trend-agree", label: "Long-MA slope agrees (with-trend entry)", on: split(5, 0.8, 2.123456), off: split(5, 0.4, -0.5), upliftMean: 2.623456, upliftHit: 40, oosUplift: -1.234567, confirmed: false },
        { id: "low-vol", label: "Quiet regime (20d vol below trailing median)", on: split(2, 0.5, 1), off: split(7, 0.571429, 0.2), upliftMean: null, upliftHit: null, oosUplift: null, confirmed: null }] },
      { side: "down", nTrain: 10, nHoldout: 0, rows: [] },
    ],
  };
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-ma-slope-evaluate"] = { asked: 3, rows: [row, { ticker: "GLOB", none: true, why: "no price data" }, { ticker: "CCC", none: true }] };
  try {
    // The page's defaults: the deep dive's grid is the one configuration, on the price, at the page's opening horizon.
    const d = (await call({ tickers: ["AAA", "GLOB", "CCC"] })).data;
    assert.deepEqual([last().screenId, last().spec], ["research-ma-slope-evaluate", { list: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }, { ticker: "CCC", name: "Gamma Towers" }],
      freq: "daily", metric: "close", primaryH: 21, settings: { ddTypes: ["EMA"], ddPeriods: [50], det, minEvents: 10, holdoutPct: 30 } }]);
    assert.deepEqual(d.asked, { page: "maslope", names: 3, frequency: "daily", ma_type: "EMA", length: 50, horizon: "1M", min_events: 10, holdout_pct: 30, slope_lookback: 3, measure: "diff", normalization: "ma", threshold_mode: "mad", threshold_k: 0.3,
      confirm_bars: 1, min_bars_between: 5, curvature: true, trend_filter: "off" });
    assert.deepEqual([d.configuration, d.too_little_history, d.not_evaluated, d.rows.length, /picked for its record flatters itself/.test(d.caution), /holdout/.test(d.caution)], ["EMA 50 · daily", ["CCC"], [{ ticker: "GLOB", why: "no price data" }], 1, true, true]);
    // The summary in research_optimize's own words, then the sides and the conditioners.
    assert.deepEqual(d.rows[0], {
      ticker: "AAA", bars: 3391, from: "2013-12-27", to: "2026-12-24", horizon: "1M",
      turn: "down", reads: "sell", score: 0.498, turns: 9, edge_points: 1.05, t: 0.675, mean_return_pct: -0.235, went_up_pct: 44.4, read_on: "the bars before the holdout",
      holdout: { from: "2022-11-04", turns: 3, edge_points: -0.512, t: -0.346, held: false }, up_turns: 11, down_turns: 12, turns_a_year: 1.71, last_turn: { direction: "up", date: "2026-01-26", bars_ago: 230 },
      sides: {
        up: { turns: 3,
          horizons: [{ horizon: "1W", turns: 3, mean_return_pct: 0.512, median_return_pct: 0.256, went_up_pct: 61.2, p25_pct: -1.23, p75_pct: 3.46, every_bar_mean_pct: 0.812, edge_points: -0.3, mean_t: 1.99 },
            { horizon: "1M", turns: 3, mean_return_pct: 1.99, median_return_pct: 0.994, went_up_pct: 61.2, p25_pct: -1.23, p75_pct: 3.46, every_bar_mean_pct: 0.812, edge_points: 1.18, mean_t: 1.99 },
            { horizon: "6M", turns: 0, mean_return_pct: null, median_return_pct: null, went_up_pct: null, p25_pct: null, p75_pct: null, every_bar_mean_pct: 0.812, edge_points: null, mean_t: null }],
          record: [{ date: "2026-01-26", slope_bps_per_bar: 12.3, return_pct: { "1W": 1.235, "1M": -2.346, "6M": null } }, { date: "2021-03-01", slope_bps_per_bar: 8.1, return_pct: { "1W": 1.235, "1M": -2.346, "6M": null } },
            { date: "2015-06-10", slope_bps_per_bar: 3.3, return_pct: { "1W": 1.235, "1M": -2.346, "6M": null } }] },
        down: { turns: 1, horizons: [{ horizon: "1W", turns: 1, mean_return_pct: -0.7, median_return_pct: -0.35, went_up_pct: 61.2, p25_pct: -1.23, p75_pct: 3.46, every_bar_mean_pct: 0.812, edge_points: -1.51, mean_t: 1.99 }],
          record: [{ date: "2024-08-05", slope_bps_per_bar: -6.54, return_pct: { "1W": 1.235, "1M": -2.346, "6M": null } }] },
        curvature_up: { turns: 0, horizons: [{ horizon: "1W", turns: 0, mean_return_pct: null, median_return_pct: null, went_up_pct: null, p25_pct: null, p75_pct: null, every_bar_mean_pct: 0.812, edge_points: null, mean_t: null }], record: [] },
      },
      conditioners: {
        up: { turns_before_holdout: 9, holdout_turns: 2, rows: [
          { condition: "Long-MA slope agrees (with-trend entry)", with: { turns: 5, right_pct: 80, avg_pct: 2.12 }, without: { turns: 5, right_pct: 40, avg_pct: -0.5 }, uplift_avg_points: 2.62, uplift_right_points: 40, holdout_uplift_points: -1.23, held: false },
          { condition: "Quiet regime (20d vol below trailing median)", with: { turns: 2, right_pct: 50, avg_pct: 1 }, without: { turns: 7, right_pct: 57.1, avg_pct: 0.2 }, uplift_avg_points: null, uplift_right_points: null, holdout_uplift_points: null, held: "too thin to say" }] },
        down: { turns_before_holdout: 10, holdout_turns: 0, rows: [] },
      },
    });
    // The record's limit is a side's own; none asked for, none sent.
    const two = (await call({ signals: 2 })).data.rows[0];
    assert.deepEqual([two.sides.up.record.map((x: { date: string }) => x.date), two.sides.up.record_shown, two.sides.down.record.length, two.sides.down.record_shown], [["2026-01-26", "2021-03-01"], 2, 1, undefined]);
    const three = (await call({ signals: 3 })).data.rows[0];
    assert.deepEqual([three.sides.up.record.length, three.sides.up.record_shown], [3, undefined], "every turn shown: nothing to say of a limit");
    const none = (await call({ signals: 0 })).data.rows[0];
    assert.deepEqual([none.sides.up.record, none.sides.up.horizons.length, Object.keys(none.conditioners)], [undefined, 3, ["up", "down"]]);
    // Too few turns to rank: said, with no score.
    site.tryData["research-ma-slope-evaluate"] = { asked: 1, rows: [{ ...row, insufficient: true, score: null, holdout: null, rankWindow: "full", side: "up" }] };
    const thin = (await call({ settings: { length: 51 } })).data.rows[0];
    assert.deepEqual([thin.too_few_turns, "score" in thin, thin.read_on, "holdout" in thin, thin.turn, thin.reads], [true, false, "every bar", false, "up", "buy"]);
    // What was asked reaches the page's own state: the type, the length, the detection settings, the bars' own horizon.
    await call({ frequency: "monthly", fresh: true, settings: { ma_type: "HMA", length: 9, horizon: "1y", min_events: 4, holdout_pct: 0, slope_lookback: 7, measure: "regress", normalization: "atr", threshold_mode: "tstat", t_crit: 2.5, confirm_bars: 2, min_bars_between: 3, curvature: false, trend_filter: "counter" } });
    assert.deepEqual([last().fresh, last().spec.freq, last().spec.primaryH, last().spec.settings], [true, "monthly", 12, { ddTypes: ["HMA"], ddPeriods: [9],
      det: { slopeLookback: 7, measure: "regress", normalization: "atr", thresholdMode: "tstat", thresholdK: 0.3, tCrit: 2.5, confirmBars: 2, minBarsBetween: 3, detectCurvature: false, trendFilter: "counter" }, minEvents: 4, holdoutPct: 0 }]);
    await call({ frequency: "weekly", settings: { horizon: "3M" } });
    assert.deepEqual([last().spec.freq, last().spec.primaryH], ["weekly", 13]);
    const before = site.tryPosts.length;
    for (const [args, why] of [
      // The Screen's own question is refused, not ignored; an event study has no side, target, wait or date range.
      [{ settings: { fresh_bars: 5 } }, /maslope's Evaluate doesn't read fresh_bars: an Evaluate reads every turn; how recent the newest one is, is the Screen's question/],
      [{ side: "short" }, /maslope has no side: MA Slope's Evaluate is an event study: what followed each turn against what followed every bar/], [{ target_return_pct: 5, min_hold_bars: 2 }, /maslope has no target_return_pct, min_hold_bars: /],
      [{ period: "5y" }, /maslope has no period: the page has no date range: it reads every bar the name has/],
      [{ settings: { horizon: "1Y" } }, /horizon: no "1Y" on daily bars/], [{ settings: { horizon: "9M" } }, /maslope's settings: horizon: no "9M"/], [{ settings: { ma_type: "XMA" } }, /maslope's settings: ma_type/],
      [{ settings: { holdout_pct: 25 } }, /holdout_pct: one of 0, 20, 30, 40/], [{ settings: { metric: "P/FFO LTM" } }, /no setting "metric"/], [{ frequency: "hourly" }, /hourly|frequency/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
  } finally { delete site.tryData["research-ma-slope-evaluate"]; }

  // research_pages: MA Slope's Evaluate lists its Screen's settings less fresh_bars, and says it has no side, target or
  // wait; the Fractal Trendline backtest's Evaluate is its Optimize with the sweep off.
  const pageOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  const ms = await pageOf("maslope"), tl = await pageOf("autotl");
  assert.deepEqual([Object.keys(ms.evaluate.settings).includes("fresh_bars"), Object.keys(ms.screen.settings).filter((k) => !(k in ms.evaluate.settings)), ms.evaluate.run_with, ms.evaluate.every_run],
    [false, ["fresh_bars"], "research_evaluate", { frequency: "daily", frequencies: ["daily", "weekly", "monthly"], period: null, period_note: "the page has no date range: it reads every bar the name has",
      no_side_target_or_wait: "MA Slope's Evaluate is an event study: what followed each turn against what followed every bar, at every horizon and on both sides at once" }]);
  assert.match(ms.evaluate.not_offered, /hourly bars, pairs, a metric in place of the price/);
  assert.match(tl.optimize.sweeps, /With `sweep` off \(as it opens\) it is the page's backtest of the one `length`, which is its Evaluate/);
  const all = JSON.parse(((await c.callTool({ name: "research_pages", arguments: {} })) as { content: { text: string }[] }).content[0].text);
  const byPage = new Map((all.pages as Record<string, any>[]).map((p) => [p.page, p]));
  assert.deepEqual([byPage.get("maslope").evaluate, byPage.get("autotl").evaluate], [{ run_with: ["research_evaluate"] }, { run_with: ["research_optimize"] }]);
  // One wording for a configuration: research_optimize's MA Slope rows are the same function's.
  const tools = fs.readFileSync("server/mcp/researchTools.ts", "utf8");
  assert.ok(tools.includes("best: (r.configs as Row[]).map((c) => slopeConfigRow(c, o.horizons)),"));
});

test("research_evaluate, Universal Hit-Rate: the page's table from the run its Screen builds its library with, each name's setups in the page's order", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { page: "universal", tickers: ["AAA", "GLOB", "CCC"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const hz = (horizon: string, count: number, hitRate: number) => ({ horizon, count, hitRate, winRate: 0.5, avgReturn: 1.234567, medianReturn: 1, stdReturn: 4, tStat: 2.345678, avgTrough: -3 });
  const setup = (subject: string, id: string, dir: string, hitRate: number, over: Record<string, unknown> = {}) => ({
    key: `${subject}|${id}|p1|${dir}`, subject, mode: "single", family: "technical", signalId: id, signalLabel: `Signal ${id}`, presetId: "p1", paramsLabel: "14 / 30", direction: dir, horizon: "3M",
    hitRate, winRate: 0.612345, avgReturn: 4.123456, medianReturn: 3.5, tStat: 2.71828, occurrences: 24, freqPerYear: 1.846154, firstSignalDate: "2014-03-03", lastSignalDate: "2026-12-17", lastSignalBarsAgo: 4, firingNow: false,
    allHorizons: [hz("1M", 24, 0.5), hz("3M", 23, hitRate)], recentSignalDates: ["2025-01-10", "2025-06-02", "2025-09-15", "2026-02-02", "2026-05-11", "2026-09-01", "2026-12-04"], ...over,
  });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-universal-sweep"] = { names: 3, signals: 9, settings: {}, rows: [
    setup("AAA", "tech.a", "long", 0.7), setup("CCC", "tech.a", "short", 0.66, { firingNow: true, lastSignalBarsAgo: 0 }), setup("AAA", "tech.b", "short", 0.8123456, { firingNow: true, source: "P/FFO LTM" }),
    setup("AAA", "tech.c", "long", 0.7, { recentSignalDates: [], allHorizons: [] }), setup("AAA", "val.z", "long", 0.9, { family: "valuation" })] };
  try {
    const d = (await call({})).data;
    // The Screen's own library run on the page's settings, asked for whole; a name off the workbook reads no valuation series.
    assert.equal(last().screenId, "research-universal-sweep");
    assert.deepEqual([last().spec.tickers, last().spec.priceOnly, last().spec.full, last().spec.settings.barMode, last().spec.settings.horizon, last().spec.settings.hitRateThreshold, last().spec.settings.mode], [["AAA", "GLOB", "CCC"], ["GLOB"], true, "daily", "3M", 0.5, "single"]);
    assert.deepEqual(d.asked, { page: "universal", names: 3, frequency: "daily", horizon: "3M", hit_rate_pct: 50, target_pct: 5 });
    assert.deepEqual([d.configuration, d.qualified_setups, d.names_with_one, d.no_setup_qualified, /picked after the fact/.test(d.caution)], ["5 setups", 5, 2, ["GLOB"], true]);
    // Each name in the order asked, its setups by hit rate, highest first, equal ones as the run gave them.
    assert.deepEqual(d.rows.map((r: any) => [r.ticker, r.setups, r.firing_now, r.best.map((x: any) => x.id), r.best_shown]), [["AAA", 4, 1, ["val.z", "tech.b", "tech.a", "tech.c"], undefined], ["CCC", 1, 1, ["tech.a"], undefined]]);
    assert.deepEqual(d.rows[0].best[1], {
      signal: "Signal tech.b", id: "tech.b", family: "technical", setting: "14 / 30", side: "short", read_on: "P/FFO LTM", horizon: "3M", signals: 24, a_year: 1.85, hit_rate_pct: 81.23, win_rate_pct: 61.23, avg_return_pct: 4.123, median_return_pct: 3.5,
      t_stat: 2.72, first_signal: "2014-03-03", last_signal: "2026-12-17", bars_since_last: 4, firing_now: true,
      horizons: { "1M": { signals: 24, hit_rate_pct: 50, avg_return_pct: 1.235, t_stat: 2.35 }, "3M": { signals: 23, hit_rate_pct: 81.23, avg_return_pct: 1.235, t_stat: 2.35 } },
      latest_counted: ["2026-12-04", "2026-09-01", "2026-05-11", "2026-02-02", "2025-09-15"],
    });
    assert.deepEqual([d.rows[0].best[3].horizons, "latest_counted" in d.rows[0].best[3], "read_on" in d.rows[0].best[0]], [{}, false, false]);
    // `signals` is the most setups a name; none asked for, the counts alone.
    const two = (await call({ signals: 2 })).data.rows[0];
    assert.deepEqual([two.best.map((x: any) => x.id), two.best_shown, two.setups], [["val.z", "tech.b"], 2, 4]);
    const four = (await call({ signals: 4 })).data.rows[0];
    assert.deepEqual([four.best.length, four.best_shown], [4, undefined]);
    const none = (await call({ signals: 0 })).data;
    assert.deepEqual([none.rows[0].best, none.rows[0].setups, none.qualified_setups], [undefined, 4, 5]);
    // The names in the order asked, not the run's or the alphabet's.
    assert.deepEqual((await call({ tickers: ["CCC", "AAA"], signals: 0 })).data.rows.map((r: any) => r.ticker), ["CCC", "AAA"]);
    // What was asked reaches the page's settings, as the Screen's does.
    await call({ frequency: "weekly", fresh: true, settings: { horizon: "6M", hit_rate_pct: 70, target_pct: 8, min_occurrences: 12, min_per_year: 0.5, firing_within_bars: 3, families: ["technical", "event"], signals: ["tech.a"] } });
    const st = last().spec.settings;
    assert.deepEqual([last().fresh, last().spec.full, st.barMode, st.horizon, st.hitRateThreshold, st.targetPct, st.minOccurrences, st.freqFloorPerYear, st.firingLookbackBars, st.enabledSignalIds], [true, true, "weekly", "6M", 0.7, 8, 12, 0.5, 3, ["tech.a"]]);
    // No setup at all: said, not an error (the Screen has nothing to screen; the table is just empty).
    site.tryData["research-universal-sweep"] = { names: 3, signals: 9, settings: {}, rows: [] };
    const empty = (await call({ settings: { hit_rate_pct: 95 } })).data;
    assert.deepEqual([empty.rows, empty.qualified_setups, empty.no_setup_qualified, empty.configuration], [[], 0, ["AAA", "GLOB", "CCC"], "0 setups"]);
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ side: "long" }, /universal has no side: Universal Hit-Rate's Evaluate is its Run's table: every signal at each of its settings and on both sides/], [{ target_return_pct: 5 }, /universal has no target_return_pct: .*settings\.target_pct/],
      [{ min_hold_bars: 2 }, /universal has no min_hold_bars/], [{ period: "5y" }, /universal has no period: a setup's record is read over each name's whole history/],
      [{ frequency: "monthly", settings: { horizon: "1W" } }, /universal: monthly bars have no 1W horizon: 1M or longer/], [{ settings: { families: ["nope"] } }, /universal's settings: families: one or more of/],
      [{ settings: { horizon: "9M" } }, /universal's settings: horizon/], [{ settings: { cooldown: 5 } }, /no setting "cooldown"/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
  } finally { delete site.tryData["research-universal-sweep"]; }

  // research_pages: the same settings as the page's Screen, no side, target or wait, and the Screen's note points here.
  const pg = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "universal" } })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual([JSON.stringify(pg.evaluate.settings) === JSON.stringify(pg.screen.settings), pg.evaluate.run_with, pg.evaluate.every_run.period, pg.evaluate.every_run.frequencies, /its Run's table/.test(pg.evaluate.every_run.no_side_target_or_wait)],
    [true, "research_evaluate", null, ["daily", "weekly", "monthly"], true]);
  assert.match(pg.screen.not_offered, /research_evaluate answers the library's whole table \(every qualified setup, firing or not\)/);
  const hub = JSON.parse(((await c.callTool({ name: "research_pages", arguments: {} })) as { content: { text: string }[] }).content[0].text);
  assert.deepEqual((hub.pages as Record<string, any>[]).find((x) => x.page === "universal")!.evaluate, { run_with: ["research_evaluate"] });
});

test("research_evaluate, the Reversion Scanner and Fibonacci: a name's own view from the page's run, with no side, target or wait", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { tickers: ["AAA", "GLOB", "CCC"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const metas = [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }, { ticker: "CCC", name: "Gamma Towers" }];
  const fwd = (avg: number | null, hit: number | null) => ["5d", "10d", "20d", "60d"].map((h) => ({ h, avg, hit }));
  const bucket = (label: string, n: number, avg: number | null, hit: number | null, quality: number, lo: number | null = null, hi: number | null = null) => ({ label, n, quality, priceLow: lo, priceHigh: hi, fwd: fwd(avg, hit) });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-scanner-evaluate"] = { asked: 3, rows: [{
    ticker: "AAA", n: 3391, from: "2013-12-27", to: "2026-12-24", price: 41.23456, halfLife: 37.123456, over: "20d",
    best: { signal: "rsi14", label: "RSI(14)", value: 27.123456, shown: "27.1", bucket: "20–30", n: 143, quality: 1.234567, direction: "long", expectedMove: 2.345678, expectedPrice: 42.201789, rationale: "RSI(14) = 27.1 sits in the bucket." },
    signals: [
      { signal: "price_z", label: "Z-Score (60d)", value: -1.234567, shown: "-1.23σ", active: 1, buckets: [bucket("≤ −2σ", 12, -0.512345, 41.666667, 0, 30.123456, 33.987654), bucket("−2σ to −1σ", 240, 1.234567, 61.234567, 0.3312345, 33.987654, 37.5), bucket("≥ +2σ", 0, null, null, 0)] },
      { signal: "rsi14", label: "RSI(14)", value: null, shown: null, active: -1, buckets: [bucket("20–30", 143, 2.345678, 66.6, 1.234567)] },
    ],
  }, { ticker: "GLOB", none: true }, { ticker: "CCC", none: true }] };
  const level = (ratio: number, kind: string, price: number, distancePct: number, over: Record<string, unknown> = {}) => ({ ratio, kind, price, distancePct, touchCount: 4, bounceReverseRate: 0.75, avgBounceMagnitudePct: 2.345678, holdRate: 0.5, lastTouchDate: "2026-11-03",
    compositeScore: 0.612345, recentBounce: false, recentBounceDate: null, nearest: false, ...over });
  site.tryData["research-fib-evaluate"] = { asked: 3, rows: [{
    ticker: "AAA", freq: "daily", price: 41.23456, swingHigh: 48.123456, swingLow: 33.5, swingHighDate: "2026-09-14", swingLowDate: "2026-04-07", swingDirection: "up",
    levels: [level(1.272, "extension", 52.101234, -20.857, { touchCount: 0, bounceReverseRate: 0, avgBounceMagnitudePct: 0, holdRate: 0, lastTouchDate: null, compositeScore: 0 }), level(0.382, "retracement", 42.537, -3.0621),
      level(0.5, "retracement", 40.811728, 1.03606, { nearest: true, recentBounce: true, recentBounceDate: "2026-12-18" })],
  }, { ticker: "GLOB", none: true, why: "no price data" }, { ticker: "CCC", none: true, why: "only 40 bars (need 60)" }] };
  try {
    // The Reversion Scanner: the names and the bars, nothing else; the analyzer's own numbers, each bucket once.
    const d = (await call({ page: "scanner" })).data;
    assert.deepEqual([last().screenId, last().spec], ["research-scanner-evaluate", { list: metas, bars: "daily" }]);
    assert.deepEqual([d.asked, d.too_little_history, d.not_evaluated, "configuration" in d, /showed no edge over the next 20 days/.test(d.caution)], [{ page: "scanner", names: 3, frequency: "daily" }, ["GLOB", "CCC"], undefined, false, true]);
    assert.deepEqual(d.rows, [{
      ticker: "AAA", bars: 3391, from: "2013-12-27", to: "2026-12-24", price: 41.2346, half_life_days: 37.1,
      best_now: { reading: "RSI(14)", value: "27.1", bucket: "20–30", side: "long", days_in_bucket: 143, quality: 1.23, expected_move_pct: 2.35, over: "20d", expected_price: 42.202, why: "RSI(14) = 27.1 sits in the bucket." },
      readings: [
        { reading: "Z-Score (60d)", now: "-1.23σ", bucket_now: "−2σ to −1σ", buckets: [
          { bucket: "≤ −2σ", days: 12, after: Object.fromEntries(["5d", "10d", "20d", "60d"].map((h) => [h, { avg_pct: -0.512, reverted_pct: 41.7 }])), price_range: [30.123, 33.988], quality: 0 },
          { bucket: "−2σ to −1σ", days: 240, now: true, after: Object.fromEntries(["5d", "10d", "20d", "60d"].map((h) => [h, { avg_pct: 1.23, reverted_pct: 61.2 }])), price_range: [33.988, 37.5], quality: 0.331 },
          { bucket: "≥ +2σ", days: 0, after: Object.fromEntries(["5d", "10d", "20d", "60d"].map((h) => [h, { avg_pct: null, reverted_pct: null }])), quality: 0 }] },
        { reading: "RSI(14)", now: null, bucket_now: null, buckets: [{ bucket: "20–30", days: 143, after: Object.fromEntries(["5d", "10d", "20d", "60d"].map((h) => [h, { avg_pct: 2.35, reverted_pct: 66.6 }])), quality: 1.23 }] },
      ],
    }]);
    // `signals: 0`: each reading's bucket now, alone (a reading with none has no bucket).
    const light = (await call({ page: "scanner", signals: 0 })).data.rows[0];
    assert.deepEqual(light.readings.map((x: any) => [x.bucket_now, x.buckets.map((b: any) => [b.bucket, b.now])]), [["−2σ to −1σ", [["−2σ to −1σ", true]]], [null, []]]);
    await call({ page: "scanner", frequency: "weekly", fresh: true });
    assert.deepEqual([last().fresh, last().spec.bars], [true, "weekly"]);

    // Fibonacci: the spec the page's "Alert me" saves for these names; every level, the nearest marked.
    const f = (await call({ page: "fib" })).data;
    assert.equal(last().screenId, "research-fib-evaluate");
    assert.deepEqual([last().spec.targets, last().spec.freq, last().spec.datePreset, last().spec.fibCfg.lookbackBars, last().spec.fibCfg.tolerancePct, last().spec.filters.levelKind, "metric" in last().spec],
      [metas.map((m) => ({ key: m.ticker, ticker: m.ticker, name: m.name })), "daily", "5y", 252, 0.005, "all", false]);
    assert.deepEqual(f.asked, { page: "fib", names: 3, frequency: "daily", period: "5y", levels: "all", lookback_bars: 252, tolerance_pct: 0.5, bounce_pct: 1.5, bounce_lookahead: 5, hold_bars: 5, recent_bounce_bars: 10 });
    assert.deepEqual([f.too_little_history, f.not_evaluated], [undefined, [{ ticker: "GLOB", why: "no price data" }, { ticker: "CCC", why: "only 40 bars (need 60)" }]]);
    assert.deepEqual(f.rows, [{
      ticker: "AAA", price: 41.2346, swing: { direction: "up", high: 48.1235, high_on: "2026-09-14", low: 33.5, low_on: "2026-04-07" },
      levels: [
        { level: "127.2% extension", price: 52.1012, price_vs_level_pct: -20.9, touches: 0, bounced_pct: 0, avg_bounce_pct: 0, held_pct: 0, last_touch: null, score: 0 },
        { level: "38.2% retracement", price: 42.537, price_vs_level_pct: -3.06, touches: 4, bounced_pct: 75, avg_bounce_pct: 2.35, held_pct: 50, last_touch: "2026-11-03", score: 0.612 },
        { level: "50% retracement", price: 40.8117, price_vs_level_pct: 1.04, nearest: true, touches: 4, bounced_pct: 75, avg_bounce_pct: 2.35, held_pct: 50, last_touch: "2026-11-03", bounced_on: "2026-12-18", score: 0.612 },
      ],
    }]);
    assert.deepEqual((await call({ page: "fib", signals: 0 })).data.rows[0].levels.map((l: any) => [l.level, l.nearest]), [["50% retracement", true]]);
    // What was asked reaches the page's settings: the bars, the page's own date range, the swing and the touch rules.
    await call({ page: "fib", frequency: "weekly", period: "2y", settings: { levels: "extension", lookback_bars: 60, tolerance_pct: 1, bounce_pct: 3, bounce_lookahead: 8, hold_bars: 4, recent_bounce_bars: 6 } });
    assert.deepEqual([last().spec.freq, last().spec.datePreset, last().spec.filters.levelKind, last().spec.fibCfg], ["weekly", "2y", "extension", { lookbackBars: 60, tolerancePct: 0.01, bounceThresholdPct: 0.03, bounceLookahead: 8, holdBars: 4, recentBounceBars: 6 }]);
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ page: "scanner", side: "long" }, /scanner has no side: the Signal Analyzer reads each bucket of a name's own history/], [{ page: "scanner", target_return_pct: 5 }, /scanner has no target_return_pct/],
      [{ page: "scanner", period: "5y" }, /scanner has no period: the page has no date range/], [{ page: "scanner", settings: { mode: "pairs" } }, /scanner's Evaluate doesn't read mode: the analyzer here is a single name's/],
      [{ page: "scanner", settings: { min_n: 30 } }, /scanner's Evaluate doesn't read min_n/], [{ page: "scanner", settings: { pair_top: 5 } }, /doesn't read pair_top: the pair rule is the Screen's/], [{ page: "scanner", frequency: "monthly" }, /scanner has no monthly frequency: the page offers daily and weekly/],
      [{ page: "fib", side: "short" }, /fib has no side: the ladder is each level's own record/], [{ page: "fib", min_hold_bars: 3 }, /fib has no min_hold_bars/],
      [{ page: "fib", settings: { within_pct: 5 } }, /fib's Evaluate doesn't read within_pct: the ladder lists every level, however far/], [{ page: "fib", settings: { min_touches: 2 } }, /doesn't read min_touches/],
      [{ page: "fib", settings: { only_recent_bounces: true } }, /doesn't read only_recent_bounces/],
      // The date ranges are each page's own: Fibonacci has no 20y or all, an optimizer no 6m.
      [{ page: "fib", period: "all" }, /fib has no "all" period: one of 3m, 6m, 1y, 2y, 3y, 5y, 10y/], [{ page: "rsi", tickers: ["AAA"], period: "6m" }, /rsi has no "6m" period: one of 1y, 3y, 5y, 10y, 20y, all/],
      [{ page: "fib", settings: { lookback_bars: 5 } }, /fib's settings: lookback_bars/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
  } finally { delete site.tryData["research-scanner-evaluate"]; delete site.tryData["research-fib-evaluate"]; }

  // research_pages: the scanner's Evaluate has no settings of its own; Fibonacci's are the swing's; Levels & Trendlines'
  // break score comes with its Screen's rows.
  const pageOf = async (page?: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: page ? { page } : {} })) as { content: { text: string }[] }).content[0].text);
  const sp = await pageOf("scanner"), fp = await pageOf("fib"), hub = await pageOf();
  assert.deepEqual([Object.keys(sp.evaluate.settings), sp.evaluate.every_run], [[], { frequency: "daily", frequencies: ["daily", "weekly"], period: null, period_note: "the page has no date range: it reads every bar a name has",
    no_side_target_or_wait: "the Signal Analyzer reads each bucket of a name's own history, both ways and at fixed horizons" }]);
  assert.deepEqual([Object.keys(fp.evaluate.settings), fp.evaluate.every_run.period, fp.evaluate.every_run.periods, fp.evaluate.every_run.frequencies],
    [["levels", "lookback_bars", "tolerance_pct", "bounce_pct", "bounce_lookahead", "hold_bars", "recent_bounce_bars"], "5y", ["3m", "6m", "1y", "2y", "3y", "5y", "10y"], fp.screen.every_run.frequencies]);
  assert.match(sp.screen.not_offered, /research_evaluate answers the drill-down into a name's buckets/);
  const byPage = new Map((hub.pages as Record<string, any>[]).map((p) => [p.page, p]));
  assert.deepEqual([byPage.get("scanner").evaluate, byPage.get("fib").evaluate, byPage.get("levels").evaluate], [{ run_with: ["research_evaluate"] }, { run_with: ["research_evaluate"] }, { run_with: ["research_screen"] }]);
});

test("research_evaluate, Gap Analysis: the page's run on settings of its own, the pooled tables and each name's gaps", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { page: "gapfill", tickers: ["AAA", "GLOB"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const rates = (rate: number | null, n: number) => ["1d", "5d", "20d", "60d"].map((h) => ({ h, rate, n }));
  const gap = (date: string, dir: string, filled: boolean, over: Record<string, unknown> = {}) => ({ date, dir, sizePct: 1.234567, sizeAtr: 0.812345, fillLevel: 41.234567, filled, barsToFill: filled ? 3 : null, fillKey: filled ? "2026-12-08" : null,
    maxFillPct: filled ? 100 : 41.23456, maePct: 2.345678, fwd: { "1d": 0.512345, "5d": -1.234567, "20d": null, "60d": null }, closedWith: true, earnings: false, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryData["research-gap-evaluate"] = {
    asked: 2, truncated: false, horizon: "20d", horizons: ["1d", "5d", "20d", "60d"], gaps: 3, gapsBeforeView: 5,
    rows: [{ ticker: "AAA", bars: 1258, from: "2021-12-27", to: "2026-12-24", lastClose: 41.5, n: 3, up: 2, down: 1, rates: rates(66.666667, 3), everRate: 66.666667, medianBars: 2.5, openNow: 1, nearestPct: -3.456789, avgSize: 1.234567,
      log: [gap("2026-12-15", "up", false, { sizeAtr: null }), gap("2026-12-03", "down", true, { earnings: true }), gap("2026-03-02", "up", true)] }, { ticker: "GLOB", none: true, why: "no price data" }],
    summary: [{ key: "all", n: 3, filledEver: 2, everRate: 66.666667, sameBarRate: 33.333333, rates: rates(66.666667, 3), medianBars: 2.5, open: 1, avgSize: 1.234567 }, { key: "up", n: 2, filledEver: 1, everRate: 50, sameBarRate: 0, rates: rates(50, 2), medianBars: 3, open: 1, avgSize: 1.5 },
      { key: "down", n: 0, filledEver: 0, everRate: null, sameBarRate: null, rates: rates(null, 0), medianBars: null, open: 0, avgSize: null }],
    timeline: [{ period: "2026", up: 2, down: 1, n: 3, rate: 66.666667, eligible: 2 }],
    bySize: [{ label: "1–2%", dir: "up", n: 2, rates: rates(50, 2), everRate: 50, medianBars: 3, avgMaxFill: 70.617284, avgMae: 2.345678, avgFwd: { "1d": 0.512345, "5d": -1.234567, "20d": null, "60d": null }, ladder: [100, 50, 50, 50] }],
    conditions: { baseline: 66.666667, baseN: 2, results: [{ key: "rsi", label: "RSI(14)", gapBar: false, rows: [{ bucket: "<30", n: 1, total: 1, rate: 100, lift: 33.333333, medianBars: 3 }, { bucket: "50–70", n: 2, total: 2, rate: 50, lift: -16.666667, medianBars: 2 }] },
      { key: "relVol", label: "Gap-bar relative volume", gapBar: true, rows: [{ bucket: "<1×", n: 0, total: 1, rate: null, lift: null, medianBars: null }, { bucket: "≥2×", n: 3, total: 3, rate: 66.666667, lift: 0, medianBars: 2.5 }] }] },
  };
  try {
    // The page's own settings as the run reads them; what isn't asked is left to the page's defaults.
    const d = (await call({})).data;
    assert.deepEqual([last().screenId, last().spec], ["research-gap-evaluate", { list: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }],
      settings: { freq: "daily", type: "open", minPct: 0.5, minAtr: 0, datePreset: "5y", bench: "SPY" }, view: { dir: "both", earnings: "all", unit: "pct", hIdx: 2, splitDir: true } }]);
    assert.deepEqual(d.asked, { page: "gapfill", names: 2, frequency: "daily", period: "5y", gap: "open", min_gap_pct: 0.5, benchmark: "SPY", direction: "both", earnings: "all", size_unit: "pct", size_edges: [0.5, 1, 2, 3, 5], horizon: 3, split_by_direction: true });
    assert.deepEqual([d.gaps, d.horizon, d.horizons, d.stopped_early, d.not_evaluated, d.too_little_history, /old enough to say/.test(d.caution)], [3, "20d", ["1d", "5d", "20d", "60d"], undefined, [{ ticker: "GLOB", why: "no price data" }], undefined, true]);
    const within = (pct: number | null, of: number) => Object.fromEntries(["1d", "5d", "20d", "60d"].map((h) => [h, { pct, of }]));
    assert.deepEqual(d.summary, {
      all: { gaps: 3, filled_ever_pct: 66.7, filled_on_gap_bar_pct: 33.3, filled_within: within(66.7, 3), median_bars_to_fill: 2.5, still_open: 1, avg_size_pct: 1.23 },
      up: { gaps: 2, filled_ever_pct: 50, filled_on_gap_bar_pct: 0, filled_within: within(50, 2), median_bars_to_fill: 3, still_open: 1, avg_size_pct: 1.5 },
      down: { gaps: 0, filled_ever_pct: null, filled_on_gap_bar_pct: null, filled_within: within(null, 0), median_bars_to_fill: null, still_open: 0, avg_size_pct: null },
    });
    // A rate is over the gaps old enough to say, not over every gap: the answer carries that count beside it.
    assert.deepEqual(d.by_period, [{ period: "2026", gaps: 3, up: 2, down: 1, filled_within_horizon_pct: 66.7, of: 2 }]);
    assert.deepEqual(d.by_size, [{ size: "1–2%", direction: "up", gaps: 2, filled_ever_pct: 50, filled_within: within(50, 2), median_bars_to_fill: 3, avg_deepest_fill_pct: 70.6, avg_worst_move_away_pct: 2.35,
      avg_return_with_gap_pct: { "1d": 0.512, "5d": -1.23, "20d": null, "60d": null }, reached_pct_of_gap: { "25": 100, "50": 50, "75": 50, "100": 50 } }]);
    assert.deepEqual(d.conditions, { baseline_filled_within_horizon_pct: 66.7, of: 2, by: [
      { condition: "RSI(14)", buckets: [{ bucket: "<30", gaps: 1, filled_within_horizon_pct: 100, of: 1, against_baseline_points: 33.3, median_bars_to_fill: 3 }, { bucket: "50–70", gaps: 2, filled_within_horizon_pct: 50, of: 2, against_baseline_points: -16.7, median_bars_to_fill: 2 }] },
      { condition: "Gap-bar relative volume", read_on: "the gap bar itself", buckets: [{ bucket: "<1×", gaps: 1, filled_within_horizon_pct: null, of: 0, against_baseline_points: null, median_bars_to_fill: null }, { bucket: "≥2×", gaps: 3, filled_within_horizon_pct: 66.7, of: 3, against_baseline_points: 0, median_bars_to_fill: 2.5 }] }] });
    // A name: its own counts, and its gaps newest first.
    assert.deepEqual(d.rows, [{ ticker: "AAA", bars: 1258, from: "2021-12-27", to: "2026-12-24", gaps: 3, up: 2, down: 1, filled_ever_pct: 66.7, filled_within: within(66.7, 3), median_bars_to_fill: 2.5, still_open: 1, nearest_open_fill_vs_price_pct: -3.46, avg_size_pct: 1.23,
      record: [
        { date: "2026-12-15", direction: "up", size_pct: 1.23, fill_level: 41.2346, still_open: true, deepest_fill_pct: 41.2, worst_move_away_pct: 2.35, return_with_gap_pct: { "1d": 0.512, "5d": -1.23, "20d": null, "60d": null } },
        { date: "2026-12-03", direction: "down", size_pct: 1.23, size_atr: 0.812, fill_level: 41.2346, filled_on: "2026-12-08", bars_to_fill: 3, deepest_fill_pct: 100, worst_move_away_pct: 2.35, return_with_gap_pct: { "1d": 0.512, "5d": -1.23, "20d": null, "60d": null }, earnings: true },
        { date: "2026-03-02", direction: "up", size_pct: 1.23, size_atr: 0.812, fill_level: 41.2346, filled_on: "2026-12-08", bars_to_fill: 3, deepest_fill_pct: 100, worst_move_away_pct: 2.35, return_with_gap_pct: { "1d": 0.512, "5d": -1.23, "20d": null, "60d": null } }] }]);
    const two = (await call({ signals: 2 })).data.rows[0];
    assert.deepEqual([two.record.map((x: any) => x.date), two.record_shown], [["2026-12-15", "2026-12-03"], 2]);
    const three = (await call({ signals: 3 })).data.rows[0], none = (await call({ signals: 0 })).data;
    assert.deepEqual([three.record.length, three.record_shown, none.rows[0].record, none.rows[0].gaps, Object.keys(none.summary)], [3, undefined, undefined, 3, ["all", "up", "down"]]);
    // What was asked reaches the page's settings: the bars and its own date range, the gap's kind and least size, the
    // view's filters, the buckets' unit and edges, and the horizon by its place among the bars' four.
    await call({ frequency: "weekly", period: "all", fresh: true, settings: { gap: "full", min_gap_pct: 2, min_gap_atr: 0.5, benchmark: "", direction: "down", earnings: "exclude", size_unit: "atr", size_edges: "0.5 1.5", horizon: 1, split_by_direction: false } });
    assert.deepEqual([last().fresh, last().spec.settings, last().spec.view], [true, { freq: "weekly", type: "full", minPct: 2, minAtr: 0.5, datePreset: "all", bench: "" }, { dir: "down", earnings: "exclude", unit: "atr", atrEdges: "0.5 1.5", hIdx: 0, splitDir: false }]);
    const asked = (await call({ settings: { size_unit: "atr", benchmark: "", min_gap_atr: 0.25 } })).data.asked;
    assert.deepEqual([asked.size_edges, asked.benchmark, asked.min_gap_atr], [[0.25, 0.5, 1, 2], null, 0.25]);
    // A run that stopped at its cap says so.
    site.tryData["research-gap-evaluate"] = { ...site.tryData["research-gap-evaluate"], truncated: true };
    assert.match((await call({ settings: { min_gap_pct: 0 } })).data.stopped_early, /stopped collecting at its cap of gaps: raise min_gap_pct or ask for fewer names/);
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ side: "long" }, /gapfill has no side: Gap Analysis counts fills of every gap, both ways and at the bars' fixed horizons/], [{ target_return_pct: 5, min_hold_bars: 1 }, /gapfill has no target_return_pct, min_hold_bars/],
      [{ period: "6m" }, /gapfill has no "6m" period: one of 1y, 2y, 3y, 5y, 10y, all/], [{ settings: { horizon: 5 } }, /gapfill's settings: horizon/], [{ settings: { gap: "island" } }, /gapfill's settings: gap/],
      [{ settings: { size_edges: "small, big" } }, /gapfill's settings: size_edges: positive numbers as text/],
      // The Open gaps screen's settings are that screen's, not this page's.
      [{ settings: { fresh_bars: 3 } }, /no setting "fresh_bars"\. Its settings are gap, min_gap_pct, min_gap_atr, benchmark, direction, earnings, size_unit, size_edges, horizon, split_by_direction/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
  } finally { delete site.tryData["research-gap-evaluate"]; }

  // research_pages: the page's Screen is Open gaps, on its own settings; its Evaluate is Gap Analysis, on its own.
  const pageOf = async (page?: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: page ? { page } : {} })) as { content: { text: string }[] }).content[0].text);
  const gp = await pageOf("gapfill"), hub = await pageOf();
  assert.deepEqual([Object.keys(gp.evaluate.settings), Object.keys(gp.screen.settings).join() === "min_gap_pct,direction" && !("gap" in gp.screen.settings), gp.evaluate.every_run.period, gp.evaluate.every_run.periods, gp.evaluate.every_run.frequencies],
    [["gap", "min_gap_pct", "min_gap_atr", "benchmark", "direction", "earnings", "size_unit", "size_edges", "horizon", "split_by_direction"], true, "5y", ["1y", "2y", "3y", "5y", "10y", "all"], ["daily", "weekly", "monthly"]]);
  assert.match(gp.evaluate.settings.horizon.what, /daily 1d, 5d, 20d, 60d; weekly 1w, 4w, 13w, 26w; monthly 1mo, 3mo, 6mo, 12mo/);
  assert.match(gp.evaluate.not_offered, /The gaps still open now, with their fill odds, are research_screen's/);
  assert.deepEqual((hub.pages as Record<string, any>[]).find((x) => x.page === "gapfill")!.evaluate, { run_with: ["research_evaluate"] });
});

test("research_evaluate, the Attribution tab's study: the tab's own request, the pooled tables and each name's events", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_evaluate", arguments: { page: "valattr", tickers: ["AAA", "HELD", "GLOB"], ...args } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  const full = (n: number, mean: number, hit: number, tClust: number | null) => ({ n, mean, median: mean - 0.111111, p25: mean - 2.222222, p75: mean + 2.222222, hit, t: 3.333333, tClust });
  const ev = (date: string, over: Record<string, unknown> = {}) => ({ date, state: "compression", tot: -4.123456, mult: -6.234567, est: 2.111111, fwd: { "21": 1.234567, "63": 3.456789, "126": null }, ...over });
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  const data = {
    asked: 3, loaded: 2, maxDate: "2026-12-24", horizons: [21, 63, 126], horizon: 63, measure: "peers", events: 31, names: 2, firstDate: "2015-02-03", lastDate: "2026-11-30", eventsListed: 31,
    verdict: { label: "Weak bullish", help: "Month-clustered |t| between 1.5 and 2: suggestive, not reliable" },
    stats: { peers: [full(30, 0.812345, 56.666667, 1.234567), full(28, 2.345678, 64.285714, 1.812345), null], scope: [null, null, null], drift: [full(30, 0.5, 50, 0.4), full(28, 1.5, 53.571429, 0.9), full(25, 2.5, 60, 1.1)], abs: [full(30, 1.5, 60, 1.6), full(28, 4.5, 67.857143, 2.1), full(25, 8.5, 72, 2.4)] },
    baseline: { peers: [full(900, 0.012345, 49.5, 0.1), full(880, 0.123456, 50.5, 0.2), full(850, 0.2, 51, 0.3)], scope: [null, null, null], drift: [full(900, 0, 50, 0), full(880, 0, 50, 0), full(850, 0, 50, 0)], abs: [full(900, 0.6, 54, 2), full(880, 1.8, 57, 2), full(850, 3.6, 60, 2)] },
    byGroup: [{ key: "Office", n: 20, lastDate: "2026-11-30", stat: { n: 18, mean: 2.812345, median: 2.5, hit: 66.666667 } }, { key: "Retail", n: 11, lastDate: "2025-06-02", stat: null }],
    byYear: [{ key: "2015", n: 4, lastDate: "2015-09-01", stat: { n: 4, mean: -1.234567, median: -0.5, hit: 25 } }, { key: "2026", n: 3, lastDate: "2026-11-30", stat: null }],
    firingNow: [{ ticker: "AAA", group: "Office", date: "2026-12-24", days: 3, stale: false, tot: -4.123456, mult: -6.234567, est: 2.111111 }, { ticker: "HELD", group: "Retail", date: "2026-10-01", days: 12, stale: true, tot: -1.5, mult: -3.5, est: 2 }],
    rows: [
      { ticker: "AAA", group: "Office", basis: "FFO FY2", bars: 3200, from: "2014-01-02", to: "2026-12-24", n: 20, lastDate: "2026-11-30", stat: { n: 18, mean: 2.812345, median: 2.5, hit: 66.666667 }, firing: { days: 3, stale: false, tot: -4.123456, mult: -6.234567, est: 2.111111 },
        listed: 20, log: [ev("2026-11-30", { fwd: { "21": null, "63": null, "126": null } }), ev("2026-03-02"), ev("2025-08-01", { state: null })] },
      { ticker: "HELD", group: "Retail", basis: "EPS FY2", bars: 900, from: "2023-05-01", to: "2026-10-01", n: 0, lastDate: null, stat: null, firing: null, listed: 0, log: [] },
      { ticker: "GLOB", none: true, why: "no price and estimate history on this basis longer than the window" },
    ],
  };
  site.tryData["research-valattr-evaluate"] = data;
  try {
    // The tab's own state as the run reads it: the Screen's settings, the preset's condition, the study's two.
    const d = (await call({})).data;
    assert.deepEqual([last().screenId, last().spec], ["research-valattr-evaluate", { list: [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "HELD", name: "Held On Workbook" }, { ticker: "GLOB", name: "GLOB" }],
      groupField: "subindustry", basisMode: "auto", basisPeriod: "FY2", windowDays: 63, threshold: 0.6, horizon: 63, measure: "peers", lookback: "all",
      cond: { states: ["compression"], clauses: [{ field: "est", op: "gte", value: 1 }] }, cooldown: 21, edgeOnly: true }]);
    assert.deepEqual(d.asked, { page: "valattr", names: 3, frequency: "daily", period: "all", preset: "compression", basis: "auto", basis_period: "FY2", window_days: 63, threshold: 0.6, horizon_days: 63, measure: "peers", group_by: "subindustry", cooldown_bars: 21, first_day_only: true });
    assert.deepEqual([d.names_read, d.events, d.names_with_events, d.first_event, d.last_event, d.horizon_days, d.measure, d.verdict, d.verdict_rule, d.no_reading, d.not_evaluated, d.too_little_history, /by month/.test(d.caution) && /other names given/.test(d.caution)],
      [2, 31, 2, "2015-02-03", "2026-11-30", 63, "peers", "Weak bullish", "Month-clustered |t| between 1.5 and 2: suggestive, not reliable", undefined, [{ ticker: "GLOB", why: "no price and estimate history on this basis longer than the window" }], undefined, true]);
    // The Stats-by-horizon table for each measure: the events' line, the all-days line beside it and the edge between.
    assert.deepEqual(d.after_events.peers, {
      "21": { events: 30, avg_pct: 0.812, median_pct: 0.701, middle_half_pct: [-1.41, 3.03], positive_pct: 56.7, all_days_avg_pct: 0.0123, all_days_positive_pct: 49.5, edge_pct: 0.8, t_by_month: 1.23 },
      "63": { events: 28, avg_pct: 2.35, median_pct: 2.23, middle_half_pct: [0.123, 4.57], positive_pct: 64.3, all_days_avg_pct: 0.123, all_days_positive_pct: 50.5, edge_pct: 2.22, t_by_month: 1.81 },
      "126": null });
    assert.deepEqual([Object.keys(d.after_events), d.after_events.scope, d.after_events.abs["126"].edge_pct, d.after_events.abs["126"].events], [["peers", "scope", "drift", "abs"], { "21": null, "63": null, "126": null }, 4.9, 25]);
    assert.deepEqual(d.by_group, [{ group: "Office", events: 20, last_event: "2026-11-30", with_a_return: 18, avg_pct: 2.81, median_pct: 2.5, positive_pct: 66.7 }, { group: "Retail", events: 11, last_event: "2025-06-02", with_a_return: 0 }]);
    assert.deepEqual(d.by_year, [{ year: "2015", events: 4, with_a_return: 4, avg_pct: -1.23, median_pct: -0.5, positive_pct: 25 }, { year: "2026", events: 3, with_a_return: 0 }]);
    assert.deepEqual(d.meets_it_now, [{ ticker: "AAA", days: 3, price_move_pct: -4.12, rerating_pct: -6.23, revisions_pct: 2.11 }, { ticker: "HELD", days: 12, stale: true, price_move_pct: -1.5, rerating_pct: -3.5, revisions_pct: 2 }]);
    // A name: its line of the By name table and its events, newest first.
    const e3 = { state: "compression", price_move_pct: -4.12, rerating_pct: -6.23, revisions_pct: 2.11 };
    assert.deepEqual(d.rows, [
      { ticker: "AAA", group: "Office", basis: "FFO FY2", bars: 3200, from: "2014-01-02", to: "2026-12-24", events: 20, last_event: "2026-11-30", with_a_return: 18, avg_pct: 2.81, median_pct: 2.5, positive_pct: 66.7, meets_it_now: { days: 3 },
        record: [{ date: "2026-11-30", ...e3, after_pct: { "21": null, "63": null, "126": null } }, { date: "2026-03-02", ...e3, after_pct: { "21": 1.23, "63": 3.46, "126": null } }, { date: "2025-08-01", ...e3, state: null, after_pct: { "21": 1.23, "63": 3.46, "126": null } }], record_shown: 3 },
      { ticker: "HELD", group: "Retail", basis: "EPS FY2", bars: 900, from: "2023-05-01", to: "2026-10-01", events: 0 },
    ]);
    const two = (await call({ signals: 2 })).data.rows[0], none = (await call({ signals: 0 })).data;
    assert.deepEqual([two.record.map((x: any) => x.date), two.record_shown, none.rows[0].record, none.rows[0].record_shown, none.rows[0].events, none.events], [["2026-11-30", "2026-03-02"], 2, undefined, undefined, 20, 31]);
    // A name whose events are all in the answer says nothing of a cut.
    site.tryData["research-valattr-evaluate"] = { ...data, rows: [{ ...data.rows[0], n: 3 }, ...data.rows.slice(1)] };
    assert.deepEqual([(await call({ fresh: true })).data.rows[0].record_shown, last().fresh], [undefined, true]);
    // No reading on the measure at the horizon asked for: said, with why.
    site.tryData["research-valattr-evaluate"] = { ...data, measure: "scope", verdict: { label: "Too few events", help: "Fewer than 20 events at this horizon" } };
    const noRead = (await call({ settings: { measure: "scope" } })).data;
    assert.deepEqual([noRead.verdict, /^no event has a scope return at 63 days: peers needs two other names given in the name's group, scope two other names given/.test(noRead.no_reading)], ["Too few events", true]);
    // The reading looked for is the one at the horizon asked for: peers has one at 63 days here and none at 126.
    site.tryData["research-valattr-evaluate"] = { ...data, horizon: 126 };
    assert.match((await call({ settings: { horizon_days: 126 } })).data.no_reading, /^no event has a peers return at 126 days/);
    // No event at all: the counts, and no table.
    site.tryData["research-valattr-evaluate"] = { ...data, stats: { peers: [null, null, null], scope: [null, null, null], drift: [null, null, null], abs: [null, null, null] }, events: 0, names: 0, firstDate: "", lastDate: "", byGroup: [], byYear: [], firingNow: [], rows: data.rows.map((r) => ("n" in r ? { ...r, n: 0, log: [], firing: null, stat: null } : r)) };
    const empty = (await call({ settings: { preset: "xrerate" } })).data;
    assert.deepEqual([empty.events, empty.first_event, empty.after_events, empty.by_group, empty.no_reading, empty.meets_it_now, empty.rows[0].events, empty.rows[0].record], [0, undefined, undefined, undefined, undefined, [], 0, undefined]);
    site.tryData["research-valattr-evaluate"] = data;
    // What was asked reaches the tab's state: the Screen's settings, the look-back, and the study's own two.
    await call({ period: "5y", settings: { preset: "hollow", basis: "EPS", basis_period: "FY1", window_days: 126, threshold: 0.75, horizon_days: 252, measure: "drift", group_by: "sector", cooldown_bars: 5, first_day_only: false } });
    assert.deepEqual({ ...last().spec, list: undefined }, { list: undefined, groupField: "sector", basisMode: "EPS", basisPeriod: "FY1", windowDays: 126, threshold: 0.75, horizon: 252, measure: "drift", lookback: "5y",
      cond: { states: [], clauses: [{ field: "tot", op: "gte", value: 5 }, { field: "multShare", op: "gte", value: 80 }, { field: "est", op: "lte", value: 0.5 }] }, cooldown: 5, edgeOnly: false });
    // A condition built by hand takes the preset's place: states, clauses, or both.
    const custom = (await call({ settings: { states: ["rerate-rally", "mixed"], clauses: ["mult >= 7.5", " est<=-1 "] } })).data;
    assert.deepEqual(last().spec.cond, { states: ["rerate-rally", "mixed"], clauses: [{ field: "mult", op: "gte", value: 7.5 }, { field: "est", op: "lte", value: -1 }] });
    assert.deepEqual([custom.asked.condition, custom.asked.states, custom.asked.clauses, "preset" in custom.asked], ["custom", ["rerate-rally", "mixed"], ["mult >= 7.5", " est<=-1 "], false]);
    await call({ settings: { preset: "hollow", clauses: ["levelPct <= 20"] } });
    assert.deepEqual(last().spec.cond, { states: [], clauses: [{ field: "levelPct", op: "lte", value: 20 }] });
    await call({ settings: { states: ["compression"] } });
    assert.deepEqual(last().spec.cond, { states: ["compression"], clauses: [] });
    const before = site.tryPosts.length;
    for (const [args, why] of [
      [{ side: "long" }, /valattr has no side: a study pools every event of the condition and reads each measure at fixed horizons/], [{ target_return_pct: 5, min_hold_bars: 1 }, /valattr has no target_return_pct, min_hold_bars/],
      [{ period: "3y" }, /valattr has no "3y" period: one of 5y, 10y, all/], [{ frequency: "weekly" }, /valattr has no weekly frequency: the page offers daily/],
      [{ settings: { clauses: ["est > 1"] } }, /valattr's settings: clauses: "est > 1" isn't a field, >= or <=, and a number\. Fields: tot, mult, est, multShare, multPct, estPct, levelPct, multVsPeers, estVsPeers/],
      [{ settings: { clauses: ["price >= 1", "est >= 1"] } }, /clauses: "price >= 1" isn't a field/], [{ settings: { states: ["rally"] } }, /valattr's settings: states/], [{ settings: { cooldown_bars: 0 } }, /valattr's settings: cooldown_bars/],
      [{ settings: { cooldown_bars: 505 } }, /cooldown_bars/], [{ settings: { horizon_days: 30 } }, /horizon_days/], [{ settings: { preset: "none" } }, /preset/],
      [{ settings: { within_bars: 3 } }, /no setting "within_bars"\. Its settings are preset, basis, basis_period, window_days, threshold, horizon_days, measure, group_by, states, clauses, cooldown_bars, first_day_only/],
    ] as [Record<string, unknown>, RegExp][]) assert.match((await call(args)).error ?? "", why, JSON.stringify(args));
    assert.equal(site.tryPosts.length, before, "refused before anything runs");
    // The hub page's own key isn't the study's: the tab's is.
    const hubKey = await c.callTool({ name: "research_evaluate", arguments: { page: "valscreen", tickers: ["AAA"] } }) as { isError?: boolean };
    assert.equal(hubKey.isError, true);
  } finally { delete site.tryData["research-valattr-evaluate"]; }

  // research_pages: the study under the Valuation Screener's page, by the tab's key or the hub's, with the Screen's
  // settings and its own four; the Screen tab's entry points to it.
  const pageOf = async (page?: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: page ? { page } : {} })) as { content: { text: string }[] }).content[0].text);
  const viaTab = await pageOf("valattr"), viaHub = await pageOf("valscreen"), hub = await pageOf();
  assert.deepEqual(viaTab.evaluate, viaHub.evaluate);
  const tab = viaHub.screen_tabs.find((x: any) => x.page === "valattr");
  assert.deepEqual([viaHub.evaluate.run_with, viaHub.evaluate.page, Object.keys(viaHub.evaluate.settings), viaHub.evaluate.every_run, Object.keys(tab.settings), /research_evaluate's \(page valattr\)/.test(tab.not_offered)],
    ["research_evaluate", "valattr", ["preset", "basis", "basis_period", "window_days", "threshold", "horizon_days", "measure", "group_by", "states", "clauses", "cooldown_bars", "first_day_only"],
      { frequency: "daily", frequencies: ["daily"], period: "all", periods: ["5y", "10y", "all"], no_side_target_or_wait: "a study pools every event of the condition and reads each measure at fixed horizons" },
      ["preset", "basis", "basis_period", "window_days", "threshold", "horizon_days", "measure", "group_by"], true]);
  assert.deepEqual([viaHub.evaluate.settings.cooldown_bars.default, viaHub.evaluate.settings.first_day_only.default, viaHub.evaluate.settings.preset.default, /Left out of the study when states or clauses are given/.test(viaHub.evaluate.settings.preset.what),
    /tot \(Price move \(log %\)\)/.test(viaHub.evaluate.settings.clauses.what), /rev-rally, compression, rerate-rally, derate-selloff, rev-selloff, mixed/.test(viaHub.evaluate.settings.states.what)], [21, true, "compression", true, true, true]);
  assert.match(viaHub.evaluate.not_offered, /The names that entered a state in the last five bars are research_screen's \(page valattr\)/);
  assert.deepEqual((hub.pages as Record<string, any>[]).find((x) => x.page === "valscreen")!.evaluate, { run_with: ["research_evaluate"] });
  await c.close();
});

test("save_research_screen: what each page's Alert me posts for a screen that has run, and nothing for one that hasn't", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie, "ticked");
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const run = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const tool = (await c.listTools()).tools.find((x) => x.name === "save_research_screen")!;
  assert.deepEqual([tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint, (tool.description ?? "").length < 1200], [false, false, true]);
  type Saved = { id: number; name: string; screenId: string; route: string; presetKey: string; config: Record<string, any>; spec: Record<string, any>; mode: string };
  const before = site.screens.length;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 900, hits: [{ key: "k", subject: "BBB", label: "▲ x", direction: 1, date: "2026-12-23", detail: "fired 1 bar ago" }, { key: "k2", subject: "GLOB", label: "▼ x", direction: -1, date: "2026-12-22", detail: "fired 2 bars ago" }] };
  // Names no earlier test screened: a try of the same spec is kept, and this one has to run.
  const names = ["BBB", "GLOB"];
  const scope = (frequency: string) => ({ mode: "basket", basketTickers: names, basketMode: "stocks", frequency, inputSelection: { kind: "close", series: "close" } });
  const noInput = (frequency: string) => ({ mode: "basket", basketTickers: names, basketMode: "stocks", frequency });
  // MA Cross's reopen state: what its signals read, as the page's state holds it.
  const maReopen = (over: Record<string, unknown> = {}) => ({ signalFamily: MA_CROSS_DEFAULTS.signalFamily, slopeLookback: MA_CROSS_DEFAULTS.slopeLookback, indicatorSource: MA_CROSS_DEFAULTS.indicatorSource, indicatorSourcePeriod: MA_CROSS_DEFAULTS.indicatorSourcePeriod,
    legA: MA_CROSS_DEFAULTS.legA, legB: MA_CROSS_DEFAULTS.legB, framaFC: MA_CROSS_DEFAULTS.framaFC, framaSC: MA_CROSS_DEFAULTS.framaSC, t3Vf: MA_CROSS_DEFAULTS.t3Vf, almaOffset: MA_CROSS_DEFAULTS.almaOffset, almaSigma: MA_CROSS_DEFAULTS.almaSigma, ...over });
  // Oscillators names "the names one by one" its own way, and keeps an input in its state only when it is a metric.
  const oscScope = (frequency: string) => ({ mode: "basket", basketTickers: names, basketRunMode: "stocks", frequency });
  // A scanner page reopens on a group scope of typed names.
  const typed = { source: "workbook", filters: {}, nations: [], exchanges: [], manual: names, limit: null, start: "blank" };

  // Each page: its nightly kind, its address, its preset kind, the page's own name for the screen, the spec the
  // screen itself ran, and the page's state to reopen with.
  const pages: [string, Record<string, unknown>, Record<string, unknown>, { kind: string; route: string; presetKey: string; name: string; config: Record<string, unknown> }][] = [
    ["rsi", {}, {}, { kind: "rsi-regime-signal", route: "/rsi-regime", presetKey: "optimizer:rsi-regime", name: "RSI Regime · RSI(14) 30/70 · Exit Oversold", config: scope("daily") }],
    ["oscillators", { frequency: "weekly" }, { close_only: true }, { kind: "oscillators-signal", route: "/oscillators", presetKey: "optimizer:osc", name: "Oscillators · Stoch close-only(14,3,3) 20/80", config: { ...oscScope("weekly"), subMode: "stoch", stochSignalMode: "cross_out_of_band", stochCloseOnly: true } }],
    ["oscillators", {}, { family: "ewo", close_only: true }, { kind: "oscillators-signal", route: "/oscillators", presetKey: "optimizer:osc", name: "Oscillators · EWO(5,34) thr 0%", config: { ...oscScope("daily"), subMode: "ewo" } }],
    ["slowstoch", {}, { signal: "k_threshold", min_hold_bars: 3 }, { kind: "slow-stoch-signal", route: "/slow-stoch-optimizer", presetKey: "optimizer:slowstoch", name: "Slow Stoch · K Thr(14,3) OB80/OS20 · K OB/OS Cross", config: { ...scope("daily"), signalKind: "k_threshold", minHold: 3 } }],
    ["roc", { frequency: "monthly" }, { signal: "fast_slow_cross", roc_period: 10, slow_period: 30 }, { kind: "roc-signal", route: "/roc-optimizer", presetKey: "optimizer:roc", name: "ROC · ROC fast=10 vs slow=30", config: { ...scope("monthly"), signalType: "fast_slow_cross", minHold: 1 } }],
    ["tva", {}, {}, { kind: "tva-signal", route: "/tva-optimizer", presetKey: "optimizer:tva", name: "TVA · Regime Flip · L=20 smo=5 m=5", config: scope("daily") }],
    ["harsi", {}, { signal: "ha_flip" }, { kind: "harsi-signal", route: "/harsi-optimizer", presetKey: "optimizer:harsi", name: "HARSI · CL14 Smooth1 Confirm0 · ha_flip", config: { ...scope("daily"), signalKind: "ha_flip" } }],
    ["momentum", {}, {}, { kind: "momentum-signal", route: "/momentum", presetKey: "optimizer:momentum", name: "Momentum · Mom 3M >5% cross [long]", config: noInput("daily") }],
    ["z", { frequency: "weekly" }, { metric: "Dividend Yield" }, { kind: "zscore-signal", route: "/z-optimizer", presetKey: "optimizer:zscore", name: "Z-Score · Z-Score 63w (1.2Y) breakout ±2.0σ [long] on Dividend Yield", config: { ...noInput("weekly"), selectedMetric: "Dividend Yield" } }],
    ["combo", {}, { trigger: "Death 20/50", filters: ["RSI>70"] }, { kind: "combo-signal", route: "/combo-optimizer", presetKey: "optimizer:combo", name: "Combo · Death 20/50 ∧ RSI>70 [short]", config: scope("daily") }],
    ["dualma", {}, { bias_length: 100 }, { kind: "dual-ma-signal", route: "/dual-ma-optimizer", presetKey: "optimizer:dualma", name: "Dual MA · EMA100/WMA20 · Lookback Diff(5)", config: scope("daily") }],
    ["macross", {}, {}, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · SMA 50/200 [long]", config: { ...scope("daily"), signalType: "crossover", minHold: 0, optimizerMaScope: "SMA", ...maReopen() } }],
    ["macross", { frequency: "weekly" }, { signal: "price_cross", ma_type: "EMA", length: 20, signal_side: "short", cross: "standing", min_hold_bars: 2 }, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · Price × EMA 20 [short]", config: { ...scope("weekly"), signalType: "price_cross", minHold: 2, optimizerMaScope: "EMA", ...maReopen() } }],
    // The page's other signals reopen on what they read: a stack's type, a combo's legs, an indicator's family and source.
    ["macross", {}, { signal: "ma_stack", ma_type: "WMA", lengths: "10/50/100", with_price: true }, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · WMA 10/50/100 stack +Px [long]", config: { ...scope("daily"), signalType: "ma_stack", minHold: 0, optimizerMaScope: "WMA", ...maReopen() } }],
    ["macross", {}, { signal: "combo", leg_a: "Px < EMA20", leg_b: "EMA20 > SMA100", signal_side: "short" }, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · Px < EMA20 ∧ EMA20 > SMA100 [short]",
      config: { ...scope("daily"), signalType: "combo", minHold: 0, optimizerMaScope: "all", ...maReopen({ legA: { kind: "price_cross", maType: "EMA", fastPeriod: 20, slowPeriod: 200, polarity: "below" }, legB: { kind: "ma_cross", maType: "EMA", slowMaType: "SMA", fastPeriod: 20, slowPeriod: 100, polarity: "above" } }) } }],
    ["macross", {}, { signal: "indicator_cross", ma_type: "EMA", length: 20, family: "curvature", slope_lookback: 3, indicator: "rsi", indicator_period: 9, frama_sc: 100 }, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · RSI(9) × EMA20 Curvature [long]",
      config: { ...scope("daily"), signalType: "indicator_cross", minHold: 0, optimizerMaScope: "EMA", ...maReopen({ signalFamily: "curvature", slopeLookback: 3, indicatorSource: "rsi", indicatorSourcePeriod: 9, framaSC: 100 }) } }],
    // On a metric and projected bars: the page reopens on that Input Series and that frequency.
    ["macross", { frequency: "weekly_on_daily" }, { signal: "price_cross", length: 20, metric: "Dividend Yield" }, { kind: "ma-cross-signal", route: "/ma-crossover", presetKey: "optimizer:ma", name: "MA Cross · Price × SMA 20 [long]",
      config: { ...scope("weekly_on_daily"), signalType: "price_cross", minHold: 0, optimizerMaScope: "SMA", ...maReopen(), inputSelection: { kind: "workbook", metric: "Dividend Yield" } } }],
    ["gapfill", { frequency: "weekly", period: "2y" }, { min_gap_pct: 2, direction: "up" }, { kind: "gap-fill", route: "/gap-fill", presetKey: "reit-viz:gap-fill:presets", name: "Gap Fill · weekly up gaps ≥ 2%",
      config: { groupScope: typed, search: "", universePin: null, datePreset: "2y", asOf: "", minGapPct: 2, dirFilter: "up", includeFilled: false, bars: "weekly" } }],
    ["fib", {}, { within_pct: 1.5, levels: "retracement" }, { kind: "fib-levels", route: "/fib-analysis", presetKey: "reit-viz:fib:presets", name: "Fib · names · daily · within 1.5%",
      config: { groupScope: typed, search: "", universePin: null, mode: "tickers", freq: "daily", datePreset: "5y", asOf: "", lookbackBars: 252, tolPct: 0.5, bounceThreshPct: 1.5, bounceLookahead: 5, holdBars: 5, recentBounceBars: 10,
        maxAbsDistPct: 1.5, minTouchesFilter: 0, onlyRecentBounces: false, levelKind: "retracement" } }],
    ["maslope", { frequency: "weekly" }, { ma_type: "SMA", length: 100, horizon: "3m" }, { kind: "ma-slope", route: "/ma-slope", presetKey: "reit-viz:ma-slope:presets", name: "MA Slope · SMA 100 · weekly",
      config: { settings: { scanKind: "fixed", fixedType: "SMA", fixedPeriod: 100, autoTypes: ["SMA", "EMA", "HMA", "KAMA"], autoPeriods: [10, 20, 50, 100, 150, 200], det: { ...MA_SLOPE_DET_DEFAULTS }, freshBars: 3, minEvents: 10, holdoutPct: 30,
        freq: "weekly", asOf: "", scanScope: "list", listText: "BBB, GLOB" }, primaryH: 13, tab: "scan" } }],
    ["scanner", {}, {}, { kind: "signal-scanner", route: "/scanner", presetKey: "reit-viz:scanner:presets", name: "Reversion Scanner · singles · 2 names", config: { universeMode: "classification", groupScope: typed, scanMode: "singles", minN: 20, pairRule: { minN: 100, minTradeHit: 75, minMovePct: 3, top: 25 }, asOf: "" } }],
    ["scanner", {}, { mode: "pairs", min_n: 30, pair_top: 5 }, { kind: "signal-scanner", route: "/scanner", presetKey: "reit-viz:scanner:presets", name: "Reversion Scanner · pairs · 2 names",
      config: { universeMode: "classification", groupScope: typed, scanMode: "pairs", minN: 30, pairRule: { minN: 100, minTradeHit: 75, minMovePct: 3, top: 5 }, asOf: "" } }],
    ["autotl", { frequency: "weekly", within_bars: 8 }, { sweep: true, lengths: "5, 10", rejection: false }, { kind: "auto-trendline", route: "/auto-trendline-backtest", presetKey: "page:auto-trendline", name: "Fractal TL · n 5,10 · weekly",
      config: { n: 10, sweepMode: true, nList: "5, 10", scopeMode: "basket", basketTickers: names, timeframe: "weekly", minSignals: 5, minBars: 252, enabledKinds: ["cross_above_upper", "cross_above_lower", "cross_below_lower"], primaryHorizon: "1M",
        liveOnly: true, liveMaxBars: 8, inputSelection: { kind: "close", series: "close" }, universePin: null } }],
    ["range", { frequency: "weekly" }, { combo_size: 3, bins: 4, horizon_bars: 10, min_hits: 50, min_lift_pct: 2 }, { kind: "range-bands", route: "/range-optimizer", presetKey: "optimizer:range",
      name: "Range · RSI(14) + ROC(20) + Stoch %K(14,3) + EMA(50) slope(5) + Px v · 10d",
      config: { ...scope("weekly"), indicators: JSON.parse(JSON.stringify(rangeOpeningIndicators())), selectedIds: ["open-1", "open-2", "open-3", "open-4", "open-5", "open-6"], comboSize: 3, bins: 4, horizonDays: 10, minHits: 50, minLiftPct: 2, maxPoolTickers: null } }],
    ["macrosens", { frequency: "monthly", period: "10y" }, { factor: "cpiaucsl", market_control: "iwm", lag: 1, roll_window: 24 }, { kind: "macro-sensitivity", route: "/macro-sensitivity", presetKey: "reit-viz:macro-sens:presets",
      name: "Macro Sens · CPIAUCSL · monthly", config: { search: "", manualTickers: [], extraSymbols: "", factorSource: "macro", macroId: "CPIAUCSL", factorTicker: "TLT", freq: "monthly", marketCtrl: "custom", customMarket: "IWM", lag: 1, rollWindow: 24, regimeWindow: null,
        lookback: "10y", universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" } } }],
    // The Valuation Screener's two tabs reopen with their settings; their scope is the page's class filter, which can't hold a list of names.
    ["valscreen", {}, { growth_metric: "Dividend Yield", peers_by: "industry", band: 0.35, verdict: "Expensive" }, { kind: "pd-screener", route: "/pd-screener", presetKey: "reit-viz:pd-screener:presets", name: "P/D · P/FFO FY2 vs Dividend Yield · Expensive",
      config: { peerDimension: "industry", valuationMetricSel: "P/FFO FY2", growthMetricSel: "Dividend Yield", sigmaFactor: 0.35, verdictFilter: "Expensive" } }],
    ["valattr", { period: "10y" }, { preset: "revsell", basis: "EPS", basis_period: "FY1", window_days: 126, threshold: 0.7, horizon_days: 21, measure: "abs", group_by: "sector" }, { kind: "attribution-screener", route: "/attribution-screener",
      presetKey: "reit-viz:attr-screener:presets", name: "Attribution · Revision-led selloff", config: { basisMode: "EPS", basisPeriod: "FY1", windowDays: 126, threshold: 0.7, horizon: 21, measure: "abs", lookback: "10y", groupField: "sector", tab: "screen",
        cond: { states: ["rev-selloff"], clauses: [{ field: "est", op: "lte", value: -2 }] }, condLabel: "Revision-led selloff" } }],
    // The Stock Screener: the conditions and the names as a group of typed names. The name off the workbook is left out of the run (a workbook metric).
    ["stock", { frequency: "weekly" }, { conditions: [{ metric: "close", indicator: "RSI", is: "<", value: 30 }, { metric: "P/FFO FY2", is: "<", percentile: 20, percentile_days: 504, bars: "daily" }], rv_filter: "attractive", rv_growth_metric: "Dividend Yield" },
      { kind: "stock-screener", route: "/screener", presetKey: "reit-viz:screener:presets", name: "Screener · [W] RSI(14) of close < 30 ∧ P/FFO FY2 < 20th pctile (2Y)", config: { conditions: [
        { id: "c1", leftMetric: "close", operator: "<", rightType: "value", rightValue: 30, lookbackDays: 252, unitsV: 2, leftIndicator: { type: "RSI", period: 14 }, freq: "weekly" },
        { id: "c2", leftMetric: "P/FFO FY2", operator: "<", rightType: "percentile", rightValue: 15, lookbackDays: 504, unitsV: 2, rightPercentile: 20 }], groupScope: typed, screenMode: "single", colFilters: {}, asOf: "", universePin: null } }],
    // Levels & Trendlines names its screen itself (no page title), and reopens on the names as a group of typed names.
    ["levels", { frequency: "weekly", within_bars: 8, period: "5y" }, { ma_levels: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false, sr_min_touches: 2, break_pct: 1 }, { kind: "levels-breakouts", route: "/levels",
      presetKey: "reit-viz:levels:presets", name: "Level breaks · universe (2)", config: { source: "universe", groupScope: typed, universePin: null, datePreset: "5y", asOfDate: "", timeframe: "weekly", scanHorizontal: true, scanMA: false, scanFib: false,
        scanTrendlines: false, scanDonchian: false, donchianNs: [20, 55, 252], scanSqueeze: false, squeezePctile: 20, scanPatterns: false, patternSens: 60, scanMacdSr: false, macdSrFast: 12, macdSrSlow: 26, macdSrSignal: 9, macdSrOscMa: "EMA", macdSrSigMa: "EMA",
        macdSrBreakRule: "wick", breakPctUi: 1, minScore: 0, topN: 3, srTolerancePct: 0.5, srBounceThresholdPct: 1.5, srBounceLookahead: 5, srHoldBars: 5, srMinTouches: 2, srPivotLeft: 5, srPivotRight: 5, maTypesList: LEVELS_SR_CONFIG.maTypes,
        maPeriodsList: [20, 50, 100, 200], tlTvPeriod: 20, tlTvCount: 3, tlTvTolPct: 0, tlFilterBroken: false, lookback: 8 } }],
    ["pattern", { frequency: "weekly" }, { display: "all", min_confidence_pct: 65, direction: "bull", pattern_types: ["bull_flag", "cup_handle"], channels: false }, { kind: "pattern-screener", route: "/pattern-screener", presetKey: "reit-viz:pattern-screener:presets",
      name: "Patterns · 2 names", config: { ...PATTERN_SCREEN_CONFIG, timeframe: "weekly", minConfidence: 0.65, directionFilter: "bull", channelsEnabled: false,
        patternEnabled: Object.fromEntries(PATTERN_DEFS.map((d) => [d.id, d.id === "bull_flag" || d.id === "cup_handle"])), scopeDef: { scope: "universe", universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" } } } }],
  ];
  for (const [page, ask, settings, want] of pages) {
    const tries = site.tryPosts.length;
    const out = (await run("save_research_screen", { page, tickers: ["bbb", "GLOB"], ...ask, ...(Object.keys(settings).length ? { settings } : {}) })).data;
    const made = site.screens.at(-1) as Saved, tried = site.tryPosts.at(-1) as { screenId: string; fresh: boolean; spec: Record<string, any> };
    assert.deepEqual([site.tryPosts.length, tried.screenId, tried.fresh], [tries + 1, want.kind, false], `${page}: the screen ran once first`);
    assert.deepEqual([made.screenId, made.route, made.presetKey, made.name, made.mode, made.config], [want.kind, want.route, want.presetKey, want.name, "new", want.config], page);
    assert.equal(JSON.stringify(made.spec), JSON.stringify(tried.spec), `${page}: the saved spec is the one that ran`);
    // Where a page can't reopen on exactly the names, the answer says what it reopens with.
    assert.equal(/its scope stays as the page has it/.test(out.reopens), page === "valscreen" || page === "valattr", `${page}: what a reopen brings back`);
    assert.equal(/doesn't keep its relative-value filter/.test(out.reopens), page === "stock", `${page}: what a reopen leaves out`);
    assert.deepEqual([out.saved, out.id, out.name, out.asked.page, out.asked.names, out.configuration, out.firing_now, /first run only notes who fires already/.test(out.runs), out.reopens.includes(want.route)],
      [true, made.id, want.name, page, 2, SCREENS.find((x) => x.key === page)!.ownName ? want.name : want.name.slice(want.name.indexOf(" · ") + 3), 2, true, true], page);
    // The screen tool, asked the same, tries the same spec: one reading of what was asked.
    await run("research_screen", { page, tickers: ["bbb", "GLOB"], ...ask, ...(Object.keys(settings).length ? { settings } : {}) });
    assert.equal(JSON.stringify((site.tryPosts.at(-1) as { spec: unknown }).spec), JSON.stringify(made.spec), `${page}: research_screen's spec`);
  }
  assert.equal(site.screens.length, before + pages.length);

  // Universal Hit-Rate: the library is built first (the page's Run), then the screen runs once on it, then it is saved
  // with no preset key and no state, as the page's "Alert me" saves it.
  const setup = (subject: string, signalId: string, direction: string) => ({ key: `${subject}|${signalId}|p|${direction}`, subject, mode: "single", family: "technical", signalId, signalLabel: signalId, presetId: "p", paramsLabel: "(14)", direction,
    horizon: "3M", hitRate: 0.7, winRate: 0.6, avgReturn: 4.2, medianReturn: 3.9, tStat: 2.4, occurrences: 31, freqPerYear: 4.4, firstSignalDate: "2015-03-02", lastSignalDate: "2026-12-22", lastSignalBarsAgo: 2, firingNow: true, allHorizons: [], recentSignalDates: [] });
  const libSettings = { ...UNIVERSAL_SETTINGS, enabledSignalIds: ["tech.rsi_os", "tech.macd_x"] };
  site.tryData["research-universal-sweep"] = { rows: [setup("BBB", "tech.rsi_os", "long"), setup("BBB", "tech.macd_x", "short"), setup("GLOB", "tech.rsi_os", "long")], settings: libSettings, names: 2, signals: 2 };
  const triesU = site.tryPosts.length;
  const u = (await run("save_research_screen", { page: "universal", tickers: ["bbb", "GLOB"], every_run: true })).data;
  const [sweepPost, screenPost] = site.tryPosts.slice(triesU) as { screenId: string; spec: Record<string, any> }[];
  const savedU = site.screens.at(-1) as Saved;
  assert.deepEqual([site.tryPosts.length - triesU, sweepPost.screenId, screenPost.screenId], [2, "research-universal-sweep", "universal-screener"]);
  assert.deepEqual(sweepPost.spec, { tickers: ["BBB", "GLOB"], priceOnly: ["GLOB"], settings: UNIVERSAL_SETTINGS });
  assert.deepEqual([savedU.screenId, savedU.route, savedU.presetKey, savedU.config, savedU.name, savedU.mode, JSON.stringify(savedU.spec) === JSON.stringify(screenPost.spec), savedU.spec.rows.length, savedU.spec.settings],
    ["universal-screener", "/universal-screener", null, null, "Universal · 3 setups", "every", true, 3, libSettings]);
  assert.deepEqual([u.saved, u.name, u.configuration, u.asked.qualified_setups, u.asked.names_with_one, /as the page stands/.test(u.reopens), /posting every name that fires/.test(u.runs)], [true, "Universal · 3 setups", "3 setups", 3, 2, true, true]);
  delete site.tryData["research-universal-sweep"];
  // The registry's page facts are the pages' own: each page's "Alert me" names the same kind, address and presets.
  const src = (f: string) => fs.readFileSync(f, "utf8");
  assert.ok(src("client/src/lib/alerts.ts").includes("export const alertPresetKey = (kind: string) => `optimizer:${kind}`;"));
  const files: Record<string, string> = { rsi: "RSIRegimeOptimizer", oscillators: "Oscillators", slowstoch: "SlowStochOptimizer", roc: "ROCOptimizer", tva: "TVAOptimizer", harsi: "HarsiOptimizer",
    momentum: "MomentumOptimizer", z: "ZScoreOptimizer", combo: "ComboOptimizer", dualma: "DualMAOptimizer", macross: "MACrossoverOptimizer", gapfill: "GapFillScreener", fib: "FibScreener", maslope: "MaSlope", scanner: "Scanner", autotl: "AutoTrendlineBacktest", pattern: "PatternScreener", range: "RangeOptimizer", macrosens: "MacroSensitivity", levels: "LevelsAndTrendlines",
    valscreen: "../components/valuation/PremiumDiscountScreenerTab", valattr: "../components/valuation/AttributionScreenerTab", stock: "Screener", universal: "UniversalScreener" };
  assert.deepEqual(Object.keys(files).sort(), SCREENS.map((x) => x.key).sort(), "every page a screen runs on");
  for (const x of SCREENS) {
    const page = src(`client/src/pages/${files[x.key]}.tsx`);
    for (const line of [`screenId="${x.kind}"`, ...(x.presetKey === null ? [] : [x.presetKey ? `presetKey="${x.presetKey}"` : `presetKey={alertPresetKey("${x.preset}")}`]), `route="${x.route}"`]) assert.ok(page.includes(line), `${x.key}: ${line}`);
    // A page whose "Alert me" passes no preset key and no state: a saved screen has none either.
    if (x.presetKey === null) {
      const button = page.slice(page.indexOf(`screenId="${x.kind}"`), page.indexOf("/>", page.indexOf(`screenId="${x.kind}"`)));
      assert.ok(!/presetKey=|getConfig=/.test(button), `${x.key}: the page keeps no state for a saved screen`);
      assert.ok(page.includes("defaultName={`Universal · ${universalScreenLabel(cf.apply(rows).length, cf.active.length > 0)}`}"), `${x.key}: its name`);
      continue;
    }
    // A page that names the screen itself, with no page title before the name.
    if (x.ownName) { assert.ok(page.includes("defaultName={levelsScreenName({ trendlinesOnly, levelsOnly, macdSrOnly }, scopeLabel)}"), `${x.key}: its own name`); continue; }
    // The page's own name for a saved screen: its title, then the configuration's name.
    assert.match(page, new RegExp("defaultName=\\{`" + x.title + " · \\$\\{(lastScreen\\.label|screenMeta\\.label|paramsLabel\\(screenCfg\\.params\\)|maCrossScreenName\\(screenCfg\\)|gapFillScreenLabel\\(\\{ bars, dirFilter, minGapPct \\}\\)|fibScreenLabel\\(\\{ mode, freq, maxAbsDistPct \\}\\)|maSlopeScreenLabel\\(settings, freq\\)|scannerScreenLabel\\(scanMode, activeTickers\\.length\\)|atlScreenLabel\\(\\{ sweepMode, nValues, n, timeframe \\}\\)|patternScreenLabel\\(scope, workItems\\)|rangeScreenLabel\\(activeIndicators, horizonDays\\)|macroSensScreenLabel\\(factorSource, macroId, factorTicker, effFreq\\)|pdScreenLabel\\(valuationMetricSel, growthMetricSel, verdictFilter\\)|attrScreenLabel\\(condLabel\\)|stockScreenLabel\\(conditions\\))\\}`\\}"), `${x.key}: its name`);
    // A scanner page's state is its own (below): the rest is an optimizer's picked list.
    if (x.config) continue;
    // What a reopen restores: each key is one the page's restore reads, and the values ones it takes.
    const sample = x.settings.parse(x.key === "oscillators" || x.key === "slowstoch" ? { close_only: true } : x.key === "combo" ? { trigger: "Golden 10/50" } : {});
    const config = { ...scopePreset(x, names, "daily"), ...x.reopen?.(sample) };
    for (const key of Object.keys(config)) assert.match(page, new RegExp(`\\b(state|saved|data|s)\\.${key}\\b`), `${x.key} restores ${key}`);
    const takes = x.key === "oscillators"
      ? ['if (["single", "universe", "pair", "pairCombo", "basket"].includes(saved.mode)) setMode(saved.mode);', 'if (saved.basketRunMode === "stocks" || saved.basketRunMode === "combined") setBasketRunMode(saved.basketRunMode);', "if (isValidFrequency(saved.frequency)) {",
        "if (Array.isArray(saved.basketTickers)) setBasketTickers(", "const sel = parseInputSelection(saved.inputSelection);\n    setInputSelection(sel && inputMetricOf(sel) ? { kind: \"workbook\", metric: inputMetricOf(sel) as string } : PRICE_INPUT);"]
      : [/\.mode === "basket"|"basket"\]\.includes\((state|saved|data)\.mode\)/, /\.basketMode === "stocks"/, /\.frequency === "daily"/, /\.frequency === "weekly"/, /\.frequency === "monthly"/, /Array\.isArray\((state|saved|data|s)\.basketTickers\)/,
        // Momentum and Z-Score keep no price input in a preset: a saved screen sets none. Range reads the close its own way.
        ...(x.scope?.input === false ? [] : x.key === "range" ? ['const sel = saved.inputSelection;\n        if (sel.kind === "close") {\n          setInputSelection({ kind: "close" });'] : [/parseInputSelection\((state|saved|data|s)\.inputSelection\)/])];
    for (const t of takes) assert.ok(typeof t === "string" ? page.includes(t) : t.test(page), `${x.key} ${t}`);
    assert.deepEqual(["basketMode" in config, "basketRunMode" in config, "inputSelection" in config], x.key === "oscillators" ? [false, true, false] : [true, false, x.scope?.input !== false], x.key);
  }
  // The scanner pages: every key of the state a saved screen reopens with is one the page's own restore reads, and
  // every value one it takes.
  const gapPage = src("client/src/pages/GapFillScreener.tsx"), fibPage = src("client/src/pages/FibScreener.tsx"), slopePage = src("client/src/pages/MaSlope.tsx");
  const cfgOf = (key: string, settings: Record<string, unknown> = {}) => { const x = SCREENS.find((q) => q.key === key)!; return x.config!(names, { frequency: x.defaults.frequency, period: x.defaults.datePreset, firingFilter: "recent", firingBars: 0 }, x.settings.parse(settings)); };
  for (const [page, key] of [[gapPage, "gapfill"], [fibPage, "fib"]] as const) {
    assert.ok(page.includes("apply={hydrateState}"), `${key}: a saved screen is applied by the page's own restore`);
    for (const k of Object.keys(cfgOf(key))) assert.ok(k === "universePin" ? page.includes('if ("universePin" in state) universePin.hydrate(state.universePin);') : new RegExp(`\\bstate\\.${k}\\b`).test(page), `${key} restores ${k}`);
    for (const guard of ["if (state.groupScope) group.hydrate(state.groupScope);", 'if (typeof state.search === "string") setSearch(state.search);', 'if (typeof state.datePreset === "string" && DATE_PRESETS.some((p) => p.key === state.datePreset)) setDatePreset(state.datePreset);',
      'if (typeof state.asOf === "string") setAsOf(state.asOf);']) assert.ok(page.includes(guard), `${key}: ${guard}`);
  }
  for (const guard of ['if (typeof state.minGapPct === "number" && Number.isFinite(state.minGapPct)) setMinGapPct(state.minGapPct);', 'if (state.dirFilter === "both" || state.dirFilter === "up" || state.dirFilter === "down") setDirFilter(state.dirFilter);',
    'if (typeof state.includeFilled === "boolean") setIncludeFilled(state.includeFilled);', 'setBars(state.bars === "weekly" ? "weekly" : "daily");']) assert.ok(gapPage.includes(guard), guard);
  for (const guard of ['if (state.mode === "tickers" || state.mode === "pairs") setMode(state.mode);', 'if (state.freq === "daily" || state.freq === "weekly" || state.freq === "monthly") setFreq(state.freq);',
    "if (num(state.lookbackBars) && state.lookbackBars >= 10) setLookbackBars(state.lookbackBars);", "if (num(state.tolPct) && state.tolPct > 0) setTolPct(state.tolPct);", "if (num(state.bounceThreshPct) && state.bounceThreshPct > 0) setBounceThreshPct(state.bounceThreshPct);",
    "if (num(state.bounceLookahead) && state.bounceLookahead >= 1) setBounceLookahead(state.bounceLookahead);", "if (num(state.holdBars) && state.holdBars >= 1) setHoldBars(state.holdBars);",
    "if (num(state.recentBounceBars) && state.recentBounceBars >= 1) setRecentBounceBars(state.recentBounceBars);", "if (num(state.maxAbsDistPct) && state.maxAbsDistPct > 0) setMaxAbsDistPct(state.maxAbsDistPct);",
    "if (num(state.minTouchesFilter) && state.minTouchesFilter >= 0) setMinTouchesFilter(state.minTouchesFilter);", 'if (typeof state.onlyRecentBounces === "boolean") setOnlyRecentBounces(state.onlyRecentBounces);',
    'if (state.levelKind === "all" || state.levelKind === "retracement" || state.levelKind === "extension") setLevelKind(state.levelKind);']) assert.ok(fibPage.includes(guard), guard);
  // MA Slope's templates apply the settings whole over the page's defaults, then the tab and the horizon; its list
  // scope reads the names typed, and every setting sent is one the page's settings hold.
  for (const guard of ["setSettings({ ...def, ...c.settings, det: { ...def.det, ...(c.settings.det ?? {}) } });", 'if (c?.tab === "scan" || c?.tab === "deep") setTab(c.tab);', "if (Number.isFinite(c?.primaryH)) setPrimaryH(c.primaryH);",
    'case "list": return parseSymbols(settings.listText, false);', "for (const tok of text.toUpperCase().split(/[\\s,;]+/)) {", 'list: "Ticker list",']) assert.ok(slopePage.includes(guard), guard);
  const slopeCfg = cfgOf("maslope") as { settings: Record<string, unknown> };
  assert.deepEqual(Object.keys(slopeCfg).sort(), ["primaryH", "settings", "tab"]);
  const slopeFields = slopePage.slice(slopePage.indexOf("interface PageSettings {"), slopePage.indexOf("function defaultSettings()"));
  for (const k of Object.keys(slopeCfg.settings)) assert.match(slopeFields, new RegExp(`\\n  ${k}\\??: `), `MA Slope's settings hold ${k}`);
  // The Reversion Scanner's templates apply the scope, the mode and the sample floor; Fractal Trendline restores its
  // whole state, each key by its own guard.
  const scanPage = src("client/src/pages/Scanner.tsx"), atlPage = src("client/src/pages/AutoTrendlineBacktest.tsx");
  const scanApply = scanPage.slice(scanPage.indexOf('storageKey="reit-viz:scanner:presets"'), scanPage.indexOf("universe={() => activeTickers}"));
  assert.deepEqual(Object.keys(cfgOf("scanner")).sort(), ["asOf", "groupScope", "minN", "pairRule", "scanMode", "universeMode"]);
  for (const guard of ['if (c?.universeMode === "workbook" || c?.universeMode === "basket" || c?.universeMode === "classification") setUniverseMode(c.universeMode);', "restoreGroup(c);", 'if (c?.scanMode === "singles" || c?.scanMode === "pairs") setScanMode(c.scanMode);',
    "if (Number.isFinite(c?.minN)) setMinN(c.minN);", 'if (typeof c?.asOf === "string") setAsOf(c.asOf);', 'setScanBars(c?.scanBars === "weekly" ? "weekly" : "daily");',
    "if (c?.pairRule) setPairRule({ ...SCANNER_PAIR_ALERT, ...c.pairRule });"]) assert.ok(scanApply.includes(guard), guard);
  // The page saves the bars only when weekly, and so does a screen saved here.
  assert.ok(scanPage.includes('...(scanBars === "weekly" ? { scanBars } : {}),'));
  const scanX = SCREENS.find((q) => q.key === "scanner")!;
  assert.deepEqual(scanX.config!(names, { frequency: "weekly", period: "", firingFilter: "recent", firingBars: 0 }, scanX.settings.parse({ min_n: 12, pair_min_samples: 60 })),
    { universeMode: "classification", groupScope: typed, scanMode: "singles", scanBars: "weekly", minN: 12, pairRule: { minN: 60, minTradeHit: 75, minMovePct: 3, top: 25 }, asOf: "" });
  assert.equal("scanBars" in cfgOf("scanner"), false, "daily bars write no scanBars");
  assert.ok(scanPage.includes("if (c?.groupScope) group.hydrate(c.groupScope);") && scanPage.includes("return groupPicked ? group.members.map(scopeSymbol) : [];"), "a group of typed names is the scan's names");
  assert.ok(atlPage.includes('useAlertApply("page:auto-trendline", hydrateState);'));
  for (const k of Object.keys(cfgOf("autotl"))) assert.ok(k === "universePin" ? atlPage.includes('if (state && "universePin" in state) universePin.hydrate(state.universePin);') : new RegExp(`\\bstate\\??\\.${k}\\b`).test(atlPage), `autotl restores ${k}`);
  for (const guard of ['state?.scopeMode === "basket"', "if (Array.isArray(state?.basketTickers)) setBasketTickers(state.basketTickers);", 'if (state?.timeframe === "daily" || state?.timeframe === "weekly" || state?.timeframe === "monthly") setTimeframe(state.timeframe);',
    'if (typeof state?.liveOnly === "boolean") setLiveOnly(state.liveOnly);', 'if (typeof state?.liveMaxBars === "number") setLiveMaxBars(state.liveMaxBars);', 'if (typeof state?.nList === "string") setNList(state.nList);',
    "setEnabledKinds(new Set(state.enabledKinds.filter((k: string) => (ALL_CROSS_KINDS as readonly string[]).includes(k)) as CrossKind[]));", "onChange={(e) => setLiveMaxBars(Math.max(1, Number(e.target.value) || 20))}"]) assert.ok(atlPage.includes(guard), guard);
  // The Pattern Screener's templates take the detectors' settings flat and the universe as scopeDef, which the
  // workspace restore reads: the Universe scope, pinned to exactly the names.
  const patPage = src("client/src/pages/PatternScreener.tsx"), patEngine = src("client/src/lib/patternScreenEngine.ts");
  for (const guard of ["const { colFilters, scopeDef, ...rest } = (cfg ?? {}) as any;", "setConfig((prev) => ({ ...prev, ...rest }));", 'if (scopeDef && typeof scopeDef === "object") restoreWorkspace(scopeDef);',
    'if (["single", "universe", "pair", "pairCombo", "basket"].includes(s.scope)) setScope(s.scope);', 'if ("universePin" in s) universePin.hydrate(s.universePin);',
    "() => (universePin.exact ? universePin.pick(universePool, (t: any) => t.ticker) : liveUniverseTickers),", "return universeFilteredTickers.map((t: any) => patternNameItem(t.ticker, displaySymbolOf(t))"]) assert.ok(patPage.includes(guard), guard);
  const patCfg = cfgOf("pattern") as Record<string, any>, patFields = patEngine.slice(patEngine.indexOf("export interface ScreenerConfig {"), patEngine.indexOf("export interface HitLine"));
  for (const k of Object.keys(patCfg)) assert.ok(k === "scopeDef" || new RegExp(`\\n  ${k}: `).test(patFields), `the screener's config holds ${k}`);
  assert.deepEqual([Object.keys(patCfg.scopeDef), patCfg.scopeDef.universePin.mode, Object.keys(patCfg).length], [["scope", "universePin"], "exact", Object.keys(PATTERN_SCREEN_CONFIG).length + 1]);
  // Range: the indicators are rebuilt by the page's own constructor under the ids sent, all of them selected, and
  // each setting of the search by its own guard.
  const rangePage = src("client/src/pages/RangeOptimizer.tsx");
  for (const guard of ["const base = createIndicator(p.kind, p);", "return { ...base, ...p, label: getIndicatorLabel({ ...base, ...p }), id: p.id ?? genId() };", "if (Array.isArray(saved.selectedIds)) setSelectedIds(new Set(saved.selectedIds));",
    "if (saved.comboSize === 2 || saved.comboSize === 3) setComboSize(saved.comboSize);", 'if (typeof saved.bins === "number") setBins(saved.bins);', 'if (typeof saved.horizonDays === "number") setHorizonDays(saved.horizonDays);',
    'if (typeof saved.minHits === "number") setMinHits(saved.minHits);', 'if (typeof saved.minLiftPct === "number") setMinLiftPct(saved.minLiftPct);', "else if (saved.maxPoolTickers === null) setMaxPoolTickers(null);",
    // The page offers "Alert me" on a list run name by name, on that list: what a saved screen reopens.
    '{!isRunning && (mode === "pool" || (mode === "basket" && basketMode === "stocks")) && (', 'const tickers = mode === "pool" ? runPoolTickers.map((t: any) => t.ticker) : basketTickers;']) assert.ok(rangePage.includes(guard), guard);
  // Macro Sensitivity: its templates are applied by the page's own restore, each key by its own guard, and the names
  // come back as the template's exact saved list, which the page runs as its targets.
  const msPage = src("client/src/pages/MacroSensitivity.tsx");
  const msCfg = cfgOf("macrosens", { factor_ticker: "hyg", market_control: "none", regime_window: 9 }) as Record<string, any>;
  assert.deepEqual(msCfg, { search: "", manualTickers: [], extraSymbols: "", factorSource: "ticker", macroId: "DGS10", factorTicker: "HYG", freq: "weekly", marketCtrl: "none", customMarket: "RSP", lag: 0, rollWindow: null, regimeWindow: 9, lookback: "5y",
    universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" } });
  for (const k of Object.keys(msCfg)) assert.match(msPage, new RegExp(`\\bstate\\.${k}\\b`), `macrosens restores ${k}`);
  for (const guard of ["apply={hydrateState}", 'if (typeof state.search === "string") setSearch(state.search);', 'if (Array.isArray(state.manualTickers)) setManualTickers(new Set(state.manualTickers.filter((t: any) => typeof t === "string")));',
    'if (typeof state.extraSymbols === "string") setExtraSymbols(state.extraSymbols);', 'if (state.factorSource === "macro" || state.factorSource === "ticker") setFactorSource(state.factorSource);', 'if (typeof state.macroId === "string" && state.macroId) setMacroId(state.macroId);',
    'if (typeof state.factorTicker === "string") setFactorTicker(state.factorTicker);', "if (FREQ_ORDER.includes(state.freq)) setFreq(state.freq);", "if (LOOKBACKS.some((l) => l.key === state.lookback)) setLookback(state.lookback);",
    'if (["none", "SPY", "VNQ", "custom"].includes(state.marketCtrl)) setMarketCtrl(state.marketCtrl);', 'if (typeof state.customMarket === "string") setCustomMarket(state.customMarket);', "if (num(state.lag) && state.lag >= 0) setLag(state.lag);",
    "if (state.rollWindow === null || (num(state.rollWindow) && state.rollWindow >= 10)) setRollWindow(state.rollWindow);", "if (state.regimeWindow === null || (num(state.regimeWindow) && state.regimeWindow >= 1)) setRegimeWindow(state.regimeWindow);",
    'if ("universePin" in state) universePin.hydrate(state.universePin);', "() => (universePin.exact && universePin.tickers ? universePin.tickers : liveTargets),",
    // Absent = the price: a screen saved here regresses the price, and sends no metric.
    "setYMetric(normalizeMetricParam(state.yMetric));"]) assert.ok(msPage.includes(guard), guard);
  // Levels & Trendlines: a nightly screen reopens through the page's templates, whose apply is the page's own
  // restore; every key sent is one that restore reads, and the date range is measured from the preset on the day.
  const lvPage = src("client/src/pages/LevelsAndTrendlines.tsx");
  const lvCfg = cfgOf("levels") as Record<string, unknown>;
  for (const k of Object.keys(lvCfg)) assert.ok(k === "universePin" ? lvPage.includes('if ("universePin" in state) universePin.hydrate(state.universePin);') : new RegExp(`\\bstate\\.${k}\\b`).test(lvPage), `levels restores ${k}`);
  assert.equal("dateRange" in lvCfg, false, "the range's two days aren't sent");
  for (const guard of ['<PagePresets storageKey="reit-viz:levels:presets" capture={serializeWorkspace} apply={restoreWorkspace}', "getConfig={() => levelsAlertConfig(serializeWorkspace())}", "hydrateState(settings);",
    'if (typeof state.source === "string") setSource(state.source);', "if (state.groupScope) group.hydrate(state.groupScope);", 'if (typeof state.datePreset === "string") setDatePreset(state.datePreset);',
    'else if (typeof state.datePreset === "string" && DATE_PRESETS.some((p: any) => p.key === state.datePreset)) setDateRange(getDateRangeFromPreset(state.datePreset));', 'if (typeof state.asOfDate === "string") setAsOfDate(state.asOfDate);',
    "if (state.timeframe) setTimeframe(state.timeframe);", 'if (typeof state.lookback === "number") setLookback(state.lookback);', "if (Array.isArray(state.donchianNs)) setDonchianNs(state.donchianNs.filter((n: any) => typeof n === \"number\"));",
    "if (Array.isArray(state.maTypesList)) setMaTypesList(state.maTypesList);", "if (Array.isArray(state.maPeriodsList)) setMaPeriodsList(state.maPeriodsList);", 'if (state.macdSrBreakRule === "wick" || state.macdSrBreakRule === "close") setMacdSrBreakRule(state.macdSrBreakRule);',
    // Absent = the price: a screen saved here reads the price.
    "setLevelsMetric(normalizeMetricParam(state.levelsMetric));", "return scopeTargets(group.members, { inScope: () => true, manual: group.manual });"]) assert.ok(lvPage.includes(guard), guard);
  // The Valuation Screener's tabs: every key sent is one the tab's template apply reads, each by its own guard.
  const pdTab = src("client/src/components/valuation/PremiumDiscountScreenerTab.tsx"), atTab = src("client/src/components/valuation/AttributionScreenerTab.tsx");
  for (const k of Object.keys(cfgOf("valscreen", { growth_metric: "Dividend Yield" }))) assert.match(pdTab, new RegExp(`typeof cfg\\?\\.${k} === "(string|number)"`), `the P/D tab restores ${k}`);
  for (const guard of ['if (typeof cfg?.peerDimension === "string") setPeerDimension(cfg.peerDimension);', 'if (typeof cfg?.valuationMetricSel === "string") { valLockedRef.current = true; setValuationMetricSel(cfg.valuationMetricSel); }',
    'if (typeof cfg?.growthMetricSel === "string") { growthLockedRef.current = true; setGrowthMetricSel(cfg.growthMetricSel); }', 'if (typeof cfg?.sigmaFactor === "number") setSigmaFactor(cfg.sigmaFactor);',
    'if (typeof cfg?.verdictFilter === "string") setVerdictFilter(cfg.verdictFilter);',
    // The scope a template restores is the class filter and the names added to it by hand, never a list alone.
    "if (cfg?.classFilters) setClassFilters(deserializeClassFilters(cfg.classFilters));", "if (Array.isArray(cfg?.manualTickers)) setManualTickers(new Set(cfg.manualTickers));"]) assert.ok(pdTab.includes(guard), guard);
  const atCfg = cfgOf("valattr") as Record<string, any>;
  for (const k of Object.keys(atCfg)) assert.match(atTab, new RegExp(`\\bs\\.${k}\\b`), `the Attribution tab restores ${k}`);
  for (const guard of ["apply={hydrateConfig}", 'if (s.basisMode === "auto" || BASIS_FAMILIES.includes(s.basisMode)) setBasisMode(s.basisMode);', "if (PERIODS.includes(s.basisPeriod)) setBasisPeriod(s.basisPeriod);",
    "if (num(s.windowDays) && s.windowDays >= 5) setWindowDays(s.windowDays);", "if (num(s.threshold) && s.threshold >= 0.5 && s.threshold < 1) setThreshold(s.threshold);", "if (num(s.horizon) && s.horizon >= 1) setHorizon(s.horizon);",
    "if (ATTR_MEASURES.some((m) => m.key === s.measure)) setMeasure(s.measure);", "if (LOOKBACKS.some((l) => l.key === s.lookback)) setLookback(s.lookback);", "if (ALL_CLASS_KEYS.includes(s.groupField)) setGroupField(s.groupField);",
    'if (s.tab === "screen" || s.tab === "study") setTab(s.tab);', "const c = sanitizeCond(s.cond);", 'if (typeof s.condLabel === "string") setCondLabel(s.condLabel);']) assert.ok(atTab.includes(guard), guard);
  assert.deepEqual([atCfg.cond, atCfg.condLabel, atCfg.lookback, atCfg.tab], [ATTR_PRESETS[0].cond, "Compression", "all", "screen"]);
  // The Stock Screener: every key sent is one the page's restore reads, each by its own guard; the verdict filter is
  // no part of the page's saved state, which is why the answer says a reopen leaves it out.
  const stockPage = src("client/src/pages/Screener.tsx");
  assert.deepEqual(Object.keys(cfgOf("stock", { template: "High Yield" })), ["conditions", "groupScope", "screenMode", "colFilters", "asOf", "universePin"]);
  for (const guard of ["migrateConditionUnits(Array.isArray(saved.conditions) ? saved.conditions : []);", "if (restoredConditions.length > 0) setConditions(restoredConditions);", "group.hydrate(saved.groupScope);",
    "if (saved.screenMode) setScreenMode(saved.screenMode);", "if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);", 'if (typeof saved.asOf === "string") { setAsOf(saved.asOf); setLastRunAsOf(saved.asOf); }',
    'if ("universePin" in saved) universePin.hydrate(saved.universePin);', "getConfig={() => { const { results: _r, hasRun: _h, ...cfg } = serialize() as any; return cfg; }}"]) assert.ok(stockPage.includes(guard), guard);
  const stockSaved = stockPage.slice(stockPage.indexOf("const serialize = useCallback(() => ({"), stockPage.indexOf("const restore = useCallback("));
  assert.ok(stockSaved.includes("conditions,") && !/\brv[A-Z]\w*\b/.test(stockSaved.slice(0, stockSaved.indexOf("}), ["))), "the page's saved state holds no verdict filter");
  // MA Cross: the state its restore takes.
  for (const guard of ["if (s.signalType) setSignalType(s.signalType);", 'if (typeof s.minHold === "number") setMinHold(s.minHold);', 'if (s.optimizerMaScope === "all" || (MA_TYPES as readonly string[]).includes(s.optimizerMaScope)) setOptimizerMaScope(s.optimizerMaScope);',
    'if (s.signalFamily === "slope" || s.signalFamily === "curvature" || s.signalFamily === "all" || s.signalFamily === "price_cross") setSignalFamily(s.signalFamily);', 'if (typeof s.slopeLookback === "number") setSlopeLookback(s.slopeLookback);',
    "if (s.legA) setLegA(s.legA);", "if (s.legB) setLegB(s.legB);", 'if (typeof s.framaFC === "number" && s.framaFC >= 1) setFramaFC(s.framaFC);', 'if (typeof s.framaSC === "number" && s.framaSC > 1) setFramaSC(s.framaSC);',
    'if (typeof s.t3Vf === "number" && s.t3Vf >= 0 && s.t3Vf <= 1) setT3Vf(s.t3Vf);', 'if (typeof s.almaOffset === "number" && s.almaOffset >= 0 && s.almaOffset <= 1) setAlmaOffset(s.almaOffset);', 'if (typeof s.almaSigma === "number" && s.almaSigma > 0) setAlmaSigma(s.almaSigma);',
    'if (s.indicatorSource === "price" || s.indicatorSource === "roc" || s.indicatorSource === "rsi" || s.indicatorSource === "momentum") setIndicatorSource(s.indicatorSource);',
    'if (typeof s.indicatorSourcePeriod === "number" && s.indicatorSourcePeriod >= 1) setIndicatorSourcePeriod(s.indicatorSourcePeriod);'])
    assert.ok(src("client/src/pages/MACrossoverOptimizer.tsx").includes(guard), guard);
  for (const [page, key, value] of [["Oscillators", "subMode", "ewo"], ["Oscillators", "stochSignalMode", "k_crosses_d_in_zone"]] as const) assert.ok(src(`client/src/pages/${page}.tsx`).includes(`if (saved.${key}) set`), `${key} ${value}`);
  for (const [page, guard] of [["SlowStochOptimizer", "if (ALL_SIGNAL_KINDS.includes(saved.signalKind)) setSignalKind(saved.signalKind);"], ["SlowStochOptimizer", 'if (typeof saved.minHold === "number") setMinHold(saved.minHold);'], ["SlowStochOptimizer", "setStochCloseOnly(saved.stochCloseOnly === true);"],
    ["Oscillators", "setStochCloseOnly(saved.stochCloseOnly === true);"], ["ROCOptimizer", "if (data.signalType) setSignalType(data.signalType);"], ["ROCOptimizer", 'if (typeof data.minHold === "number") setMinHold(data.minHold);'],
    ["HarsiOptimizer", "if (SIGNAL_KINDS.includes(state.signalKind)) setSignalKind(state.signalKind);"], ["ZScoreOptimizer", "if (saved.selectedMetric) setSelectedMetric(saved.selectedMetric);"]] as const) assert.ok(src(`client/src/pages/${page}.tsx`).includes(guard), guard);

  // A name of one's own, every firing name every night, a saved list, the newest bar alone.
  const own = (await run("save_research_screen", { page: "rsi", list: "My Office", name: "  Office washouts  ", every_run: true, fired: "latest_bar", settings: { signal: "oversold", oversold: 25 } })).data;
  const ownMade = site.screens.at(-1) as Saved;
  assert.deepEqual([own.saved, own.name, ownMade.name, ownMade.mode, ownMade.config.basketTickers, ownMade.spec.firingFilter, ownMade.spec.screen.label, own.asked.fired, /posting every name that fires/.test(own.runs)],
    [true, "Office washouts", "Office washouts", "every", ["AAA", "BBB"], "today", "RSI(14) 25/70 · Oversold Zone", "latest_bar", true]);
  // What to know of a configuration is said with the save too.
  const rev = (await run("save_research_screen", { page: "scanner", tickers: names, name: "Scanner, with its note", settings: { min_n: 25 } })).data;
  assert.deepEqual([rev.saved, /showed no edge over the next 20 days/.test(rev.caution)], [true, true]);

  // The same page and name again: nothing saved, nothing run.
  const count = site.screens.length, tries = site.tryPosts.length;
  const again = (await run("save_research_screen", { page: "rsi", tickers: ["BBB"], name: "office WASHOUTS" })).data;
  assert.deepEqual([again.saved, again.already_there, site.screens.length, site.tryPosts.length], [false, { id: ownMade.id, name: "Office washouts", on: true }, count, tries]);
  // Another page may carry the name: a twin is the same page's.
  assert.equal((await run("save_research_screen", { page: "tva", tickers: names, name: "Office washouts" })).data.saved, true);
  // What a page can't run is refused before anything runs or is saved.
  const [count2, tries2] = [site.screens.length, site.tryPosts.length];
  for (const [bad, why] of [
    [{ page: "roc", tickers: names, settings: { signal: "fast_slow_cross", roc_period: 60 } }, /roc_period has to be under slow_period/], [{ page: "tva", tickers: names, settings: { mult: 5 } }, /no setting "mult"/],
    [{ page: "rsi", tickers: names, fired: "latest_bar", within_bars: 3 }, /within_bars goes with fired: recent/], [{ page: "rsi" }, /give tickers or a saved list/], [{ page: "nosuchpage", tickers: names }, /page/],
    [{ page: "tva", tickers: names, frequency: "hourly" }, /frequency/],
  ] as [Record<string, unknown>, RegExp][]) assert.match((await run("save_research_screen", bad)).error!, why);
  assert.deepEqual([site.screens.length, site.tryPosts.length], [count2, tries2], "nothing ran and nothing was saved");
  // A screen that fails isn't saved; one still on its first run isn't saved yet, and is once it has run.
  site.tryOutcome = { ok: false, ms: 600_000, error: "timed out after 10 min" };
  assert.match((await run("save_research_screen", { page: "harsi", tickers: ["AAA"], name: "Fails" })).error!, /the run failed after 600 s: timed out after 10 min/);
  assert.equal(site.screens.length, count2);
  let open!: () => void;
  site.tryGate = new Promise<void>((r) => { open = r; });
  site.tryOutcome = { ok: true, ms: 200_000, hits: [] };
  const waiting = (await run("save_research_screen", { page: "harsi", tickers: ["BBB"], name: "Slow one" })).data;
  assert.deepEqual([waiting.saved, waiting.running, site.screens.length], [false, true, count2]);
  assert.match(waiting.note, /nothing is saved until it has run: call save_research_screen again/);
  open();
  site.tryGate = null;
  await tryRuns.busy();
  const later = (await run("save_research_screen", { page: "harsi", tickers: ["BBB"], name: "Slow one" })).data;
  assert.deepEqual([later.saved, later.firing_now, site.screens.length, (site.screens.at(-1) as Saved).name], [true, 0, count2 + 1, "Slow one"]);
  // A save is never run as a job, also on a connection that may make changes; the screen itself can be.
  assert.match((await run("start_job", { tool: "save_research_screen", arguments: { page: "rsi", tickers: names } })).error!, /no such tool to run as a job: save_research_screen/);
  assert.equal(typeof (await run("start_job", { tool: "research_screen", arguments: { page: "rsi", tickers: names } })).data.job_id, "string");
  // The coverage list: each of these pages' nightly kinds is saved by this tool, and research_pages says so.
  const coverage = JSON.parse(src("shared/mcpCoverage.json")) as { nightly: Record<string, { save?: { is: string; tools?: string[] } }> };
  assert.deepEqual(Object.entries(coverage.nightly).filter(([, x]) => x.save?.tools?.includes("save_research_screen")).map(([kind]) => kind).sort(), SCREENS.map((x) => x.kind).sort());
  const listed = JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page: "roc" } })) as { content: { text: string }[] }).content[0].text);
  assert.equal(listed.screen.save_nightly_with, "save_research_screen");
  site.screens = site.screens.filter((x) => x.id < 4 + before);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_screen, Momentum, Z-Score, Combo and Dual MA: each page's own saved spec for the configuration asked for", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (page: string, args: Record<string, unknown>) => {
    const { tickers, frequency, period, fired, within_bars, side_kept, ...settings } = args;
    const r = await c.callTool({ name: "research_screen", arguments: { page, tickers: tickers ?? ["AAA", "GLOB"], ...(frequency ? { frequency } : {}), ...(period ? { period } : {}), ...(fired ? { fired } : {}),
      ...(within_bars != null ? { within_bars } : {}), ...(side_kept ? { side: side_kept } : {}), ...(Object.keys(settings).length ? { settings } : {}) } }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  type Post = { screenId: string; fresh: boolean; spec: Record<string, any> };
  const last = () => site.tryPosts.at(-1) as Post;
  site.tryJobs.length = 0; site.tryPosts.length = 0;
  site.tryOutcome = { ok: true, ms: 800, hits: [{ key: "k", subject: "AAA", label: "▲ x", direction: 1, date: "2026-12-23", detail: "fired 1 bar ago" }] };
  const isRange = (r: unknown) => assert.ok(r && typeof r === "object" && typeof (r as { end?: unknown }).end === "string");

  // ── Momentum: the page's defaults, then a revision and a percentile reading.
  const mom = (await call("momentum", {})).data;
  const { dateRange: momRange, ...momSettings } = last().spec.settings;
  isRange(momRange);
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.tickers, last().spec.cfg, last().spec.label, momSettings, last().spec.firingMode, last().spec.firingN, last().spec.datePreset, last().spec.rollingEnd], [
    "momentum-signal", ["tickers", "cfg", "label", "datePreset", "rollingEnd", "settings", "firingMode", "firingN"], ["AAA", "GLOB"],
    { signalMode: "momentum", lookback: 63, threshold: 0.05, side: "long", revMetric: "FFO FY2", revLookback: 63, rollAdjust: MOMENTUM_DEFAULTS.rollAdjust }, "Mom 3M >5% cross [long]",
    { inputSelection: MOMENTUM_DEFAULTS.inputSelection, frequency: "daily", freqKey: "daily" }, "recent", 5, "10y", false]);
  assert.deepEqual([mom.asked, mom.configuration, mom.firing, mom.rows], [{ page: "momentum", names: 2, frequency: "daily", period: "10y", mode: "momentum", lookback_days: 63, threshold_pct: 5, signal_side: "long", fired: "recent", within_bars: 5 }, "Mom 3M >5% cross [long]", 1,
    [{ ticker: "AAA", side: "long", fired_on: "2026-12-23", detail: "fired 1 bar ago" }]]);
  const rev = (await call("momentum", { mode: "revision", rev_metric: "EPS FY1", rev_lookback_days: 21, threshold_pct: -2, signal_side: "short", frequency: "weekly", fired: "latest_bar" })).data;
  assert.deepEqual([last().spec.cfg, last().spec.label, last().spec.settings.freqKey, last().spec.firingMode, rev.asked], [
    { signalMode: "revision", lookback: 63, threshold: -0.02, side: "short", revMetric: "EPS FY1", revLookback: 21, rollAdjust: MOMENTUM_DEFAULTS.rollAdjust }, "Rev 21d >-2% cross (EPS FY1) [short]", "weekly", "today",
    { page: "momentum", names: 2, frequency: "weekly", period: "10y", mode: "revision", rev_metric: "EPS FY1", rev_lookback_days: 21, threshold_pct: -2, signal_side: "short", fired: "latest_bar" }]);
  assert.equal((await call("momentum", { mode: "percentile", lookback_days: 252, threshold_pct: 80 })).data.configuration, "Pctile 1Y ↑80th cross [long]");

  // ── Z-Score: the page's defaults, then another metric, transform and bars.
  const zs = (await call("z", {})).data;
  const { dateRange: zRange, ...zSettings } = last().spec.settings;
  isRange(zRange);
  assert.deepEqual([last().screenId, last().spec.cfg, last().spec.label, zSettings, zs.asked], [
    "zscore-signal", { window: 63, threshold: 2, signalType: "breakout", side: "long", transform: "none", fracDiffD: 0.4 }, "Z-Score 63d (3M) breakout ±2.0σ [long] on P/FFO LTM",
    { selectedMetric: "P/FFO LTM", freqKey: "daily", frequency: "daily" }, { page: "z", names: 2, frequency: "daily", period: "10y", metric: "P/FFO LTM", transform: "none", window: 63, level: 2, signal: "breakout", signal_side: "long", fired: "recent", within_bars: 5 }]);
  const zf = (await call("z", { metric: "close", transform: "fracdiff", frac_diff_d: 0.3, window: 12, level: 1.5, signal: "reversion", signal_side: "short", frequency: "monthly", period: "all" })).data;
  assert.deepEqual([last().spec.cfg, zf.configuration, last().spec.settings.selectedMetric, last().spec.settings.freqKey, last().spec.datePreset, zf.asked.frac_diff_d],
    [{ window: 12, threshold: 1.5, signalType: "reversion", side: "short", transform: "fracdiff", fracDiffD: 0.3 }, "Frac-Diff→Z 12mo (1Y) d=0.3 reversion ±1.5σ [short] on close", "close", "monthly", "all", 0.3]);

  // ── Combo: a trigger has to be named; its side is the trigger's own unless given; filters by the page's names.
  const co = (await call("combo", { trigger: "Golden 20/50", filters: ["RSI<40", "Px>MA200"] })).data;
  const { dateRange: coRange, ...coSettings } = last().spec.settings;
  isRange(coRange);
  assert.deepEqual([last().screenId, last().spec.cfg, last().spec.label, coSettings, co.asked], [
    "combo-signal", { triggerKey: "Golden 20/50", filterKeys: ["RSI<40", "Px>MA200"], direction: "long" }, "Golden 20/50 ∧ RSI<40 ∧ Px>MA200 [long]", { inputSelection: { kind: "close", series: "close" }, frequency: "daily" },
    { page: "combo", names: 2, frequency: "daily", period: "10y", trigger: "Golden 20/50", filters: ["RSI<40", "Px>MA200"], signal_side: "long", fired: "recent", within_bars: 5 }]);
  assert.deepEqual([(await call("combo", { trigger: "Death 20/50" })).data.asked.signal_side, (await call("combo", { trigger: "Death 20/50", signal_side: "long" })).data.configuration], ["short", "Death 20/50 [long]"]);

  // ── Dual MA: the page's defaults; no date range; the page's "within" is the tool's "recent".
  const du = (await call("dualma", {})).data;
  assert.deepEqual([last().screenId, Object.keys(last().spec), last().spec.list, last().spec.params, last().spec.label, last().spec.settings, last().spec.firingFilter, last().spec.firingBars], [
    "dual-ma-signal", ["list", "params", "label", "settings", "firingFilter", "firingBars"], [{ ticker: "AAA", name: "Alpha Realty" }, { ticker: "GLOB", name: "GLOB" }],
    { biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 20, slopeMethod: "diff", slopeLookback: 5, slopeMinPct: 0.001, allowShort: true }, "EMA50/WMA20 · Lookback Diff(5)",
    { inputSelection: { kind: "close", series: "close" }, frequency: "daily" }, "within", 5]);
  assert.deepEqual(du.asked, { page: "dualma", names: 2, frequency: "daily", bias_type: "EMA", bias_length: 50, trigger_type: "WMA", trigger_length: 20, slope: "diff", slope_lookback: 5, allow_short: true, fired: "recent", within_bars: 5 });
  const du2 = (await call("dualma", { bias_type: "SMA", bias_length: 200, trigger_type: "HMA", trigger_length: 50, slope: "diff_pct", slope_min_pct: 0.25, allow_short: false, frequency: "weekly", fired: "latest_bar" })).data;
  assert.deepEqual([last().spec.params.slopeMinPct, du2.configuration, last().spec.firingFilter, last().spec.settings.frequency, du2.asked.slope_min_pct], [0.0025, "SMA200/HMA50 · Diff + Magnitude(5, 0.25%) · long-only", "today", "weekly", 0.25]);

  // The tool's own `side` keeps one side of the hits; the configuration's side is another thing, with its own word.
  const kept = (await call("momentum", { signal_side: "short", side_kept: "long" })).data;
  assert.deepEqual([kept.asked.signal_side, last().spec.cfg.side, kept.firing, kept.rows.length], ["short", "short", 1, 1]);
  // What a page can't run is refused before anything runs.
  const before = site.tryPosts.length;
  for (const [page, bad, why] of [
    ["momentum", { mode: "breakout" }, /momentum's settings: mode: /], ["momentum", { lookback: 63 }, /momentum's settings: no setting "lookback"/], ["z", { transform: "zscore" }, /z's settings: transform: /], ["z", { window: 2 }, /z's settings: window: /],
    ["combo", {}, /combo's settings: trigger: /], ["combo", { trigger: "Golden cross" }, /combo's settings: trigger: /], ["combo", { trigger: "Golden 10/50", filters: ["RSI under 30"] }, /combo's settings: no filter "RSI under 30": the filters are /],
    ["dualma", { bias_length: 20, trigger_length: 20 }, /dualma's settings: trigger_length has to be under bias_length/], ["dualma", { bias_type: "VWMA" }, /dualma's settings: bias_type: /], ["dualma", { period: "5y" }, /dualma takes no period: the page has no date range/],
  ] as const) assert.match((await call(page, bad)).error!, why);
  assert.equal(site.tryPosts.length, before, "nothing reached the worker");
  // research_pages: each page's Screen with its settings; Dual MA has no period, Combo's trigger no default.
  const pagesOf = async (page: string) => JSON.parse(((await c.callTool({ name: "research_pages", arguments: { page } })) as { content: { text: string }[] }).content[0].text);
  const [pm, pz, pc, pd] = [await pagesOf("momentum"), await pagesOf("z"), await pagesOf("combo"), await pagesOf("dualma")];
  assert.deepEqual([Object.keys(pm.screen.settings), Object.keys(pz.screen.settings), Object.keys(pc.screen.settings), Object.keys(pd.screen.settings)], [
    ["mode", "lookback_days", "threshold_pct", "signal_side", "rev_metric", "rev_lookback_days"], ["metric", "transform", "window", "level", "signal", "signal_side", "frac_diff_d"], ["trigger", "filters", "signal_side"],
    ["bias_type", "bias_length", "trigger_type", "trigger_length", "slope", "slope_lookback", "slope_min_pct", "allow_short"]]);
  assert.deepEqual([pc.screen.settings.trigger.default, pc.screen.settings.trigger.choices.length, pc.screen.settings.filters, pc.screen.settings.signal_side.choices, pd.screen.every_run.period, "periods" in pd.screen.every_run, pm.screen.every_run.period, pd.screen.settings.slope_min_pct.default], [
    undefined, 26, { default: [], type: "a list of text", what: pc.screen.settings.filters.what }, ["long", "short"], "none: the page has no date range: it reads every bar since 2000", false, "10y", 0.1]);
  site.tryOutcome = { ok: true, ms: 1, hits: [] };
  await c.close();
});

test("research_pages: the hub's pages and verbs from the coverage list, and a page's settings from its own schema", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "research_pages", arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  const coverage = JSON.parse(fs.readFileSync("shared/mcpCoverage.json", "utf8")) as { research: Record<string, Record<string, any>> };
  const all = (await call({})).data;
  // Every page of the hub, in the hub's order, each verb it has and no other.
  assert.deepEqual(all.pages.map((p: { page: string }) => p.page), Object.keys(coverage.research));
  for (const p of all.pages as Record<string, any>[]) {
    assert.deepEqual(["screen", "optimize", "evaluate"].filter((v) => p[v]), ["screen", "optimize", "evaluate"].filter((v) => coverage.research[p.page][v]), p.page);
    assert.match(String(p.at), /^\//, `${p.page} has its address`);
  }
  // The pages Optimize runs on are the registry's, and the coverage list says the same of each: no page claimed that isn't run.
  const runs = OPTIMIZE.map((p) => p.key);
  assert.deepEqual(all.optimize_runs_on, runs);
  assert.deepEqual(Object.entries(coverage.research).filter(([, p]) => p.optimize?.is === "tool" && p.optimize.tools.includes("research_optimize")).map(([key]) => key).sort(), [...runs].sort());
  const byPage = new Map((all.pages as Record<string, any>[]).map((p) => [p.page, p]));
  assert.deepEqual([byPage.get("roc").optimize, byPage.get("valscreen").evaluate, byPage.get("trendtemplate").screen, byPage.get("macross").evaluate], [
    { run_with: ["research_optimize"] }, { run_with: ["research_evaluate"] }, { run_with: ["run_screen"] },
    { run_with: ["research_evaluate"] },
  ]);
  // A page's defaults module is read on the server's own thread: it loads types and other defaults modules only, so
  // it can't bring a page's engine and the browser's data layer with it (the Z-Score one did, through a constant,
  // until it was caught).
  const tools = fs.readFileSync("server/mcp/researchTools.ts", "utf8");
  const defaultsModules = [...tools.matchAll(/from "@\/lib\/(\w+Defaults)"/g)].map((m) => m[1]);
  assert.ok(defaultsModules.length >= OPTIMIZE.length, "each page reads a defaults module");
  assert.deepEqual(impureDefaults(defaultsModules), [], "each defaults module loads types and other defaults modules only");
  assert.deepEqual([...tools.matchAll(/from "@\/lib\/(\w+)"/g)].map((m) => m[1]).filter((m) => !/Defaults$/.test(m)), ["forwardReturns"], "and the tools read no other client module but the horizons' labels");
  // A run's kind is one the worker has, and no two pages share one.
  assert.deepEqual(OPTIMIZE.map((p) => p.kind).filter((kind) => !RESEARCH[kind]), []);
  assert.equal(new Set(OPTIMIZE.map((p) => p.kind)).size, OPTIMIZE.length);
  // One page: what every run is asked (the page's own defaults) and its own settings, each with its default and choices.
  const roc = (await call({ page: "roc" })).data;
  assert.deepEqual([roc.page, roc.name, roc.at, roc.optimize.run_with], ["roc", coverage.research.roc.label, "/roc-optimizer", "research_optimize"]);
  assert.deepEqual(roc.optimize.every_run, { frequency: ROC_DEFAULTS.frequency, period: ROC_DEFAULTS.datePreset, target_return_pct: ROC_DEFAULTS.targetReturn * 100, frequencies: ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], periods: ["1y", "3y", "5y", "10y", "20y", "all"] });
  assert.deepEqual(Object.keys(roc.optimize.settings), ["signal", "min_hold_bars", "basis", "metric"]);
  assert.deepEqual([roc.optimize.settings.signal.default, roc.optimize.settings.signal.choices, roc.optimize.settings.min_hold_bars, roc.optimize.settings.basis.choices],
    [ROC_DEFAULTS.signalType, [...ROC_SIGNAL_TYPES], { default: ROC_DEFAULTS.minHold, type: "number", what: "bars a signal must stand before the opposite one counts" }, ["absolute", "relative"]]);
  // By the hub's name too; every setting of every page says what it is; a page without a run says so.
  assert.equal((await call({ page: "MA Cross" })).data.page, "macross");
  for (const p of OPTIMIZE) {
    const got = (await call({ page: p.key })).data.optimize.settings as Record<string, { what?: string; default?: unknown }>;
    for (const [name, v] of Object.entries(got)) { assert.ok(v.what && v.what.length > 10, `${p.key}.${name} is described`); assert.notEqual(v.default, undefined, `${p.key}.${name} has the page's default`); }
    assert.deepEqual(Object.keys(got).sort(), Object.keys(p.doc).sort(), `${p.key}: a line for every setting and no other`);
  }
  assert.equal((await call({ page: "macross" })).data.optimize.settings.min_hold_bars.default, MA_CROSS_DEFAULTS.minHold);
  // Every page with an Optimize has a run now; a page without one says so.
  assert.deepEqual(Object.entries(coverage.research).filter(([, p]) => p.optimize && p.optimize.is !== "tool").map(([key]) => key), []);
  const none = (await call({ page: "trendtemplate" })).data;
  assert.deepEqual([none.optimize, none.screen, none.note], [undefined, { run_with: ["run_screen"] }, "this page has no Optimize: what it has is listed above"]);
  // A page with no date range and no target says so in place of a default.
  const dual = (await call({ page: "dualma" })).data.optimize;
  assert.deepEqual(dual.every_run, { frequency: "daily", frequencies: ["daily", "weekly", "monthly"], period: "none: the page has no date range: it reads every bar since 2000", target_return_pct: "none: it is a trade backtest: nothing is read against a target return" });
  assert.deepEqual(dual.settings.grid, { default: DUAL_MA_DEFAULT_CFG.gridSize, choices: ["quick", "standard", "deep"], type: "choice", what: "quick, standard or deep: how many average types, lengths and slope readings are searched" });
  assert.deepEqual((await call({ page: "tva" })).data.optimize.settings.regime, { default: true, type: "true or false", what: "sweep the regime flips (the oscillator crossing 0)" });
  // What a run here leaves to the page is said for the page: the Z-Score page's input is its metric, and Combo
  // has two frequencies of its own.
  assert.doesNotMatch((await call({ page: "z" })).data.optimize.not_offered, /a metric as the input series/);
  assert.match((await call({ page: "combo" })).data.optimize.not_offered, /W\/D and M\/D/);
  assert.match((await call({ page: "tva" })).data.optimize.not_offered, /^hourly bars, pairs, a combined basket and a metric as the input series/);
  assert.match((await call({ page: "roc" })).data.optimize.not_offered, /^hourly bars, a weighted or rebalanced basket, weekly or monthly bars on pairs, .* and the Grid Search: the page itself has those$/);
  assert.match((await call({ page: "nonesuch" })).error!, /no Research page "nonesuch"/);
  await c.close();
});

test("macro_regimes: the page's regimes, and names read in one, by the page's own spec", async () => {
  const cookie = await login();
  const { tokens } = await connect(cookie);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const call = async (args: Record<string, unknown>) => {
    const r = await c.callTool({ name: "macro_regimes", arguments: args }) as { content: { text: string }[]; isError?: boolean };
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  site.regimeSpecs.length = 0;
  const menu = (await call({})).data;
  assert.deepEqual(menu.presets.map((p: { preset: string }) => p.preset), REGIME_PRESETS.map((p) => p.key), "every regime the page offers");
  assert.deepEqual(menu.presets[0], { preset: "10y-dir", label: "10Y up / down", reads: "10Y Treasury yield · 91d change ±25bp", states: ["Rising", "Falling", "Flat"] });
  assert.deepEqual(menu.presets.find((p: { preset: string }) => p.preset === "curve-inv").states, ["≥ 0%", "< 0%"], "a two-state regime names two");
  assert.equal(site.regimeSpecs.length, 0, "the menu asks the site nothing");
  assert.match((await call({ preset: "fed", driver: "DFF" })).error!, /a preset or a driver, one of the two/);
  assert.match((await call({ preset: "fed" })).error!, /give tickers or a saved list/);

  const got = (await call({ preset: "10y-dir", tickers: ["bbb", "AAA", "GLOB"] })).data;
  assert.deepEqual(site.regimeSpecs[0], REGIME_PRESETS[0].spec, "the preset's own spec, untouched");
  assert.deepEqual(got, {
    regime: "10Y Treasury yield · 91d change ±25bp", spec: REGIME_PRESETS[0].spec, states: ["Rising", "Falling", "Flat"],
    today: { state: "Rising", since: "2026-11-03", days: 51, driver: 4.31, unit: "%", judged_on: 38.5 },
    history_share_pct: { Rising: 45, Falling: 40, Flat: 15 }, spells: { Rising: 7, Falling: 6, Flat: 9 },
    prices_to: "2026-12-24", basis: "each name's own return", names: 2, shown: 2,
    rows: [
      { ticker: "AAA", subindustry: "Office REITs", annualised_pct: { Rising: 12.35, Falling: -4.2, Flat: 3.21 }, days: { Rising: 900, Falling: 800, Flat: 300 }, spells: { Rising: 7, Falling: 6, Flat: 9 },
        gap_first_minus_second: 16.55, luck: 0.04,
        todays_spell: { "1M": { going: "its usual way", like_it_before: 5, finished_the_usual_way: 4, pct: 80, rest_of_horizon_avg_pct: 1.235 } },
        in_todays_state: { average_month_pct: 0.8123, months: 40, score: 1.23 } },
      { ticker: "BBB", subindustry: "Office REITs", annualised_pct: { Rising: 2, Falling: 9.5, Flat: 3.21 }, days: { Rising: 900, Falling: 800, Flat: 300 }, spells: { Rising: 7, Falling: 6, Flat: 9 },
        gap_first_minus_second: -7.5, luck: 0.04,
        todays_spell: {
          "1M": { going: "against its usual way", like_it_before: 4, finished_the_usual_way: 4, pct: 100, rest_of_horizon_avg_pct: -0.5 },
          "3M": { going: "against its usual way", like_it_before: 2, finished_the_usual_way: 0, pct: 0, rest_of_horizon_avg_pct: -3 },
        },
        in_todays_state: { average_month_pct: 0.8123, months: 40, score: 1.23 } },
    ],
    not_workbook_names: ["GLOB"],
  });
  const rel = (await call({ preset: "10y-dir", tickers: ["AAA"], basis: "rel", after: "today" })).data;
  assert.deepEqual([rel.basis, rel.after, rel.rows[0].annualised_pct.Rising, rel.rows[0].gap_first_minus_second, rel.rows[0].luck, rel.rows[0].in_todays_state.score], ["each name minus its sub-industry", "Rising", 6.173, 8.273, 0.5, -0.5]);
  assert.deepEqual(rel.rows[0].after_a_start, { starts: 7, "1W": { average_pct: null, rose_pct: null, finished: 7, edge_pct: null }, "1M": { average_pct: null, rose_pct: null, finished: 7, edge_pct: null }, "3M": { average_pct: null, rose_pct: null, finished: 6, edge_pct: null }, "6M": { average_pct: null, rose_pct: null, finished: 0, edge_pct: null } }, "the fake has no relative after-start cells: none is made up from the absolute ones");
  assert.deepEqual((await call({ preset: "10y-dir", tickers: ["AAA"], after: "falling" })).data.rows[0].after_a_start["1M"], { average_pct: -2, rose_pct: 33.3, finished: 6, edge_pct: -2.5 });
  assert.match((await call({ preset: "10y-dir", tickers: ["AAA"], after: "sideways" })).error!, /no state "sideways" \(there are: Rising, Falling, Flat, or today\)/);

  // A driver with one setting given: the rest are the page's defaults for that driver.
  site.regimeSpecs.length = 0;
  const custom = (await call({ driver: "CURVE_10_2", mode: "level", hi: 0.5, lo: 0.5, list: "My Office" })).data;
  assert.deepEqual(site.regimeSpecs[0], normalizeSpec({ driver: "CURVE_10_2", mode: "level", hi: 0.5, lo: 0.5 }));
  assert.deepEqual([site.regimeSpecs[0].band, site.regimeSpecs[0].confirmDays, custom.states, custom.regime], [15, 10, ["≥ 0%", "< 0%"], "Curve 10Y − 2Y · level 0.5/0.5%"]);
  assert.deepEqual(Object.keys(custom.rows[0].annualised_pct), ["≥ 0%", "< 0%"], "only the states that can occur");
  await call({ preset: "cpi-trend", transform: "ann3m", confirm_days: 30, tickers: ["AAA"] });
  assert.deepEqual(site.regimeSpecs[1], { ...REGIME_PRESETS.find((p) => p.key === "cpi-trend")!.spec, transform: "ann3m", confirmDays: 30 }, "a preset with two settings changed");
  assert.equal((await call({ preset: "10y-dir", tickers: ["AAA"], basis: "rel" })).data.rows[0].todays_spell, undefined, "a basis the spell isn't read on has none");

  // Crossed: every pair of states that has days, sorted by today's spell at +1M (the table's opening sort), no gap.
  site.regimeSpecs.length = 0;
  const x = (await call({ preset: "10y-dir", cross: { preset: "curve-inv" }, tickers: ["AAA", "BBB"] })).data;
  assert.deepEqual(site.regimeSpecs, [REGIME_PRESETS[0].spec, REGIME_PRESETS.find((p) => p.key === "curve-inv")!.spec], "both regimes as the page sends them");
  assert.deepEqual([x.crossed_with, x.states], ["Curve 10Y − 2Y · level 0/0%", ["Rising / ≥ 0%", "Rising / < 0%", "Falling / ≥ 0%", "Falling / < 0%", "Flat / ≥ 0%"]]);
  assert.deepEqual(x.rows.map((r: Record<string, any>) => [r.ticker, r.todays_spell["1M"].pct, "gap_first_minus_second" in r, "luck" in r]), [["BBB", 100, false, false], ["AAA", 80, false, false]]);
  assert.deepEqual(x.rows[1].annualised_pct, { "Rising / ≥ 0%": 12.35, "Rising / < 0%": -4.2, "Falling / ≥ 0%": 11.35, "Falling / < 0%": -3.2, "Flat / ≥ 0%": 1 });
  assert.equal(x.history_share_pct["Flat / ≥ 0%"], 10);
  assert.match((await call({ preset: "10y-dir", cross: {}, tickers: ["AAA"] })).error!, /cross: give the second regime's preset or driver/);

  // Validate: the page's body, its verdict and table.
  site.regimePosts.length = 0;
  const ten = ["AAA", "BBB", "C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8"];
  const v = (await call({ preset: "10y-dir", cross: { preset: "curve-inv" }, tickers: ten, basis: "rel", view: "validate", years: 5 })).data;
  assert.deepEqual(site.regimePosts[0], { path: "validate", body: { spec: REGIME_PRESETS[0].spec, spec2: REGIME_PRESETS.find((p) => p.key === "curve-inv")!.spec, tickers: ten, years: 5, basis: "rel" } });
  assert.deepEqual({ ...v, note: undefined }, {
    regime: "10Y Treasury yield · 91d change ±25bp", crossed_with: "Curve 10Y − 2Y · level 0/0%", view: "validate", years: 5, basis: "each name minus its sub-industry",
    verdict: "Has ranked names in the right order before, beyond what shifted regimes give", names: 10, month_ends: 120, from: "2016-12-30", to: "2026-11-30",
    rows: [
      { over_the_next: "1M", dates: 119, rank_corr: 0.0412, rank_corr_t: 2.6, positive_pct: 58.8, top_minus_bottom_fifth: 0.6123, top_minus_bottom_t: 2.1, chance_abs_t: 1.1 },
      { over_the_next: "3M", dates: 117, rank_corr: 0.01, rank_corr_t: 0.4, positive_pct: 51.3, top_minus_bottom_fifth: 0.2, top_minus_bottom_t: 0.3, chance_abs_t: null },
    ],
    note: undefined,
  });
  assert.equal((await call({ preset: "10y-dir", tickers: ten, view: "validate" })).data.years, 10, "the page's 10 years");
  assert.equal(site.regimePosts[1].body.spec2, null);
  assert.match((await call({ preset: "10y-dir", tickers: ["AAA"], view: "validate" })).error!, /Need at least 10 names in scope \(have 1\)/);
  assert.match((await call({ preset: "10y-dir", tickers: ten, view: "validate", years: 3 })).error!, /years is 5, 8, 10, or 0/);

  // Sensitivity: the median of the names, or one name's; cells by the panel's rules.
  site.regimePosts.length = 0;
  const g = (await call({ preset: "10y-dir", tickers: ["AAA", "BBB"], view: "sensitivity" })).data;
  assert.deepEqual(site.regimePosts[0], { path: "sensitivity", body: { spec: REGIME_PRESETS[0].spec, tickers: ["AAA", "BBB"] } });
  assert.deepEqual([g.for, g.reads, g.rows_are, g.columns_are], ["median of the 2 names", "Rising − Falling spread (%/yr, while in the regime)", "Look-back", "Band"]);
  assert.deepEqual(g.grid[0], { "Look-back": "63d", cells: [
    { Band: "±15bp", value: 4.123, thin: true, spells: { Rising: 2, Falling: 5 }, share_of_days_pct: { Rising: 45.7, Falling: 40 }, names_positive_pct: 66.7, names: 2, settings: { lookbackDays: 63, band: 15 } },
    { Band: "±25bp", value: -1.5, spells: { Rising: 7, Falling: 6 }, share_of_days_pct: { Rising: 45.7, Falling: 40 }, names_positive_pct: 66.7, names: 2, settings: { lookbackDays: 63, band: 25 } },
  ] });
  assert.deepEqual(g.grid[1].cells.map((c: Record<string, unknown>) => [c.ok, c.current, c.value]), [[false, undefined, undefined], [undefined, true, 2.5]]);
  const relG = (await call({ preset: "10y-dir", tickers: ["AAA", "BBB"], view: "sensitivity", basis: "rel" })).data;
  assert.deepEqual([relG.reads, relG.grid[0].cells[0].value, relG.grid[0].cells[0].names_positive_pct], ["Rising − Falling spread vs sub-industry (%/yr, while in the regime)", 2.062, 50]);
  const one = (await call({ preset: "10y-dir", tickers: ["AAA", "BBB"], view: "sensitivity", ticker: "aaa" })).data;
  assert.equal(site.regimePosts.at(-1)!.body.ticker, "AAA");
  assert.deepEqual([one.for, one.grid[0].cells[0].value, one.grid[0].cells[0].luck, "names" in one.grid[0].cells[0]], ["AAA", 41.23, 0.0312, false]);
  assert.match((await call({ preset: "10y-dir", tickers: ["AAA"], view: "sensitivity", ticker: "ZZZ" })).error!, /ZZZ isn't a workbook name among the names given/);
  assert.match((await call({ preset: "10y-dir", cross: { preset: "curve-inv" }, tickers: ["AAA"], view: "sensitivity" })).error!, /works on a single regime/);
  assert.match((await call({ preset: "10y-dir", tickers: ["AAA"], ticker: "AAA" })).error!, /`ticker` is the sensitivity grid's/);
  await c.close();
});
