// The price extension's rules for new days (docs/live-valuation-plan.md P1):
// shared/valuationRules.ts says what kind each series is, server/priceTail.ts
// gives its value on a day the workbook doesn't have.
// Run from reit-viz/: npx tsx scripts/test-valuation-rules.ts
// VALUATION_REPLAY=<file.json> also replays real workbook data from that file:
//   { "dates": [...], "tickers": { "T": { "close": [...], "P/E (FY1)": [...], "EPS FY1": [...], ... } } }
// (dense arrays on the workbook axis; the prod check writes one from the API).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { classifyPriceSeries, looksPriceBasedButUnclassified, priceEarningsEstimate, rescaleWithClose } from "../shared/valuationRules";
import { fillStoppedMultiples, MAX_METRIC_LAG, makePriceStat, roundTail, tailFor, type TailInput } from "../server/priceTail";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};
const near = (a: number | null | undefined, b: number, tol = 1e-9) => a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const here = path.dirname(fileURLToPath(import.meta.url));

// ── 1. Every known name keeps its kind ──
const pinned: Record<string, string> = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "valuation-metric-names.json"), "utf8")).kinds;
const moved = Object.entries(pinned).filter(([m, k]) => classifyPriceSeries(m) !== k).map(([m, k]) => `${m}: ${k} → ${classifyPriceSeries(m)}`);
check(`all ${Object.keys(pinned).length} known names keep their kind`, moved.length === 0, moved.slice(0, 10));
const flagged = Object.keys(pinned).filter(looksPriceBasedButUnclassified);
check("no known name trips the unclassified guard", flagged.length === 0, flagged);
const kindsOf = (k: string) => Object.entries(pinned).filter(([, v]) => v === k).map(([m]) => m);
check("every stored P/E, P/FFO, P/AFFO is an earnings multiple",
  ["P/E (FY0)", "P/E (FY1)", "P/E FY2", "P/E LTM", "P/FFO (FY0)", "P/FFO (FY1)", "P/FFO FY2", "P/FFO LTM", "P/AFFO (FY0)", "P/AFFO (FY1)", "P/AFFO FY2", "P/AFFO LTM", "P / EPRA Earnings (FY1)", "P / EPRA Earnings (FY2)"]
    .every((m) => pinned[m] === "price-earnings"));
check("PEG moves with price (D4)", pinned["PEG ratio"] === "price-earnings");
check("EV and EV multiples are held", ["Enterprise Value", "EV/EBITDA FY2", "EV/EBITDA LTM", "EV/S (LTM)", "EV/FCF (LTM)", "FCF/EV (FY2)", "FCF/EV (LTM)"].every((m) => pinned[m] === "held-ev"));
check("estimates are carried", ["EPS FY1", "FFO FY2", "AFFO LTM", "FY2 EPS Growth", "Book value (consensus FY2)", "Dividend"].every((m) => pinned[m] === "carry"));
check("24 known names are earnings multiples (14 stored, 10 derived on read)", kindsOf("price-earnings").length === 24, kindsOf("price-earnings").length);

// Spellings no workbook uses yet, so a new parser label is handled.
const spelled: [string, string][] = [
  ["Price to Earnings FY1", "price-earnings"], ["Price/FFO FY2", "price-earnings"], ["Price-to-AFFO (FY1)", "price-earnings"],
  ["P / E (FY1)", "price-earnings"], ["P/EPS (FY1)", "price-earnings"], ["P / Reported FFO (TTM)", "price-earnings"],
  ["Price to Book", "price-other"], ["P/EBITDA (FY1)", "price-other"], ["P / EPRA NTA (prem/disc to NAV)", "price-other"],
  ["EV / Sales (FY1)", "held-ev"], ["EBITDA/EV (FY1)", "held-ev"], ["Enterprise Value ($m)", "held-ev"],
  ["Dividend Yield (FY1)", "yield"], ["Earnings Yield FY2", "yield"], ["FCF/P (FY1)", "yield"],
  ["Net Debt / EBITDA", "carry"], ["Dividend / AFFO payout", "carry"], ["Book value (consensus FY1)", "carry"],
  ["3M Avg Daily Volume (shares)", "volume"], ["HV 30D", "volume"], ["6M Price Chg%", "price-stat"], ["close", "ohlc"],
];
const wrong = spelled.filter(([m, k]) => classifyPriceSeries(m) !== k).map(([m, k]) => `${m}: want ${k}, got ${classifyPriceSeries(m)}`);
check("other spellings get the right kind", wrong.length === 0, wrong);
check("the guard catches what no rule covers", ["PE ratio (FY1)", "E/P (FY1)", "Adjusted EV multiple", "Shareholder yield"].every(looksPriceBasedButUnclassified));

