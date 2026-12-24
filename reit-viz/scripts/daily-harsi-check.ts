// Daily Ranks' ninth way of judging, your HARSI pullback (docs/long-short-candidates-plan.md §14.4, F4b), on prod's
// data: runs the nightly worker's own code (lib/dailyRankRun.ts) on the workbook's names, as a new setup would on its
// first night (60 days filled in, the 10-year test), and holds its newest list to the Book's HARSI judge asked about
// the same day (POST /api/harsi-setup): each name's reading against cash, and its margin over every other name.
// Read-only: GETs, and the two read POSTs the run and the check make. Prints counts, dates and statistics only, never a
// name. Saves nothing: the lists stay in this process.
//
//   VIZ_PASSWORD=… npx tsx --tsconfig tsconfig.json scripts/daily-harsi-check.ts <vizBase>
import { engineOnNode } from "../server/engine";
import { route, scrub } from "./ci-redact.ts";

const READ_POSTS = new Set(["/api/yahoo-prices/bars", "/api/harsi-setup"]);

async function main() {
  const base = (process.argv[2] ?? "").replace(/\/$/, "");
  if (!base) throw new Error("usage: daily-harsi-check.ts <vizBase>");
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
  Object.setPrototypeOf((globalThis as any).window, globalThis);
  const refused: string[] = [];
  const posts = new Map<string, number>();
  (globalThis as any).fetch = (u: any, init?: any) => {
    const url = typeof u === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? new URL(u, `${base}/`).href : String(u);
    const method = String(init?.method ?? "GET").toUpperCase();
    const path = url.startsWith(`${base}/`) ? new URL(url).pathname : "";
    if (!path || (method !== "GET" && !(method === "POST" && READ_POSTS.has(path)))) {
      refused.push(`${method} ${path || "elsewhere"}`);
      return Promise.reject(new Error(`refused ${method}`));
    }
    if (method === "POST") posts.set(path, (posts.get(path) ?? 0) + 1);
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
  const mode = ((await get("/api/data-mode").catch(() => null)) as any)?.active ?? "factset";
  localStorage.setItem("reit-viz:data-mode", mode);

  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start");
  const { runDailySetup } = await import("../client/src/lib/dailyRankRun");
  const { DAILY_METHODS, judgingOf, setupHash } = await import("../client/src/lib/dailyRank");
  const { HARSI_METHOD_ID } = await import("../client/src/lib/dailyHarsi");
  const { setupScore } = await import("../client/src/lib/harsiSetup");
  const { nextNyseTradingDay } = await import("../shared/usMarketCalendar");

  const spec = { group: { kind: "workbook" as const }, groupLabel: "Workbook", judging: judgingOf(DAILY_METHODS.find((m) => m.id === HARSI_METHOD_ID)!), within: null, smooth: 1 };
  const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  const now = { date: `${ny.getFullYear()}-${String(ny.getMonth() + 1).padStart(2, "0")}-${String(ny.getDate()).padStart(2, "0")}`, mins: ny.getHours() * 60 + ny.getMinutes() };
  const t0 = Date.now();
  const out = await runDailySetup({ spec, hash: setupHash(spec), now, nextSession: nextNyseTradingDay, have: [], test: true });
  const secs = (Date.now() - t0) / 1000;

  const lines: string[] = [];
  const say = (s: string) => { lines.push(s); console.log(s); };
  let fails = 0;
  const check = (name: string, ok: boolean, detail = "") => { if (!ok) fails++; say(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };

  const last = out.runs[out.runs.length - 1];
  const rows = last.names;
  const n = rows.length + out.dropped.length;
  say(`mode ${mode}; ${n} names asked, ${rows.length} ranked on ${last.date} (${last.kind}), ${out.dropped.length} left out`);
  const why = new Map<string, number>();
  for (const d of out.dropped) { const w = d.why.replace(/\d{4}-\d{2}-\d{2}/g, "<date>").replace(/\d+ days/g, "<n> days"); why.set(w, (why.get(w) ?? 0) + 1); }
  for (const [w, c] of why) say(`  left out: ${c} × ${scrub(w, 120)}`);
  say(`lists: ${out.runs.length} (${out.runs[0].date} … ${last.date}); pairs on the newest ${last.pairs.toLocaleString()}`);
  say(`time: ${secs.toFixed(0)} s (load ${(out.ms.load / 1000).toFixed(0)} s, score incl. candles ${(out.ms.score / 1000).toFixed(0)} s, record and test ${(out.ms.test / 1000).toFixed(0)} s)`);
  const perPair = out.ms.score / Math.max(1, last.pairs);
  say(`about ${perPair.toFixed(1)} ms a pair: 200 names (19,900 pairs) ≈ ${((perPair * 19900) / 60000).toFixed(1)} min`);

  check("the run ranked the workbook with your HARSI pullback", rows.length >= 3 && out.runs.length > 1, `${rows.length} ranked, ${out.runs.length} lists`);
  check("places run 1..N", rows.every((r, i) => r.r === i + 1));
  const readings = rows.filter((r) => r.a !== null);
  check("each name has its own chart's reading in quarters", readings.length >= rows.length * 0.9 && readings.every((r) => r.a! % 25 === 0 && Math.abs(r.a!) <= 100), `${readings.length} of ${rows.length}`);

  // The Book's judge asked about the newest list's day: every name's own chart and every pair's, one chart a pair as
  // the run reads it (the alphabetically first ÷ the other).
  const names = rows.map((r) => r.t);
  const pairs: [string, string][] = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push(names[i] < names[j] ? [names[i], names[j]] : [names[j], names[i]]);
  const ask = async (charts: string[][]) => {
    const all: any[] = [];
    for (let k = 0; k < charts.length; k += 1000) {
      const r = await fetch("/api/harsi-setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ charts: charts.slice(k, k + 1000), asOf: last.date }) });
      if (!r.ok) throw new Error(`POST /api/harsi-setup: HTTP ${r.status}`);
      all.push(...((await r.json()) as any).answers);
    }
    return all;
  };
  const own = await ask(names.map((t) => [t]));
  const pa = await ask(pairs);
  let ownSame = 0, ownRead = 0;
  names.forEach((t, i) => {
    const v = setupScore(own[i].reading);
    const want = v === v ? Math.round(100 * v) : null;
    const got = rows[i].a;
    if (want !== null) ownRead++;
    if (want === got) ownSame++;
  });
  // Knife-edge readings may differ: the run reads each name's candles from 2010, the judge its last ten years, and the
  // two agree to about 1e-9 by then. A real difference (a chart read the wrong way round) moves most of them.
  const most = Math.ceil(0.95 * names.length);
  check("each name's reading is the Book's judge's on its own chart that day", ownSame >= most, `${ownSame} of ${names.length} the same (${ownRead} read by the judge)`);
  // Each name's margin: the mean of its pairs' scores, + where it is ahead (rankGroup's mean with confidence 1).
  const idx = new Map(names.map((t, i) => [t, i]));
  const sum = new Float64Array(names.length), cnt = new Float64Array(names.length);
  let pairRead = 0, setups = 0;
  pairs.forEach(([a, b], q) => {
    const v = setupScore(pa[q].reading);
    if (!(v === v)) return;
    pairRead++;
    if (Math.abs(v) === 1) setups++;
    const i = idx.get(a)!, j = idx.get(b)!;
    sum[i] += v; cnt[i]++; sum[j] -= v; cnt[j]++;
  });
  let sSame = 0, worst = 0;
  names.forEach((_, i) => {
    const want = cnt[i] ? Math.round(1000 * (sum[i] / cnt[i])) / 10 : 0;
    const d = Math.abs(want - rows[i].s);
    worst = Math.max(worst, d);
    if (d <= 0.1001) sSame++;
  });
  say(`the judge read ${pairRead.toLocaleString()} of ${pairs.length.toLocaleString()} pair charts that day; ${setups} in a full setup (either side)`);
  check("each name's margin is the mean of the Book's judge's pair readings that day", sSame >= most, `${sSame} of ${names.length} within 0.1, its rounding (largest gap ${worst.toFixed(2)})`);
  const s = rows.map((r) => r.s);
  check("margins in −100 … +100, the list ordered by them", s.every((v) => v >= -100 && v <= 100) && s.every((v, i) => i === 0 || v <= s[i - 1] + 1e-9));

  // The setup's own 10-year test, as the Record tab would show it (no verdict here: this is the page's test, shown for
  // what it is).
  const t = out.test;
  if (t) {
    const f = (x: { t: number | null; v: number | null; n: number }) => `${x.v === null ? "—" : x.v.toFixed(4)} (t ${x.t === null ? "—" : x.t.toFixed(2)}, ${x.n} months)`;
    say(`the 10-year test: ${t.names} names, ${t.months} month-ends, ${t.from} … ${t.to}`);
    say(`  next month: rank correlation ${f(t.h21.pair.ic)}; top fifth − bottom ${f(t.h21.pair.fifths)}`);
    say(`  next 3 months: rank correlation ${f(t.h63.pair.ic)}; top fifth − bottom ${f(t.h63.pair.fifths)}`);
    say(`  own chart, next month: up − down ${f(t.h21.alone.diff)}; up ${t.h21.alone.up.n}, down ${t.h21.alone.down.n}`);
    if (t.sizing) say(`  sized by rank, a year after costs: ${f(t.sizing.ranked)}; less equal weights ${f(t.sizing.diff)}`);
  }
  check("the 10-year test ran", !!t && t.months >= 24, t ? `${t.months} months` : "none");

  const after = await stores();
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
  say(`read POSTs: ${[...posts].map(([p, c]) => `${p} ×${c}`).join(", ") || "none"}; refused: ${refused.length} (${[...new Set(refused.map(route))].join(", ")})`);
  check("saved state unchanged (kv and workspaces)", changed.length === 0 && refused.length === 0, `${before.size} → ${after.size}, ${changed.length} changed`);
  say(fails ? `${fails} FAILED` : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error(`FAILED: ${e?.message ?? e}`); process.exit(1); });
