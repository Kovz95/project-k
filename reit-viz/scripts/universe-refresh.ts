// A new FactSet Universal Screen export → the alert database's staging CSV
// (docs/universe-sync-plan.md §5.4). Replaces stockalert/migration/
// refresh_stock_universe.py (deleted): symbols come from the same FactSet → FMP rule the
// Global Universe joins with (shared/alertSymbols fdsToAlertSymbols), so the two
// lists can't spell a listing differently.
//
//   npx tsx scripts/universe-refresh.ts [screen.xlsx] --out stage.csv
//       [--listings listings.csv] [--report report.json]
//
//   screen.xlsx    default scripts/GLOBAL-UNIVERSE.xlsx (the export viz's FactSet
//                  Global Universe is built from: build-global-universe-factset.cjs)
//   --listings     the alert database's listings now, a CSV with symbol and
//                  asset_type columns (server-universe-refresh.yml dumps prod's).
//                  With it a two-venue market (Korea .KS/.KQ, Taiwan .TW/.TWO)
//                  keeps the venue already listed, and the report lists adds,
//                  updates and the listings the screen no longer has.
//   --retired      symbols with stored daily bars and no listing, one per line (or
//                  a CSV with a ticker column): listings a migration retired
//                  (delisted, 011/017-021). A screen row that would list one again
//                  is left out, unless named in --readd SYM,SYM. An old export
//                  still holds delisted names; this keeps them retired.
//   --out          the staging CSV stockalert/migration/refresh_stock_universe.sql
//                  loads (add and update only; it never removes a listing).
//
// Left out of the CSV: listings FMP has no prices for (fdsOnFmp), and a screen
// row whose symbol is listed as an ETF (a stock screen must not rename an ETF).
// Removals stay reviewed migrations, as 017–021 were.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fdsToAlertSymbols, fdsOnFmp } from "@shared/alertSymbols";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const SRC = path.resolve(positional[0] ?? path.join(import.meta.dirname, "GLOBAL-UNIVERSE.xlsx"));
const OUT = flag("--out");
const LISTINGS = flag("--listings");
const REPORT = flag("--report");
const RETIRED = flag("--retired");
const READD = new Set((flag("--readd") ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean));
if (!OUT) {
  console.error("usage: npx tsx scripts/universe-refresh.ts [screen.xlsx] --out stage.csv [--listings listings.csv] [--report report.json]");
  process.exit(2);
}

// stock_metadata column → the screen's column header (as refresh_stock_universe.py had them).
const COLS: Record<string, string> = {
  name: "Name",
  isin: "ISIN Symbol",
  exchange: "Stock Exchange",
  country: "Nation",
  closing_price: "Closing Price",
  market_value: "Market Value",
  sales: "Sales",
  avg_daily_volume: "Average Daily Volume",
  rbics_economy: "RBICS Economy",
  rbics_sector: "FR RBICS Name Sector",
  rbics_subsector: "FR RBICS Name Subsector",
  rbics_industry_group: "FR RBICS Name Industry Group",
  rbics_industry: "FR RBICS Name Industry",
  rbics_subindustry: "FR RBICS Name Subindustry",
};
const NUMERIC = new Set(["closing_price", "market_value", "sales", "avg_daily_volume"]);
// The staging table's columns, in order (refresh_stock_universe.sql CREATE TEMP TABLE stage).
const STAGE = [
  "symbol", "name", "isin", "exchange", "country",
  "closing_price", "market_value", "sales", "avg_daily_volume",
  "rbics_economy", "rbics_sector", "rbics_subsector", "rbics_industry_group", "rbics_industry", "rbics_subindustry",
  "asset_type", "data_source",
];

// ── the screen ──
const wb = XLSX.readFile(SRC);
const grid: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
const headerAt = grid.findIndex((r) => Array.isArray(r) && r.some((c) => String(c ?? "").trim() === "FDS Ticker Symbol"));
if (headerAt < 0) {
  console.error(`${SRC}: no "FDS Ticker Symbol" header row`);
  process.exit(1);
}
const header = grid[headerAt].map((c) => String(c ?? "").trim());
const col = (name: string) => header.indexOf(name);
const missingCols = ["FDS Ticker Symbol", ...Object.values(COLS)].filter((h) => col(h) < 0);
if (missingCols.length) {
  console.error(`${SRC}: columns missing: ${missingCols.join(", ")}`);
  process.exit(1);
}

