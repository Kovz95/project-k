// Daily Ranks P0 (docs/daily-ranks-plan.md §10): does any way of judging pairs rank stocks, and
// does the same judging say anything about a stock on its own? Read-only.
//
//   tsx --tsconfig tsconfig.json scripts/daily-ranks-evidence.ts <command>
//     load <vizBase> <file>              read prod's names, prices, multiples and estimates (VIZ_PASSWORD)
//     synth <signal|noise> <file>        made-up data with a known answer, to test this script
//     run <file> <group> <method> <out>  one method on one group
//     report <out dir>                   the tables
//     methods | groups <file>            lists, for a shell loop
//
// Prints counts, dates and statistics only: never a workbook value, never a Book name.
//
// FIXED BEFORE THE FIRST RUN (2026-12-09), so the numbers can't choose the rules:
//   - the eight methods below; month-ends over 10 years; entry at the close AFTER the ranking;
//   - returns include dividends (Yahoo adjusted closes; the workbook close where Yahoo has none);
//   - main horizon 21 sessions, 63 alongside;
//   - a method passes when its rank correlation at 21 sessions has Newey-West t ≥ 2, the same sign
//     in both halves, and a best-of-eight adjusted p ≤ 0.10. Anything else is "not shown to work".
import fs from "fs";
import path from "path";
import {
  aggregate, aggregateGrouped, assembleMatrix, buildPanel, extraPanelsFor, alignPanelTo, judgeSeriesKey, neweyWestT,
  pairCount, partitionLegs, scorePairsAtDates, spearman, type JudgeSeries,
} from "../client/src/lib/pairRank";
import { DAILY_METHODS, cashReading, cashSpecs } from "../client/src/lib/dailyRank";
import { absCheck, suggestSizes, type SizeInput } from "../client/src/lib/dailySizing";

const PFFO: JudgeSeries = { metric: "P/FFO (FY1)", mode: "ratio" };
const FFO: JudgeSeries = { metric: "FFO FY1 (roll-adjusted)", mode: "ratio" };
const METHODS = DAILY_METHODS;
const METRICS = [PFFO, FFO];
const YEARS = 10, MIN_BARS = 252, TAU = 0.1, H = [21, 63], DAILY = 250, MAX_PCT = 5, COST = 0.001;

interface DataFile {
  source: string; mode: string; dates: string[];
  names: Array<{ t: string; sub: string; wb: boolean; tr: boolean }>;
  groups: Record<string, string[]>;
  /** "close", "tr" (total return) and each metric, per name on `dates`. */
  series: Record<string, Record<string, (number | null)[]>>;
}
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const f = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const pct = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : `${(100 * x).toFixed(d)}%`);

