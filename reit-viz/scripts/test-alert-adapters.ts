// Nightly alerts on Global groups: the time budget, and the adapters that take big
// lists. HTTP is stubbed here; the worker stand-ins are the same ones alerts run on.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-alert-adapters.ts
import { allPairs, beginAlertRun, boundedMap, endAlertRun, fairBudgetMs, noteSkipped, pairTotal, pool } from "../server/alerts/runBudget";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Browser stand-ins and a fake server ──
const BASE = "http://alerts.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
g.window = { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "alerts.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout };
g.self = g.window;

// A day axis the workbook keeps, and a Tokyo-style calendar that has extra sessions.
const axis: string[] = [];
for (const d = new Date("2022-01-03T00:00:00Z"); axis.length < 800; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) axis.push(d.toISOString().slice(0, 10));
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const walk = () => { let p = 100; return axis.map(() => (p *= 1 + (rnd() - 0.5) * 0.04)); };
const series: Record<string, number[]> = { "HSBA-GB": walk(), "7203-JP": walk(), "BNP-FR": walk(), "RY-CA": walk(), SHORT: walk().slice(0, 40) };
const universe = [
  { ticker: "054052", name: "HSBC", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM", exchange: "LONDON", marketCapMM: 300000, subindustry: "Banks" },
  { ticker: "7203", name: "Toyota", fdsTicker: "7203-JP", nation: "JAPAN", exchange: "TOKYO", marketCapMM: 280000, subindustry: "Banks" },
  { ticker: "730968", name: "BNP", fdsTicker: "BNP-FR", nation: "FRANCE", exchange: "PARIS", marketCapMM: 90000, subindustry: "Banks" },
  { ticker: "*RY", name: "Royal Bank", fdsTicker: "RY-CA", nation: "CANADA", exchange: "TORONTO", marketCapMM: 200000, subindustry: "Banks" },
  { ticker: "AAPL", name: "Apple", fdsTicker: "AAPL-US", nation: "UNITED STATES", exchange: "NASDAQ", marketCapMM: 3000000, subindustry: "Hardware" },
];
const asked: string[] = [];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
g.fetch = async (u: any, init?: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push(p);
  if (p === "/api/tickers") return json([{ ticker: "O", name: "Realty Income", subindustry: "REIT" }]);
  if (p === "/api/baskets") return json({ baskets: [] });
  if (p.startsWith("/api/excluded-tickers/")) return json({ tickers: [] });
  if (p === "/api/data-mode") return json({ active: "factset" });
  if (p === "/data/global-universe.factset.json") return json(universe);
  if (p === "/api/data/status") return json({ lastDate: axis[axis.length - 1] });
  if (p === "/api/yahoo-prices/bars") {
    const body = JSON.parse(init.body);
    const results: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const t of body.tickers as string[]) {
      const v = series[t];
      if (!v) { missing.push(t); continue; }
      results[t] = { dates: axis.slice(0, v.length), adjCloses: v };
    }
    return json({ results, missing, stale: [], pending: [] });
  }
  return json({ error: "not stubbed" }, 404);
};

async function main() {
  // ── Budget ──
  beginAlertRun({ budgetMs: 60_000 });
  const order = await boundedMap([3, 1, 2], async (n) => { await wait(n * 5); return n * 10; }, { concurrency: 3 });
  check("results keep input order", order.join() === "30,10,20", order);
  check("a finished list says nothing", endAlertRun().note === null);

  beginAlertRun({ budgetMs: 60_000 });
  let peak = 0, live = 0;
  await boundedMap(Array.from({ length: 30 }, (_, i) => i), async () => { peak = Math.max(peak, ++live); await wait(1); live--; return 1; }, { concurrency: 4 });
  check("concurrency is bounded", peak === 4, peak);
  endAlertRun();

  beginAlertRun({ budgetMs: 60 });
  const cut = await boundedMap(Array.from({ length: 1000 }, (_, i) => i), async (i) => { await wait(10); return i; }, { concurrency: 1, unit: "pairs" });
  const r1 = endAlertRun();
  check("budget stops the list and keeps what ran", cut.length > 0 && cut.length < 100, cut.length);
  check("the stop point is the next item", r1.resumeAt === cut.length, r1.resumeAt);
  check("status says how far it got", /covered \d+ of 1,000 pairs.*carries on/.test(r1.note ?? ""), r1.note);

  beginAlertRun({ budgetMs: 60_000, resumeFrom: r1.resumeAt });
  const rest = await boundedMap(Array.from({ length: 1000 }, (_, i) => i), async (i) => i, { concurrency: 3, unit: "pairs" });
  const r2 = endAlertRun();
  check("the next run carries on, nothing missed", rest[0] === cut.length && rest.length + cut.length === 1000 && r2.resumeAt === null, rest.length);
  check("and says it finished", /finished the last/.test(r2.note ?? ""), r2.note);

  beginAlertRun({ budgetMs: 60_000, resumeFrom: 50 });
  const shrunk = await boundedMap([1, 2], async (i) => i);
  check("a list that shrank past the stop point starts over", shrunk.length === 2);
  endAlertRun();

  beginAlertRun({ budgetMs: 40 });
  const t0 = Date.now();
  const hung = await boundedMap([1, 2, 3], async (i) => { if (i === 2) await new Promise(() => {}); return i; }, { concurrency: 2 });
  const r3 = endAlertRun();
  check("a load that never answers can't hold the alert", Date.now() - t0 < 2_000 && hung.join() === "1,3", hung);
  check("a hung item is retried next run", r3.resumeAt === 1, r3.resumeAt);

  beginAlertRun({ budgetMs: 60_000 });
  const some = await boundedMap([1, 2, 3], async (i) => { if (i === 2) throw new Error("bad name"); return i; });
  check("one bad name doesn't fail the alert", some.join() === "1,3");
  check("it is counted", /1 failed/.test(endAlertRun().note ?? ""));

  beginAlertRun({ budgetMs: 60_000 });
  let threw = "";
  try { await boundedMap([1, 2], async () => { throw new Error("all bad"); }); } catch (e: any) { threw = e.message; }
  endAlertRun();
  check("every name failing fails the alert", threw === "all bad");

  beginAlertRun({ budgetMs: 40 });
  await boundedMap([1, 2, 3, 4], async (i) => { await wait(30); return i; }, { concurrency: 1, resumable: false, unit: "names" });
  const stepTwo = await boundedMap([1, 2], async (i) => i, { unit: "pairs" });
  const r4 = endAlertRun();
  check("a load step doesn't take the resume point", /got through \d of 4 names/.test(r4.note ?? "") && stepTwo.length === 0, r4.note);

  beginAlertRun({ budgetMs: 60_000 });
  noteSkipped("A"); noteSkipped("A"); noteSkipped("B");
  check("skipped names are counted once", /2 had no usable prices/.test(endAlertRun().note ?? ""));

  check("alone an alert gets its cap", fairBudgetMs(500_000, 10_000_000, 1) === 500_000);
  check("a long queue shares the night", fairBudgetMs(500_000, 10_000_000, 100) === 100_000);
  check("never below the floor", fairBudgetMs(500_000, 1_000, 10) === 60_000);
  check("a short cap wins over the floor", fairBudgetMs(25_000, 1_000, 10) === 25_000);
  check("pairs walk lazily, in leg order", [...allPairs(["A", "B", "C"])].join(" ") === "A,B A,C B,C" && pairTotal(3) === 3);
  check("a pair cap stops the walk", [...allPairs(["A", "B", "C"], 2)].length === 2 && pairTotal(3, 2) === 2);
  check("pool keeps order", (await pool([2, 1], 2, async (n) => { await wait(n); return n; })).join() === "2,1");

  // ── Adapters ──
  const { ADAPTERS, resolveLevelsItems } = await import("../server/alerts/adapters");
  const group = { subindustry: ["Banks"] };

  // Pair-combo subjects read as listings, never row ids.
  const pc = await resolveLevelsItems({ universe: { kind: "pairCombo", filters: group, source: "global", maxPairs: Number.MAX_SAFE_INTEGER } }, []);
  const pcItems = [...pc.items];
  check("pair combo legs are listings", pcItems[0].ticker === "HSBA-GB/7203-JP" && pcItems[0].pairA === "HSBA-GB", pcItems[0].ticker);
  check("no row ids anywhere", pcItems.every((i) => !/054052|730968|\*RY/.test(i.ticker)) && pcItems.length === 6 && pc.total === 6);
  const pcOld = await resolveLevelsItems({ universe: { kind: "pairCombo", filters: group, source: "global" } }, []);
  check("an older alert keeps its stored pair cap default", pcOld.total === 6);

  // A live Global class universe.
  const cls = await resolveLevelsItems({ universe: { kind: "class", source: "global", filters: group, nations: ["JAPAN", "CANADA"] } }, []);
  check("class universe keeps its geography, as symbols", [...cls.items].map((i) => i.ticker).join() === "7203-JP,RY-CA", [...cls.items].map((i) => i.ticker));
  const top = await resolveLevelsItems({ universe: { kind: "class", source: "global", filters: group, limit: 2 } }, []);
  check("class universe keeps its Top N", [...top.items].map((i) => i.ticker).join() === "HSBA-GB,7203-JP");
  let empty = "";
  try { await resolveLevelsItems({ universe: { kind: "class", source: "global", filters: {} } }, []); } catch (e: any) { empty = e.message; }
  check("an unfinished Global scope is an error, not 9,414 names", /no names/.test(empty), empty);

  // Scanner: names outside the workbook read dated Yahoo bars.
  asked.length = 0;
  beginAlertRun({ budgetMs: 60_000 });
  const singles = await ADAPTERS["signal-scanner"]({ tickers: ["HSBA-GB", "7203-JP", "SHORT", "NOPE-GB"], mode: "singles", minN: 5 });
  const sNote = endAlertRun().note ?? "";
  check("scanner asks for bulk bars", asked.includes("/api/yahoo-prices/bars"));
  check("scanner never reads a workbook file for them", !asked.some((p) => /^\/api\/tickers\/./.test(p)), asked.filter((p) => /^\/api\/tickers\//.test(p)));
  check("scanner subjects are listings", singles.every((h) => /-(GB|JP)$/.test(h.subject)), singles.map((h) => h.subject));
  check("names with no usable prices are stated", /2 had no usable prices/.test(sNote), sNote);

  beginAlertRun({ budgetMs: 60_000 });
  const pairs = await ADAPTERS["signal-scanner"]({ tickers: [], universe: { kind: "class", source: "global", filters: group }, mode: "pairs", minN: 5 });
  endAlertRun();
  check("scanner pair alerts fire", pairs.length > 0 && pairs.every((h) => h.subject.includes("/") && !/054052|\*RY/.test(h.subject)), pairs.length);
  check("and say which side of the ratio", pairs.every((h) => /(LONG A \/ SHORT B|SHORT A \/ LONG B)/.test(h.label)), pairs[0]?.label);

  // Dislocations on a group: no Web Workers in the alert thread.
  beginAlertRun({ budgetMs: 60_000 });
  const names = ["HSBA-GB", "7203-JP", "BNP-FR", "RY-CA", "SHORT"].map((label) => ({ label, inWorkbook: false, subindustry: "Banks" }));
  const dis = await ADAPTERS["corr-dislocation"]({ names, window: 60, zThreshold: 0.1, anchorThreshold: 5, minBaselineCorr: -1, mode: "breakdown", top: 50 });
  const dNote = endAlertRun().note ?? "";
  check("group dislocations run", Array.isArray(dis) && /scanned the last 10 years/.test(dNote), dNote);
  check("a name too short to scan is stated", /1 had no usable prices/.test(dNote));
  let few = "";
  beginAlertRun({ budgetMs: 60_000 });
  try { await ADAPTERS["corr-dislocation"]({ names: [{ label: "SHORT", inWorkbook: false }, { label: "NOPE-GB", inWorkbook: false }], window: 60, mode: "breakdown" }); } catch (e: any) { few = e.message; }
  endAlertRun();
  check("too few names says why", /enough history/.test(few), few);

  console.log(fails ? `${fails} FAILED` : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
