// Your HARSI pullback's test (docs/long-short-candidates-plan.md §14.3; the rule is scripts/harsiSetupStudy.ts, fixed
// before the first run). Read-only.
//
//   tsx --tsconfig tsconfig.json scripts/study-harsi-setup.ts <command>
//     load <vizBase> <file>      prod's workbook names and each one's daily bars as Charts draws them (VIZ_PASSWORD)
//     synth <file>               made-up bars (a random walk: the setup should show nothing), to test this script
//     run <file> <out.json>      the rule on a data file
//     report <out.json>          the tables
//
// Prints counts, dates and statistics only: never a price, never a name.
import fs from "fs";
import type { OhlcBar } from "../client/src/lib/indicators";
import { engineOnNode } from "../server/engine";
import { route } from "./ci-redact.ts";
import { HARSI_RULE, runHarsiStudy, type StudyResultH } from "./harsiSetupStudy";

interface DataFile {
  source: string;
  mode: string;
  dates: string[];
  names: string[];
  /** Per name: its days, opens, highs, lows, closes. */
  bars: [string[], number[], number[], number[], number[]][];
}

const DAY = 86_400_000;
const sig = (x: number) => +x.toPrecision(7);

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
  const { fetchChartBars } = await import("../client/src/lib/chartBars");
  const status = await get("/api/data/status");
  const dates: string[] = await ds.getDates();
  const hidden = new Set(((await get("/api/excluded-tickers/workbook").catch(() => null))?.tickers ?? []).map((t: string) => t.toUpperCase()));
  const all: string[] = (await ds.getTickers()).map((m: any) => String(m.ticker).toUpperCase()).filter((t: string) => !hidden.has(t));
  const got = new Map<string, DataFile["bars"][number]>();
  let store = 0, workbook = 0, next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < all.length) {
      const t = all[next++];
      let pts = await fetchChartBars(t).catch(() => null);
      if (pts?.length) store++;
      else { pts = await ds.getOhlcData(t).catch(() => []); if (pts.length) workbook++; }
      const ok = (pts ?? []).filter((p) => typeof p.time === "string" && p.close > 0);
      if (ok.length) got.set(t, [ok.map((p) => p.time.slice(0, 10)), ok.map((p) => sig(p.open)), ok.map((p) => sig(p.high)), ok.map((p) => sig(p.low)), ok.map((p) => sig(p.close))]);
    }
  }));
  const names = all.filter((t) => got.has(t));
  console.log(`mode ${status.mode}; dates ${dates[0]} … ${dates[dates.length - 1]}; workbook ${all.length} names (${hidden.size} hidden), ${names.length} with bars (${store} the store's, ${workbook} the workbook's)`);
  const after = await stores();
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
  console.log(`saved data: ${before.size} entries before, ${after.size} after, ${changed.length} changed`);
  if (refused.length) console.log(`refused ${refused.length} requests: ${[...new Set(refused.map(route))].slice(0, 5).join(" | ")}`);
  fs.writeFileSync(file, JSON.stringify({ source: base, mode: status.mode, dates, names, bars: names.map((t) => got.get(t)!) } satisfies DataFile));
}

