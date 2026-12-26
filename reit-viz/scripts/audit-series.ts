/**
 * Series availability audit — docs/series-availability-plan.md, Phase 4.
 * Run after every workbook upload:
 *
 *   npx tsx scripts/audit-series.ts [baseUrl]      (default https://45.63.20.126)
 *
 * Reports (markdown on stdout):
 *   1. DEAD names — metric strings hardcoded in client lists that no ticker
 *      stores and nothing derives (they'd plot blank; pickers now hide them).
 *   2. Derived metrics whose source series are missing from the data.
 *   3. Stale TICKERS — close behind the universe's last date.
 *   4. Stale SERIES per ticker — last point well behind that ticker's own
 *      close (same windows as the Charts picker: 63 trading days, 378 for
 *      event series).
 *
 * Fetches with curl (Windows schannel needs -k for the self-signed prod cert;
 * --compressed because prod serves gzip/brotli).
 */
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { derivedSeriesSources, DERIVED_SERIES_NAMES } from "../shared/derivedMetrics";

const BASE = (process.argv[2] || "https://45.63.20.126").replace(/\/$/, "");
const SRC = path.join(process.cwd(), "client", "src");

function getJSON<T>(p: string): T {
  for (let attempt = 1; ; attempt++) {
    try {
      const out = execFileSync("curl", ["-sk", "--compressed", "--max-time", "60", `${BASE}${p}`], {
        maxBuffer: 512 * 1024 * 1024,
      });
      return JSON.parse(out.toString("utf8"));
    } catch (e) {
      if (attempt >= 4) throw e;
      process.stderr.write(`retry ${p} (${attempt})\n`);
    }
  }
}

// Derived names the client resolves outside shared/derivedMetrics.ts
// (mirror of dataService SI_DELTA_DEFS / GUIDANCE_ISSUE_DEFS / FY1 ratios).
const CLIENT_DERIVED: Record<string, string[]> = {
  "SI Δ Last Report": ["Short Interest%"], "SI Δ 1W": ["Short Interest%"], "SI Δ 1M": ["Short Interest%"],
  "SI Δ 3M": ["Short Interest%"], "SI Δ 6M": ["Short Interest%"],
  "P/FFO (FY1)": ["close", "FFO FY1"], "P/AFFO (FY1)": ["close", "AFFO FY1"],
  "P/E (FY1)": ["close", "EPS FY1"], "EV/EBITDA (FY1)": ["Enterprise Value", "EBITDA FY1"],
  "FFO Yield FY1": ["FFO FY1", "close"],
};
for (const fam of ["FFO", "AFFO", "EBITDA", "EPS", "Sales"]) {
  CLIENT_DERIVED[`${fam} Guidance @Issue vs Cons%`] = [`${fam} (guidance FY1)`, `Guidance vs consensus - ${fam}`];
}
const LEGACY: Record<string, string> = {
  "P/FFO FY1": "P/FFO (FY1)", "P/AFFO FY1": "P/AFFO (FY1)", "P/E FY1": "P/E (FY1)", "EV/EBITDA FY1": "EV/EBITDA (FY1)",
};
const PRICE = new Set(["close", "open", "high", "low"]);
const isSynthetic = (m: string) => /^(Attr: |xl:|__)/.test(m) || /\(Default\)$/.test(m);
const isEvent = (m: string) => /guidance|@Issue|^Fund: /i.test(m);

function sourcesOf(m: string): string[] | null {
  m = LEGACY[m] ?? m;
  return CLIENT_DERIVED[m] ?? derivedSeriesSources(m);
}

// ── data ──
type Meta = { ticker: string; metrics: string[] };
const tickers = getJSON<Meta[]>("/api/tickers");
const dates = getJSON<string[]>("/api/dates");
const stored = new Map<string, number>(); // metric → #tickers storing it
for (const t of tickers) for (const m of t.metrics) stored.set(m, (stored.get(m) ?? 0) + 1);
const backedSomewhere = (m: string): boolean => {
  if (stored.has(LEGACY[m] ?? m) || PRICE.has(m) || isSynthetic(m)) return true;
  const src = sourcesOf(m);
  return !!src && tickers.some((t) => src.every((s) => t.metrics.includes(s)));
};

