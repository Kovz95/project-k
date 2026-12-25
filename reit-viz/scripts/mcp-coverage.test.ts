// "The whole app through the connector" has a measure (docs/mcp-full-app-plan.md step 0): shared/mcpCoverage.json says,
// for every page, Research verb, nightly screen kind, server route and alert-section action, which tool covers it, which
// step will, or why it stays off. This test holds that file to the code:
//   - a page, verb, kind, route or action the code has and the file doesn't list fails (decide what it is, then list it);
//   - one the file lists and the code no longer has fails (take it out);
//   - a tool the file names must exist, and every tool must be named somewhere;
//   - a route or action marked as a tool's must be named in the connector's source;
//   - "to build" names a step of the plan, "off" says why;
//   - the plan's §8 is the file's table (scripts/mcp-coverage.ts --write).
// npx tsx --tsconfig tsconfig.json --test scripts/mcp-coverage.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTools, WRITE_SCOPE, type Api } from "../server/mcp/tools";
import { JobStore } from "../server/mcp/jobs";
import {
  alertRoutes, bridgeActions, coverage, literalParts, nightlyKinds, planTable, planWith, researchVerbs, serverRoutes, toolSource, vizRoutes,
  PLAN_FILE, type Does, type Entry, type Page,
} from "./mcp-coverage";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const c = coverage();
const noApi: Api = { get: async () => ({ status: 503, ok: false, body: null }), post: async () => ({ status: 503, ok: false, body: null }) };
const TOOLS = buildTools({ api: noApi, scopes: [WRITE_SCOPE], jobs: new JobStore() }).map((t) => t.name);

const both = (mine: string[], theirs: string[], what: string) => {
  const a = new Set(mine), b = new Set(theirs);
  assert.deepEqual(theirs.filter((x) => !a.has(x)), [], `${what} the code has and shared/mcpCoverage.json doesn't list`);
  assert.deepEqual(mine.filter((x) => !b.has(x)), [], `${what} shared/mcpCoverage.json lists and the code no longer has`);
};
const entriesOf = (pages: Page[]): Entry[] => pages.flatMap((p) => p.does.filter((d): d is Extract<Does, { what: string }> => "what" in d));
const everyEntry = (): [string, Entry][] => [
  ...entriesOf(c.pages).map((e): [string, Entry] => ["a page's line", e]),
  ...entriesOf(c.alertPages).map((e): [string, Entry] => ["an alert page's line", e]),
  ...Object.entries(c.research).flatMap(([k, r]) => (["screen", "optimize", "evaluate"] as const).flatMap((v): [string, Entry][] => (r[v] ? [[`research ${k}.${v}`, r[v]!]] : []))),
  ...Object.entries(c.nightly).map(([k, n]): [string, Entry] => [`nightly ${k}`, n.save]),
  ...Object.entries(c.routes).map(([k, e]): [string, Entry] => [k, e]),
  ...Object.entries(c.actions).map(([k, e]): [string, Entry] => [k, e]),
];

test("every page viz routes to is in the table, once", () => {
  const listed = c.pages.flatMap((p) => p.at);
  assert.equal(new Set(listed).size, listed.length, "an address is listed under two pages");
  both(listed, vizRoutes(), "page addresses");
});

test("every page of the alert section is in the table, once", () => {
  const listed = c.alertPages.flatMap((p) => p.at);
  assert.equal(new Set(listed).size, listed.length, "an address is listed under two pages");
  // The old /discord/<timeframe> addresses are redirects spread into OTHER_ROUTES from a list: no literal path to read.
  both(listed, alertRoutes(), "alert section addresses");
});

test("every Research page has each of its verbs, and a page that shows them", () => {
  const verbs = researchVerbs();
  both(Object.keys(c.research), Object.keys(verbs), "Research pages");
  for (const [key, has] of Object.entries(verbs)) {
    const mine = (["screen", "optimize", "evaluate"] as const).filter((v) => c.research[key][v]);
    assert.deepEqual([...mine].sort(), [...has].sort(), `${key}: the verbs the Research hub gives it`);
  }
  const shown = c.pages.flatMap((p) => p.does.flatMap((d) => ("research" in d ? [d.research] : [])));
  both(shown, Object.keys(verbs), "Research pages shown on a page's line");
});

