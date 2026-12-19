// Price extension: the workbook ÷ source scale (server/priceSources.ts anchorK), the
// choice between Yahoo and the alert price database, and the stopped-name fill (P2).
// Run from reit-viz/: npx tsx scripts/test-price-anchor.ts
import { anchorK, isPlaceholderRow } from "../server/priceExtension";
import { lastClosedDay, pickBars } from "../server/priceSources";
import { fillStoppedDays } from "../server/priceTail";
import { restoreCells } from "../server/priceOverlay";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};

const N = 40;
// N weekdays from 2026-09-01: the workbook's axis holds no weekend, and the extension adds none (barsAfter).
const dates: string[] = [];
for (let t = Date.UTC(2026, 8, 1); dates.length < N; t += 86_400_000) { const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10)); }
const yClose = dates.map((_, i) => 100 + 3 * Math.sin(i / 2) + i * 0.1);
const y = { dates, closes: yClose };
/** A workbook at `scale` × Yahoo, with full open/high/low. */
const book = (scale = 1) => {
  const close: (number | null)[] = yClose.map((v) => v * scale);
  return { close, ohl: [close.map((v) => v! * 0.99), close.map((v) => v! * 1.01), close.map((v) => v! * 0.98)] as (number | null)[][] };
};
const placeholder = (b: ReturnType<typeof book>, i: number) => { b.close[i] = b.close[i - 1]; b.ohl.forEach((a) => { a[i] = null; }); };
const kOf = (b: ReturnType<typeof book>, ohl = b.ohl) => anchorK(dates, b.close, N - 1, y, ohl);
const isK = (r: ReturnType<typeof anchorK>, want: number) => "k" in r && Math.abs(r.k / want - 1) < 1e-9;

check("a clean workbook gives its scale", isK(kOf(book()), 1) && isK(kOf(book(2)), 2));

// Yahoo moves 4% on the workbook's last day, which only repeats the day before (the 2026-11-19 upload).
const jump = { dates, closes: yClose.map((v, i) => (i === N - 1 ? yClose[N - 2] * 1.04 : v)) };
const rep = book(); placeholder(rep, N - 1);
check("the repeated row is recognised, the others aren't", isPlaceholderRow(rep.close, rep.ohl, N - 1) && !isPlaceholderRow(rep.close, rep.ohl, N - 2));
check("a repeated last row doesn't set the scale", isK(anchorK(dates, rep.close, N - 1, jump, rep.ohl), 1));
const small = { dates, closes: yClose.map((v, i) => (i === N - 1 ? yClose[N - 2] * 1.01 : v)) };
check("…nor when the day's move is small enough to pass the spread test", isK(anchorK(dates, rep.close, N - 1, small, rep.ohl), 1));
const two = book(); placeholder(two, N - 2); placeholder(two, N - 1); // two in a row: the second has no OHL before it either
check("the first of two repeated rows is recognised", isPlaceholderRow(two.close, two.ohl, N - 2));

// A real unchanged close keeps its open/high/low.
const flat = book(); flat.close[N - 1] = flat.close[N - 2];
check("a real unchanged close isn't a repeated row", !isPlaceholderRow(flat.close, flat.ohl, N - 1));
// A name with closes only never has repeated rows.
check("closes only: nothing to tell them by", !isPlaceholderRow(rep.close, [], N - 1));

// Days captured during the trading session.
const mid = book(); mid.close[N - 12]! *= 0.985;
check("one stray day is set aside", isK(kOf(mid), 1));
const both = book(); placeholder(both, N - 1); both.close[N - 11]! *= 1.02;
check("a repeated last row and a stray day together", isK(anchorK(dates, both.close, N - 1, jump, both.ohl), 1));
const last = book(); last.close[N - 1]! *= 1.02;
check("a stray last day", isK(kOf(last), 1));

// Still refused.
const shift = book(); for (let i = N - 8; i < N; i++) shift.close[i]! *= 1.05;
check("a level shift is refused", "error" in kOf(shift), kOf(shift));
const three = book(); for (const i of [N - 3, N - 9, N - 15]) three.close[i]! *= 1.05;
check("three stray days are refused", "error" in kOf(three));
const drift = book(); for (let i = 0; i < N; i++) drift.close[i]! *= 1 + (i - N) * 0.002;
check("a drifting ratio is refused", "error" in kOf(drift));
const wrong = book(); for (let i = 0; i < N; i++) wrong.close[i] = 50 + ((i * 37) % 23);
check("another company's prices are refused", "error" in kOf(wrong));
check("too little history is refused", "error" in anchorK(dates.slice(0, 4), book().close.slice(0, 4), 3, y));

