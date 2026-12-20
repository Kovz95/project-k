// As-of dates of valuations (shared/valuationAsOf.ts, server/valuationAsOf.ts tickerAsOf).
// Run from reit-viz/: npx tsx scripts/test-valuation-asof.ts
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { computeSeriesAudit } from "../server/seriesAudit";
import { asOfCsv, asOfCsvCols, heldFromTime, asOfDetail, asOfFor, asOfText, isHeldEv, olderThanRest, shortDay, summarizeAsOf, valuationTitle, type ValuationAsOf } from "../shared/valuationAsOf";
import { markLacks, tickerAsOf, valuationSeries } from "../server/valuationAsOf";
import { rleEncode } from "../server/realign";

let fails = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)}` : ""}`); };

// ── one name's dates from its stored series: 6 workbook days + 2 added ──
const dates = ["2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"];
const raw = {
  close: rleEncode([1, 2, 3, 4, 5, 6, 7, 8]), "P/FFO FY2": rleEncode([1, 2, 3, 4, 5, 6, 7, 8]), "P/E LTM": rleEncode([1, 2, 3, null, null, null, null, null]),
  "EV/EBITDA FY2": rleEncode([9, 9, 9, 9, 9, 9, null, null]), "FFO FY2": rleEncode([1, 1, 1, 1, 1, 1, 1, 1]), __at: rleEncode([1, 1, 1, 1, 1, 1, 1, 1]),
};
const a = tickerAsOf(raw, dates, 6, { sources: { AAA: "alert-db" } }, "AAA");
check("price from the added days, estimates and EV from the workbook", a.price === "2026-12-01" && a.estimates === "2026-11-27" && a.ev === "2026-11-27" && a.source === "alert-db", a);
check("a multiple that stops inside the workbook is listed, the rest aren't", JSON.stringify(a.older) === JSON.stringify({ "P/E LTM": "2026-11-23" }), a.older);
const f = tickerAsOf(raw, dates, 6, { sources: { AAA: "alert-db" }, filled: { AAA: { from: "2026-11-25", to: "2026-11-27", days: 2 } } }, "AAA");
check("days filled from a price source aren't the workbook's: estimates end before them", f.estimates === "2026-11-24" && f.source === "alert-db", f);
const s = tickerAsOf({ close: rleEncode([1, 2, 3, 4, 5, 6, null, null]), "P/FFO FY2": rleEncode([1, 2, 3, 4, 5, 6, null, null]) }, dates, 6, { skipped: { BBB: "the alert price database: nope" } }, "BBB");
check("a skipped name stays on the workbook's day, with the reason", s.price === "2026-11-27" && s.source === "workbook" && s.skipped === "the alert price database: nope" && !s.older, s);

// ── what a page says ──
const t = (price: string, more = {}) => ({ price, source: "alert-db" as const, estimates: "2026-11-27", ev: "2026-11-27", ...more });
const data: ValuationAsOf = {
  mode: "factset", workbookLastDate: "2026-11-27", extendedThrough: "2026-12-08", appliedAt: "x", globalUniverse: { exportDate: "2026-06-16" },
  tickers: { O: t("2026-12-08"), NNN: t("2026-12-08", { older: { "P/E LTM": "2026-03-02" } }), EPRT: t("2026-12-08", { source: "store" }), UDR: t("2026-11-25", { source: "workbook", skipped: "the alert price database: no listing with bars" }) },
};
const sum = (m?: string[], n?: string[], h?: Set<string>) => summarizeAsOf(data, m, n, h);
check("the chip: price, estimates, how many are older", asOfText(sum(["P/FFO FY2"])!) === "Valuations · price 12-08 · estimates 11-27 (workbook) · 1 name older", asOfText(sum(["P/FFO FY2"])!));
check("…with EV beside price multiples", asOfText(sum(["P/FFO FY2", "EV/EBITDA FY2"], ["O"])!) === "Valuations · price 12-08 · estimates 11-27 (workbook) · EV as of 11-27", asOfText(sum(["P/FFO FY2", "EV/EBITDA FY2"], ["O"])!));
check("…EV alone", asOfText(sum(["Enterprise Value"], ["O"])!) === "Valuations · EV as of 11-27 (workbook)", asOfText(sum(["Enterprise Value"], ["O"])!));
check("…compact", asOfText(sum(["P/FFO FY2"], ["O"])!, true) === "price 12-08 · est. 11-27");
check("nothing for a page without valuations, unknown names, or no data", sum(["close", "FFO FY2", "Short Interest%"]) === null && sum(["P/E LTM"], ["AAPL"]) === null && summarizeAsOf(null) === null);
check("a yield counts as a valuation", !!sum(["Dividend Yield (FY1)"]));
check("hidden names don't count", sum(["P/FFO FY2"], undefined, new Set(["UDR"]))!.older.length === 0);
check("a pair's legs count", sum(["P/FFO FY2"], ["O/UDR"])!.older[0]?.ticker === "UDR");
check("a metric the workbook stopped marks its name", JSON.stringify(sum(["P/E LTM"], ["O", "NNN", "EPRT"])!.older.map((o) => [o.ticker, o.date])) === JSON.stringify([["NNN", "2026-03-02"]]));
check("the tooltip names the older ones and why", /UDR 2026-11-25: the alert price database: no listing with bars/.test(asOfDetail(sum()!)));