// The overlay's rescale and the client's estimate lookup read the same list.
check("an overlaid row rescales multiples, PEG and yields, and leaves EV",
  rescaleWithClose("P/FFO (FY1)", 20, 1.1) === 22 && near(rescaleWithClose("PEG ratio", 2, 1.1), 2.2) && near(rescaleWithClose("Dividend Yield", 0.044, 1.1), 0.04) && rescaleWithClose("EV/EBITDA FY2", 15, 1.1) === undefined && rescaleWithClose("EPS FY1", 3, 1.1) === undefined);
check("the client fill finds each multiple's estimate", priceEarningsEstimate("P/FFO FY2")?.estimateMetric === "FFO FY2" && priceEarningsEstimate("P/E (FY1)")?.estimateMetric === "EPS FY1" && priceEarningsEstimate("P/AFFO LTM")?.estimateMetric === "AFFO LTM" && priceEarningsEstimate("P/S LTM") === null);

// ── 2. The new-day values ──
const N = 60, EXT = 5;
const dates = Array.from({ length: N + EXT }, (_, i) => new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10));
const closeAll = dates.map((_, i) => 100 + 4 * Math.sin(i / 3) + i * 0.2);
const closeWb = closeAll.slice(0, N), closeExt = closeAll.slice(N);
const priceStat = makePriceStat(dates, closeAll, closeAll.map((c) => c * 1.01), closeAll.map((c) => c * 0.99));
const input: TailInput = { n: N, ext: EXT, closeWb, closeExt, bars: { open: closeExt.map((c) => c * 0.995), high: closeExt.map((c) => c * 1.01), low: closeExt.map((c) => c * 0.99) }, lastIdx: N - 1, priceStat };
const est = 4.25;
const series = (f: (c: number, i: number) => number | null) => closeWb.map((c, i) => f(c, i));

const pe = tailFor("P/FFO (FY1)", series((c) => c / est), input);
check("P/FFO on a new day = today's close ÷ the held estimate", pe.every((v, k) => near(v, closeExt[k] / est)), pe);
const peg = tailFor("PEG ratio", series((c) => c / est / 6.5), input);
check("PEG on a new day = today's P/E ÷ the held growth", peg.every((v, k) => near(v, closeExt[k] / est / 6.5)));
const dy = tailFor("Dividend Yield", series((c) => 3.1 / c), input);
check("a yield moves inversely", dy.every((v, k) => near(v, 3.1 / closeExt[k])));
check("EV and its multiples stay empty", tailFor("Enterprise Value", series((c) => c * 50 + 900), input).every((v) => v === null) && tailFor("EV/EBITDA FY2", series(() => 17), input).every((v) => v === null));
check("volumes stay empty", tailFor("3M Avg Daily Volume (shares)", series(() => 1e6), input).every((v) => v === null) && tailFor("Volume (shares)", series(() => 1e6), input).every((v) => v === null));
{
  // A name rebuilt on the store's bars: its daily volume on the new days is the store's; what's built from it stays empty.
  const vol = Array.from({ length: input.ext }, (_, k) => (k === 1 ? null : 1000 + k));
  const withVol = { ...input, volume: vol };
  check("a rebuilt name's daily volume on the new days is the store's", JSON.stringify(tailFor("Volume (shares)", series(() => 1e6), withVol)) === JSON.stringify(vol));
  check("…and its average volume and HV stay empty", tailFor("3M Avg Daily Volume (shares)", series(() => 1e6), withVol).every((v) => v === null) && tailFor("HV 30D", series(() => 20), withVol).every((v) => v === null));
}
check("an estimate is carried exactly", tailFor("EPS FY2", series(() => -0.0518513), input).every((v) => v === -0.0518513));
check("a sparse series isn't carried", tailFor("Dividend", series((_, i) => (i % 5 === 0 ? 1.2 : null)), input).every((v) => v === null));
check("the price itself comes from the bars", tailFor("close", closeWb, input).every((v, k) => near(v, closeExt[k])) && tailFor("high", closeWb, input).every((v, k) => near(v, closeExt[k] * 1.01)));
const chg = tailFor("1M Price Chg%", series(() => 0), input);
check("price changes are rebuilt from the bars", chg.every((v, k) => near(v, priceStat("1M Price Chg%", N + k)!)) && chg.every((v) => v != null));

