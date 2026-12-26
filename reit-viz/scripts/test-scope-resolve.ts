// Saved group scopes: walls and alerts (docs/group-scope-plan.md §3).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-scope-resolve.ts
import fs from "fs";
import { resolveSavedScope, scopeSymbolOf } from "../client/src/lib/scopeResolve";
import type { ScopeRow } from "../client/src/lib/groupScope";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};

const global: ScopeRow[] = [
  { ticker: "054052", fdsTicker: "HSBA-GB", nation: "UNITED KINGDOM", name: "HSBC", subindustry: "Banks" },
  { ticker: "JPM", fdsTicker: "JPM-US", nation: "UNITED STATES", name: "JPMorgan", subindustry: "Banks" },
  { ticker: "O", fdsTicker: "O-US", nation: "UNITED STATES", name: "Realty Income", subindustry: "REITs" },
];
const wb: ScopeRow[] = [{ ticker: "O", name: "Realty Income", subindustry: "REITs" }, { ticker: "VMRK", name: "Not global", subindustry: "REITs" }];

const banks = resolveSavedScope({ source: "global", filters: { subindustry: ["Banks"] } }, wb, global);
check("listings, never row ids", banks.map((r) => r.symbol).join() === "HSBA-GB,JPM", banks.map((r) => r.symbol));
const reits = resolveSavedScope({ source: "global", filters: { subindustry: ["REITs"] } }, wb, global);
check("workbook name missing from the file joins", reits.some((r) => r.symbol === "VMRK"));
check("workbook overlap is flagged", reits.find((r) => r.symbol === "O")?.inWorkbook === true);
check("no group means no names, not the universe", resolveSavedScope({ source: "global", filters: {} }, wb, global).length === 0);
check("country alone is a group", resolveSavedScope({ source: "global", filters: {}, nations: ["UNITED KINGDOM"] }, wb, global).length === 1);
check("workbook source stays workbook", resolveSavedScope({ source: "workbook", filters: { subindustry: ["Banks"] } }, wb, global).length === 0);
check("workbook row keeps its ticker", scopeSymbolOf({ ticker: "o", fdsTicker: "O-US", inWorkbook: true }) === "O");

// Both shipped universe files: every row gets a usable symbol, none is a bare row id.
for (const file of ["global-universe.json", "global-universe.factset.json"]) {
  const path = `client/public/data/${file}`;
  if (!fs.existsSync(path)) { console.log(`skip ${file}`); continue; }
  const raw = JSON.parse(fs.readFileSync(path, "utf8"));
  const rows: ScopeRow[] = Array.isArray(raw) ? raw : raw.records ?? raw.tickers ?? [];
  const sector = rows.find((r) => r.sector)?.sector;
  const all = resolveSavedScope({ source: "global", filters: { sector: [sector] } }, [], rows);
  check(`${file}: sector group resolves`, all.length > 0, `${sector} ${all.length}`);
  check(`${file}: no numeric id survives`, !all.some((r) => /^\d+$/.test(r.symbol) || r.symbol.startsWith("*")));
}

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