// ── synth ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** 30 names over 12 years of weekdays, random walks with spells of drift: the setup should have no record. */
function synth(file: string) {
  let seed = 17;
  const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const dates: string[] = [];
  for (let t = Date.parse("2014-01-01T00:00:00Z"); dates.length < 3000; t += DAY) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) dates.push(new Date(t).toISOString().slice(0, 10));
  }
  const N = 30;
  const names = Array.from({ length: N }, (_, i) => `S${String(i).padStart(2, "0")}`);
  const bars = names.map((_, i): DataFile["bars"][number] => {
    let c = 30 + i, drift = 0;
    const start = i < 5 ? 300 + i * 100 : 0;
    const out: DataFile["bars"][number] = [[], [], [], [], []];
    dates.forEach((d, t) => {
      if (t % 90 === 0) drift = (r() - 0.5) * 0.004;
      const o = c * (1 + (r() - 0.5) * 0.006);
      c = Math.max(1, o * (1 + drift + (r() - 0.5) * 0.03));
      if (t < start) return;
      out[0].push(d); out[1].push(sig(o)); out[2].push(sig(Math.max(o, c) * (1 + r() * 0.01))); out[3].push(sig(Math.min(o, c) * (1 - r() * 0.01))); out[4].push(sig(c));
    });
    return out;
  });
  fs.writeFileSync(file, JSON.stringify({ source: "synth", mode: "synth", dates, names, bars } satisfies DataFile));
  console.log(`synth: ${N} names, ${dates.length} sessions, ${dates[0]} … ${dates[dates.length - 1]}`);
}

// ── run ──────────────────────────────────────────────────────────────────────────────────────────────────────────
async function run(file: string, out: string) {
  if (!(await engineOnNode())) throw new Error("the indicator engine did not start");
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as DataFile;
  const bars: OhlcBar[][] = data.bars.map(([d, o, h, l, c]) => d.map((time, i) => ({ time, open: o[i], high: h[i], low: l[i], close: c[i] })));
  console.log(`${data.mode}: ${data.names.length} names, ${data.dates.length} sessions on the axis`);
  const t0 = Date.now();
  const res = runHarsiStudy({ dates: data.dates, names: data.names, bars, onProgress: (m) => console.log(`  ${m}`) });
  console.log(`  done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  fs.writeFileSync(out, JSON.stringify({ source: data.source, mode: data.mode, rule: HARSI_RULE, ...res }, null, 1));
}

// ── report ───────────────────────────────────────────────────────────────────────────────────────────────────────
function report(out: string) {
  const r = JSON.parse(fs.readFileSync(out, "utf8")) as StudyResultH & { mode: string };
  const f = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
  const pct = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : `${x >= 0 ? "+" : ""}${(100 * x).toFixed(d)}%`);
  console.log(`\n${r.mode}: ${r.names} names, ${r.pairs} ordered pairs, ${r.dates} week-ends ${r.from} … ${r.to}\n`);
  console.log("| Charts | Side | Parts | Horizon | Mean outcome | t | 1st half (t) | 2nd half (t) | Dates in setup | Setups | Beat 0 | Per date | Verdict |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const row of r.rows) {
    const s = row.summary;
    console.log(`| ${row.kind === "names" ? "names (vs the mean)" : "pairs (ratio)"} | ${row.side} | ${row.which === "setup" ? "all four" : "weekly three"} | ${row.h === 21 ? "1 month" : "3 months"} | ${pct(s.mean)} | ${f(s.t)} | ${pct(s.mean1)} (${f(s.t1)}) | ${pct(s.mean2)} (${f(s.t2)}) | ${s.dates} | ${s.setups} | ${f(100 * s.hit, 0)}% | ${f(s.perDate, 1)} | ${row.verdict ?? ""} |`);
  }
  console.log("\n| Score's rank correlation with the names' outcomes | Mean | t | 1st half (t) | 2nd half (t) | Dates |");
  console.log("|---|---|---|---|---|---|");
  for (const x of r.ic) console.log(`| ${x.h === 21 ? "1 month" : "3 months"} | ${f(x.summary.mean, 3)} | ${f(x.summary.t)} | ${f(x.summary.mean1, 3)} (${f(x.summary.t1)}) | ${f(x.summary.mean2, 3)} (${f(x.summary.t2)}) | ${x.summary.dates} |`);
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === "load") await load(a, b);
else if (cmd === "synth") synth(a);
else if (cmd === "run") await run(a, b);
else if (cmd === "report") report(a);
else { console.error("load <vizBase> <file> | synth <file> | run <file> <out.json> | report <out.json>"); process.exit(2); }
