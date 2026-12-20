// Workbook rows that aren't closing prices (server/priceOverlay.ts), on the alert price database's bars.
// Run from reit-viz/: npx tsx scripts/test-price-overlay.ts
import { findBadDates, overlayName, restoreCells, type Dense } from "../server/priceOverlay";
import { rescaleWithClose } from "../shared/valuationRules";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};
const near = (a: number | null | undefined, b: number, tol = 1e-6) => a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const N = 80, NAMES = 30;
const dates = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
const PRE = 40, MID = 47, LONE = 60; // saved before the close, saved mid-session, one name's own slip
const barsOf = (s: number) => {
  const closes = dates.map((_, i) => 50 + s + 4 * Math.sin((i + s) / 3) + i * 0.05);
  return { dates, closes, opens: closes.map((c) => c * 0.995), highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.985), volumes: closes.map(() => 1000) };
};
/** A workbook name at `k` × its bars with the two bad rows every name shares. */
function name(s: number, k: number) {
  const y = barsOf(s);
  const close: Dense = y.closes.map((c) => c * k), open: Dense = y.opens.map((c) => c * k), high: Dense = y.highs.map((c) => c * k), low: Dense = y.lows.map((c) => c * k);
  close[PRE] = close[PRE - 1]; open[PRE] = high[PRE] = low[PRE] = null;
  close[MID] = close[MID]! * (1 + 0.012 * Math.sin(s + 1) + 0.006); // the session's price at that moment
  const est = 4;
  const metrics: Record<string, Dense> = {
    close, open, high, low,
    "P/FFO FY2": close.map((c) => (c == null ? null : c / est)),
    "Dividend Yield": close.map((c) => (c == null ? null : 2 / c)),
    "1M Price Chg%": close.map((c, i) => (c == null || i < 20 ? null : (c / close[i - 20]! - 1) * 100)),
    "% off 52wk High": close.map((c) => (c == null ? null : c / 70 - 1)),
    "Enterprise Value": close.map((c) => (c == null ? null : c * 10 + 500)),
    "PEG ratio": close.map((c) => (c == null ? null : c / est / 5)),
  };
  return { y, metrics, k };
}
const book = Array.from({ length: NAMES }, (_, s) => name(s, s % 3 === 0 ? 2 : 1));
book[5].metrics.close[LONE] = book[5].metrics.close[LONE]! * 1.03; // one name's typo isn't a bad row

const { bad, share } = findBadDates(book.map((b) => ({ close: b.metrics.close, bars: b.y })), dates);
check("finds the two shared bad rows and nothing else", bad.size === 2 && bad.has(dates[PRE]) && bad.has(dates[MID]), [...bad]);
check("one name's slip stays below the bar", !bad.has(dates[LONE]) && (share.get(dates[LONE])!.off === 1), share.get(dates[LONE]));

// The extension's own rule (shared/valuationRules.ts), not a stand-in.
const rescale = rescaleWithClose;

// A name at twice its bars' price (a different share class / unit).
const b = book[3];
const before = Object.fromEntries(Object.entries(b.metrics).map(([m, a]) => [m, [...a]]));
const cells = overlayName(b.metrics, dates, b.y, bad, rescale);
const m = b.metrics;
check("the repeated row gets the bar's close at the name's scale", near(m.close[PRE], b.y.closes[PRE] * 2), [m.close[PRE], b.y.closes[PRE] * 2]);
check("…and its open, high and low", near(m.open[PRE], b.y.opens[PRE] * 2) && near(m.high[PRE], b.y.highs[PRE] * 2) && near(m.low[PRE], b.y.lows[PRE] * 2));
check("the mid-session row too", near(m.close[MID], b.y.closes[MID] * 2) && near(m.high[MID], b.y.highs[MID] * 2));
check("P/FFO and the yield move with the close", near(m["P/FFO FY2"][PRE], m.close[PRE]! / 4) && near(m["Dividend Yield"][MID], 2 / m.close[MID]!));
check("1M change and % off the high move with the close", near(m["1M Price Chg%"][PRE], (m.close[PRE]! / before.close[PRE - 20]! - 1) * 100) && near(m["% off 52wk High"][MID], m.close[MID]! / 70 - 1));
check("EV is left alone", m["Enterprise Value"][PRE] === before["Enterprise Value"][PRE]);
check("PEG moves with the close like P/E", near(m["PEG ratio"][PRE], m.close[PRE]! / 4 / 5) && near(m["PEG ratio"][MID], m.close[MID]! / 4 / 5));
check("no other row changes", Object.entries(m).every(([k, a]) => a.every((v, i) => i === PRE || i === MID || v === before[k][i])));
check("every change is recorded with the workbook's value", cells.length > 0 && cells.every((c) => before[c.m][dates.indexOf(c.d)] === c.orig && m[c.m][dates.indexOf(c.d)] === c.now));

// Two bad rows within each other's neighbourhood: each is judged on the good days around it.
check("bad rows 7 days apart are both fixed", cells.some((c) => c.d === dates[PRE]) && cells.some((c) => c.d === dates[MID]));

// A name whose neighbouring days disagree with its bars (a corporate action) is left as it is.
const ca = book[7];
for (let i = PRE - 4; i < N; i++) ca.metrics.close[i] = ca.metrics.close[i] == null ? null : ca.metrics.close[i]! * 1.2;
const caBefore = [...ca.metrics.close];
check("a name with a jump around the row is left alone", overlayName(ca.metrics, dates, ca.y, bad, rescale).filter((c) => c.d === dates[PRE]).length === 0 && ca.metrics.close[PRE] === caBefore[PRE]);

// No bar that day: nothing to overlay.
const gap = book[8];
const yGap = { ...gap.y, dates: gap.y.dates.filter((_, i) => i !== PRE), closes: gap.y.closes.filter((_, i) => i !== PRE) };
check("no bar, no overlay", overlayName(gap.metrics, dates, yGap, bad, rescale).every((c) => c.d !== dates[PRE]));

// Put back.
const at = new Map(dates.map((d, i) => [d, i]));
const back = Object.fromEntries(Object.entries(m).map(([k, a]) => [k, [...a]]));
restoreCells(back, at, cells);
check("restoring gives the workbook back exactly", Object.entries(back).every(([k, a]) => a.every((v, i) => v === before[k][i])));
const later = Object.fromEntries(Object.entries(m).map(([k, a]) => [k, [...a]]));
later.close[PRE] = 123.45; // an upload changed it since
restoreCells(later, at, cells);
check("a value changed since isn't overwritten", later.close[PRE] === 123.45 && later.open[PRE] === before.open[PRE]);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
