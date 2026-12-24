// The Book finder's test (docs/long-short-candidates-plan.md §4, F3; results in §10). Read-only.
//
//   tsx --tsconfig tsconfig.json scripts/study-book-finder.ts <command>
//     load <vizBase> <file>        prod's workbook names, their daily closes and your book (VIZ_PASSWORD)
//     synth <signal|noise> <file>  made-up data with a known answer, to test this script
//     run <file> <out.json>        the rule (scripts/bookFinderStudy.ts) on a data file
//     report <out.json>            the tables
//
// Prints counts, dates and statistics only: never a workbook value, never a Book name. The rule was fixed in the plan
// before the first run.
import fs from "fs";
import { ratioPanel, ratioJudge, type RatioLegInput } from "../client/src/lib/bookRatios";
import { engineOnNode } from "../server/engine";
import { route } from "./ci-redact.ts";
import { RULE, runStudy, studyEnds, type StudyRow } from "./bookFinderStudy";

interface DataFile {
  source: string;
  mode: string;
  dates: string[];
  names: string[];
  /** Daily closes per name on `dates` (null = no bar). */
  closes: (number | null)[][];
  /** Your book's names in the universe. */
  book: { longs: string[]; shorts: string[] };
}

const DAY = 86_400_000;
const isoToDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);

