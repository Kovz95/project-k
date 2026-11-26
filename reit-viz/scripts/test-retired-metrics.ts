// Retired metrics (shared/retiredMetrics.ts, docs/implied-cap-rate-removal-plan.md).
// Run from reit-viz/: npx tsx scripts/test-retired-metrics.ts   (needs python with openpyxl + python-calamine)
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { isRetiredMetric, RETIRED_METRICS } from "../shared/retiredMetrics";
import { mergeTickerDataByDate, rleDecode } from "../server/realign";
import { retireStoredMetrics } from "../server/retireMetrics";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};
const PY = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

(async () => {
  // ── The list ──
  check("names compare case-insensitively, trimmed", isRetiredMetric("Implied cap rate") && isRetiredMetric(" IMPLIED CAP RATE ") && isRetiredMetric("Implied Cap Rate"));
  check("other cap rates stay", !isRetiredMetric("ADC · Acquisition cap rate (Q)") && !isRetiredMetric("Dividend Yield"));
  const py = fs.readFileSync("scripts/parse-workbook.py", "utf8").match(/^RETIRED_METRICS = (\[.*\])$/m);
  check("the parser's list is the same list", !!py && JSON.stringify(JSON.parse(py[1])) === JSON.stringify(RETIRED_METRICS), py?.[1]);

  // ── Nothing in the app still offers it ──
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!["node_modules", "dist"].includes(e.name)) walk(p); continue; }
      if (!/\.(ts|tsx|py|mjs)$/.test(e.name) || /retiredMetrics\.ts$|test-retired-metrics\.ts$|parse-workbook\.py$/.test(p)) continue;
      fs.readFileSync(p, "utf8").split("\n").forEach((l, i) => { if (RETIRED_METRICS.some((m) => l.toLowerCase().includes(m.toLowerCase()))) hits.push(`${p}:${i + 1}`); });
    }
  };
  for (const d of ["client/src", "server", "shared", "scripts"]) walk(d);
  check("no source file names a retired metric", hits.length === 0, hits.slice(0, 8));

  // ── "Update" uploads (merge by date) don't carry it over ──
  const enc = (a: (number | null)[]) => a as any;
  const merged = mergeTickerDataByDate(
    { close: enc([1, 2]), "Implied cap rate": enc([0, 0]) }, ["2026-01-01", "2026-01-02"],
    { close: enc([3]), "IMPLIED CAP RATE": enc([0.05]) }, ["2026-01-03"],
    ["2026-01-01", "2026-01-02", "2026-01-03"],
  );
  check("a date merge drops it from both sides and keeps the rest", Object.keys(merged).join() === "close" && rleDecode(merged.close, 3).join() === "1,2,3", Object.keys(merged));

  // ── The one-time removal from stored data ──
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "retire-"));
  const dir = path.join(tmp, "modes", "factset"), bdir = path.join(tmp, "retired-metrics");
  fs.mkdirSync(path.join(dir, "tickers"), { recursive: true });
  const files: Record<string, any> = {
    AAA: { close: [1, 2, "~3", 4], "Implied cap rate": [0, 0, 0.05, "~3"], "P/FFO FY2": [10, 11] },
    BBB: { close: [5, 6], "P/FFO FY2": ["~2"] },
  };
  for (const [t, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, "tickers", `${t}.json`), JSON.stringify(v));
  fs.writeFileSync(path.join(dir, "tickers.json"), JSON.stringify([{ ticker: "AAA", metrics: ["close", "Implied cap rate", "P/FFO FY2"] }, { ticker: "BBB", metrics: ["close", "P/FFO FY2", "Implied cap rate"] }]));
  const bbbBefore = fs.readFileSync(path.join(dir, "tickers", "BBB.json"), "utf8");
  const r = await retireStoredMetrics(dir, "factset", bdir, "2026-11-25");
  const aaa = JSON.parse(fs.readFileSync(path.join(dir, "tickers", "AAA.json"), "utf8"));
  check("removes the series and nothing else", JSON.stringify(aaa) === JSON.stringify({ close: [1, 2, "~3", 4], "P/FFO FY2": [10, 11] }), aaa);
  check("a file without it is left untouched", fs.readFileSync(path.join(dir, "tickers", "BBB.json"), "utf8") === bbbBefore);
  const list = JSON.parse(fs.readFileSync(path.join(dir, "tickers.json"), "utf8"));
  check("drops it from every metric list", list.every((t: any) => !t.metrics.some(isRetiredMetric)) && list[1].metrics.join() === "close,P/FFO FY2");
  const bk = JSON.parse(fs.readFileSync(path.join(bdir, "2026-11-25-factset.json"), "utf8"));
  check("keeps an exact copy of what it removed", JSON.stringify(bk.series) === JSON.stringify({ AAA: { "Implied cap rate": [0, 0, 0.05, "~3"] } }));
  check("reports what it did", r.names === 1 && r.series === 1 && r.listed === 2, r);
  const again = await retireStoredMetrics(dir, "factset", bdir, "2026-11-26");
  check("a second run finds nothing and writes no copy", again.series === 0 && again.listed === 0 && !fs.existsSync(path.join(bdir, "2026-11-26-factset.json")), again);
  check("a mode with no data is fine", (await retireStoredMetrics(path.join(tmp, "modes", "bloomberg"), "bloomberg", bdir)).note === "no data in this mode");

  // ── The parser drops the row, whatever the workbook holds ──
  const xlsx = path.join(tmp, "fs.xlsx"), out = path.join(tmp, "parsed");
  execFileSync(PY, ["-c", `
import sys, runpy
sys.argv = ["make", r"${xlsx}"]
import openpyxl
_save = openpyxl.Workbook.save
def save(self, fn):
    for i, t in enumerate(("AAA", "BBB")):
        ws = self[f"{t}-US_mktdata"]
        ws.cell(14, 1, "Implied cap rate" if i == 0 else "IMPLIED CAP RATE")
        for c in range(2, ws.max_column + 1): ws.cell(14, c, 0)
    _save(self, fn)
openpyxl.Workbook.save = save
runpy.run_path(r"scripts/test-fixtures/make-factset-workbook.py", run_name="__main__")
`], { stdio: "pipe" });
  let log = "";
  try {
    log = execFileSync(PY, ["scripts/parse-workbook.py", xlsx, out], { env: { ...process.env, DATA_SOURCE: "factset" }, stdio: ["ignore", "pipe", "pipe"] }).toString();
  } catch (e: any) { log = String(e.stderr ?? e); }
  const parsed = fs.existsSync(path.join(out, "tickers.json")) ? JSON.parse(fs.readFileSync(path.join(out, "tickers.json"), "utf8")) : [];
  const rec = fs.existsSync(path.join(out, "tickers", "AAA.json")) ? JSON.parse(fs.readFileSync(path.join(out, "tickers", "AAA.json"), "utf8")) : {};
  check("the parser drops the row in any capitalisation", parsed.length === 2 && parsed.every((t: any) => !t.metrics.some(isRetiredMetric)) && !Object.keys(rec).some(isRetiredMetric), parsed.map((t: any) => t.metrics));
  check("…and keeps the other rows", parsed.length === 2 && ["close", "EPS FY1"].every((m) => parsed[0].metrics.includes(m)) && Array.isArray(rec.close));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
})();