// A multiple the workbook stopped (HR's P/E LTM once LTM EPS turned negative): no estimate to hold.
const stopped = series((c, i) => (i < N - 1 - MAX_METRIC_LAG - 1 ? c / est : null));
check("a multiple that stopped inside the workbook stays stopped", tailFor("P/E LTM", stopped, input).every((v) => v === null));
const recent = series((c, i) => (i < N - 3 ? c / est : null));
check("…but one a few days behind is extended from its last value", tailFor("P/E LTM", recent, input).every((v, k) => near(v, (closeWb[N - 4] / est) * (closeExt[k] / closeWb[N - 4]))));
check("a missing close on a new day leaves that day empty", tailFor("P/E FY2", series((c) => c / est), { ...input, closeExt: [closeExt[0], null, ...closeExt.slice(2)] })[1] === null);

// Stored precision: 10 significant figures (P0: 6 decimals lost up to 5e-4 on small yields).
check("10 significant figures", roundTail(0.0123456789123) === 0.01234567891 && roundTail(23.45678901234) === 23.45678901 && roundTail(NaN) === null && roundTail(null) === null);
const small = tailFor("FCF/P (LTM)", series((c) => 0.0007 * (100 / c)), input);
check("a small yield keeps its precision", small.every((v, k) => near(v, 0.07 / closeExt[k], 1e-9)), small);

// ── 3. Replay: end the workbook 20 days early and predict what it stored ──
// On days the estimate didn't change, the prediction must equal the stored
// multiple: that is what "today's close ÷ the held estimate" means.
/** The workbook figures a stored multiple is computed from: its estimate, or for
 *  PEG (FactSet: P/E FY2 ÷ (FY2 EPS growth × 100), P0) the FY2 estimate and growth. */
function replayInputs(m: string): string[] | null {
  const pe = priceEarningsEstimate(m);
  if (pe) return [pe.estimateMetric];
  if (m === "PEG ratio") return ["EPS FY2", "FY2 EPS Growth"];
  return null;
}

function replay(name: string, d: string[], cols: Record<string, (number | null)[]>, tol: number): { compared: number; off: string[] } {
  const n = d.length, cut = n - 20;
  const close = cols.close;
  let lastIdx = cut - 1;
  while (lastIdx >= 0 && close[lastIdx] == null) lastIdx--;
  const off: string[] = [];
  let compared = 0;
  if (lastIdx < 0) return { compared, off };
  const inp: TailInput = {
    n: cut, ext: n - cut, closeWb: close.slice(0, cut), closeExt: close.slice(cut),
    bars: { open: (cols.open ?? close).slice(cut), high: (cols.high ?? close).slice(cut), low: (cols.low ?? close).slice(cut) },
    lastIdx, priceStat: makePriceStat(d, close, cols.high ?? close, cols.low ?? close),
  };
  for (const [m, a] of Object.entries(cols)) {
    const kind = classifyPriceSeries(m);
    if (kind !== "price-earnings") continue;
    const tail = tailFor(m, a.slice(0, cut), inp);
    // The workbook figures behind it; a day any of them changed is skipped (a new upload would show it).
    const deps = replayInputs(m);
    if (!deps || deps.some((x) => !cols[x])) continue;
    const held = deps.map((x) => { const e = cols[x]; for (let i = cut - 1; i >= 0; i--) if (e[i] != null) return e[i]; return null; });
    for (let k = 0; k < tail.length; k++) {
      const stored = a[cut + k], got = tail[k];
      if (stored == null || got == null) continue;
      if (deps.some((x, j) => { const v = cols[x][cut + k]; return v == null || held[j] == null || Math.abs(v / held[j]! - 1) > 1e-9; })) continue;
      compared++;
      if (Math.abs(got / stored - 1) > tol) off.push(`${name} ${m} ${d[cut + k]}: predicted ${got}, stored ${stored}`);
    }
  }
  return { compared, off };
}

