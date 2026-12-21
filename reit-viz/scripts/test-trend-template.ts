// Minervini Trend Template engine (docs/minervini-trend-template-plan.md P0).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-trend-template.ts
import {
  toFrameBars, rsScore, rsPercentiles,
  TREND_TEMPLATE_DEFAULTS, frameOfDates, type TrendBar,
} from "../client/src/lib/trendTemplate";
import { gradeTrendTemplate, trendTemplateHistory } from "../client/src/lib/engine/charts";
import { gradeName, rankScopeRs } from "../client/src/lib/trendTemplateScan";
import { getCatalogSignal } from "../client/src/lib/universalSignalCatalog";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`); };
const days = (n: number) => {
  const out: string[] = []; const d = new Date(Date.UTC(2020, 0, 1));
  while (out.length < n) { if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const series = (closes: number[], hl = false): TrendBar[] => {
  const t = days(closes.length);
  return closes.map((c, i) => (hl ? { time: t[i], close: c, high: c * 1.01, low: c * 0.99 } : { time: t[i], close: c }));
};
const grade = (closes: number[], rs: number | null = 85, hl = false) => gradeTrendTemplate(series(closes, hl), "daily", TREND_TEMPLATE_DEFAULTS, rs);
const fail = (g: ReturnType<typeof grade>) => g.criteria.filter((c) => c.pass === false).map((c) => c.id).join(",");

// 1. A clean uptrend: 400 bars from 50 → ~150, steady → all 8 pass.
const up = Array.from({ length: 400 }, (_, i) => 50 * Math.pow(1.0028, i));
const g1 = grade(up);
check("steady uptrend passes all 8", g1.allPass && g1.passCount === 8 && g1.graded === 8, `${g1.passCount}/${g1.graded} fails=${fail(g1)}`);
check("passing since is far back", g1.barsPassing > 100 && g1.since !== null, `${g1.barsPassing} bars since ${g1.since}`);
check("since flagged as a floor when the run reaches the first gradeable bar", g1.sinceIsFloor === true);
check("a run that started inside the history is not a floor", grade([...Array.from({ length: 200 }, (_, i) => 150 * Math.pow(0.997, i)), ...up.slice(0, 400)]).sinceIsFloor === false, grade([...Array.from({ length: 200 }, (_, i) => 150 * Math.pow(0.997, i)), ...up.slice(0, 400)]).since);
check("C3 months rising counted", (g1.values.monthsRising ?? 0) >= 5, g1.values.monthsRising);

// 2. Downtrend → C1–C5, C7 fail.
const down = Array.from({ length: 400 }, (_, i) => 150 * Math.pow(0.9975, i));
const g2 = grade(down, 10);
check("downtrend fails price + RS criteria", g2.passCount === 0 || fail(g2).split(",").length >= 6, `pass=${g2.passCount} fails=${fail(g2)}`);
check("downtrend: since null", g2.since === null && g2.barsPassing === 0);

// 3. Each criterion can fail alone.
// C5 alone: uptrend then a dip below the 50-day but still above 150/200 and within 25% of high.
const c5 = [...up.slice(0, 380), ...Array.from({ length: 20 }, (_, i) => up[379] * (1 - 0.0045 * (i + 1)))];
const g5 = grade(c5);
check("dip below the 50-day fails C5 (and keeps C1/C2/C6)", g5.criteria.find((c) => c.id === "c5")!.pass === false && g5.criteria.find((c) => c.id === "c1")!.pass === true, fail(g5));
// C7 alone-ish: big run then a 30% pullback → not within 25% of high.
const c7 = [...up.slice(0, 380), ...Array.from({ length: 20 }, (_, i) => up[379] * (1 - 0.017 * (i + 1)))];
const g7 = grade(c7);
check("30% pullback fails C7", g7.criteria.find((c) => c.id === "c7")!.pass === false, `${g7.values.pctBelowHigh?.toFixed(1)}% fails=${fail(g7)}`);
// C6: flat base just above the low → not 30% above.
const flat = Array.from({ length: 400 }, (_, i) => 100 + Math.sin(i / 9) * 3 + i * 0.01);
const g6 = grade(flat);
check("tight range fails C6", g6.criteria.find((c) => c.id === "c6")!.pass === false, `${g6.values.pctAboveLow?.toFixed(1)}%`);
// C8: RS below 70.
const g8 = grade(up, 55);
check("RS 55 fails C8 only", fail(g8) === "c8" && g8.passCount === 7 && !g8.allPass, fail(g8));
check("no RS → C8 ungraded, 7/7 graded, not allPass", grade(up, null).graded === 7 && !grade(up, null).allPass);
// C3: slow MA rolling over (long rise, then long decline so the 200-day turns down) while price recovers above.
const roll = [...up.slice(0, 250), ...Array.from({ length: 140 }, (_, i) => up[249] * (1 - 0.003 * i)), ...Array.from({ length: 10 }, (_, i) => up[249] * 0.6 * (1 + 0.03 * i))];
const g3 = grade(roll);
check("falling 200-day fails C3", g3.criteria.find((c) => c.id === "c3")!.pass === false, `slope ${g3.values.slowSlopePct?.toFixed(2)}%`);

// 4. Short history: ungraded, never a fail.
const short = grade(up.slice(0, 120));
check("120 bars: long criteria ungraded (null), none failed", short.criteria.filter((c) => ["c1", "c2", "c3", "c4", "c6", "c7"].includes(c.id)).every((c) => c.pass === null) && !short.enoughHistory, fail(short));

// 5. Highs / lows used when present.
check("OHLC bars use highs / lows", grade(up, 85, true).usesHighLow && !grade(up).usesHighLow);

// 6. Weekly: 10/30/40-week MAs on downsampled bars; a 6-year uptrend passes.
const longUp = Array.from({ length: 1600 }, (_, i) => 30 * Math.pow(1.0012, i));
const wk = toFrameBars(series(longUp), "weekly");
check("weekly downsample ≈ 5 bars per week", Math.abs(wk.length - 1600 / 5) < 6, wk.length);
const gw = gradeTrendTemplate(wk, "weekly", TREND_TEMPLATE_DEFAULTS, 80);
check("weekly uptrend passes all 8", gw.allPass, `${gw.passCount}/${gw.graded} ${fail(gw as any)}`);
check("weekly labels read in weeks", gw.criteria[0].label.includes("30- and 40-week"), gw.criteria[0].label);
const gm = gradeTrendTemplate(toFrameBars(series(longUp), "monthly"), "monthly", TREND_TEMPLATE_DEFAULTS, 80);
check("monthly grades (experimental) with enough history", gm.enoughHistory && gm.allPass, `${gm.passCount}/${gm.graded}`);

// 7. History series = C1–C7 count; null early; 7 when the grade passes C1–C7.
const h = trendTemplateHistory(series(up), "daily");
check("history null before 252 bars", h[200] === null && h[260] !== null);
check("history last = 7 for the clean uptrend", h[h.length - 1] === 7, h[h.length - 1]);

// 8. RS score + percentiles.
const rsUp = rsScore(up, "daily"), rsDown = rsScore(down, "daily");
check("rsScore: uptrend > downtrend", rsUp! > rsDown!, `${rsUp?.toFixed(3)} vs ${rsDown?.toFixed(3)}`);
check("rsScore needs a year", rsScore(up.slice(0, 200), "daily") === null);
const pctiles = rsPercentiles(new Map([["A", 0.5], ["B", 0.1], ["C", -0.2], ["D", 0.1], ["E", 0.9]]));
check("percentiles: best 99, worst 1, ties share", pctiles.get("E") === 99 && pctiles.get("C") === 1 && pctiles.get("B") === pctiles.get("D"), JSON.stringify([...pctiles]));
check("single name → 99", rsPercentiles(new Map([["X", 0.2]])).get("X") === 99);

// 9. C8 source: global nightly RS first, scope percentile as the fallback.
{
  const mk = (k: string, closes: number[]) => gradeName(k, k, k, series(closes), "daily", TREND_TEMPLATE_DEFAULTS);
  const rowsS = [mk("UP", up), mk("DOWN", down), mk("MID", flat)];
  const scopeOnly = rankScopeRs(rowsS, TREND_TEMPLATE_DEFAULTS);
  check("no global table → every row uses scope RS", scopeOnly.every((r) => r.rsSource === "scope") && scopeOnly.find((r) => r.key === "UP")!.grade.values.rs === 99);
  const mixed = rankScopeRs(rowsS, TREND_TEMPLATE_DEFAULTS, { UP: 42, MID: 88 });
  const up2 = mixed.find((r) => r.key === "UP")!, down2 = mixed.find((r) => r.key === "DOWN")!;
  check("global RS wins where present (C8 fails at 42 though scope says 99)", up2.rsSource === "global" && up2.grade.values.rs === 42 && up2.rsScope === 99 && up2.grade.criteria.find((c) => c.id === "c8")!.pass === false);
  check("name missing from the global table falls back to scope", down2.rsSource === "scope" && down2.grade.values.rs === down2.rsScope);
}

// 10. Universal Screener signal: enters (long) / drops out (short), frame from spacing.
{
  const sig = getCatalogSignal("tech.trend_template")!;
  check("catalog has tech.trend_template", !!sig && sig.optimizerRoute === "/trend-template");
  const closes = [...Array.from({ length: 300 }, (_, i) => 150 * Math.pow(0.998, i)), ...Array.from({ length: 400 }, (_, i) => 150 * Math.pow(0.998, 299) * Math.pow(1.0035, i))];
  const sb = series(closes);
  const bundle = { subject: "TEST", dates: sb.map((b) => b.time), closes };
  const longs = sig.detect(bundle as any, sig.paramPresets[0].params, "long");
  const count = trendTemplateHistory(sb, "daily");
  check("long fires on the bar the C1–C7 count reaches 7", longs.length >= 1 && longs.every((i) => count[i] === 7 && count[i - 1] !== 7), JSON.stringify(longs.map((i) => sb[i].time)));
  const falling = [...closes, ...Array.from({ length: 80 }, (_, i) => closes[closes.length - 1] * Math.pow(0.992, i + 1))];
  const fb = series(falling);
  const shorts = sig.detect({ subject: "T", dates: fb.map((b) => b.time), closes: falling } as any, sig.paramPresets[0].params, "short");
  const c2 = trendTemplateHistory(fb, "daily");
  check("short fires when the count drops out from 7", shorts.length >= 1 && shorts.every((i) => c2[i]! < 7 && c2[i - 1] === 7), JSON.stringify(shorts.map((i) => fb[i].time)));
  const wk = toFrameBars(sb, "weekly");
  check("weekly bars detected as the weekly frame", frameOfDates(wk.map((b) => b.time)) === "weekly" && frameOfDates(sb.map((b) => b.time)) === "daily");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
