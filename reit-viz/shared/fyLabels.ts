// Fiscal-year labels between uploads (docs/live-valuation-plan.md §4.3, P5).
//
// FY1 is the year in progress and FY2 the one after; the vendor moves both on a year at a
// company's Q4 report. When that report comes after the last workbook, the price update
// does it with the workbook's own estimates (server/fyRollDay.ts finds the day):
//   - FY1 takes over the series that was called FY2: the same estimate, under its new label;
//   - FY2 keeps the year it had. The workbook has no FY3, and an FY2 left empty would blank
//     the multiple most pages open on. FY1 and FY2 are the same year until the next upload;
//   - FY0 and LTM are reported numbers: they stay the workbook's (the vendor moves FY0 at
//     the year's end, not at the report).

/** Rows whose FY1 takes over the old FY2 at the report in the vendor's own history (checked on
 *  prod, 2017–2026). Dividends per share, NAV, net interest income, returns and tangible book
 *  don't, so they stay as they are. */
const ROLLS = /^(FFO|AFFO|EPS|EPRA Earnings per share|Sales|EBITDA|Operating Income|Book value|Free cash flow|P\/(E|FFO|AFFO|S|B|FCF)|P \/ EPRA Earnings|(FFO|AFFO|FCF) Yield|FCF\/P|(Sales|Operating Income|Book) growth)$/;
const GROWTH = /^FY1 ((FFO|AFFO|EPS|EBITDA) Growth)$/;
const LABEL = /^(.+?) (?:FY([12])|\((?:consensus )?FY([12])\))$/;

/** Which fiscal-year label a rolling series carries: 1, 2, or null. */
export function fyLabelOf(name: string): 1 | 2 | null {
  const s = name.trim(), g = /^FY([12]) (FFO|AFFO|EPS|EBITDA) Growth$/.exec(s);
  if (g) return +g[1] as 1 | 2;
  const m = LABEL.exec(s);
  return m && ROLLS.test(m[1]) ? (+(m[2] ?? m[3]) as 1 | 2) : null;
}

/** The series an FY1 row takes over at the roll, among those the name has: "P/FFO (FY1)" →
 *  "P/FFO FY2", "FY1 FFO Growth" → "FY2 FFO Growth". Null = it keeps its own. */
export function nextYearSeries(name: string, has: (n: string) => boolean): string | null {
  const s = name.trim(), g = GROWTH.exec(s);
  if (g) return has(`FY2 ${g[1]}`) ? `FY2 ${g[1]}` : null;
  if (fyLabelOf(s) !== 1) return null;
  const base = LABEL.exec(s)![1];
  return [`${base} FY2`, `${base} (FY2)`, `${base} (consensus FY2)`].find(has) ?? null;
}
