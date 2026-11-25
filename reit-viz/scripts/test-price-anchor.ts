// Price extension: the workbook ÷ Yahoo scale (server/priceExtension.ts anchorK).
// Run from reit-viz/: npx tsx scripts/test-price-anchor.ts
import { anchorK, isPlaceholderRow } from "../server/priceExtension";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};

const N = 40;
const dates = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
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

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