// ── load ─────────────────────────────────────────────────────────────────────────────────────────────────────────
async function load(base: string, file: string) {
  base = base.replace(/\/$/, "");
  const real = globalThis.fetch;
  let cookie = "";
  const st = (await real(`${base}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null)) as any;
  if (st?.enabled) {
    if (!process.env.VIZ_PASSWORD) throw new Error("the login is on: set VIZ_PASSWORD");
    const r = await real(`${base}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
    cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session=")) ?? "";
    if (!cookie) throw new Error(`sign-in failed: HTTP ${r.status}`);
  }
  const { installBrowserStandIns } = await import("../server/alerts/browserStandIns");
  installBrowserStandIns(base);
  // Read-only by construction: GETs only.
  const refused: string[] = [];
  (globalThis as any).fetch = (u: any, init?: any) => {
    const url = typeof u === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? new URL(u, `${base}/`).href : String(u);
    const method = String(init?.method ?? "GET").toUpperCase();
    if (!url.startsWith(`${base}/`) || method !== "GET") {
      refused.push(`${method} ${new URL(url).pathname}`);
      return Promise.reject(new Error(`refused ${method}`));
    }
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("cookie", cookie);
    return real(url, { ...init, headers });
  };
  const get = async (p: string) => { const r = await fetch(p); if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`); return r.json(); };
  const pref = async (k: string) => { const r = await get(`/api/kv/${encodeURIComponent(k)}`).catch(() => null); const v = r?.value ?? r; return typeof v === "string" ? JSON.parse(v) : v; };
  const stores = async () => {
    const m = new Map<string, string>();
    for (const p of ["/api/kv", "/api/workspaces"]) {
      const j: any = await get(p).catch(() => null);
      const list: any[] = Array.isArray(j) ? j : j?.keys ?? j?.prefs ?? j?.items ?? j?.workspaces ?? [];
      for (const x of list) m.set(`${p} ${typeof x === "string" ? x : x.key ?? x.id}`, typeof x === "string" ? "" : String(x.updatedAt ?? JSON.stringify(x).length));
      if (!list.length) m.set(`${p} (unread)`, "");
    }
    return m;
  };
  const before = await stores();

  const ds = await import("../client/src/lib/dataService");
  const status = await get("/api/data/status");
  const dates: string[] = await ds.getDates();
  const hidden = new Set(((await get("/api/excluded-tickers/workbook").catch(() => null))?.tickers ?? []).map((t: string) => t.toUpperCase()));
  const all: string[] = (await ds.getTickers()).map((m: any) => String(m.ticker).toUpperCase()).filter((t: string) => !hidden.has(t));
  const at = new Map(dates.map((d, i) => [d, i]));
  const closes = new Map<string, (number | null)[]>();
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < all.length) {
      const t = all[next++];
      const pts: { time: string; value: number }[] = await ds.getMetricSeries(t, "close").catch(() => []);
      const row = new Array<number | null>(dates.length).fill(null);
      for (const p of pts) { const i = at.get(p.time); if (i !== undefined && p.value > 0) row[i] = p.value; }
      if (row.some((x) => x != null)) closes.set(t, row);
    }
  }));
  const names = all.filter((t) => closes.has(t));
  const book = await pref("reit-viz:book");
  const inU = (ps: any[]) => [...new Set((ps ?? []).map((p: any) => String(p.t).toUpperCase()))].filter((t) => closes.has(t));
  const longs = inU(book?.longs), shorts = inU(book?.shorts);
  const starts = names.map((t) => dates[closes.get(t)!.findIndex((x) => x != null)]).sort();
  console.log(`mode ${status.mode}; dates ${dates[0]} … ${dates[dates.length - 1]}; workbook ${all.length} names (${hidden.size} hidden), ${names.length} with closes, half of them from ${starts[starts.length >> 1] ?? "–"} or earlier`);
  console.log(`your book: ${(book?.longs ?? []).length} longs and ${(book?.shorts ?? []).length} shorts saved, ${longs.length} and ${shorts.length} of them in the universe`);
  const after = await stores();
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
  console.log(`saved data: ${before.size} entries before, ${after.size} after, ${changed.length} changed`);
  if (refused.length) console.log(`refused ${refused.length} requests: ${[...new Set(refused.map(route))].slice(0, 5).join(" | ")}`);
  fs.writeFileSync(file, JSON.stringify({ source: base, mode: status.mode, dates, names, closes: names.map((t) => closes.get(t)!), book: { longs, shorts } } satisfies DataFile));
}

// ── synth ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** 72 names over 12 years. "signal": each name's drift wanders slowly (a month's drift keeps 97% of the last), so a
 *  ratio that has been rising tends to keep rising; "noise": a new drift every month, so the past says nothing. */
function synth(kind: string, file: string) {
  if (kind !== "signal" && kind !== "noise") throw new Error("synth signal|noise");
  let seed = kind === "signal" ? 7 : 11;
  const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const gauss = () => { let s = 0; for (let k = 0; k < 12; k++) s += r(); return s - 6; };
  const dates: string[] = [];
  for (let t = Date.parse("2014-01-01T00:00:00Z"); dates.length < 3000; t += DAY) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) dates.push(new Date(t).toISOString().slice(0, 10));
  }
  const N = 72, names = Array.from({ length: N }, (_, i) => `S${String(i).padStart(2, "0")}`);
  const yearly = 0.25;
  const closes = names.map((_, i) => {
    let x = Math.log(30 + i), drift = (gauss() * yearly) / 252;
    const start = i < 6 ? 400 + i * 150 : 0;
    return dates.map((d, t) => {
      if (t > 0 && d.slice(0, 7) !== dates[t - 1].slice(0, 7)) drift = kind === "signal" ? 0.97 * drift + Math.sqrt(1 - 0.97 ** 2) * (gauss() * yearly) / 252 : (gauss() * yearly) / 252;
      x += drift + 0.015 * gauss();
      return t < start ? null : +Math.exp(x).toFixed(4);
    });
  });
  fs.writeFileSync(file, JSON.stringify({ source: `synth:${kind}`, mode: "synth", dates, names, closes, book: { longs: names.slice(10, 13), shorts: names.slice(13, 14) } } satisfies DataFile));
  console.log(`${kind}: ${N} names, ${dates.length} sessions, ${dates[0]} … ${dates[dates.length - 1]}`);
}

// ── run ──────────────────────────────────────────────────────────────────────────────────────────────────────────
async function run(file: string, out: string) {
  await engineOnNode();
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as DataFile;
  const days = data.dates.map(isoToDay);
  const legs: RatioLegInput[] = data.names.map((label, i) => {
    const d: number[] = [], c: number[] = [];
    data.closes[i].forEach((v, t) => { if (v != null && v > 0) { d.push(days[t]); c.push(v); } });
    return { label, days: d, closes: c };
  });
  const panel = ratioPanel(legs);
  const pos = new Map(panel.dates.map((d, t) => [d, t]));
  const closes = panel.labels.map((l) => {
    const i = data.names.indexOf(l);
    const row = new Float64Array(panel.dates.length).fill(NaN);
    data.closes[i].forEach((v, t) => { const k = pos.get(data.dates[t]); if (v != null && v > 0 && k !== undefined) row[k] = v; });
    return row;
  });
  const ix = (ts: string[]) => ts.map((t) => panel.labels.indexOf(t)).filter((i) => i >= 0);
  const book = { longs: ix(data.book.longs), shorts: ix(data.book.shorts) };
  if (!book.longs.length || !book.shorts.length) throw new Error(`the book needs a long and a short in the universe (has ${book.longs.length} and ${book.shorts.length})`);
  const ends = studyEnds(panel);
  console.log(`${data.mode}: ${panel.labels.length} names, ${panel.dates.length} sessions, ${ends.length} month-ends ${panel.dates[ends[0]]} … ${panel.dates[ends[ends.length - 1]]}; books of ${book.longs.length} longs and ${book.shorts.length} shorts, ${RULE.sets} random`);
  const t0 = Date.now();
  const rows = runStudy({ panel, closes, book, ends, onProgress: (m) => console.log(`  ${m}`) });
  console.log(`  done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  fs.writeFileSync(out, JSON.stringify({ source: data.source, mode: data.mode, names: panel.labels.length, months: ends.length, from: panel.dates[ends[0]], to: panel.dates[ends[ends.length - 1]], book: { longs: book.longs.length, shorts: book.shorts.length }, rule: RULE, rows }, null, 1));
}

// ── report ───────────────────────────────────────────────────────────────────────────────────────────────────────
function report(out: string) {
  const r = JSON.parse(fs.readFileSync(out, "utf8")) as { source: string; mode: string; names: number; months: number; from: string; to: string; book: { longs: number; shorts: number }; rows: StudyRow[] };
  const f = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
  const pct = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : `${x >= 0 ? "+" : ""}${(100 * x).toFixed(d)}%`);
  console.log(`\n${r.mode}: ${r.names} names, ${r.months} month-ends ${r.from} … ${r.to}; books of ${r.book.longs} longs and ${r.book.shorts} shorts\n`);
  console.log("| Judge | Side | Books | Horizon | Pass − fail | t | 1st half (t) | 2nd half (t) | Pass: mean, beat | Fail: mean, beat | Passing a date | Verdict |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const row of r.rows) {
    const s = row.summary;
    console.log(`| ${ratioJudge(row.judge).label} | new ${row.side} | ${row.who === "random" ? "200 random" : "yours"} | ${row.h === 21 ? "1 month" : "3 months"} | ${pct(s.mean)} | ${f(s.t)} | ${pct(s.mean1)} (${f(s.t1)}) | ${pct(s.mean2)} (${f(s.t2)}) | ${pct(s.passMean)}, ${f(100 * s.passHit, 0)}% | ${pct(s.failMean)}, ${f(100 * s.failHit, 0)}% | ${f(s.passPerDate, 1)} | ${row.verdict ?? ""} |`);
  }
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === "load") await load(a, b);
else if (cmd === "synth") synth(a, b);
else if (cmd === "run") await run(a, b);
else if (cmd === "report") report(a);
else { console.error("load <vizBase> <file> | synth <signal|noise> <file> | run <file> <out.json> | report <out.json>"); process.exit(2); }