// ── 1. hardcoded names in client lists ──
// Literals inside `const <NAME>` blocks whose name looks like a metric list,
// taken from array elements or metric-ish object fields only.
// Metric lists: every array element / id-ish field counts. Column & option
// lists (table columns, lookbacks…) count only their `metric:` fields.
// PAIR_* lists are page-computed pair statistics, not ticker series.
const LIST_NAME = /^[A-Z][A-Z0-9_]*(METRIC|METRICS|VIEWS|COLUMNS|TEMPLATES|CANDIDATES|OPTIONS)[A-Z0-9_]*$/;
const METRIC_LIST = /METRIC|VIEWS|TEMPLATES|CANDIDATES/;
const SKIP_LIST = /^PAIR_|LABELS|DIRS/;
const FIELD = /(?:^|[\s{,])(metric|metrics|id|value|x|y|z)\s*:\s*$/;
const METRIC_FIELD = /(?:^|[\s{,])metrics?\s*:\s*\[?\s*$/;
const dead = new Map<string, Set<string>>();
function walk(dir: string) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) scanFile(p);
  }
}
function scanFile(file: string) {
  const s = fs.readFileSync(file, "utf8");
  for (const decl of s.matchAll(/(?:^|\n)\s*(?:export\s+)?const\s+([A-Za-z0-9_]+)[^=\n]*=\s*/g)) {
    if (!LIST_NAME.test(decl[1]) || SKIP_LIST.test(decl[1])) continue;
    const metricList = METRIC_LIST.test(decl[1]);
    let j = decl.index! + decl[0].length;
    if (!"[{".includes(s[j])) continue;
    let depth = 0, k = j;
    for (; k < s.length; k++) {
      const c = s[k];
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") { if (--depth === 0) break; }
    }
    const body = s.slice(j, k + 1).replace(/\/\/[^\n]*/g, "");
    for (const lit of body.matchAll(/"([^"\n]+)"(\s*:)?/g)) {
      if (lit[2]) continue; // an object key
      const before = body.slice(Math.max(0, lit.index! - 40), lit.index!);
      const inArray = /[\[,]\s*$/.test(before) && !/:\s*\[?[^,\[\]]*,\s*$/.test(before.slice(-12));
      if (metricList ? !inArray && !FIELD.test(before) : !METRIC_FIELD.test(before)) continue;
      const name = lit[1];
      if (backedSomewhere(name)) continue;
      const rel = path.relative(SRC, file).replace(/\\/g, "/");
      if (!dead.has(name)) dead.set(name, new Set());
      dead.get(name)!.add(`${rel}:${decl[1]}`);
    }
  }
}
walk(SRC);

// ── 2. derived metrics with missing sources ──
const derivedNames = [...new Set([...DERIVED_SERIES_NAMES, ...Object.keys(CLIENT_DERIVED)])];
const derivedMissing = derivedNames
  .filter((m) => !stored.has(m))
  .map((m) => ({ m, n: tickers.filter((t) => sourcesOf(m)!.every((s) => t.metrics.includes(s))).length }))
  .filter((d) => d.n < tickers.length);

// ── 3 + 4. staleness from every ticker file ──
const staleTickers: { t: string; end: string }[] = [];
const staleSeries = new Map<string, { t: string; last: string }[]>();
for (const t of tickers) {
  const j = getJSON<{ dates: string[]; metrics: Record<string, (number | null)[]> }>(`/api/ticker/${encodeURIComponent(t.ticker)}`);
  const lastIdx = (arr: (number | null)[] | undefined) => {
    if (!arr) return -1;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return i;
    return -1;
  };
  const closeIdx = lastIdx(j.metrics.close);
  if (closeIdx < 0) continue;
  const globalLast = dates.indexOf(j.dates[closeIdx]);
  if (dates.length - 1 - globalLast > 5) staleTickers.push({ t: t.ticker, end: j.dates[closeIdx] });
  for (const [m, arr] of Object.entries(j.metrics)) {
    const li = lastIdx(arr);
    if (li < 0 || closeIdx - li <= (isEvent(m) ? 378 : 63)) continue;
    if (!staleSeries.has(m)) staleSeries.set(m, []);
    staleSeries.get(m)!.push({ t: t.ticker, last: j.dates[li] });
  }
}

// ── report ──
const lines: string[] = [];
lines.push(`# Series audit — ${BASE} — ${tickers.length} tickers, ${stored.size} stored metrics, last date ${dates[dates.length - 1]}`, "");
lines.push(`## 1. Dead hardcoded names (${dead.size})`, "");
for (const [m, where] of [...dead].sort()) lines.push(`- **${m}** — ${[...where].join(", ")}`);
lines.push("", `## 2. Derived metrics missing sources on some tickers (${derivedMissing.length})`, "");
for (const d of derivedMissing) lines.push(`- ${d.m} — sources [${sourcesOf(d.m)!.join(", ")}] on ${d.n}/${tickers.length} tickers`);
lines.push("", `## 3. Stale tickers (${staleTickers.length})`, "");
for (const s of staleTickers) lines.push(`- ${s.t} — data ends ${s.end}`);
lines.push("", `## 4. Stale series (${staleSeries.size} metrics)`, "");
for (const [m, list] of [...staleSeries].sort((a, b) => b[1].length - a[1].length)) {
  const eg = list.sort((a, b) => a.last.localeCompare(b.last)).slice(0, 6).map((x) => `${x.t} ${x.last}`).join(", ");
  lines.push(`- ${m} — ${list.length} tickers (${eg}${list.length > 6 ? ", …" : ""})`);
}
console.log(lines.join("\n"));
