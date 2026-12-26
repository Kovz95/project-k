// FINRA short interest projection engine (docs/finra-short-interest-plan.md F4.2).
// Run: npx tsx scripts/test-finra-si.ts
import {
  addBusinessDays, buildFinraSeries, finraSymbol, HOLD_MAX_BARS, PUBLICATION_LAG_BUSINESS_DAYS,
  FINRA_SI_PCT, FINRA_DTC, FINRA_SHARES, type FinraReport,
} from "../server/finraShortInterest";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };

// Weekday axis 2026-01-02 … 2026-09-30
const dates: string[] = [];
for (let d = new Date("2026-01-02T00:00:00Z"); d <= new Date("2026-09-30T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() % 6 !== 0) dates.push(d.toISOString().slice(0, 10));
}
const idx = (iso: string) => dates.indexOf(iso);
const close = dates.map(() => 10);
const caps: [string, number][] = dates.map((d) => [d, 1000]); // 100 shares outstanding

check("symbol BRK/B → BRKB", finraSymbol("BRK/B") === "BRKB" && finraSymbol("o") === "O");
check("lag is 9 business days", PUBLICATION_LAG_BUSINESS_DAYS === 9);
check("2026-01-30 + 9bd = 2026-02-12", addBusinessDays("2026-01-30", 9) === "2026-02-12", addBusinessDays("2026-01-30", 9));
check("2026-01-15 + 9bd = 2026-01-28", addBusinessDays("2026-01-15", 9) === "2026-01-28");

const reports: FinraReport[] = [
  ["2026-01-30", 7, 2, 3.5], // listed out of order on purpose
  ["2026-01-15", 5, 1, 5.0],
  ["2026-02-13", 6, 1, 6.0],
];
const s = buildFinraSeries(reports, dates, close, caps);
const sh = s[FINRA_SHARES], pct = s[FINRA_SI_PCT], dtc = s[FINRA_DTC];
check("series present", !!sh && !!pct && !!dtc && !!s["SI Δ Last Report (FINRA)"], Object.keys(s).join(", "));
check("nothing before first publication (no look-ahead)", sh[idx("2026-01-27")] === null && sh[idx("2026-01-15")] === null);
check("first report on its publication day", sh[idx("2026-01-28")] === 5 && pct[idx("2026-01-28")] === 5);
check("held until the next publication", sh[idx("2026-02-11")] === 5);
check("second report from 2026-02-12", sh[idx("2026-02-12")] === 7 && pct[idx("2026-02-12")] === 7 && dtc[idx("2026-02-12")] === 3.5);
check("Δ last report = +2pp", s["SI Δ Last Report (FINRA)"][idx("2026-02-12")] === 2);
check("Δ last report blank for the first report", s["SI Δ Last Report (FINRA)"][idx("2026-01-28")] === null);
check("Δ 1M (2 reports) on 3rd = +1pp", s["SI Δ 1M (FINRA)"][idx(addBusinessDays("2026-02-13", 9))] === 1);
const lastStart = idx(addBusinessDays("2026-02-13", 9));
check("last report held HOLD_MAX_BARS bars", sh[lastStart + HOLD_MAX_BARS - 1] === 6 && sh[lastStart + HOLD_MAX_BARS] === null);
check("Δ 3M absent (only 3 reports)", !s["SI Δ 3M (FINRA)"]);

// Same publication day: the later settlement wins.
const dup = buildFinraSeries([["2026-03-13", 1, null, 1], ["2026-03-14", 2, null, 2]], dates, close, caps);
const d1 = idx(addBusinessDays("2026-03-13", 9)), d2 = idx(addBusinessDays("2026-03-14", 9));
check("collision setup", d1 === d2, `${d1} ${d2}`);
check("later settlement wins a shared day", dup[FINRA_SHARES][d1] === 2);

// Before the axis / not yet published.
const edge = buildFinraSeries([["2025-06-13", 9, null, 1], ["2026-09-29", 4, null, 1]], dates, close, caps);
check("pre-axis and unpublished reports dropped", !edge[FINRA_SHARES], Object.keys(edge).join(","));

// No caps → shares + DTC only.
const noCap = buildFinraSeries(reports, dates, close, null);
check("no caps → no % series", !noCap[FINRA_SI_PCT] && !noCap["SI Δ Last Report (FINRA)"] && !!noCap[FINRA_SHARES] && !!noCap[FINRA_DTC]);

// Cap row too old for the settlement date → % blank for that report.
const oldCaps: [string, number][] = [["2025-12-01", 1000]];
const gap = buildFinraSeries([["2026-01-15", 5, null, 1]], dates, close, oldCaps);
check("cap > 10 days old → % blank", !gap[FINRA_SI_PCT] && !!gap[FINRA_SHARES]);

// Settlement on a non-axis day uses the close on the day before.
const close2 = dates.map((d) => (d < "2026-01-15" ? 20 : 10));
const sat = buildFinraSeries([["2026-01-17", 5, null, 1]], dates, close2, caps); // Saturday: close of Fri 01-16 = 10
check("weekend settlement uses prior close", sat[FINRA_SI_PCT]?.[idx(addBusinessDays("2026-01-17", 9))] === 5);

// Implausible % (≥100) dropped.
const huge = buildFinraSeries([["2026-01-15", 500, null, 1]], dates, close, caps);
check("% ≥ 100 dropped", !huge[FINRA_SI_PCT] && huge[FINRA_SHARES]?.[idx("2026-01-28")] === 500);

console.log(fails ? `\n${fails} FAILED` : "\nALL OK");
process.exit(fails ? 1 : 0);
