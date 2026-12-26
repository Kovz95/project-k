// Reclassification across Workbook + Global (docs/global-classification-edit-plan.md).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-class-overrides-global.ts
import { applyClassOverrides, effectiveGlobalRows, orphanOverrideKeys, overrideBaseFor, overrideFor, overrideKeyFor, workbookKeyIndex, workbookRowsByKey } from "../client/src/lib/classOverrideApply";
import { mergeScopePool } from "../client/src/lib/groupScope";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};

const workbook = [
  { ticker: "EXR", name: "Extra Space", sector: "Real Estate", subindustry: "Self-Storage REITs" },
  { ticker: "SGRO-GB", name: "Segro", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "VMRK", name: "Not in global", sector: "Real Estate", subindustry: "Office REITs" },
  { ticker: "BLANK", name: "Empty level", sector: "Real Estate", subindustry: "" },
];
const global = [
  { ticker: "EXR", fdsTicker: "EXR-US", sector: "Real Estate", subindustry: "Self-Storage REITs (file)" },
  { ticker: "0B1C2D", fdsTicker: "SGRO-GB", sector: "Real Estate", subindustry: "Industrial REITs" },
  { ticker: "054052", fdsTicker: "HSBA-GB", sector: "Finance", subindustry: "Banks" },
  { ticker: "*RY", fdsTicker: "RY-CA", sector: "Finance", subindustry: "Banks" },
  { ticker: "BLANK", fdsTicker: "BLANK-US", sector: "Real Estate", subindustry: "Diversified REITs" },
];
const idx = workbookKeyIndex(workbook);
const wbBy = workbookRowsByKey(workbook);

// ── Keys ──
check("key: plain ticker match → workbook ticker", overrideKeyFor(global[0], idx).key === "EXR" && overrideKeyFor(global[0], idx).workbookTicker === "EXR");
check("key: fdsTicker match → workbook ticker", overrideKeyFor(global[1], idx).key === "SGRO-GB" && overrideKeyFor(global[1], idx).workbookTicker === "SGRO-GB");
check("key: global-only → row id, not the symbol", overrideKeyFor(global[2], idx).key === "054052" && overrideKeyFor(global[2], idx).workbookTicker === null);
check("key: row id upper-cased", overrideKeyFor({ ticker: "abc" }, idx).key === "ABC");
check("lookup is case-insensitive", overrideFor({ "*RY": { sector: "X" } }, "*ry")?.sector === "X");

// ── Workbook wins (D2) with no overrides ──
const eff0 = effectiveGlobalRows(global, workbook, {});
check("workbook value shown on Global for a workbook name", eff0[0].subindustry === "Self-Storage REITs");
check("unchanged rows keep identity", eff0[2] === global[2] && eff0[1] === global[1]);
check("empty workbook level keeps the file value", eff0[4].subindustry === "Diversified REITs");

// ── An edit made on the WORKBOOK tab (key EXR) shows on Global ──
const ov1 = { EXR: { subindustry: "Storage (edited)" } };
const eff1 = effectiveGlobalRows(global, workbook, ov1);
check("workbook edit → Global row", eff1[0].subindustry === "Storage (edited)");
check("workbook edit → Workbook row", applyClassOverrides(workbook, ov1)[0].subindustry === "Storage (edited)");

// ── An edit made on the GLOBAL tab on a workbook name writes the workbook key ──
const k = overrideKeyFor(global[1], idx).key; // SGRO-GB via fdsTicker
const ov2 = { [k]: { subindustry: "Logistics" } };
check("global edit on workbook name → Workbook row", applyClassOverrides(workbook, ov2)[1].subindustry === "Logistics");
check("global edit on workbook name → Global row", effectiveGlobalRows(global, workbook, ov2)[1].subindustry === "Logistics");

// ── Global-only edit ──
const ov3 = { "054052": { subindustry: "Diversified Banks" }, "*RY": { sector: "Banks & Co" } };
const eff3 = effectiveGlobalRows(global, workbook, ov3);
check("global-only edit applies by row id", eff3[2].subindustry === "Diversified Banks" && eff3[3].sector === "Banks & Co");
check("global-only edit does not touch workbook", applyClassOverrides(workbook, ov3) === workbook);
check("other fields keep the file value", eff3[2].sector === "Finance");

// ── Baselines for "clear to revert" ──
check("base: workbook name → workbook raw", overrideBaseFor(global[0], "subindustry", idx, wbBy, global[0]) === "Self-Storage REITs");
check("base: global-only → file value", overrideBaseFor(global[2], "subindustry", idx, wbBy, global[2]) === "Banks");
check("base: empty workbook level → file value", overrideBaseFor(global[4], "subindustry", idx, wbBy, global[4]) === "Diversified REITs");

// ── Scope pools agree with the Global view ──
const pool = mergeScopePool("global", applyClassOverrides(workbook, ov1), effectiveGlobalRows(global, workbook, ov1) as any);
check("scope pool: workbook edit wins in the merged pool", pool.find((r) => r.ticker === "EXR")?.subindustry === "Storage (edited)");
check("scope pool: workbook name missing from global still present", pool.some((r) => r.ticker === "VMRK"));
const pool3 = mergeScopePool("global", workbook, eff3 as any);
check("scope pool: global-only edit visible", pool3.find((r) => r.ticker === "054052")?.subindustry === "Diversified Banks");

// ── Orphans ──
const orph = orphanOverrideKeys({ EXR: { sector: "a" }, "054052": { sector: "b" }, GONE: { sector: "c" } }, workbook, global);
check("orphans: only keys in neither file", orph.length === 1 && orph[0] === "GONE", orph);

// ── Perf: 9,400 rows, a handful of overrides ──
const big = Array.from({ length: 9400 }, (_, i) => ({ ticker: `R${i}`, sector: "S", subindustry: `G${i % 300}` }));
const t0 = performance.now();
for (let i = 0; i < 20; i++) effectiveGlobalRows(big, workbook, { R5: { sector: "X" }, EXR: { sector: "Y" } });
const ms = (performance.now() - t0) / 20;
check("perf: < 15 ms per pass on 9.4k rows", ms < 15, `${ms.toFixed(2)} ms`);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