// ── one row, one cell ──
check("a row is marked only when it is behind the rest", olderThanRest(data, "O") === null && olderThanRest(data, "UDR")?.date === "2026-11-25" && olderThanRest(data, "O/UDR", ["P/FFO FY2"])?.date === "2026-11-25" && olderThanRest(data, "UDR", ["FFO FY2"]) === null);
check("a cell says both dates", valuationTitle(data, "O", "P/FFO FY2") === "price 12-08 (alert price database) · estimate held from 11-27 (workbook)", valuationTitle(data, "O", "P/FFO FY2"));
check("…a state from before step 8 part 3b says its old source", valuationTitle({ ...data, tickers: { O: { ...data.tickers.O, source: "yahoo" as any } } }, "O", "P/FFO FY2") === "price 12-08 (yahoo) · estimate held from 11-27 (workbook)");
check("an EV cell says it is held", /^as of 11-27 \(workbook\)\. EV isn't moved/.test(valuationTitle(data, "O", "EV/EBITDA FY2") ?? ""), valuationTitle(data, "O", "EV/EBITDA FY2"));
check("a stopped cell gives its own day; a pair both legs; other metrics nothing", /03-02/.test(valuationTitle(data, "NNN", "P/E LTM") ?? "") && valuationTitle(data, "O/EPRT", "P/E (FY1)")!.split("\n").length === 2 && valuationTitle(data, "O", "FFO FY2") === undefined && valuationTitle(data, "AAPL", "P/E LTM") === undefined);
check("EV by name", isHeldEv("EV/EBITDA (FY2)") && isHeldEv("Enterprise Value") && isHeldEv("FCF/EV (LTM)") && !isHeldEv("P/E (FY1)") && !isHeldEv(null));
check("another year shows the year", shortDay("2026-12-31", "2027-01-05") === "2026-12-31" && shortDay("2027-01-04", "2027-01-05") === "01-04");
check("asOfFor: not a valuation, not a workbook name", asOfFor(data, "O", "close") === null && asOfFor(data, "AAPL", "P/E LTM") === null);

// ── a page on a past day, and CSV rows ──
const past = (d: string) => asOfText(summarizeAsOf(data, ["P/FFO FY2", "EV/EBITDA FY2"], ["O"], undefined, d)!);
check("a past day caps every date", past("2026-12-02") === "Valuations · price 12-02 · estimates 11-27 (workbook) · EV as of 11-27" && past("2026-10-15") === "Valuations · price 10-15 · estimates 10-15 (workbook) · EV as of 10-15", [past("2026-12-02"), past("2026-10-15")]);
check("…and a name stopped later than it isn't older", summarizeAsOf(data, ["P/FFO FY2"], ["O", "UDR"], undefined, "2026-11-20")!.older.length === 0);
check("CSV: price and estimate days, the older leg of a pair, blank outside the workbook", asOfCsv(data, "O").join() === "2026-12-08,2026-11-27" && asOfCsv(data, "O/UDR").join() === "2026-11-25,2026-11-27" && asOfCsv(data, "AAPL").join() === "," && asOfCsv(data, "O", "2026-10-15").join() === "2026-10-15,2026-10-15");

check("chart marker: the workbook day on a multiple that runs past it, the bar holding it on a weekly axis",
  heldFromTime(data, "O", "P/FFO FY2", ["2026-11-25", "2026-11-27", "2026-12-08"]) === "2026-11-27"
  && heldFromTime(data, "O", "P/FFO FY2", ["2026-11-20", "2026-11-28", "2026-12-05"]) === "2026-11-28"
  && heldFromTime(data, "O", "P/FFO FY2", ["2026-11-25", "2026-11-27"]) === null
  && heldFromTime(data, "O", "EV/EBITDA FY2", ["2026-11-25", "2026-12-08"]) === null
  && heldFromTime(data, "AAPL", "P/FFO FY2", ["2026-11-25", "2026-12-08"]) === null);
const none = asOfCsvCols(data, ["Volatility (1Y)", null]), some = asOfCsvCols(data, ["Price", "P/FFO FY2"], "2026-12-02");
check("CSV columns only when a valuation is in the table", none.headers.length === 0 && none.row("O").length === 0 && some.headers.join() === "price_as_of,estimate_as_of" && some.row("O").join() === "2026-12-02,2026-11-27" && asOfCsvCols(data).headers.length === 2);

// ── a multiple the workbook stopped for every name that has it (P/TBV on prod: 51 of 72 names, 2009) ──
const TBV = "P / Tangible book value (P/TBV)";
const dead: ValuationAsOf = { ...data, tickers: { O: t("2026-12-08", { older: { [TBV]: "2009-12-31" } }), NNN: t("2026-12-08", { older: { [TBV]: "2009-12-30" } }), EPRT: t("2026-12-08") } };
markLacks(dead.tickers, new Map([["O", valuationSeries({ [TBV]: rleEncode([1, null]), "P/FFO FY2": rleEncode([1, 2]), close: rleEncode([1, 2]), __at: rleEncode([1, 1]) })], ["NNN", [TBV, "P/FFO FY2"]], ["EPRT", valuationSeries({ [TBV]: rleEncode([null, null]), "P/FFO FY2": rleEncode([1, 2]) })]]));
check("a name without the series lacks it; one with it doesn't", JSON.stringify([dead.tickers.O.lacks, dead.tickers.NNN.lacks, dead.tickers.EPRT.lacks]) === JSON.stringify([undefined, undefined, [TBV]]), dead.tickers);
const gone = summarizeAsOf(dead, [TBV])!;
check("stopped everywhere: the chip gives its last value, not today's price", asOfText(gone) === "Valuations · last value 2009-12-31" && asOfText(gone, true) === "last value 2009-12-31" && asOfDetail(gone).startsWith("The workbook has no value of this multiple after 2009-12-31."), [asOfText(gone), gone]);
check("…not when a multiple that still runs is beside it, or some names still have it", asOfText(summarizeAsOf(dead, [TBV, "P/FFO FY2"])!) === "Valuations · price 12-08 · estimates 11-27 (workbook) · 2 names older" && sum(["P/E LTM"], ["O", "NNN"])!.lastValue === undefined, asOfText(summarizeAsOf(dead, [TBV, "P/FFO FY2"])!));
check("…no chip, tooltip or chart marker where there is no value", summarizeAsOf(dead, [TBV], ["EPRT"]) === null && valuationTitle(dead, "EPRT", TBV) === undefined && heldFromTime(dead, "O", TBV, ["2009-12-30", "2026-11-27", "2026-12-08"]) === null);
check("…and its CSV gives each name's own last day", asOfCsvCols(dead, ["close", TBV]).row("NNN").join() === "2009-12-30,2009-12-30" && asOfCsvCols(dead, ["P/FFO FY2"]).row("NNN").join() === "2026-12-08,2026-11-27");

// ── Series Health: EV held at the workbook's last day isn't stale; EV that stopped before it is ──
async function audit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "asof-audit-")), n = 200, N = 280; // 80 added days
  fs.mkdirSync(path.join(dir, "tickers"));
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
  const run = (end: number) => [...Array(end).fill(1.5), ...(end < N ? [`~${N - end}`] : [])];
  fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(Array.from({ length: N }, (_, i) => day(i))));
  fs.writeFileSync(path.join(dir, "tickers.json"), JSON.stringify([{ ticker: "ZZA" }, { ticker: "ZZB" }]));
  fs.writeFileSync(path.join(dir, "tickers", "ZZA.json"), JSON.stringify({ close: run(N), "EV/EBITDA FY2": run(n), "P/FFO FY2": run(N) }));
  fs.writeFileSync(path.join(dir, "tickers", "ZZB.json"), JSON.stringify({ close: run(N), "EV/EBITDA FY2": run(n - 90), "P/FFO FY2": run(n) }));
  const ext = path.join(dir, "price-extension.json");
  fs.writeFileSync(ext, JSON.stringify({ state: "extended", workbookLen: n, totalLen: N, workbookLastDate: day(n - 1) }));
  const a = await computeSeriesAudit(dir);
  const who = (m: string) => (a.staleSeries[m] ?? []).map((x) => x.ticker).join();
  check("Series Health: EV held at the workbook's day isn't stale, EV that stopped before it is", a.heldEv?.asOf === day(n - 1) && a.heldEv.metrics.join() === "EV/EBITDA FY2" && who("EV/EBITDA FY2") === "ZZB" && who("P/FFO FY2") === "ZZB", [a.heldEv, a.staleSeries]);
  fs.writeFileSync(ext, JSON.stringify({ state: "clean" }));
  const c = await computeSeriesAudit(dir);
  check("…and with no added days nothing is called held", c.heldEv === null && (c.staleSeries["EV/EBITDA FY2"] ?? []).length === 2, c.heldEv);
  fs.rmSync(dir, { recursive: true, force: true });
}
await audit();

// ── the Global Universe build's export date ──
const { exportDateOf } = createRequire(import.meta.url)("./universe-export-date.cjs");
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
check("export date: the argument, else the day the workbook was saved, else an error",
  exportDateOf(["node", "x", "--export-date=2026-06-15"], {}) === "2026-06-15"
  && exportDateOf([], { Props: { ModifiedDate: new Date("2026-06-16T05:33:52Z") } }) === "2026-06-16"
  && throws(() => exportDateOf(["--export-date=6/15"], {})) && throws(() => exportDateOf([], {})));

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
