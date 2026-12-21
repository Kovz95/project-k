// R5 of docs/metric-expansion-partial-plan.md: P11 Trend Template on a metric, P8 Levels horizontal
// levels on a metric (the engine's metric load is network-bound; the browser probe drives it).
//   • Trend Template: a planted uptrending metric passes C1–C7 and, without RS, passes 7 of 7;
//     a downtrend doesn't; C8 is ungraded; the price grade (with RS) is unchanged by withoutRs
//   • Levels: the close-only feed (high = low = close) on a synthetic metric oscillating between
//     two bands finds horizontal levels at those bands; MA levels run on it too
//   • the density gate refuses a quarterly-stepped series (both pages skip such names)
// Run: npx tsx scripts/test-metric-r5.ts
import { withRs, withoutRs, toFrameBars, TREND_TEMPLATE_DEFAULTS, type TrendBar } from "../client/src/lib/trendTemplate";
import { gradeTrendTemplate } from "../client/src/lib/engine/charts";
import { gradeName, gradeMetricName } from "../client/src/lib/trendTemplateScan";
import { d as detectSRLevels } from "../client/src/components/SupportResistance";
import { densityGate } from "../shared/metricDensity";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
const N = 700;
const dates = weekdays("2023-01-02", N);

// ═══ Trend Template ═══
{
  // FFO FY2-like estimate uptrend: steady compounding with small wiggles, close-only.
  const up: TrendBar[] = dates.map((time, i) => ({ time, close: 3 * Math.exp(0.0012 * i) * (1 + 0.004 * Math.sin(i / 7)) }));
  const down: TrendBar[] = dates.map((time, i) => ({ time, close: 3 * Math.exp(-0.0012 * i) * (1 + 0.004 * Math.sin(i / 7)) }));
  const g = gradeTrendTemplate(toFrameBars(up, "daily"), "daily", TREND_TEMPLATE_DEFAULTS, null);
  check("planted uptrending metric passes C1–C7", g.criteria.slice(0, 7).every((c) => c.pass === true), g.criteria.map((c) => `${c.id}:${c.pass}`).join(" "));
  const m = withoutRs(g);
  check("on a metric: 7 of 7, all pass, C8 ungraded", m.passCount === 7 && m.graded === 7 && m.allPass && m.criteria[7].pass === null && m.values.rs === null);
  check("on a metric: C8 says it's a price-relative concept", /price-relative/.test(m.criteria[7].detail));
  const d = withoutRs(gradeTrendTemplate(toFrameBars(down, "daily"), "daily", TREND_TEMPLATE_DEFAULTS, null));
  check("a downtrending metric doesn't pass", !d.allPass && d.passCount < 7);
  // Same bars on the price path: without RS it can't pass all 8; with RS 90 it does.
  check("price grade still needs C8 (no RS → not allPass)", !g.allPass && g.graded === 7);
  check("price grade with RS 90 passes all 8 (withRs unchanged)", withRs(g, 90).allPass && withRs(g, 90).passCount === 8);
  const pn = gradeName("X", "X", "X", up, "daily", TREND_TEMPLATE_DEFAULTS);
  check("gradeName (price) is the plain grade, untouched", same(pn.grade, g) && pn.rsScore != null);
  const mn = gradeMetricName("X", "X", "X", up, "daily", TREND_TEMPLATE_DEFAULTS);
  check("gradeMetricName grades 7 of 7 with no RS score", mn.grade.allPass && mn.grade.passCount === 7 && mn.rsScore === null);
  for (const frame of ["weekly", "monthly"] as const) {
    const w = withoutRs(gradeTrendTemplate(toFrameBars(up, frame), frame, TREND_TEMPLATE_DEFAULTS, null));
    check(`${frame}: metric grade counts out of 7`, w.graded <= 7 && w.criteria[7].pass === null);
  }
}

// ═══ Levels: close-only feed on a synthetic metric ═══
{
  // A multiple ranging between ~14 and ~16 (bounces at both bands), close-only.
  const closes = dates.map((_, i) => 15 + 1 * Math.sin(i / 18) + 0.05 * Math.sin(i / 3));
  const lv = detectSRLevels({ dates, closes, highs: closes.slice(), lows: closes.slice() }, { enableMA: true, enableFib: false } as any) as any[];
  const hz = lv.filter((l) => l.type === "horizontal");
  const nearHi = hz.some((l) => Math.abs(l.price - 16) < 0.25), nearLo = hz.some((l) => Math.abs(l.price - 14) < 0.25);
  check("close-only levels on a ranging metric sit at its bands (~14 and ~16)", nearHi && nearLo, hz.slice(0, 6).map((l) => l.price.toFixed(2)).join(", "));
  check("MA levels run on the metric too", lv.some((l) => l.type === "ma"));
  check("every level is in the metric's own values", lv.every((l) => l.price > 12 && l.price < 18));
}

// ═══ Density gate (both pages skip such names) ═══
{
  const q = dates.map((time, i) => ({ time, value: 10 + Math.floor(i / 63) }));
  check("a quarterly-stepped series is refused", densityGate("seasonal", q).verdict === "block");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
