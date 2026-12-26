#!/usr/bin/env node
// Generate the static global-universe.json the client serves at /data/global-universe.json
// (globalUniverse.ts tries this static file first, then falls back to /api/global-universe).
//

const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");
const { exportDateOf } = require("./universe-export-date.cjs");

// Source: the Bloomberg global-universe workbook (default scripts/GLOBAL-UNIVERSE-BBG.xlsx,
// or pass a path). Its "Company Overview (BBG)" sheet holds BDP formulas per name:
// price / market cap / sales / ADV / $ volume / P/E FY2 and BICS L1–L4 come from
// there. Exchange + nation come from the static FactSet "Company Overview" sheet in
// the same workbook (listing facts that don't go stale; Bloomberg's exchange codes —
// "New York", "NASDAQ GS", "EN Paris" — don't match the names the app looks up).
// Bloomberg #N/A → null (never a stale FactSet number). Refuses to write when most
// rows have no Bloomberg values (workbook saved before the refresh finished) unless
// --allow-partial.
//
// Usage: node scripts/build-global-universe.cjs [workbook.xlsx] [--allow-partial] [--export-date=YYYY-MM-DD]
// exportDate (the day its prices are from, shown on Universe › Global) defaults to the
// day the workbook was last saved, as the workbook itself records it.

const args = process.argv.slice(2);
const ALLOW_PARTIAL = args.includes("--allow-partial");
const SRC = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(__dirname, "GLOBAL-UNIVERSE-BBG.xlsx"));
const OUT = path.join(__dirname, "..", "client", "public", "data", "global-universe.json");
const BBG_SHEET = "Company Overview (BBG)";
const FDS_SHEET = "Company Overview";
const MIN_COVERAGE = 0.95;

// Column letters on the BBG sheet (header row 5, data from row 7).
const BBG = { ticker: "A", name: "B", fdsTicker: "C", price: "G", marketCapMM: "H", salesMM: "I",
  adv: "K", dollarVolMM: "L", peFy2: "T", bics1: "V", bics2: "W", bics3: "X", bics4: "Y" };
// FactSet sheet: listing info by FDS ticker (col C).
const FDS = { fdsTicker: "C", exchange: "E", nation: "F" };

// Names that belong in the served universe but aren't in the export (e.g. small/newer
// listings a workbook references). Appended after the xlsx rows so a re-export never
// drops them. Financials left null — only the metadata needed for nation/exchange/
// classification, not fabricated price/liquidity figures. Classification is BICS,
// matching the rest of the file (BICS L1 → economy+sector, L2 → subsector+industryGroup,
// L3 → industry, L4 → subindustry, as the Bloomberg workbook parser maps it).
const MANUAL_ADDITIONS = [
  {
    ticker: "LABS-GB",
    name: "Life Science REIT plc",
    fdsTicker: "LABS-GB",
    exchange: "LONDON",
    nation: "UNITED KINGDOM",
    price: null,
    marketCapMM: null,
    salesMM: null,
    adv: null,
    dollarVolMM: null,
    economy: "Real Estate",
    sector: "Real Estate",
    subsector: "Real Estate",
    industryGroup: "Real Estate",
    industry: "REIT",
    subindustry: "Health Care REIT", // as Bloomberg files ARE (lab REIT)
    peFy2: null,
  },
];

const isNA = (v) => v == null || v === "" || (typeof v === "string" && v.trim().startsWith("#"));
function toNum(v) {
  if (isNA(v)) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const n = parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}
const toStr = (v) => (isNA(v) ? "" : String(v).trim());

function sheetRows(wb, name) {
  const ws = wb.Sheets[name];
  if (!ws) throw new Error(`sheet "${name}" not found in ${SRC}`);
  // header: "A" → objects keyed by column letter; rows from row 7 (index 6).
  return XLSX.utils.sheet_to_json(ws, { header: "A", defval: null, raw: true, range: 6 });
}

const wb = XLSX.readFile(SRC, { cellFormula: false });
const listing = new Map();
for (const r of sheetRows(wb, FDS_SHEET)) {
  const k = toStr(r[FDS.fdsTicker]).toUpperCase();
  if (k) listing.set(k, { exchange: toStr(r[FDS.exchange]), nation: toStr(r[FDS.nation]) });
}

const records = [];
let withBbg = 0;
for (const r of sheetRows(wb, BBG_SHEET)) {
  const ticker = toStr(r[BBG.ticker]);
  if (!ticker || ticker === "Symbol") continue;
  const fdsTicker = toStr(r[BBG.fdsTicker]);
  const geo = listing.get(fdsTicker.toUpperCase()) || { exchange: "", nation: "" };
  const l1 = toStr(r[BBG.bics1]), l2 = toStr(r[BBG.bics2]), l3 = toStr(r[BBG.bics3]), l4 = toStr(r[BBG.bics4]);
  if (l1) withBbg++;
  records.push({
    ticker,
    name: toStr(r[BBG.name]),
    fdsTicker,
    exchange: geo.exchange,
    nation: geo.nation,
    price: toNum(r[BBG.price]),
    marketCapMM: toNum(r[BBG.marketCapMM]),
    salesMM: toNum(r[BBG.salesMM]),
    adv: toNum(r[BBG.adv]),
    dollarVolMM: toNum(r[BBG.dollarVolMM]),
    economy: l1,
    sector: l1,
    subsector: l2,
    industryGroup: l2,
    industry: l3,
    subindustry: l4,
    peFy2: toNum(r[BBG.peFy2]),
  });
}

const coverage = records.length ? withBbg / records.length : 0;
console.log(`${records.length} names; Bloomberg BICS filled for ${withBbg} (${(coverage * 100).toFixed(1)}%)`);
if (coverage < MIN_COVERAGE && !ALLOW_PARTIAL) {
  console.error(
    `Refusing to write: only ${(coverage * 100).toFixed(1)}% of rows have Bloomberg values ` +
      `(need ${MIN_COVERAGE * 100}%). Refresh the workbook in Excel (Bloomberg → Refresh Workbook), ` +
      `wait until no cell shows "Requesting Data...", save, and re-run. --allow-partial overrides.`,
  );
  process.exit(1);
}

// Append manual additions, skipping any FactSet already provides (match on
// fdsTicker, else ticker) so a future export of the name wins over the stub.
const present = new Set(
  records.flatMap((r) => [r.fdsTicker, r.ticker].filter(Boolean).map((s) => String(s).toUpperCase())),
);
let added = 0;
for (const rec of MANUAL_ADDITIONS) {
  const key = String(rec.fdsTicker || rec.ticker).toUpperCase();
  if (present.has(key)) continue;
  records.push(rec);
  present.add(key);
  added++;
}

const out = {
  schemaVersion: 1,
  builtAt: new Date().toISOString(),
  exportDate: exportDateOf(process.argv, wb),
  count: records.length,
  sourceFile: path.basename(SRC),
  source: "bloomberg",
  records,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`Wrote ${records.length} records (${added} manual addition${added === 1 ? "" : "s"}) -> ${path.relative(path.join(__dirname, ".."), OUT)}`);
