// R6 of docs/metric-expansion-partial-plan.md (optional items, shipped on request).
//   P12 Fib on a metric: the close-only feed (high = low = close) on a synthetic metric finds the
//   planted swing and lays the ladder in the metric's own values; a pullback to the 50% level
//   reads as touching it; the price path (real highs/lows) is unchanged by the close-only feed.
// Run: npx tsx scripts/test-metric-r6.ts
import { computeFibAnalysis } from "../client/src/lib/fibAnalysis";
import { densityGate } from "../shared/metricDensity";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}

// ═══ P12 Fib on a metric ═══
{
  // P/FFO-like: 12 → 18 over 150 bars, then a pullback to 15 (the 50% retracement), 100 bars flat-ish.
  const N = 300;
  const dates = weekdays("2024-01-01", N);
  const closes = dates.map((_, i) => {
    if (i < 50) return 12 + 0.01 * Math.sin(i);
    if (i < 200) return 12 + (6 * (i - 50)) / 150;
    if (i < 240) return 18 - (3 * (i - 200)) / 40;
    return 15 + 0.03 * Math.sin(i / 2);
  });
  const a = computeFibAnalysis({ dates, closes, highs: closes.slice(), lows: closes.slice() }, { lookbackBars: 252 });
  check("close-only metric: a fib analysis comes back", !!a);
  if (a) {
    check("swing is the planted 12 → 18 up-move", a.swing.direction === "up" && Math.abs(a.swing.swingLow - 12) < 0.05 && Math.abs(a.swing.swingHigh - 18) < 0.05,
      `${a.swing.swingLow.toFixed(2)} → ${a.swing.swingHigh.toFixed(2)} ${a.swing.direction}`);
    const half = a.levels.find((l) => l.ratio === 0.5)!;
    check("50% level sits at 15 (the metric's own value)", Math.abs(half.price - 15) < 0.05, half.price.toFixed(3));
    const nearest = a.levels.reduce((b, l) => (Math.abs(l.distancePct) < Math.abs(b.distancePct) ? l : b));
    check("nearest level to the last close is the 50% retracement", nearest.ratio === 0.5, `nearest ${nearest.ratio} at ${nearest.distancePct.toFixed(2)}%`);
    check("the 50% level was touched", half.touchCount >= 1, `touches ${half.touchCount}`);
    check("every level is in the metric's range, not price's", a.levels.every((l) => l.price > 5 && l.price < 30));
  }
  // Price path: real highs/lows still drive the swing (close-only isn't forced on price).
  const highs = closes.map((c) => c * 1.02), lows = closes.map((c) => c * 0.98);
  const p = computeFibAnalysis({ dates, closes, highs, lows }, { lookbackBars: 252 });
  check("price path keeps intrabar extremes (swing high from highs)", !!p && Math.abs(p.swing.swingHigh - 18 * 1.02) < 0.05, p ? p.swing.swingHigh.toFixed(3) : "null");
  // Density gate: a quarterly-stepped series is refused.
  const q = dates.map((time, i) => ({ time, value: 10 + Math.floor(i / 63) }));
  check("a quarterly-stepped series is refused", densityGate("seasonal", q).verdict === "block");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
