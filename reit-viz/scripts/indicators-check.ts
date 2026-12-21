// verify-prod what=indicators (docs/one-indicator-library-plan.md step 2): every engine expression of the indicator
// list's parity fixture, computed on prod's bars two ways, compared bar by bar:
//   - Charts' TypeScript, exactly as the fixture computes it (scripts/indicator-parity-fixture.ts caseOf);
//   - the alert engine built as WebAssembly (client/src/lib/engine, started in Node by server/engine.ts).
// The bars: a fixed sample of the workbook's names, their Yahoo candles as Charts reads them, a few of them paired
// (the ratio candles a pair pane reads) and a few by week. Before Charts moves onto the engine (step 3) every
// difference on an entry the list calls `same` should be E's: a bar that didn't move, where the engine has no reading
// (stockalert/indicator/frozen.go) and Charts holds one.
// Differences are counted on every bar from the 301st, and judged as the fixture judges them, on each series' last
// KEEP (150) bars: a function whose start never fades (KAMA, SAR, Indicator Response's zigzag) is seeded a little
// differently on each side, which shows early in a series and is gone by then. Charts on the engine (step 3) ends that
// too.
// Then Charts' own functions (step 3, lib/engine/charts) on the same bars, each run with Charts' TypeScript and with the
// engine, as Charts draws before and after it switches (scripts/charts-engine-cases.ts): a difference must be a warm-up,
// E1, or one charts-engine-cases.ts lists with why.
// It signs in, picks the names itself and never prints one (the repo is public): counts only. Exits 1 when a `same`
// entry differs on one of the last KEEP bars of a series, on a bar that moved, past what KNOWN allows it, or when one of
// Charts' functions differs on a daily or pair series in a way nothing explains.
//   node scripts/build-engine.mjs
//   VIZ_PASSWORD=… npx tsx --tsconfig tsconfig.json scripts/indicators-check.ts [base] [--names 40]
//   … scripts/indicators-check.ts --local      (the fixtures' own bars, the cent-priced set too, no prod: a dry run)
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import { engineDays, engineSeries, type EngineBars } from "@/lib/engine/index";
import { CASES, KEEP, bridgeSeries, caseOf, ratioOf, tickSeries, weeklyOf } from "./indicator-parity-fixture";
import type { FixtureSeries } from "./condition-bridge-fixture";
import { CHARTS_CASES, diffCase, explain, runBothWays, type SeriesKind } from "./charts-engine-cases";
import type { OhlcBar } from "@/lib/indicators";

