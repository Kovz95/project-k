// The concept map the app would build from a parsed workbook (scripts/
// parse_fundamentals.py output dir): which cross-company concepts each
// company maps, which headline concepts it misses — the > 90 % hit-rate gate
// of plan P9, runnable before an upload.
//   npx tsx scripts/fundamentals-batch/concept-check.ts <parsed_dir>
import fs from "fs";
import path from "path";
import { resolveConceptMap, CONCEPTS, CONCEPT_BY_ID } from "../../shared/fundamentalConcepts";

/** Concepts a REIT sheet is expected to map (the templates / signals / tear sheet read these first). */
const EXPECTED = ["revenue", "ebitda", "affo_ps", "eps", "dps", "net_debt", "net_debt_ebitda", "shares_diluted"];
/** Nice-to-have operating KPIs (sector-dependent: occupancy means nothing to a timber REIT). */
const OPERATING = ["ffo_ps", "affo", "occupancy", "ss_noi_growth", "leasing_spread_cash", "churn", "backlog", "ebitda_margin", "total_debt", "cash", "capex_recurring", "capex_development", "guidance_affo_ps_low", "guidance_ebitda_low", "guidance_revenue_low", "guidance_eps_low"];

const dir = process.argv[2];
if (!dir) { console.error("usage: concept-check.ts <parsed_dir>"); process.exit(2); }
const fdir = path.join(dir, "fundamentals");
const rows: Record<string, { row: string; unit: string; concept?: string | null }[]> = {};
for (const f of fs.readdirSync(fdir)) {
  if (!f.endsWith(".json")) continue;
  const rec = JSON.parse(fs.readFileSync(path.join(fdir, f), "utf8"));
  const meta = rec.metricMeta ?? {};
  rows[rec.ticker] = Object.entries(meta).map(([row, m]: [string, any]) => ({ row, unit: m.unit ?? "raw", concept: m.concept ?? null }));
}
const map = resolveConceptMap(rows, {});
let exit = 0;
for (const [ticker, list] of Object.entries(rows)) {
  const m = map[ticker] ?? {};
  const mapped = Object.keys(m);
  const missExpected = EXPECTED.filter((c) => !m[c]);
  const haveOperating = OPERATING.filter((c) => !!m[c]);
  const sheetTagged = list.filter((r) => r.concept).length;
  const viaSheet = mapped.filter((c) => (m[c] as any).source === "sheet").length;
  console.log(`concepts: ${ticker} maps ${mapped.length} of ${CONCEPTS.length} (${sheetTagged} rows tagged in the sheet, ${viaSheet} mapped from the tag); expected ${EXPECTED.length - missExpected.length}/${EXPECTED.length}${missExpected.length ? ` — missing ${missExpected.join(", ")}` : ""}; operating: ${haveOperating.join(", ") || "none"}`);
  for (const c of mapped.sort()) console.log(`    ${c.padEnd(26)} ← ${(m[c] as any).row}  [${(m[c] as any).source}]`);
  const unmappedRows = list.filter((r) => !Object.values(m).some((v: any) => v.row === r.row)).map((r) => r.row);
  if (unmappedRows.length) console.log(`    (rows without a concept: ${unmappedRows.join(" · ")})`);
  // Gate: every row the sheet TAGGED must have mapped (an unknown id or a lost tag is a build error); missing
  // expected concepts are reported, not fatal — they are Daloopa coverage gaps the values file's chosenSeries lists.
  for (const r of list) {
    if (!r.concept) continue;
    if (!CONCEPT_BY_ID[r.concept]) { console.log(`    !! unknown concept tag "${r.concept}" on "${r.row}"`); exit = 1; }
    else if ((m[r.concept] as any)?.row !== r.row) { console.log(`    !! tagged row "${r.row}" did not map to ${r.concept} (${(m[r.concept] as any)?.row ?? "nothing"} did)`); exit = 1; }
  }
}
process.exit(exit);
