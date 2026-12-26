// Golden tests for Analogs › Rank the group (lib/analogRank). Run: npx tsx scripts/test-analog-rank.ts
import { rankName, scoreOf, analogScorePanels, validateAnalogRank, rankableConditions, type RankName } from "../client/src/lib/analogRank";
import { runAnalogs, type AnalogCondition } from "../client/src/lib/analogEngine";
import { MEASURE_BY_ID, defaultParams } from "../client/src/lib/analogMeasures";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const dates: string[] = []; for (let t = Date.parse("2012-01-02T00:00:00Z"); dates.length < 2600; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10)); }
function name(id: string, seed: number, revert = 0): RankName {
  // revert > 0: after a 10-day drop the stock tends to bounce (a pattern RSI-low analogs can find).
  const r = rng(seed); let px = 100; const closes: number[] = [];
  for (let i = 0; i < dates.length; i++) {
    const tenDay = i >= 10 ? Math.log(closes[i - 1] / closes[i - 10]) : 0;
    px *= Math.exp(0.012 * (Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r())) - revert * tenDay * 0.1);
    closes.push(px);
  }
  const bars = dates.map((time, i) => ({ time, open: closes[i], high: closes[i] * 1.005, low: closes[i] * 0.995, close: closes[i] }));
  return { id, label: id, bars, prices: closes };
}
const cond = (id: string): AnalogCondition => { const m = MEASURE_BY_ID.get(id)!; return { id, measure: id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any" }; };
const conds = [cond("rsi")];

console.log("1. a row is the single-stock study");
{
  const n = name("AAA", 1);
  const row = rankName(n, conds, [21, 63])!;
  const res = runAnalogs({ bars: n.bars, prices: n.prices, conditions: conds, horizons: [21, 63], trials: 0 });
  const head = res.sets.find((s) => s.kind === "together")!; const norm = res.sets.find((s) => s.kind === "normal")!;
  check(row.horizons.every((h, k) => h.n === head.rows[k].n && h.median === head.rows[k].median && h.vsNormal === head.rows[k].vsNormal && h.normal === norm.rows[k].mean), "horizons equal runAnalogs' headline + normal rows");
  check(row.readings[0] === res.readings[0].today, "today's reading is the study's");
  check(scoreOf(row, 0, "vsNormal", 1) === row.horizons[0].vsNormal && scoreOf(row, 0, "vsNormal", 10_000) === null, "score respects min matches");
  check(rankableConditions([cond("rsi"), { ...cond("rsi"), measure: "macro" }]).length === 1, "macro / metric conditions are left out");
}

console.log("2. walk-forward scores use only bars up to each date");
{
  const names = [name("A", 11), name("B", 12), name("C", 13), name("D", 14), name("E", 15), name("F", 16)];
  const cfg = { h: 21, years: 3, every: 2, by: "vsNormal" as const, minN: 3 };
  const p1 = analogScorePanels(names, conds, cfg);
  const cut = p1.dates[p1.ends[Math.floor(p1.ends.length / 2)]];
  const altered = names.map((n) => ({ ...n, bars: n.bars.map((b) => (String(b.time) > cut ? { ...b, close: b.close * 1.4, high: b.high * 1.4, low: b.low * 1.4, open: b.open * 1.4 } : b)), prices: n.prices.map((v, i) => (dates[i] > cut ? v * 1.4 : v)) }));
  const p2 = analogScorePanels(altered, conds, cfg);
  let diff = 0, later = 0;
  for (let ni = 0; ni < names.length; ni++) for (const e of p1.ends) {
    const a = p1.real[ni][e], b = p2.real[ni][e]; const same = (Number.isNaN(a) && Number.isNaN(b)) || a === b;
    if (p1.dates[e] <= cut && !same) diff++; if (p1.dates[e] > cut && !same) later++;
  }
  check(diff === 0, `changing prices after ${cut} never changes an earlier score (${diff} differ)`);
  check(later > 0, "…but does change later ones");
  check(p1.ends.length >= 10 && p1.real.some((r) => p1.ends.some((e) => Number.isFinite(r[e]))), `${p1.ends.length} rebalance dates with scores`);
}

console.log("3. finds a planted pattern; random walks don't rank");
{
  const planted = Array.from({ length: 10 }, (_, i) => name(`P${i}`, 100 + i, i < 5 ? 3 : 0));
  const v = validateAnalogRank(planted, conds, { h: 21, years: 4, every: 1, by: "vsNormal", minN: 5 });
  const s = v.real.summaries[0];
  check((s.icT ?? 0) > 2 && Math.abs(v.drift.summaries[0].icT ?? 0) < (s.icT ?? 0), `planted bounce pattern found: IC ${s.icMean?.toFixed(3)} t ${s.icT?.toFixed(2)}, ahead of drift (t ${v.drift.summaries[0].icT?.toFixed(2)})`);
  const rw = Array.from({ length: 10 }, (_, i) => name(`R${i}`, 500 + i, 0));
  const vr = validateAnalogRank(rw, conds, { h: 21, years: 4, every: 1, by: "vsNormal", minN: 5 });
  const sr = vr.real.summaries[0];
  check(sr.icT === null || Math.abs(sr.icT) < 2.5, `random walks: IC t ${sr.icT?.toFixed(2)} (no edge)`);
  check(v.real.rows.length > 20 && v.drift.rows.length > 20, `both rankings walked forward (${v.real.rows.length} month-ends)`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