const args = process.argv.slice(2);
const BASE = (args.find((a) => /^https?:/.test(a)) ?? process.env.VIZ ?? "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const NAMES = Number(args[args.indexOf("--names") + 1]) || 40;
const LOCAL = args.includes("--local");
const PAIRS = 5;
const WEEKLY = 5;
/** Bars skipped at the start of each series: past every warm-up and most of every seed. */
const SKIP = 300;

/** `same` entries with an understood difference until Charts reads the engine (step 3), each with why and the most late
 *  bars it may differ on before the check fails (one-indicator-library-plan.md §2.6). Printed every run. */
const KNOWN: Record<string, { why: string; maxLast: number }> = {
  ind_response: {
    why:
      "on RSI inputs, Charts' RSI (lib/rsi, centred) and the engine's are 1e-14 apart, and its zigzag sometimes sits on " +
      "that boundary: 7 of 2.7 million readings on 2026-12-17. Gone when Charts reads the engine",
    maxLast: 20,
  },
};

const headers: Record<string, string> = { "content-type": "application/json" };

async function signIn(): Promise<void> {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return;
  if (!process.env.VIZ_PASSWORD) throw new Error(`${BASE} has the login on: set VIZ_PASSWORD`);
  const r = await fetch(`${BASE}/login`, {
    method: "POST",
    headers: { ...headers, accept: "application/json" },
    body: JSON.stringify({ password: process.env.VIZ_PASSWORD }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) throw new Error(`sign-in failed: HTTP ${r.status}`);
  headers.cookie = c;
}

async function getJson(p: string): Promise<any> {
  const r = await fetch(`${BASE}${p}`, { headers });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** A fixed sample: the names in order, every k-th. */
function sample(all: string[], n: number): string[] {
  const sorted = [...new Set(all)].sort();
  const step = Math.max(1, Math.floor(sorted.length / n));
  return sorted.filter((_, i) => i % step === 0).slice(0, n);
}

async function bars(ticker: string, label: string): Promise<FixtureSeries | null> {
  const d = await getJson(`/api/yahoo-prices/${encodeURIComponent(ticker)}`).catch(() => null);
  if (!d?.dates?.length) return null;
  const s: FixtureSeries = { name: label, dates: [], bars: [] } as FixtureSeries;
  d.dates.forEach((date: string, i: number) => {
    const row = [d.opens[i], d.highs[i], d.lows[i], d.closes[i], d.volumes?.[i] ?? 0];
    if (row.slice(0, 4).every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) {
      s.dates.push(date);
      s.bars.push(row.map((x) => (Number.isFinite(x) ? x : 0)));
    }
  });
  return s.dates.length >= SKIP + KEEP ? s : null;
}

const barsOf = (s: FixtureSeries): EngineBars => ({
  open: s.bars.map((b) => b[0]),
  high: s.bars.map((b) => b[1]),
  low: s.bars.map((b) => b[2]),
  close: s.bars.map((b) => b[3]),
  volume: s.bars.map((b) => b[4]),
  day: engineDays(s.dates), // the functions that read the bars' dates (harsi_week_decile)
});

/** unmoved[i]: bar i is the bar before it, open, high, low and close. */
const unmovedOf = (s: FixtureSeries): boolean[] =>
  s.bars.map((b, i) => i > 0 && b.slice(0, 4).every((x, j) => x === s.bars[i - 1][j]));

type Tally = { cases: Set<string>; compared: number; differ: number; differMoved: number; lastDiffer: number; chartsOnly: number; chartsOnlyUnmoved: number; engineOnly: number; worst: number; errors: number };

async function main(): Promise<void> {
  const t0 = Date.now();
  await engineReadyNode();
  const daily: FixtureSeries[] = [];
  let failed = 0;
  if (LOCAL) daily.push(...bridgeSeries(), tickSeries());
  else {
    await signIn();
    const list: unknown[] = await getJson("/api/tickers");
    const names = sample(list.map((t: any) => (typeof t === "string" ? t : t?.ticker ?? t?.id)).filter((t): t is string => typeof t === "string"), NAMES * 2);
    for (const t of names) {
      if (daily.length >= NAMES) break;
      const s = await bars(t, `name ${daily.length + 1}`);
      if (s) daily.push(s);
      else failed++;
    }
  }
  const pairs = Array.from({ length: Math.min(PAIRS, Math.floor(daily.length / 2)) }, (_, k) => ratioOf(daily[2 * k], daily[2 * k + 1])).filter(
    (p) => p.dates.length >= SKIP + KEEP,
  );
  const weekly = daily.slice(0, WEEKLY).map(weeklyOf).filter((w) => w.dates.length >= SKIP + 20);
  const series = [...daily, ...pairs, ...weekly];
  const isWeekly = series.map((_, i) => i >= daily.length + pairs.length);
  const keeps = series.map((s) => s.dates.length - SKIP);
  const engineBars = series.map(barsOf);
  const unmoved = series.map(unmovedOf);
  console.log(
    `names: ${daily.length} (${failed} skipped: no bars or under ${SKIP + KEEP}), pairs ${pairs.length}, weekly ${weekly.length}; ` +
      `${series.reduce((a, s) => a + s.dates.length, 0)} bars, compared from bar ${SKIP + 1} of each`,
  );

  const catalog: { entries: { id: string; status: string }[] } = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8"),
  );
  const status = new Map(catalog.entries.map((e) => [e.id, e.status]));
  const tallies = new Map<string, Tally>();
  /** Per expression: differences on a moving bar, and those in a series' last KEEP; where they are. */
  const byExpr = new Map<string, { id: string; moved: number; last: number; series: Set<number> }>();
  for (const c of CASES) {
    const t = tallies.get(c.id) ?? { cases: new Set(), compared: 0, differ: 0, differMoved: 0, lastDiffer: 0, chartsOnly: 0, chartsOnlyUnmoved: 0, engineOnly: 0, worst: 0, errors: 0 };
    tallies.set(c.id, t);
    t.cases.add(c.expression);
    let charts;
    try {
      charts = caseOf(c, series, keeps);
    } catch {
      t.errors++;
      continue;
    }
    series.forEach((s, i) => {
      let got: Float64Array;
      try {
        got = engineSeries(c.expression, engineBars[i]);
      } catch {
        got = new Float64Array(s.dates.length).fill(Number.NaN);
      }
      const want = charts.values[i];
      const off = s.dates.length - want.length;
      const rel = isWeekly[i] ? 1e-3 : 1e-6;
      want.forEach((w, k) => {
        const e = got[off + k];
        const has = Number.isFinite(e);
        if (w === null) {
          if (has && !c.sparse) t.engineOnly++;
          return;
        }
        if (!has) {
          t.chartsOnly++;
          if (unmoved[i][off + k]) t.chartsOnlyUnmoved++;
          return;
        }
        t.compared++;
        const d = Math.abs(e - w);
        if (d > 1e-9 + rel * Math.abs(w)) {
          t.differ++;
          if (!unmoved[i][off + k]) {
            t.differMoved++;
            const x = byExpr.get(c.expression) ?? { id: c.id, moved: 0, last: 0, series: new Set<number>() };
            byExpr.set(c.expression, x);
            x.moved++;
            if (k >= want.length - KEEP) {
              t.lastDiffer++;
              x.last++;
              x.series.add(i);
            }
          }
          t.worst = Math.max(t.worst, d / Math.max(Math.abs(w), 1e-9));
        }
      });
    });
  }

  console.log("\nentry | status | cases | bars compared | differ (on a bar that moved; of those in each series' last 150) | worst relative | only Charts reads (on a bar that didn't move) | only the engine reads | Charts errors");
  const ids = [...tallies.keys()].sort();
  const bad: string[] = [];
  for (const id of ids) {
    const t = tallies.get(id)!;
    const st = status.get(id) ?? "?";
    console.log(
      `${id} | ${st} | ${t.cases.size} | ${t.compared} | ${t.differ} (${t.differMoved}; ${t.lastDiffer}) | ${t.worst ? t.worst.toExponential(1) : "0"} | ${t.chartsOnly} (${t.chartsOnlyUnmoved}) | ${t.engineOnly} | ${t.errors}`,
    );
    if (st === "same" && t.lastDiffer > (KNOWN[id]?.maxLast ?? 0)) bad.push(id);
  }
  const known = ids.filter((id) => KNOWN[id] && tallies.get(id)!.lastDiffer > 0 && !bad.includes(id));
  for (const id of known) console.log(`\nknown (${tallies.get(id)!.lastDiffer} late bars, at most ${KNOWN[id].maxLast}): ${id}, ${KNOWN[id].why}`);
  if (bad.length || known.length) {
    console.log("\nThe expressions of those entries that differ (on a bar that moved; in a series' last 150; in how many series, and which kind):");
    for (const [e, x] of [...byExpr].sort()) {
      if (!bad.includes(x.id) && !known.includes(x.id)) continue;
      const kinds = [...x.series].map((i) => (i < daily.length ? "daily" : isWeekly[i] ? "weekly" : "pair"));
      const kind = ["daily", "pair", "weekly"].map((k) => `${kinds.filter((y) => y === k).length} ${k}`).join(", ");
      console.log(`  ${e}: ${x.moved}; ${x.last}; ${x.series.size} (${kind})`);
    }
  }
  const sum = (f: (t: Tally) => number, st?: string) => ids.filter((id) => !st || status.get(id) === st).reduce((a, id) => a + f(tallies.get(id)!), 0);
  console.log(
    `\n\`same\` entries: ${ids.filter((id) => status.get(id) === "same").length}, bars compared ${sum((t) => t.compared, "same")}, ` +
      `differ ${sum((t) => t.differ, "same")} (on a bar that moved: ${sum((t) => t.differMoved, "same")}; in the last ${KEEP}: ${sum((t) => t.lastDiffer, "same")}), ` +
      `only Charts reads ${sum((t) => t.chartsOnly, "same")} (on a bar that didn't move: ${sum((t) => t.chartsOnlyUnmoved, "same")}), ` +
      `only the engine reads ${sum((t) => t.engineOnly, "same")}`,
  );
  console.log(`\`differs\` entries: ${ids.filter((id) => status.get(id) === "differs").length}, bars that differ ${sum((t) => t.differ, "differs")}`);
  console.log(
    bad.length
      ? `\n${bad.length} \`same\` entries differ on a moving bar of a series' last ${KEEP}: ${bad.join(", ")}`
      : `\nevery \`same\` entry agrees on every moving bar of each series' last ${KEEP}${known.length ? `, apart from the known above (${known.join(", ")})` : ""}`,
  );

  // Charts' functions before and after the switch (step 3).
  const kindOf = (i: number): SeriesKind => (i < daily.length ? "daily" : isWeekly[i] ? "weekly" : "pair");
  const ohlc = series.map((s): OhlcBar[] =>
    s.dates.map((time, i) => ({ time, open: s.bars[i][0], high: s.bars[i][1], low: s.bars[i][2], close: s.bars[i][3], volume: s.bars[i][4] })));
  const reasons = new Map<string, number>();
  const chartsBad: string[] = [];
  let identical = 0;
  console.log("\nCharts on the engine: function | series that differ (daily, pair, weekly) | bars that differ (in each series' last 150) | largest relative difference in the last 150, and on the last bar | only Charts reads (warm-up or E1) | only the engine reads | why");
  for (const c of CHARTS_CASES) {
    const n = { daily: 0, pair: 0, weekly: 0 };
    let differ = 0, late = 0, onlyTs = 0, onlyTsOk = 0, onlyEngine = 0, lateWorst = 0, lastGap = 0;
    const whys = new Set<string>();
    let unexplained = false;
    ohlc.forEach((bars, i) => {
      const { ts, engine } = runBothWays(c, bars);
      const d = diffCase(ts, engine, bars, KEEP);
      const why = explain(c, d, kindOf(i), { bars, engine });
      if (why === "") return;
      n[kindOf(i)]++;
      differ += d.differ;
      late += d.lateDiffer;
      lateWorst = Math.max(lateWorst, d.lateWorst);
      lastGap = Math.max(lastGap, d.lastGap);
      onlyTs += d.onlyTs;
      onlyTsOk += d.onlyTsUnmoved;
      onlyEngine += d.onlyEngine;
      if (why === null) {
        if (kindOf(i) !== "weekly") unexplained = true;
        whys.add(kindOf(i) === "weekly" ? "weekly: unexplained" : "UNEXPLAINED");
      } else whys.add(why.split(/[;(,]/)[0].trim());
    });
    if (!n.daily && !n.pair && !n.weekly) {
      identical++;
      continue;
    }
    for (const w of whys) reasons.set(w, (reasons.get(w) ?? 0) + 1);
    if (unexplained) chartsBad.push(c.name);
    console.log(`${c.name} | ${n.daily}, ${n.pair}, ${n.weekly} | ${differ} (${late}) | ${lateWorst.toExponential(0)}, ${lastGap.toExponential(0)} | ${onlyTs} (${onlyTsOk}) | ${onlyEngine} | ${[...whys].join("; ")}`);
  }
  console.log(`\nCharts' functions: ${CHARTS_CASES.length} calls, ${identical} the same on every bar of every series; the rest by reason: ` +
    [...reasons].map(([w, k]) => `${w} ${k}`).join(", "));
  console.log(chartsBad.length ? `${chartsBad.length} differ on a daily or pair series in a way nothing explains: ${chartsBad.join(", ")}` : "every difference of Charts' functions is a warm-up, E1 or listed");

  console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exitCode = bad.length || chartsBad.length ? 1 : 0;
}

main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exitCode = 2;
});