// The newest agreeing day still sets the scale (a steady, slightly moving ratio).
const slow = book(); for (let i = 0; i < N; i++) slow.close[i]! *= 1 + i * 0.00005;
const r = kOf(slow);
check("the newest day sets the scale", "k" in r && r.at === N - 1 && Math.abs(r.k - (1 + (N - 1) * 0.00005)) < 1e-9, r);

// ── P2: a slow drift, two sources, stopped names (docs/live-valuation-plan.md §4.2) ──
// A ratio drifting ~0.1 %/day (FRMI): refused by the 1.5 % window, accepted on its newest days.
const frmi = book(); for (let i = 0; i < N; i++) frmi.close[i]! *= 1 + (i - N) * 0.001;
const fr = kOf(frmi);
check("a slow drift anchors on its newest day", "k" in fr && fr.drift === true && Math.abs(fr.k - frmi.close[N - 1]! / yClose[N - 1]) < 1e-12, fr);
const jumpy = book(); for (let i = 0; i < N; i++) jumpy.close[i]! *= 1 + (i - N) * 0.001 + (i >= N - 9 ? 0.01 : 0);
check("…but not with a jump in it", "error" in kOf(jumpy), kOf(jumpy));

const wbDates = dates.slice(0, N - 5); // the workbook ends 5 days before the bars do
const wb = book(); const wbClose = wb.close.slice(0, N - 5), wbOhl = wb.ohl.map((a) => a.slice(0, N - 5));
const today = dates[N - 1];
check("a day counts once the US session is over (16:20 New York, winter and summer time)",
  ([["2026-12-09T17:35:00Z", "2026-12-08"], ["2026-12-09T21:19:00Z", "2026-12-08"], ["2026-12-09T21:20:00Z", "2026-12-09"], ["2026-12-09T22:15:00Z", "2026-12-09"], ["2026-12-10T04:59:00Z", "2026-12-09"], ["2026-12-10T06:30:00Z", "2026-12-09"], ["2026-07-01T20:19:00Z", "2026-06-30"], ["2026-07-01T20:20:00Z", "2026-07-01"]] as const)
    .every(([at, day]) => lastClosedDay(new Date(at)) === day), lastClosedDay(new Date("2026-12-09T17:35:00Z")));
const yFull = { dates, closes: yClose, opens: yClose.map((v) => v * 0.99), highs: yClose.map((v) => v * 1.01), lows: yClose.map((v) => v * 0.98), volumes: yClose.map(() => 1000) };
const alertAt = (scale: number) => ({ dates, closes: yClose.map((v) => v * scale) });
const pick = (yahoo: any, alert: any, close = wbClose, lastIdx = N - 6) => pickBars({ wbDates, close, lastIdx, ohl: wbOhl, yahoo, alert, today });
const newDays = dates.slice(N - 5);