test("every nightly screen kind is in the table, on a page", () => {
  both(Object.keys(c.nightly), nightlyKinds(), "nightly screen kinds");
  const shown = [...c.pages, ...c.alertPages].flatMap((p) => p.does.flatMap((d) => ("nightly" in d ? [d.nightly] : [])));
  both([...new Set(shown)], nightlyKinds(), "nightly screen kinds shown on a page's line");
});

test("every server route and every alert-section action has a line", () => {
  both(Object.keys(c.routes), serverRoutes(), "routes");
  both(Object.keys(c.actions), bridgeActions(), "actions");
});

test("a line says what it needs to: tools that exist, a step of the plan, or why it is off", () => {
  const steps = new Set(Object.keys(c.steps));
  const plan = fs.readFileSync(path.join(ROOT, PLAN_FILE), "utf8");
  for (const s of steps) assert.ok(new RegExp(`(\\*\\*|### )${s}\\. `).test(plan), `step ${s} is in the plan (§4)`);
  for (const [where, e] of everyEntry()) {
    const needsTools = e.is === "tool" || e.is === "part" || e.is === "same";
    if (needsTools) assert.ok(e.tools?.length, `${where}: names its tools`);
    else assert.equal(e.tools, undefined, `${where}: "${e.is}" names no tool`);
    for (const t of e.tools ?? []) assert.ok(TOOLS.includes(t), `${where}: no tool is called ${t}`);
    if (e.is === "todo" || e.is === "part") assert.ok(e.step && steps.has(e.step), `${where}: names a step of the plan`);
    else if (e.is !== "raw") assert.equal(e.step, undefined, `${where}: "${e.is}" has no step`);
    if (e.step) assert.ok(steps.has(e.step), `${where}: ${e.step} is a step of the plan`);
    if (e.is === "off" || e.is === "none") assert.ok(e.why && e.why.length > 5, `${where}: says why`);
  }
});

test("every tool is named somewhere in the table", () => {
  const named = new Set(everyEntry().flatMap(([, e]) => e.tools ?? []));
  // Not a page's feature: the three that run another tool as a job.
  const jobs = ["start_job", "job_status", "job_result"];
  assert.deepEqual(TOOLS.filter((t) => !named.has(t) && !jobs.includes(t)), [], "tools no line names: list what each covers");
});

test("a route or an action given to a tool is one the connector's source names", () => {
  const src = toolSource();
  for (const [route, e] of Object.entries(c.routes)) {
    if (e.is !== "tool") continue;
    for (const part of literalParts(route)) assert.ok(src.includes(part), `${route}: marked as ${e.tools!.join(", ")}'s, but the connector's source never names ${part}`);
  }
  for (const [action, e] of Object.entries(c.actions)) {
    if (e.is !== "tool") continue;
    const [mod, fn] = action.split(".");
    assert.ok(new RegExp(`"${mod}",\\s*"${fn}"`).test(src), `${action}: marked as ${e.tools!.join(", ")}'s, but the connector's source never calls it`);
  }
  // And the other way: an action the source calls can't be "to build" or "off".
  for (const m of src.matchAll(/"([a-z-]+-actions)",\s*"(\w+)"/g)) {
    const e = c.actions[`${m[1]}.${m[2]}`];
    assert.ok(e, `the connector calls ${m[1]}.${m[2]}, which the bridge doesn't list`);
    assert.ok(e.is === "tool", `${m[1]}.${m[2]}: the connector calls it, and the table says "${e.is}"`);
  }
});

test("a read marked for api_get is one api_get reads", () => {
  for (const [route, e] of Object.entries(c.routes)) {
    if (e.is !== "raw") continue;
    assert.ok(route.startsWith("GET /api/"), `${route}: api_get reads GETs under /api/ only`);
    assert.ok(!/\/stream$|\.xlsx$/.test(route) && !/^GET \/api\/(sa|auth|mcp)(\/|$)/.test(route), `${route}: api_get refuses it`);
  }
});

test("the plan's table is the file's", () => {
  const plan = fs.readFileSync(path.join(ROOT, PLAN_FILE), "utf8");
  assert.equal(plan, planWith(plan, planTable(c)), "run: npx tsx --tsconfig tsconfig.json scripts/mcp-coverage.ts --write");
});
