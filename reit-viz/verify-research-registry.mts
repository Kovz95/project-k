// Phase 0 of docs/screeners-optimizers-merge-plan.md — research registry invariants.
// Pure node: run from reit-viz/ with
//   npx tsx --tsconfig tsconfig.json verify-research-registry.mts
import { readFileSync, existsSync } from "fs";
import { RESEARCH_REGISTRY, RESEARCH_FAMILIES, RESEARCH_VERBS, migrateLegacyKey } from "@/lib/researchRegistry";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
};

const app = readFileSync("client/src/App.tsx", "utf8");
const keys = RESEARCH_REGISTRY.map((e) => e.key);
const routes = RESEARCH_REGISTRY.map((e) => e.route);

// Pair and P/D screeners folded into Stock / Valuation Screener (X4, X10); Liquidity
// Capacity listed under Cross-Section only since 2026-12-05.
check(RESEARCH_REGISTRY.length === 26, "R0 registry has 26 entries (10 screeners + 16 optimizers)", `${RESEARCH_REGISTRY.length}`);
check(new Set(keys).size === keys.length, "R0 keys unique", keys.filter((k, i) => keys.indexOf(k) !== i).join(",") || "ok");
check(new Set(routes).size === routes.length, "R0 routes unique");
const missingRoutes = routes.filter((r) => !new RegExp(`<Route path="${r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(app));
check(missingRoutes.length === 0, "R0 every route still registered in App.tsx", missingRoutes.join(",") || "ok");
for (const alias of ["/research", "/screeners", "/optimizers", "/pd-screener"]) {
  check(app.includes(`<Route path="${alias}"`), `R0 alias route ${alias} registered`);
}
check(!/AllScreeners|AllOptimizers/.test(app), "R0 App.tsx no longer references the retired hubs");
check(!existsSync("client/src/pages/AllScreeners.tsx") && !existsSync("client/src/pages/AllOptimizers.tsx"), "R0 retired hub files removed");
check(/label: "Research"/.test(app) && !/label: "Screeners"|label: "Optimizers"/.test(app), "R0 nav has one Research button and no Screeners/Optimizers buttons");

const famKeys = RESEARCH_FAMILIES.map((f) => f.key);
check(new Set(famKeys).size === famKeys.length && famKeys.length === 6, "R0 6 unique families");
for (const f of RESEARCH_FAMILIES) check(RESEARCH_REGISTRY.some((e) => e.family === f.key), `R0 family ${f.key} has ≥1 entry`);
check(RESEARCH_REGISTRY.every((e) => famKeys.includes(e.family)), "R0 every entry maps to a known family");
check(RESEARCH_REGISTRY.every((e) => Object.keys(e.verbs).length >= 1), "R0 every entry provides ≥1 verb");
check(RESEARCH_REGISTRY.every((e) => Object.entries(e.verbs).every(([v, lvl]) => RESEARCH_VERBS.some((x) => x.key === v) && (lvl === "full" || lvl === "partial"))), "R0 verb keys/levels valid");
check(RESEARCH_REGISTRY.every((e) => typeof e.blurb === "string" && e.blurb.length > 10), "R0 every entry has a blurb");
check(RESEARCH_REGISTRY.filter((e) => e.legacy === "scr").length === 10 && RESEARCH_REGISTRY.filter((e) => e.legacy === "opt").length === 16, "R0 legacy split 10 / 16");
check(RESEARCH_REGISTRY.filter((e) => e.runAll).length === 16 && RESEARCH_REGISTRY.every((e) => !e.runAll || e.legacy === "opt"), "R0 all 16 optimizers (and only they) join Run selected");

// Old hub keys must all migrate.
const oldScr = ["universal", "scanner", "stock", "pair", "pd", "pattern", "gapfill", "fib", "maslope"]; // liqcap: Cross-Section only, setups: the Setups hub only (both since 2026-12-05)
const oldOpt = ["z", "pair", "momentum", "rsi", "combo", "roc", "macross", "oscillators", "range", "harsi", "slowstoch", "dualma", "tva", "pca", "levels", "autotl"];
const scrMap = oldScr.map((k) => migrateLegacyKey("scr", k));
const optMap = oldOpt.map((k) => migrateLegacyKey("opt", k));
// "pair" (the Pair screener) now opens Stock Screener, so it shares stock's entry.
check(scrMap.every(Boolean) && new Set(scrMap).size === 8, "R0 all 9 old screener keys migrate (pair and stock to one entry)", scrMap.join(","));
check(optMap.every(Boolean) && new Set(optMap).size === 16, "R0 all 16 old optimizer keys migrate to distinct entries", optMap.join(","));
check(migrateLegacyKey("scr", "pair") === "stock" && migrateLegacyKey("opt", "pair") === "pairopt", "R0 the colliding 'pair' key splits into stock (screener) / pairopt (optimizer)");
check(migrateLegacyKey("scr", "nope") === null, "R0 unknown legacy key → null");

// Component import paths exist.
const src = readFileSync("client/src/lib/researchRegistry.ts", "utf8");
const imports = [...src.matchAll(/import\("@\/pages\/([A-Za-z]+)"\)/g)].map((m) => m[1]);
const missingPages = imports.filter((p) => !existsSync(`client/src/pages/${p}.tsx`));
check(imports.length === 26 && missingPages.length === 0, "R0 26 lazy page imports all exist", missingPages.join(",") || "ok");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