{
  // Synthetic vendor data: multiples = close ÷ estimate, estimates revised twice.
  const n = 80;
  const d = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10));
  const c = d.map((_, i) => 50 + 3 * Math.cos(i / 4) + i * 0.05);
  const eps = d.map((_, i) => (i < 66 ? 2.1 : i < 72 ? 2.15 : 2.12));
  const r = replay("SYN", d, { close: c, "EPS FY1": eps, "P/E (FY1)": c.map((x, i) => x / eps[i]) }, 1e-9);
  check("replay: predicted = stored on every day the estimate held", r.off.length === 0 && r.compared === 6, r);
}

const replayFile = process.env.VALUATION_REPLAY;
if (replayFile) {
  const data: { dates: string[]; tickers: Record<string, Record<string, (number | null)[]>> } = JSON.parse(fs.readFileSync(replayFile, "utf8"));
  let compared = 0;
  const off: string[] = [];
  for (const [t, cols] of Object.entries(data.tickers)) {
    if (!cols.close) continue;
    const r = replay(t, data.dates, cols, 1e-4);
    compared += r.compared;
    off.push(...r.off);
  }
  check(`replay of real data (${Object.keys(data.tickers).length} names, ${compared} values compared): predicted = stored within 1e-4`, compared > 0 && off.length === 0, off.slice(0, 15));
}

// ── a multiple the vendor stopped while the closes went on (fillStoppedMultiples, P4) ──
{
  const days = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10));
  const close = days.map((_, i) => 100 + i), est = days.map((_, i) => (i < 90 ? 5 : 5.5));
  const stop = (k: number) => close.map((c, i) => (i < k ? c / est[i] : null));
  const run = (m: Record<string, (number | null)[]>) => { const d = JSON.parse(JSON.stringify({ close, "FFO FY2": est, ...m })); return { cells: fillStoppedMultiples(d, days, 99), d }; };
  const a = run({ "P/FFO FY2": stop(95) });
  check("filled with close ÷ that day's estimate, and recorded", a.cells.length === 5 && a.cells.every((c) => c.m === "P/FFO FY2" && c.orig === null) && Math.abs(a.d["P/FFO FY2"][99] - 199 / 5.5) < 1e-8);
  check("stopped more than 3 months ago: left alone", run({ "P/FFO FY2": stop(30) }).cells.length === 0);
  check("earnings turned negative: left alone", run({ "P/FFO FY2": stop(95), "FFO FY2": est.map((v, i) => (i < 95 ? v : -1)) }).cells.length === 0);
  check("a multiple that isn't close ÷ estimate: left alone", run({ "P/FFO FY2": stop(95).map((v) => v && v * 1.02) }).cells.length === 0);
  check("an estimate that stopped too is carried 5 days, no further", run({ "P/FFO FY2": stop(80), "FFO FY2": est.map((v, i) => (i < 80 ? v : null)) }).cells.length === 5);
  check("no estimate series, EV multiples: left alone", run({ "P/E FY1": stop(95), "EV/EBITDA FY2": stop(95) }).cells.length === 0);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