const ya = pick(yFull, alertAt(0.5));
check("Yahoo serves the name: its bars, at the workbook's scale", "bars" in ya && ya.source === "yahoo" && newDays.every((d, j) => Math.abs(ya.bars.get(d)!.c - yClose[N - 5 + j]) < 1e-9) && ya.bars.get(newDays[0])!.h! > ya.bars.get(newDays[0])!.c);
// Yahoo serves the last day without a close (12-08: 18 names): the alert database adds it.
const yGap = { ...yFull, dates: dates.slice(0, N - 1), closes: yClose.slice(0, N - 1), volumes: yClose.slice(0, N - 1).map(() => 1000) };
const gap = pick(yGap, alertAt(0.5));
check("a day Yahoo lacks comes from the alert database, at the workbook's scale", "bars" in gap && gap.source === "yahoo+alert-db" && gap.alertDays === 1 && Math.abs(gap.bars.get(today)!.c - yClose[N - 1]) < 1e-9, "bars" in gap ? [...gap.bars.keys()] : gap);
// …but not a holiday row (no volume), nor once the two sources have parted (a split one of them hasn't restated).
const iLast = dates.length - 1;
check("an alert bar without volume doesn't fill a Yahoo gap", (() => {
  const g = pick({ ...yGap, dates: dates.filter((_, i) => i !== iLast - 1), closes: yClose.filter((_, i) => i !== iLast - 1), volumes: yClose.slice(1).map(() => 1000) }, { ...alertAt(0.5), volumes: dates.map((_, i) => (i === iLast - 1 ? 0 : 500)) });
  return "bars" in g && g.source === "yahoo" && !g.bars.has(dates[iLast - 1]);
})());
check("an alert bar that has parted from Yahoo doesn't either", (() => {
  const a = alertAt(0.5); const g = pick(yGap, { ...a, closes: a.closes.map((v, i) => (i >= N - 3 ? v / 2 : v)) });
  return "bars" in g && g.source === "yahoo" && !g.bars.has(today);
})());
const yDead = pick("No data found, symbol may be delisted", alertAt(2));
check("Yahoo has nothing: the alert database alone", "bars" in yDead && yDead.source === "alert-db" && Math.abs(yDead.bars.get(today)!.c - yClose[N - 1]) < 1e-9);
const wrongAlert = { dates, closes: dates.map((_, i) => 50 + ((i * 37) % 23)) };
const neither = pick("No data found, symbol may be delisted", wrongAlert);
check("neither source anchors: skipped, with both reasons (still auto-excludable)", "error" in neither && /Yahoo: No data found/.test(neither.error) && /alert price database/.test(neither.error) && /delisted/.test(neither.error), neither);
check("no source at all: skipped", "error" in pick(undefined, undefined));
const ended = pick({ ...yFull, dates: dates.slice(0, N - 5), closes: yClose.slice(0, N - 5), volumes: undefined }, undefined);
check("Yahoo anchors but has nothing newer: skipped, saying so", "error" in ended && /Yahoo has no bars after/.test(ended.error), ended);

// A name whose closes stop 3 workbook days early: bars from the day after its last close.
const stopped = wbClose.map((v, i) => (i > N - 9 ? null : v));
const sp = pick(yFull, undefined, stopped, N - 9);
check("bars start after the name's own last close", "bars" in sp && [...sp.bars.keys()][0] === dates[N - 8] && sp.bars.size === 8, "bars" in sp ? [...sp.bars.keys()] : sp);

// The fill inside the workbook range follows the same rules as the new days.
{
  const est = 2.5, n = wbDates.length, last = n - 4;
  const m: Record<string, (number | null)[]> = {
    close: wbClose.map((v, i) => (i > last ? null : v)),
    "P/FFO FY2": wbClose.map((v, i) => (i > last ? null : v! / est)),
    "FFO FY2": wbClose.map((_, i) => (i > last ? null : est)),
    "Enterprise Value": wbClose.map((v, i) => (i > last ? null : v! * 10)),
    "Short Interest%": wbClose.map((_, i) => (i === n - 2 ? 4.4 : i > last ? null : 4.2)), // a value the workbook does have
  };
  const src = pick(yFull, undefined, m.close, last);
  const cells = "bars" in src ? fillStoppedDays(m, wbDates, last, (d) => src.bars.get(d)) : [];
  const gapIdx = [n - 3, n - 2, n - 1];
  check("the stopped days get closes (stored at 10 significant figures)", gapIdx.every((i) => Math.abs(m.close[i]! / yClose[i] - 1) < 1e-9));
  check("…the multiple = close ÷ the held estimate, the estimate carried", gapIdx.every((i) => Math.abs(m["P/FFO FY2"][i]! - yClose[i] / est) < 1e-6 && m["FFO FY2"][i] === est));
  check("…EV left empty, and a value the workbook has is kept", gapIdx.every((i) => m["Enterprise Value"][i] === null) && m["Short Interest%"][n - 2] === 4.4 && m["Short Interest%"][n - 1] === 4.2);
  check("every filled value is recorded as an empty workbook cell", cells.length > 0 && cells.every((c) => c.orig === null && m[c.m][wbDates.indexOf(c.d)] === c.now));
  restoreCells(m, new Map(wbDates.map((d, i) => [d, i])), cells);
  check("the strip puts the gap back", gapIdx.every((i) => m.close[i] === null) && m["Short Interest%"][n - 2] === 4.4);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
