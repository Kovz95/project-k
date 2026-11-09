// Group scope + group matrix kernels (docs/group-scope-plan.md §5).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-group-scope.ts [--bench]
import fs from "fs";
import { computeMatrixFromSeries } from "../client/src/lib/corrMatrixMath";
import { computeGroupMatrix, toWeekly, weekEnding } from "../client/src/lib/groupMatrix";
import { applyScope, basketOutsiderRows, defaultScopeStart, inSelection, levelOptions, mergeScopePool, regionsIn, restoredScopeStart, type ScopeRow, type ScopeSelection } from "../client/src/lib/groupScope";
import { computeClassTaxonomy } from "../client/src/lib/classTaxonomy";
import { applyClassFilters, emptyClassFilters } from "../client/src/lib/classFilterCore";
import { resolveSavedScope } from "../client/src/lib/scopeResolve";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const days = (n: number, start = "2024-01-01") => {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
};
const walk = (n: number, mkt: number[], beta: number) => {
  let p = 100;
  return Array.from({ length: n }, (_, i) => (p *= Math.exp(0.01 * (beta * mkt[i] + gauss()))));
};

async function main() {
  // Parity: same calendar, the group kernel must equal the workbook kernel.
  const T = 300, dates = days(T), mkt = Array.from({ length: T }, gauss);
  const vals = Array.from({ length: 12 }, (_, i) => walk(T, mkt, i / 6));
  const specs = vals.map((_, i) => `S${i}:close`);
  const pts = vals.map((v) => v.map((value, k) => ({ time: dates[k], value })));
  for (const [mode, window, lag] of [["returns", 252, 0], ["changes", 120, 0], ["levels", 60, 0], ["returns", 120, 3], ["returns", 120, -2]] as const) {
    const old = await computeMatrixFromSeries(specs, pts, mode, window, null, lag);
    const neu = await computeGroupMatrix(vals.map((v, i) => ({ label: specs[i], dates, values: v })), { mode, window, lagBars: lag });
    let worst = 0, worstP = 0;
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
      worst = Math.max(worst, Math.abs(old.matrix[i][j] - neu.flat[i * 12 + j]));
      if (i !== j) worstP = Math.max(worstP, Math.abs(old.pValues[i][j] - neu.pFlat[i * 12 + j]));
    }
    check(`parity ${mode} w${window} lag${lag}`, worst < 2e-4, `max |Δρ| ${worst.toExponential(2)}, |Δp| ${worstP.toExponential(2)}, obs ${old.observations}/${neu.observations}`);
  }

  // Pairwise overlap: one recent listing must not shrink everyone else's cells.
  const short = { label: "NEW:close", dates: dates.slice(-40), values: vals[0].slice(-40) };
  const full = vals.slice(1, 4).map((v, i) => ({ label: `S${i + 1}:close`, dates, values: v }));
  const g = await computeGroupMatrix([short, ...full], { mode: "returns", window: 252, lagBars: 0 });
  check("recent listing keeps others at full depth", g.nFlat[1 * 4 + 2] === 251, g.nFlat[1 * 4 + 2]);
  check("recent listing uses its own overlap", g.nFlat[0 * 4 + 1] === 39, g.nFlat[0 * 4 + 1]);

  // Local holiday: the move after it isn't lost.
  const holes = { label: "H:close", dates: dates.filter((_, i) => i % 50 !== 7), values: vals[1].filter((_, i) => i % 50 !== 7) };
  const h = await computeGroupMatrix([holes, full[0]], { mode: "returns", window: 252, lagBars: 0 });
  check("holiday only drops its own day", h.nFlat[1] >= 245 && h.nFlat[1] < 252, h.nFlat[1]);

  // Too little data is reported, never a number.
  const tiny = { label: "TINY:close", dates: dates.slice(-4), values: vals[2].slice(-4) };
  const t = await computeGroupMatrix([tiny, ...full], { mode: "returns", window: 252, lagBars: 0 });
  check("short series reported", t.tooShort.includes("TINY:close"), t.tooShort);
  check("short series cell is NaN", Number.isNaN(t.flat[1]));

  // Weekly.
  check("week ending Fri", weekEnding("2026-11-06") === "2026-11-06" && weekEnding("2026-11-03") === "2026-11-06");
  check("weekend folds back", weekEnding("2026-11-07") === "2026-11-06" && weekEnding("2026-11-08") === "2026-11-06");
  const w = toWeekly({ label: "x", dates: ["2026-11-02", "2026-11-04", "2026-11-09"], values: [1, 2, 3] });
  check("weekly keeps last bar", w.dates.join() === "2026-11-06,2026-11-13" && Array.from(w.values).join() === "2,3");
  const tokyo = { label: "T:close", dates: dates.map((d) => d), values: vals[3] };
  const ny = { label: "N:close", dates, values: [100, ...vals[3].slice(0, -1)] }; // same path, one day late
  const dly = await computeGroupMatrix([tokyo, ny], { mode: "returns", window: 280, lagBars: 0 });
  const wk = await computeGroupMatrix([tokyo, ny], { mode: "returns", window: 56, lagBars: 0, freq: "weekly" });
  check("weekly recovers a one-day session lag", wk.flat[1] > dly.flat[1] + 0.3, `daily ${dly.flat[1].toFixed(2)} weekly ${wk.flat[1].toFixed(2)}`);

  // Scope.
  const rows: ScopeRow[] = [
    { ticker: "AAA", fdsTicker: "AAA-US", sector: "Tech", subindustry: "Software", marketCapMM: 300 },
    { ticker: "054052", fdsTicker: "HSBA-GB", sector: "Fin", subindustry: "Banks", nation: "UNITED KINGDOM", marketCapMM: 200 },
    { ticker: "7203", fdsTicker: "7203-JP", sector: "Auto", subindustry: "Cars", nation: "JAPAN", marketCapMM: 100 },
    { ticker: "BBB", fdsTicker: "BBB-US", sector: "Tech", subindustry: "Chips", marketCapMM: 50 },
    { ticker: "WELL", fdsTicker: "WELL-US", sector: "RE", subindustry: "Health", marketCapMM: 90, nation: "UNITED STATES", exchange: "NYSE" },
  ];
  const wb: ScopeRow[] = [
    { ticker: "WELL", sector: "Real Estate", subindustry: "Senior Housing" },
    { ticker: "VMRK", sector: "Real Estate", subindustry: "Apartments" },
  ];
  const sel = (o: Partial<ScopeSelection> = {}): ScopeSelection => ({ filters: {}, nations: new Set(), exchanges: new Set(), manual: new Set(), limit: null, ...o });
  const pool = mergeScopePool("global", wb, rows);
  check("workbook classification wins", pool.find((r) => r.ticker === "WELL")?.subindustry === "Senior Housing");
  check("workbook row keeps global geography", pool.find((r) => r.ticker === "WELL")?.exchange === "NYSE");
  check("workbook name missing from global stays", pool.some((r) => r.ticker === "VMRK" && r.inWorkbook));
  check("global name is price-only", pool.find((r) => r.ticker === "AAA")?.inWorkbook === undefined);
  const wbPool = mergeScopePool("workbook", wb, rows);
  check("workbook source is workbook only", wbPool.length === 2 && wbPool[0].nation === "UNITED STATES");
  check("OR within a level", applyScope(pool, sel({ filters: { subindustry: new Set(["Software", "Chips"]) } })).length === 2);
  check("AND across levels", applyScope(pool, sel({ filters: { sector: new Set(["Tech"]), subindustry: new Set(["Banks"]) } })).length === 0);
  const top = applyScope(pool, sel({ limit: 2 }));
  check("top N by market cap", top.map((r) => r.ticker).join() === "AAA,054052", top.map((r) => r.ticker).join());
  const typed = applyScope(pool, sel({ filters: { sector: new Set(["Tech"]) }, manual: new Set(["HSBA-GB", "XLK"]) }));
  check("typed names join by listing, and unknowns still run", typed.map((r) => r.ticker).sort().join() === "054052,AAA,BBB,XLK", typed.map((r) => r.ticker).sort().join());
  const kept = applyScope(pool, sel({ limit: 1, manual: new Set(["7203-JP", "XLK"]) }));
  check("top N keeps typed names", kept.map((r) => r.ticker).sort().join() === "7203,AAA,XLK", kept.map((r) => r.ticker).sort().join());
  check("no limit means every match", applyScope(pool, sel()).length === pool.length);
  // Blank start (docs/global-blank-start-plan.md): nothing picked = nothing.
  const ids = (rs: ScopeRow[]) => rs.map((r) => r.ticker).sort().join();
  check("blank: nothing picked → no names", applyScope(pool, sel({ start: "blank" })).length === 0);
  check("all: nothing picked → every name (old rule)", applyScope(pool, sel({ start: "all" })).length === pool.length);
  check("absent start = all (saved / pure callers unchanged)", applyScope(pool, sel()).length === pool.length);
  const only = applyScope(pool, sel({ start: "blank", manual: new Set(["HSBA-GB", "WELL", "XLK"]) }));
  check("blank + typed names → just those (listing, workbook id, unknown)", ids(only) === "054052,WELL,XLK", ids(only));
  const grp = applyScope(pool, sel({ start: "blank", filters: { sector: new Set(["Tech"]) }, manual: new Set(["7203-JP"]) }));
  check("blank + a group → group plus typed", ids(grp) === "7203,AAA,BBB", ids(grp));
  check("blank and all agree once a group is picked",
    ids(applyScope(pool, sel({ start: "blank", nations: new Set(["JAPAN"]) }))) === ids(applyScope(pool, sel({ start: "all", nations: new Set(["JAPAN"]) }))));
  const topBlank = applyScope(pool, sel({ start: "blank", limit: 1, manual: new Set(["BBB"]) }));
  check("blank + Top N + typed only → typed kept, nothing else", ids(topBlank) === "BBB", ids(topBlank));
  check("inSelection ignores blank (it's a filter test)", inSelection(pool, sel({ start: "blank" })).length === pool.length);
  // D3: saved scopes from before blank starts restore as "all"; new saves keep theirs.
  check("default start: Global blank, Workbook all", defaultScopeStart("global") === "blank" && defaultScopeStart("workbook") === "all");
  check("old Global save (no start) → all", restoredScopeStart({ source: "global", manual: ["PLD"] } as any) === "all");
  check("old Workbook save (no start) → all", restoredScopeStart({ source: "workbook" }) === "all");
  check("new save keeps blank", restoredScopeStart({ source: "global", start: "blank" }) === "blank");
  check("new save keeps all", restoredScopeStart({ source: "global", start: "all" }) === "all");
  check("partial / empty input leaves start alone", restoredScopeStart(null) === null && restoredScopeStart({}) === null);
  // P4: saved scopes (walls) with typed names.
  {
    const tk = (rs: ScopeRow[]) => rs.map((r) => r.symbol).sort().join();
    check("wall: nothing picked → no tiles", resolveSavedScope({ source: "global", filters: {} }, wb, rows).length === 0);
    check("wall: old save (no manual) unchanged", resolveSavedScope({ source: "global", filters: { sector: ["Tech"] } }, wb, rows).length === 2);
    const typedOnly = resolveSavedScope({ source: "global", filters: {}, manual: ["HSBA-GB", "XLK"] }, wb, rows);
    check("wall: typed names alone → just those tiles", tk(typedOnly) === "HSBA-GB,XLK", tk(typedOnly));
    const plus = resolveSavedScope({ source: "global", filters: { sector: ["Tech"] }, manual: ["7203-JP"] }, wb, rows);
    check("wall: group + typed", plus.length === 3, tk(plus));
  }
  // Family B matcher (applyClassFilters) with the same blank option.
  {
    const cls = { ...emptyClassFilters() };
    const rowsB = [
      { ticker: "PLD", name: "Prologis", sector: "RE" }, { ticker: "O", name: "Realty Income", sector: "RE" },
      { ticker: "AAPL", name: "Apple", sector: "Tech" },
    ] as any[];
    const t = (rs: any[]) => rs.map((r) => r.ticker).sort().join();
    check("B: no option = old rule (every row)", applyClassFilters(rowsB, cls, "", new Set()).length === 3);
    check("B: blank + nothing → none", applyClassFilters(rowsB, cls, "", new Set(), { blank: true }).length === 0);
    check("B: blank + typed → just those", t(applyClassFilters(rowsB, cls, "", new Set(["PLD"]), { blank: true })) === "PLD");
    check("B: blank + sector → sector + typed", t(applyClassFilters(rowsB, { ...cls, sector: new Set(["Tech"]) }, "", new Set(["PLD"]), { blank: true })) === "AAPL,PLD");
    check("B: blank + search → search hits", t(applyClassFilters(rowsB, cls, "realty", new Set(), { blank: true })) === "O");
    check("B: blank + geo active → every row (geo narrows after)", applyClassFilters(rowsB, cls, "", new Set(), { blank: true, geoActive: true }).length === 3);
  }
  // An old save with only typed names showed every name + those: still does.
  check("old typed-only Global save still shows every name",
    applyScope(pool, sel({ start: restoredScopeStart({ source: "global" })!, manual: new Set(["PLD"]) })).length === pool.length + 1);
  check("faceted options", Object.keys(levelOptions(pool, sel({ filters: { sector: new Set(["Tech"]) } }), "subindustry")).sort().join() === "Chips,Software");
  check("regions by listing", regionsIn(rows).join() === "Americas,Asia-Pacific,EMEA", regionsIn(rows).join());
  check("workbook only is one region", regionsIn(wb).join() === "Americas");

  for (const [file, want, bics] of [["global-universe.factset.json", 6, false], ["global-universe.json", 4, true]] as const) {
    const j = JSON.parse(fs.readFileSync(`client/public/data/${file}`, "utf8"));
    const recs = j.records.map((r: any) => (j.source === "bloomberg" ? { ...r, classSource: "bloomberg-bics" } : r));
    const tax = computeClassTaxonomy(recs);
    check(`${file}: ${want} levels`, tax.keys.length === want && tax.isBics === bics, tax.keys.map((k) => tax.label(k)).join(" / "));
  }

  if (process.argv.includes("--bench")) {
    for (const [n, tt] of [[346, 252], [1574, 252], [1964, 252], [1574, 1260], [3000, 252]] as const) {
      const d = days(tt + 1);
      const m = Array.from({ length: tt + 1 }, gauss);
      const series = Array.from({ length: n }, (_, i) => ({ label: `N${i}`, dates: d, values: walk(tt + 1, m, 0.3 + (i % 7) / 7) }));
      const t0 = Date.now();
      const r = await computeGroupMatrix(series, { mode: "returns", window: tt, lagBars: 0 });
      const heap = Math.round(process.memoryUsage().heapUsed / 1e6), ext = Math.round(process.memoryUsage().arrayBuffers / 1e6);
      console.log(`bench ${n} names x ${tt} bars: ${((Date.now() - t0) / 1000).toFixed(1)}s, heap ${heap} MB, typed ${ext} MB, avg ρ ${r.avgAll.toFixed(3)}`);
    }
  }
  // Basket members outside the pool (docs/group-scope-plan.md §2.5).
  {
    const book = [{ ticker: "WELL" }, { ticker: "O" }];
    const hsbc: ScopeRow = { ticker: "054052", fdsTicker: "HSBA-GB", name: "HSBC", nation: "UNITED KINGDOM", sector: "Banks" };
    const toyota: ScopeRow = { ticker: "7203", fdsTicker: "7203-JP", name: "Toyota", nation: "JAPAN", sector: "Autos" };
    const realty: ScopeRow = { ticker: "O", fdsTicker: "O-US", name: "Realty Income", nation: "UNITED STATES" };
    const global = [hsbc, toyota, realty];
    const members = new Set(["WELL", "O-US", "HSBA-GB", "054052", "7203", "XLK"]);
    const wbPool: ScopeRow[] = [{ ticker: "WELL", inWorkbook: true }];
    const rows = basketOutsiderRows(members, book, wbPool, global);
    const shown = rows.map((r) => r.fdsTicker ?? r.ticker).sort().join();
    check("outsiders: workbook names stay out, id and listing fold into one row", shown === "7203-JP,HSBA-GB,XLK", shown);
    check("outsiders are price-only", rows.every((r) => r.inWorkbook === false));
    check("a name the universe filter hides stays hidden", basketOutsiderRows(new Set(["O"]), book, wbPool, global).length === 0);
    check("no basket means no outsiders", basketOutsiderRows(null, book, wbPool, global).length === 0);
    check("Global pool already holds the row", basketOutsiderRows(new Set(["HSBA-GB"]), book, global, global).length === 0);
    check("Global pool still adds a symbol it doesn't list", basketOutsiderRows(new Set(["XLK"]), book, global, global).length === 1);
    check("an excluded global name stays out", basketOutsiderRows(new Set(["HSBA-GB"]), book, wbPool, [toyota], [hsbc]).length === 0);
    const sel: ScopeSelection = { filters: { sector: new Set(["Banks"]) } as any, nations: new Set(), exchanges: new Set(), manual: new Set(["XLK"]), limit: 1 };
    const kept = inSelection(rows, sel).map((r) => r.ticker);
    check("group filters narrow outsiders; typed names and Top N don't apply", kept.join() === "054052", kept);
  }
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main();