// ── the listings now ──
const listed = new Map<string, string>(); // symbol → asset_type
if (LISTINGS) {
  const lines = fs.readFileSync(LISTINGS, "utf-8").split(/\r?\n/).filter(Boolean);
  const head = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const si = head.indexOf("symbol"), ai = head.indexOf("asset_type");
  if (si < 0) {
    console.error(`${LISTINGS}: no symbol column`);
    process.exit(1);
  }
  for (const line of lines.slice(1)) {
    const f = parseCsvLine(line);
    if (f[si]) listed.set(f[si].trim().toUpperCase(), (ai >= 0 ? f[ai] : "").trim());
  }
}

const retired = new Set<string>();
if (RETIRED) {
  const lines = fs.readFileSync(RETIRED, "utf-8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const first = parseCsvLine(lines[0] ?? "").map((h) => h.trim().toLowerCase());
  const ti = first.indexOf("ticker");
  for (const line of ti >= 0 ? lines.slice(1) : lines) {
    const t = (ti >= 0 ? parseCsvLine(line)[ti] : line)?.trim().toUpperCase();
    if (t && t !== "TICKER") retired.add(t);
  }
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

const staged = new Map<string, Record<string, unknown>>();
const notOnFmp: string[] = [];
const etfClash: string[] = [];
const keptRetired: string[] = [];
let dupes = 0;
let rows = 0;
for (const r of grid.slice(headerAt + 1)) {
  const fds = String(r?.[col("FDS Ticker Symbol")] ?? "").trim();
  if (!fds) continue;
  rows++;
  if (!fdsOnFmp(fds)) {
    notOnFmp.push(fds);
    continue;
  }
  const cands = fdsToAlertSymbols(fds);
  const symbol = cands.find((c) => listed.has(c)) ?? cands[0];
  if (!symbol) continue;
  if (listed.get(symbol) === "ETF") {
    etfClash.push(`${fds} → ${symbol}`);
    continue;
  }
  if (!listed.has(symbol) && retired.has(symbol) && !READD.has(symbol)) {
    keptRetired.push(`${fds} → ${symbol}`);
    continue;
  }
  if (staged.has(symbol)) {
    dupes++;
    continue;
  }
  const rec: Record<string, unknown> = { symbol, asset_type: "Stock", data_source: "FactSet Universal Screen" };
  for (const [dbCol, xlCol] of Object.entries(COLS)) {
    const v = r[col(xlCol)];
    rec[dbCol] = NUMERIC.has(dbCol) ? num(v) : v == null ? "" : String(v).trim();
  }
  staged.set(symbol, rec);
}

const csv = [STAGE.join(","), ...[...staged.values()].map((rec) => STAGE.map((k) => csvField(rec[k])).join(","))].join("\n") + "\n";
fs.writeFileSync(OUT, csv, "utf-8");
console.log(`${rows} screen rows → ${staged.size} listings in ${OUT} (${dupes} duplicate symbols; left out: ${notOnFmp.length} not on FMP, ${etfClash.length} listed as ETFs, ${keptRetired.length} retired)`);
if (keptRetired.length) console.log(`  retired, kept out (--readd to list one again): ${short(keptRetired, 30)}`);

if (LISTINGS) {
  const adds = [...staged.keys()].filter((s) => !listed.has(s)).sort();
  const updates = [...staged.keys()].filter((s) => listed.has(s)).length;
  const dropped = [...listed].filter(([s, t]) => t !== "ETF" && !staged.has(s)).map(([s]) => s).sort();
  console.log(`against ${listed.size} listings: ${adds.length} to add, ${updates} to update, ${dropped.length} stock listings not in the screen (left as they are)`);
  console.log(`  add: ${short(adds, 40)}`);
  console.log(`  not in the screen: ${short(dropped, 40)}`);
  if (etfClash.length) console.log(`  listed as ETFs: ${short(etfClash, 20)}`);
  if (REPORT) {
    fs.writeFileSync(REPORT, JSON.stringify({ source: path.basename(SRC), builtAt: new Date().toISOString(), rows, staged: staged.size, duplicates: dupes, notOnFmp, etfClash, retired: keptRetired, adds, updates, notInScreen: dropped }, null, 1));
  }
}

function csvField(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function short(xs: string[], n: number): string {
  return xs.length > n ? `${xs.slice(0, n).join(", ")} … (+${xs.length - n})` : xs.join(", ") || "none";
}