// ── load ─────────────────────────────────────────────────────────────────────
async function load(base: string, file: string) {
  base = base.replace(/\/$/, "");
  const real = globalThis.fetch;
  let cookie = "";
  const st = await real(`${base}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null) as any;
  if (st?.enabled) {
    if (!process.env.VIZ_PASSWORD) throw new Error("the login is on: set VIZ_PASSWORD");
    const r = await real(`${base}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
    cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session=")) ?? "";
    if (!cookie) throw new Error(`sign-in failed: HTTP ${r.status}`);
  }
  const { installBrowserStandIns } = await import("../server/alerts/browserStandIns");
  installBrowserStandIns(base);
  // Read-only by construction: GETs, and the one bulk price read that is a POST.
  const refused: string[] = [];
  (globalThis as any).fetch = (u: any, init?: any) => {
    const url = typeof u === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? new URL(u, `${base}/`).href : String(u);
    const method = String(init?.method ?? "GET").toUpperCase();
    if (!url.startsWith(`${base}/`) || (method !== "GET" && new URL(url).pathname !== "/api/yahoo-prices/bars")) {
      refused.push(`${method} ${url.slice(0, 90)}`);
      return Promise.reject(new Error(`refused ${method}`));
    }
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("cookie", cookie);
    return real(url, { ...init, headers });
  };
  const get = async (p: string) => { const r = await fetch(p); if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`); return r.json(); };
  const pref = async (k: string) => { const r = await get(`/api/kv/${encodeURIComponent(k)}`).catch(() => null); const v = r?.value ?? r; return typeof v === "string" ? JSON.parse(v) : v; };

  const ds = await import("../client/src/lib/dataService");
  const { loadBars } = await import("../client/src/lib/yahooBars");
  // Nothing here can write; compare the saved data before and after anyway.
  const stores = async () => {
    const m = new Map<string, string>();
    for (const p of ["/api/kv", "/api/workspaces", "/api/baskets"]) {
      const j: any = await get(p).catch(() => null);
      const list: any[] = Array.isArray(j) ? j : j?.keys ?? j?.prefs ?? j?.items ?? j?.baskets ?? j?.workspaces ?? [];
      for (const x of list) m.set(`${p} ${typeof x === "string" ? x : x.key ?? x.id}`, typeof x === "string" ? "" : String(x.updatedAt ?? JSON.stringify(x).length));
      if (!list.length) m.set(`${p} (unread)`, "");
    }
    return m;
  };
  const before = await stores();
  const status = await get("/api/data/status");
  const dates = await ds.getDates();
  const hidden = new Set(((await get("/api/excluded-tickers/workbook").catch(() => null))?.tickers ?? []).map((t: string) => t.toUpperCase()));
  const metas = (await ds.getTickers()).filter((m: any) => !hidden.has(String(m.ticker).toUpperCase()));
  const wb = new Map(metas.map((m: any) => [String(m.ticker).toUpperCase(), String(m.subindustry ?? m.industry ?? "")]));
  const book = await pref("reit-viz:book");
  const bookNames = [...(book?.longs ?? []), ...(book?.shorts ?? [])].map((p: any) => String(p.t).toUpperCase());
  const groups: Record<string, string[]> = { workbook: [...wb.keys()].sort() };
  if (bookNames.length >= 15) groups.book = [...new Set(bookNames)].sort();
  const baskets: any[] = (await get("/api/baskets"))?.baskets ?? [];
  console.log(`mode ${status.mode}, dates ${dates[0]} … ${dates[dates.length - 1]}; workbook ${wb.size} names (${hidden.size} hidden); Book ${bookNames.length} names; ${baskets.length} saved baskets`);
  if (!groups.book) {
    // No Book to test: the largest saved basket of 15–120 names (more is hours of work) that isn't just the workbook.
    const b = baskets.filter((x) => x.tickers?.length >= 15 && x.tickers.length <= 120).sort((a, z) => z.tickers.length - a.tickers.length)[0];
    if (b) { groups.basket = [...new Set((b.tickers as string[]).map((t) => t.toUpperCase()))].sort(); console.log(`the Book has fewer than 15 names: testing the largest saved basket instead (${groups.basket.length} names, ${groups.basket.filter((t) => wb.has(t)).length} in the workbook)`); }
  }
  const all = [...new Set(Object.values(groups).flat())];
  const from = `${+dates[dates.length - 1].slice(0, 4) - YEARS - 3}-01-01`;
  const i0 = Math.max(0, dates.findIndex((d) => d >= from));
  const axis = dates.slice(i0), at = new Map(axis.map((d, i) => [d, i]));
  const series: DataFile["series"] = { close: {}, tr: {} };
  for (const m of METRICS) series[judgeSeriesKey(m)] = {};
  const put = (key: string, t: string, pts: { time: string; value: number }[]) => {
    const row = new Array<number | null>(axis.length).fill(null);
    for (const p of pts) { const i = at.get(p.time); if (i !== undefined && p.value > 0) row[i] = p.value; }
    if (row.some((x) => x != null)) series[key][t] = row;
  };
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < all.length) {
      const t = all[next++];
      put("close", t, await ds.getMetricSeries(t, "close").catch(() => []));
      if (wb.has(t)) for (const m of METRICS) put(judgeSeriesKey(m), t, await ds.getMetricSeries(t, m.metric).catch(() => []));
    }
  }));
  const rep = await loadBars(all, { since: from, fields: ["adjCloses"], onChunk: (rows: any) => { for (const [t, r] of Object.entries<any>(rows)) put("tr", t.toUpperCase(), r.dates.map((d: string, i: number) => ({ time: d, value: r.adjCloses?.[i] }))); } } as any);
  // Where Yahoo has nothing for a name, its returns come from the close (no dividends).
  const noTr = all.filter((t) => !series.tr[t]);
  for (const t of noTr) if (series.close[t]) series.tr[t] = series.close[t];
  const names = all.filter((t) => series.close[t]).map((t) => ({ t, sub: wb.get(t) ?? "", wb: wb.has(t), tr: !noTr.includes(t) }));
  for (const k of Object.keys(series)) {
    const rows = Object.values(series[k]), starts = rows.map((r) => axis[r.findIndex((x) => x != null)]).sort();
    console.log(`  ${k}: ${rows.length} of ${all.length} names, half of them from ${starts[starts.length >> 1] ?? "–"} or earlier`);
  }
  console.log(`  total returns missing for ${noTr.length} names (the close is used), stale ${rep?.stale?.length ?? 0}`);
  const after = await stores(), changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
  console.log(`  saved data: ${before.size} entries before, ${after.size} after, ${changed.length} changed${changed.length ? ` (${changed.map((k) => k.split(" ")[0]).join(", ")})` : ""}`);
  if (refused.length) console.log(`  refused ${refused.length} requests: ${[...new Set(refused.map((r) => r.replace(base, "").split("?")[0]))].slice(0, 5).join(" | ")}`);
  fs.writeFileSync(file, JSON.stringify({ source: base, mode: status.mode, dates: axis, names, groups, series } satisfies DataFile));
}

// ── synth: a known answer ────────────────────────────────────────────────────
function synth(kind: string, file: string) {
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const N = 40, dates: string[] = [];
  for (let d = Date.UTC(2013, 0, 1); d < Date.UTC(2026, 11, 1); d += 864e5) { const w = new Date(d).getUTCDay(); if (w && w < 6) dates.push(new Date(d).toISOString().slice(0, 10)); }
  const series: DataFile["series"] = { close: {}, tr: {}, [judgeSeriesKey(PFFO)]: {}, [judgeSeriesKey(FFO)]: {} };
  const names: DataFile["names"] = [];
  const mkt = dates.map(() => 0.0002 + 0.008 * gauss());
  for (let n = 0; n < N; n++) {
    const t = `S${String(n).padStart(2, "0")}`; names.push({ t, sub: `G${n % 4}`, wb: true, tr: true });
    let p = Math.log(50), e = Math.log(3), drift = 0;
    const px: number[] = [], est: number[] = [];
    for (let i = 0; i < dates.length; i++) {
      // "signal": estimates trend slowly, and the price follows the estimate trend the day AFTER.
      const own = kind === "signal" ? 0.5 * drift : 0;
      p += mkt[i] + own + 0.012 * gauss();
      drift = 0.99 * drift + 0.00012 * gauss();
      e += drift + 0.001 * gauss();
      px.push(Math.exp(p)); est.push(Math.exp(e));
    }
    series.close[t] = px; series.tr[t] = px; series[judgeSeriesKey(FFO)][t] = est;
    series[judgeSeriesKey(PFFO)][t] = px.map((x, i) => x / est[i]);
  }
  fs.writeFileSync(file, JSON.stringify({ source: `synthetic ${kind}`, mode: "synthetic", dates, names, groups: { workbook: names.map((x) => x.t) }, series } satisfies DataFile));
}

// ── run ──────────────────────────────────────────────────────────────────────
interface Row { date: string; t: number[]; s: (number | null)[]; s5: (number | null)[]; w: (number | null)[]; a: (number | null)[]; vol: (number | null)[]; r: (number | null)[][] }
interface Out { method: string; group: string; /** Property type per name (−1 = none of 4+). */ type: number[]; legs: number; pairs: number; rows: Row[]; daily: { s: (number | null)[][]; vol: (number | null)[] }; secs: number }

function run(file: string, group: string, id: string, outFile: string, quiet = false, cutTo?: string): Out {
  const t0 = Date.now();
  const D: DataFile = JSON.parse(fs.readFileSync(file, "utf8"));
  const M = METHODS.find((m) => m.id === id)!;
  const end = cutTo ? D.dates.findIndex((d) => d > cutTo) : D.dates.length; // tests: no data past cutTo
  const pts = (key: string, t: string) => { const r = D.series[key]?.[t]; if (!r) return []; const o: { time: string; value: number }[] = []; for (let i = 0; i < end; i++) if (r[i] != null) o.push({ time: D.dates[i], value: r[i]! }); return o; };
  const legs = D.groups[group].filter((t) => pts("close", t).length >= MIN_BARS + 63);
  const n = legs.length, P = pairCount(n);
  const panel = buildPanel(legs, new Map(legs.map((t) => [t, pts("close", t)])), true);
  const T = panel.dates.length;
  const used = METRICS.filter((m) => M.specs.some((s) => s.series && judgeSeriesKey(s.series) === judgeSeriesKey(m)));
  const extra = extraPanelsFor(legs, panel.dates, new Map(used.map((m) => [judgeSeriesKey(m), { series: m, closes: new Map(legs.map((t) => [t, pts(judgeSeriesKey(m), t)])) }])));
  const trp = alignPanelTo(panel.dates, buildPanel(legs, new Map(legs.map((t) => [t, pts("tr", t)])), true));
  const near = (x: Float64Array, i: number) => { for (let k = i; k > i - 5 && k >= 0; k--) if (Number.isFinite(x[k])) return x[k]; return NaN; };

  // Exclusive ends: each month-end and the 4 sessions before it (for the 5-day average), and the last DAILY sessions.
  const since = `${+panel.dates[T - 1].slice(0, 4) - YEARS}${panel.dates[T - 1].slice(4)}`;
  const months: number[] = [];
  for (let i = 300; i < T - 1; i++) if (panel.dates[i].slice(0, 7) !== panel.dates[i + 1].slice(0, 7) && panel.dates[i] >= since) months.push(i + 1);
  const days = Array.from({ length: Math.min(DAILY, T - 310) }, (_, k) => T - Math.min(DAILY, T - 310) + k + 1);
  const ends = [...new Set([...months.flatMap((e) => [e - 4, e - 3, e - 2, e - 1, e]), ...days])].sort((a, b) => a - b);
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs: M.specs, n, minBars: MIN_BARS, freq: "daily", endIdxs: ends, panels: extra });
  const pos = new Map(ends.map((e, k) => [e, k]));
  const subOf = new Map(D.names.map((x) => [x.t, x.sub]));
  const part = partitionLegs(legs, (t) => subOf.get(t) ?? "", 4);
  const matrixAt = (e: number) => { const k = pos.get(e)!; return assembleMatrix(n, [{ start: 0, s: val.s[k], conf: val.conf[k], parts: new Float32Array(0), whys: [], bars: new Int32Array(0) }]); };
  const active = (m: ReturnType<typeof matrixAt>) => legs.map((_, i) => { for (let j = 0; j < n; j++) if (i !== j && m.conf[i * n + j] >= M.confMin) return true; return false; });
  const scoreAt = (e: number): (number | null)[] => { const m = matrixAt(e), a = active(m), s = aggregate(m, "mean", TAU, M.confMin); return s.map((x, i) => (a[i] ? x : null)); };
  const volAt = (i: number, e: number): number | null => { const r: number[] = []; for (let k = e - 60; k < e; k++) { const d = panel.series[i][k] - panel.series[i][k - 1]; if (Number.isFinite(d)) r.push(d); } return r.length >= 40 ? sd(r) * Math.sqrt(252) : null; };

  const rows: Row[] = months.map((e) => {
    const s = scoreAt(e);
    const last5 = [4, 3, 2, 1, 0].map((b) => scoreAt(e - b));
    const s5 = s.map((_, i) => { const v = last5.map((x) => x[i]).filter((x): x is number => x != null); return v.length ? mean(v) : null; });
    let w: (number | null)[] = s.map(() => null);
    if (part.groups.length) {
      // Within property type: each name against its own kind only, as a percentile of its group.
      const g = aggregateGrouped(matrixAt(e), part.groups, legs, "mean", TAU, M.confMin);
      w = s.map((x, i) => (x != null && part.groups.some((q) => q.idx.includes(i)) ? 1 - g.pct[i] : null));
    }
    const a = legs.map((_, i) => cashReading(panel.series[i], M.specs, e, MIN_BARS, M.confMin, Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v[i]])))?.score ?? null);
    // Ranked on the close of bar e−1; bought at the next close, bar e.
    const r = H.map((h) => legs.map((_, i) => { if (e + h >= T) return null; const x = near(trp[i], e), y = near(trp[i], e + h); return Number.isFinite(x) && Number.isFinite(y) ? Math.exp(y - x) - 1 : null; }));
    return { date: panel.dates[e - 1], t: legs.map((_, i) => i), s, s5, w, a, vol: legs.map((_, i) => volAt(i, e)), r };
  });
  const out: Out = { method: id, group, type: legs.map((_, i) => part.groups.findIndex((g) => g.idx.includes(i))), legs: n, pairs: P, rows, daily: { s: days.map(scoreAt), vol: legs.map((_, i) => volAt(i, T)) }, secs: (Date.now() - t0) / 1000 };
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(out));
  if (!quiet) console.log(`${group} · ${M.label}: ${n} names, ${P} pairs, ${months.length} month-ends, ${part.groups.length} property types of 4+, ${out.secs.toFixed(0)}s`);
  return out;
}

// ── report ───────────────────────────────────────────────────────────────────
const lagOf = (h: number) => (h > 21 ? 3 : 1);
const both = (a: (number | null)[], b: (number | null)[]): [number[], number[]] => { const x: number[] = [], y: number[] = []; a.forEach((v, i) => { const q = b[i]; if (v != null && q != null) { x.push(v); y.push(q); } }); return [x, y]; };
const icSeries = (o: Out, key: "s" | "s5" | "w" | "a", hi: number) => o.rows.map((r) => { const [x, y] = both(r[key], r.r[hi]); return x.length >= 10 ? spearman(x, y) : null; });
/** Within property type: the group percentile vs the return less its type's average that month. */
const withinIc = (o: Out, hi: number) => o.rows.map((r) => {
  const by = new Map<number, number[]>();
  r.w.forEach((w, i) => { if (w != null && r.r[hi][i] != null && o.type[i] >= 0) by.set(o.type[i], [...(by.get(o.type[i]) ?? []), i]); });
  const x: number[] = [], y: number[] = [];
  for (const ix of by.values()) { if (ix.length < 3) continue; const m = mean(ix.map((i) => r.r[hi][i]!)); for (const i of ix) { x.push(r.w[i]!); y.push(r.r[hi][i]! - m); } }
  return x.length >= 10 ? spearman(x, y) : null;
});
const ok = (xs: (number | null)[]): number[] => xs.filter((x): x is number => x != null && Number.isFinite(x));

type Sizer = "equal" | "rank" | "rank+abs" | "rank+abs+vol";
/** Weights, % of the gross book, signed. Sides come from the ranks: top half long, bottom half short. */
function weights(s: (number | null)[], a: (number | null)[], vol: (number | null)[], how: Sizer): number[] {
  const idx = s.map((x, i) => (x != null ? i : -1)).filter((i) => i >= 0).sort((p, q) => s[q]! - s[p]! || p - q);
  const N = idx.length, names: (SizeInput & { i: number })[] = [];
  idx.forEach((i, k) => {
    if (Math.abs(s[i]!) < TAU) return; // too close to call
    const side = s[i]! > 0 ? 1 : -1;
    names.push({ i, t: String(i), side, pct: how === "equal" ? (side > 0 ? 100 : 0) : N > 1 ? 100 * (1 - k / (N - 1)) : 50, abs: a[i] == null ? undefined : absCheck(side, a[i]!), vol: vol[i] });
  });
  const res = suggestSizes(names, { longPct: 50, shortPct: 50, maxPct: MAX_PCT, useAbs: how.includes("abs"), useVol: how.includes("vol") });
  const w = new Array<number>(s.length).fill(0);
  res.rows.forEach((r, k) => { w[names[k].i] = r.side * r.size; });
  return w;
}
const turnover = (a: number[], b: number[]) => a.reduce((x, v, i) => x + Math.abs(v - b[i]), 0) / 2;

function report(dir: string) {
  const outs: Out[] = fs.readdirSync(dir).filter((x) => x.endsWith(".json")).map((x) => JSON.parse(fs.readFileSync(path.join(dir, x), "utf8")));
  for (const group of [...new Set(outs.map((o) => o.group))].sort().reverse()) {
    const G = METHODS.map((m) => outs.find((o) => o.group === group && o.method === m.id)).filter((o): o is Out => !!o);
    console.log(`\n════ ${group}: ${G[0].legs} names, ${G[0].rows.length} month-ends ${G[0].rows[0].date} … ${G[0].rows[G[0].rows.length - 1].date}`);
    const label = (o: Out) => METHODS.find((m) => m.id === o.method)!.label.padEnd(36);

    // Best-of-N adjusted p: flip the sign of whole quarters, the same flips for every method.
    const ics = G.map((o) => icSeries(o, "s", 0));
    const tAbs = ics.map((x) => Math.abs(neweyWestT(ok(x), 1) ?? 0));
    let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const maxes: number[] = [];
    for (let b = 0; b < 2000; b++) {
      const flip = Array.from({ length: Math.ceil(G[0].rows.length / 3) + 1 }, () => (rnd() < 0.5 ? -1 : 1));
      maxes.push(Math.max(...ics.map((x) => Math.abs(neweyWestT(ok(x.map((v, i) => (v == null ? null : v * flip[Math.floor(i / 3)]))), 1) ?? 0))));
    }
    console.log("\n1. PAIR RANK vs what followed (rank correlation, t; top fifth − bottom fifth)");
    console.log("   method                               | 21d IC     t   adj p | 1st half t  2nd half t | fifths 21d    t | 63d IC     t | fifths 63d    t | in type 21d t | verdict");
    G.forEach((o, k) => {
      const spread = (hi: number) => ok(o.rows.map((r) => { const [x, y] = both(r.s, r.r[hi]); if (x.length < 15) return null; const q = Math.floor(x.length / 5), ix = x.map((_, i) => i).sort((a, b) => x[b] - x[a]); return mean(ix.slice(0, q).map((i) => y[i])) - mean(ix.slice(-q).map((i) => y[i])); }));
      const i1 = ok(ics[k]), i3 = ok(icSeries(o, "s", 1)), iw = ok(withinIc(o, 0)), hf = i1.length >> 1;
      const a = neweyWestT(i1.slice(0, hf), 1) ?? 0, b = neweyWestT(i1.slice(hf), 1) ?? 0, t = neweyWestT(i1, 1) ?? 0;
      const p = maxes.filter((m) => m >= tAbs[k]).length / maxes.length;
      const s1 = spread(0), s3 = spread(1);
      const verdict = t >= 2 && a > 0 && b > 0 && p <= 0.1 ? "PASS" : t <= -2 && p <= 0.1 ? "works backwards" : "not shown";
      console.log(`   ${label(o)} | ${f(mean(i1), 3).padStart(6)} ${f(t).padStart(5)}  ${f(p).padStart(5)} | ${f(a).padStart(10)} ${f(b).padStart(11)} | ${pct(mean(s1)).padStart(8)} ${f(neweyWestT(s1, 1)).padStart(6)} | ${f(mean(i3), 3).padStart(6)} ${f(neweyWestT(i3, 3)).padStart(5)} | ${pct(mean(s3)).padStart(8)} ${f(neweyWestT(s3, 3)).padStart(6)} | ${f(neweyWestT(iw, 1)).padStart(13)} | ${verdict}`);
    });

    console.log("\n2. ABSOLUTE reading vs the stock's own next move (readings of ±20 and beyond)");
    console.log("   method                               | same order as pairs | Up n  rose   mean | Down n  rose   mean | all rose   mean | Up − Down 21d   t | 63d       t");
    for (const o of G) {
      const M = METHODS.find((m) => m.id === o.method)!;
      if (!cashSpecs(M.specs).length) { console.log(`   ${label(o)} | needs a second stock: no absolute reading`); continue; }
      const rho = mean(ok(o.rows.map((r) => { const [x, y] = both(r.s, r.a); return x.length >= 10 ? spearman(x, y) : null; })));
      const pool = (hi: number) => o.rows.flatMap((r) => r.a.map((a, i) => ({ a, r: r.r[hi][i] }))).filter((x): x is { a: number; r: number } => x.a != null && x.r != null);
      const diff = (hi: number) => ok(o.rows.map((r) => { const [a, y] = both(r.a, r.r[hi]); const u = y.filter((_, i) => a[i] >= 20), d = y.filter((_, i) => a[i] <= -20); return u.length >= 3 && d.length >= 3 ? mean(u) - mean(d) : null; }));
      const P = pool(0), up = P.filter((x) => x.a >= 20).map((x) => x.r), dn = P.filter((x) => x.a <= -20).map((x) => x.r), al = P.map((x) => x.r);
      const rose = (x: number[]) => pct(x.filter((v) => v > 0).length / (x.length || 1), 1);
      const d1 = diff(0), d3 = diff(1);
      console.log(`   ${label(o)} | ${f(rho).padStart(19)} | ${String(up.length).padStart(4)} ${rose(up).padStart(6)} ${pct(mean(up)).padStart(6)} | ${String(dn.length).padStart(5)} ${rose(dn).padStart(6)} ${pct(mean(dn)).padStart(6)} | ${rose(al).padStart(8)} ${pct(mean(al)).padStart(6)} | ${pct(mean(d1)).padStart(8)} ${f(neweyWestT(d1, 1)).padStart(8)} | ${pct(mean(d3)).padStart(6)} ${f(neweyWestT(d3, 3)).padStart(6)}`);
    }

    console.log("\n3. EXPECTED MOVE: learned only from earlier months (3-year start), then scored on the next one");
    console.log("   method                               | better than 'the average month' by | amount per 100 points (last)  its t | months it was above zero");
    for (const o of G) {
      const M = METHODS.find((m) => m.id === o.method)!;
      if (!cashSpecs(M.specs).length) continue;
      const months = o.rows.map((r) => r.a.map((a, i) => ({ a, r: r.r[0][i] })).filter((x): x is { a: number; r: number } => x.a != null && x.r != null));
      let e0 = 0, e1 = 0, used = 0, live = 0, kLast = 0, tLast = 0;
      for (let d = 36; d < months.length; d++) {
        // The month before d hasn't finished when d is ranked: leave it out.
        const past = months.slice(0, d - 1).filter((x) => x.length);
        if (!months[d].length || past.length < 24) continue;
        const all = past.flat(), ma = mean(all.map((x) => x.a)), mr = mean(all.map((x) => x.r));
        const sxx = all.reduce((s, x) => s + (x.a - ma) ** 2, 0), k = all.reduce((s, x) => s + (x.a - ma) * (x.r - mr), 0) / sxx;
        // Standard error clustered by month: names move together.
        const v = past.reduce((s, m) => s + m.reduce((q, x) => q + (x.a - ma) * (x.r - mr - k * (x.a - ma)), 0) ** 2, 0) / sxx ** 2;
        const t = k / Math.sqrt(v), ks = k > 0 ? k * Math.max(0, 1 - 1 / (t * t)) : 0; // pulled toward zero; never backwards
        if (ks > 0) live++;
        kLast = ks; tLast = t; used++;
        for (const x of months[d]) { e0 += (x.r - mr) ** 2; e1 += (x.r - mr - ks * (x.a - ma)) ** 2; }
      }
      console.log(`   ${label(o)} | ${pct(1 - e1 / e0, 3).padStart(35)} | ${pct(100 * kLast).padStart(28)} ${f(tLast).padStart(6)} | ${live} of ${used}`);
    }

    console.log("\n4. SIZES, rebalanced monthly, dollar neutral, % of the gross book, after 10 bp a side");
    console.log("   method                               | equal: yr   t | by rank: yr   t | + absolute check: yr   t | + volatility: yr   t  (swing a year) | traded a month");
    for (const o of G) {
      const cells: string[] = []; let tv = 0, swing = 0;
      for (const how of ["equal", "rank", "rank+abs", "rank+abs+vol"] as Sizer[]) {
        let prev: number[] | null = null; const ret: number[] = [], tr: number[] = [];
        for (const r of o.rows) {
          if (r.r[0].every((x) => x == null)) continue;
          const w = weights(r.s, r.a, r.vol, how), to = prev ? turnover(w, prev) : 50;
          if (w.every((x) => x === 0)) { prev = w; continue; }
          tr.push(to); prev = w;
          ret.push(w.reduce((s, x, i) => s + (x / 100) * (r.r[0][i] ?? 0), 0) - COST * 2 * (to / 100));
        }
        cells.push(`${pct(12 * mean(ret)).padStart(7)} ${f(neweyWestT(ret, 1)).padStart(5)}`); tv = mean(tr); swing = sd(ret) * Math.sqrt(12);
      }
      console.log(`   ${label(o)} | ${cells[0]} | ${cells[1]}   | ${cells[2]}            | ${cells[3]}   (${pct(swing, 1)})         | ${f(tv, 0)}% of the book`);
    }

    console.log("\n5. DAY TO DAY over the last year, and averaging the score over 5 days");
    console.log("   method                               | places moved a day | same, 5-day avg | traded a day | 5-day avg | 5-day + 0.25% band | 21d t: score  5-day avg");
    for (const o of G) {
      const S = o.daily.s, S5 = S.map((row, d) => row.map((_, i) => { const v = S.slice(Math.max(0, d - 4), d + 1).map((x) => x[i]).filter((x): x is number => x != null); return v.length ? mean(v) : null; }));
      const none = S[0].map(() => null);
      const moved = (X: (number | null)[][]) => { const rk = X.map((s) => { const ix = s.map((_, i) => i).filter((i) => s[i] != null).sort((a, b) => s[b]! - s[a]!); const r = new Map(ix.map((i, k) => [i, k])); return r; }); const out: number[] = []; for (let d = 5; d < rk.length; d++) for (const [i, k] of rk[d]) { const p = rk[d - 1].get(i); if (p !== undefined) out.push(Math.abs(k - p)); } return mean(out); };
      const trade = (X: (number | null)[][], band: number) => { let held: number[] | null = null; const out: number[] = []; X.forEach((s, d) => { if (d < 5) return; const w = weights(s, none, o.daily.vol, "rank+abs+vol"); if (!held) { held = w; return; } const nextW: number[] = w.map((x, i) => (Math.abs(x - held![i]) < band ? held![i] : x)); out.push(turnover(nextW, held)); held = nextW; }); return mean(out); };
      console.log(`   ${label(o)} | ${f(moved(S), 1).padStart(18)} | ${f(moved(S5), 1).padStart(15)} | ${f(trade(S, 0), 1).padStart(11)}% | ${f(trade(S5, 0), 1).padStart(8)}% | ${f(trade(S5, 0.25), 1).padStart(17)}% | ${f(neweyWestT(ok(icSeries(o, "s", 0)), 1)).padStart(12)} ${f(neweyWestT(ok(icSeries(o, "s5", 0)), 1)).padStart(10)}`);
    }
  }
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "load") await load(a[0], a[1]);
else if (cmd === "synth") synth(a[0], a[1]);
else if (cmd === "run") run(a[0], a[1], a[2], a[3], false, a[4]);
else if (cmd === "report") report(a[0]);
else if (cmd === "methods") console.log(METHODS.map((m) => m.id).join("\n"));
else if (cmd === "groups") console.log(Object.keys(JSON.parse(fs.readFileSync(a[0], "utf8")).groups).join("\n"));
else { console.error("load | synth | run | report | methods | groups"); process.exit(2); }
process.exit(0);
