// The Price sources report on prod (docs/indicator-gaps-plan.md §3.3, step 2; server/priceCompare): Charts'
// daily bars against the alert price database's, for every name both hold.
//   node scripts/price-sources-check.mjs [vizBase]
// With the site login on, set VIZ_PASSWORD. CI runs it as verify-prod.yml what=prices.
// PRICES_ACTION=run starts a run first and waits for it (the run only writes its own report);
// PRICES_ACTION=server skips the browser.
// Counts only: the repository is public, so no ticker or symbol is printed. The names themselves are in
// Data Management's "Price sources" panel. Read-only in the browser: every non-GET under /api is refused.
// /api/kv, /api/workspaces and the alert count are compared before and after.
import { createRequire } from "module";

const BASE = (process.argv[2] || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const ACTION = process.env.PRICES_ACTION || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let SESSION = "";
if (process.env.VIZ_PASSWORD) {
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  SESSION = ((r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session=")) ?? "").slice("viz_session=".length);
  if (!r.ok || !SESSION) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
}
const headers = SESSION ? { cookie: `viz_session=${SESSION}` } : {};
const get = async (p) => { const res = await fetch(BASE + p, { headers }); return { status: res.status, body: await res.json().catch(() => null) }; };
const post = async (p, body) => {
  const res = await fetch(BASE + p, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: { error: text.slice(0, 200) } }; }
};

async function snapshot() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const j = (await get(p)).body;
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort();
    } catch (e) { out[p] = [`unreadable: ${e.message}`]; }
  }
  return out;
}
const alertCount = async () => (await post("/api/sa/alert-actions/listAlertsPaginated", { args: [1, 1] })).body?.result?.totalCount ?? null;

const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };
const before = await snapshot();
const alertsBefore = await alertCount();

let a = await get("/api/price-sources");
check("the report's route answers", a.status === 200 && a.body?.mode, `HTTP ${a.status}${a.body?.mode ? `, ${a.body.mode} data, nightly ${a.body.scheduled ? "on" : "off"}` : ""}`);
if (a.status !== 200) { await finish(); }

if (ACTION === "run") {
  const t0 = Date.now();
  const s = await post("/api/price-sources/run");
  check("a run starts", s.status === 202 && s.body?.running, `HTTP ${s.status}${s.body?.started === false ? " (one was already running)" : ""}`);
  let last = 0;
  for (;;) {
    await sleep(15_000);
    a = await get("/api/price-sources");
    const r = a.body?.running;
    if (!r) break;
    if (Date.now() - last > 60_000) { console.log(`  … ${r.done}/${r.total} names after ${Math.round((Date.now() - t0) / 1000)} s`); last = Date.now(); }
    if (Date.now() - t0 > 25 * 60_000) { check("the run finishes within 25 minutes", false, `${r.done}/${r.total}`); await finish(); }
  }
  console.log(`  the run took ${Math.round((Date.now() - t0) / 1000)} s`);
}

const rep = a.body?.report;
check("there is a report", !!rep, rep ? "" : "none yet");
if (!rep) await finish();
const age = (Date.now() - Date.parse(rep.ranAt)) / 3_600_000;
check("the report is from the last 30 hours", age < 30, `${age.toFixed(1)} h old, took ${Math.round(rep.tookMs / 1000)} s`);
check("its last run didn't fail", !rep.lastError || Date.parse(rep.lastError.at) < Date.parse(rep.ranAt), rep.lastError ? rep.lastError.message.slice(0, 160) : "");
const c = rep.counts;
check("it compared names from both of Charts' sources", c.names >= 1000 && c.workbook > 0 && c.yahoo > 0, `${c.names} names: ${c.workbook} workbook, ${c.yahoo} Yahoo`);
console.log(`  agree ${c.agree} · a day over 1% ${c.over1} · flagged ${c.flagged} · missing days on Charts ${c.alertOnly} · no shared day ${c.noOverlap}`);
console.log(`  flags: units ${c.flags.units}, scale ${c.flags.scale}, level change ${c.flags.step}, one side stops ${c.flags.stops}`);
console.log(`  no bars on Charts' side ${rep.noCharts.length} · no bars in the alert database ${rep.noAlert.length}`);
// Yahoo's stand-ins (server/yahooStandIns.ts) filled from the alert database since the server started.
const si = (await get("/api/source-health")).body?.yahooFetches?.standIns;
if (si) console.log(`  Yahoo stand-ins since the server started: ${si.filled} bars filled from the alert database, ${si.refused} runs left (sources disagree), ${si.asked} lookups, ${si.failed} failed`);

// Aggregates over every row, without names: by Charts' source and by the alert symbol's exchange suffix.
const all = (await get("/api/price-sources?all=1")).body?.report?.rows ?? [];
check("?all=1 lists every compared name", all.length === c.names, `${all.length} rows`);
const issue = (r) => r.flags.length > 0 || r.over1 > 0 || r.alertOnly > 0;
const suffix = (s) => (/\.([A-Z]{1,3})$/.exec(s)?.[1] ?? (/-UN\.TO$/.test(s) ? "TO" : "US/none"));
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : "—");
const groups = new Map();
for (const r of all) {
  for (const key of [`source ${r.charts}`, `exchange ${suffix(r.symbol)}`]) {
    const g = groups.get(key) ?? { names: 0, issues: 0, over1: 0, daysOver1: 0, shared: 0, flags: {}, latestOff: 0, alertOnly: 0, offAxis: 0, chartsOnly: 0, hl: 0, hlOver1: 0 };
    g.names++;
    if (issue(r)) g.issues++;
    if (r.over1 > 0) g.over1++;
    g.daysOver1 += r.over1;
    g.shared += r.shared;
    g.alertOnly += r.alertOnly;
    g.offAxis += r.offAxis;
    g.chartsOnly += r.chartsOnly;
    g.hl += r.hl.checked;
    g.hlOver1 += r.hl.over1;
    if (r.latest && Math.abs(r.latest.pct) > 0.1) g.latestOff++;
    for (const f of r.flags) g.flags[f.kind] = (g.flags[f.kind] ?? 0) + 1;
    groups.set(key, g);
  }
}
const rows = [...groups.entries()].sort((x, y) => (x[0].startsWith("source") === y[0].startsWith("source") ? y[1].names - x[1].names : x[0].startsWith("source") ? -1 : 1));
console.log("  group: names · any issue · a day over 1% · shared days over 1% · newest day off by >0.1% · missing on Charts / off its axis / only on Charts · highs/lows over 1% · flags");
for (const [k, g] of rows.slice(0, 40)) {
  const flags = Object.entries(g.flags).map(([f, n]) => `${f} ${n}`).join(", ") || "none";
  console.log(`  ${k}: ${g.names} · ${pct(g.issues, g.names)} · ${pct(g.over1, g.names)} · ${pct(g.daysOver1, g.shared)} · ${pct(g.latestOff, g.names)} · ${g.alertOnly}/${g.offAxis}/${g.chartsOnly} · ${pct(g.hlOver1, g.hl)} · ${flags}`);
}
const wb = all.filter((r) => r.tail);
if (wb.length) {
  const sh = wb.reduce((s, r) => s + r.tail.shared, 0), o1 = wb.reduce((s, r) => s + r.tail.over1, 0);
  console.log(`  workbook names after the workbook (the price extension's days): ${wb.length} names, ${sh} shared days, ${pct(o1, sh)} over 1%`);
}

// Bars under the wrong date: on an exchange where many shared days differ, sample a few names' days and
// count how often the alert database's close is Charts' close from the day before (dated a day late) or
// the day after (a day early). Counts only.
const near = (x, y) => x > 0 && y > 0 && Math.abs(x / y - 1) < 0.001;
for (const [k, g] of rows.filter(([k, g]) => k.startsWith("exchange") && g.shared && g.daysOver1 / g.shared >= 0.05).slice(0, 10)) {
  const sample = all.filter((r) => `exchange ${suffix(r.symbol)}` === k && r.over1 > 0).slice(0, 5);
  let pairs = 0, late = 0, early = 0;
  for (const r of sample) {
    const d = (await get(`/api/price-sources/name/${encodeURIComponent(r.ticker)}`)).body;
    const list = d?.days?.list ?? [];
    for (let i = 1; i < list.length; i++) {
      const gap = (Date.parse(list[i].date) - Date.parse(list[i - 1].date)) / 86_400_000;
      if (gap > 4) continue;
      pairs++;
      if (near(list[i].alert, list[i - 1].charts)) late++;
      if (near(list[i].charts, list[i - 1].alert)) early++;
    }
  }
  console.log(`  dates on ${k}: ${sample.length} names, ${pairs} pairs of neighbouring days that differ: alert close = Charts' the day before ${pct(late, pairs)}, = Charts' the day after ${pct(early, pairs)}`);
}

// One name's days through the drill-down (which name is not printed).
const first = all.find(issue) ?? all[0];
if (first) {
  const d = await get(`/api/price-sources/name/${encodeURIComponent(first.ticker)}`);
  check("one name's days come back", d.status === 200 && d.body?.row && (Array.isArray(d.body?.days?.list) || d.body?.error), `HTTP ${d.status}${d.body?.days ? `, ${d.body.days.list.length} days over 0.1%` : d.body?.error ? `, ${d.body.error}` : ""}`);
}

if (ACTION !== "server") {
  const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--no-sandbox", "--no-first-run"] });
  const errors = [];
  const refused = [];
  try {
   try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1400 });
    if (SESSION) {
      const u = new URL(BASE);
      await page.browserContext().setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
    }
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    const cdp = await page.createCDPSession();
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
    cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
      const p = new URL(request.url).pathname;
      const ok = request.method === "GET" || request.method === "HEAD" || (request.method === "POST" && (/^\/api\/batch-[a-z-]+$/.test(p) || /\/api\/sa\/[^/]+\/(list|get|search)[^/?]*$/.test(p)));
      if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
      refused.push(`${request.method} ${p}`);
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    });
    // The app reloads itself once to apply the saved workspace: every step tolerates a page going away mid-step.
    const clickIn = (sel) => page.evaluate((q) => { const el = document.querySelector(q); if (el) el.click(); return !!el; }, sel).catch(() => false);
    const has = (sel) => page.evaluate((q) => !!document.querySelector(q), sel).catch(() => false);
    const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await page.evaluate(fn).catch(() => null); if (v) return v; await sleep(400); } return null; };
    await page.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForNavigation({ timeout: 20_000, waitUntil: "domcontentloaded" }).catch(() => {});
    let toggle = false;
    for (let i = 0; i < 30 && !toggle; i++) {
      toggle = await has('[data-testid="price-sources-toggle"]');
      if (!toggle) { await clickIn('[data-testid="data-manager-btn"]'); await sleep(2000); }
    }
    check("Data Management has the Price sources panel", toggle);
    if (toggle) {
      // The open state rides the workspace, which may load after the page and close the panel again: reopen until it stays.
      for (let i = 0; i < 10; i++) {
        if (await has('[data-testid="price-sources-body"]')) {
          await sleep(1500);
          if (await has('[data-testid="price-sources-body"]')) break;
        }
        if (!(await has('[data-testid="price-sources-toggle"]'))) await clickIn('[data-testid="data-manager-btn"]');
        await clickIn('[data-testid="price-sources-toggle"]');
        await sleep(1500);
      }
      const shown = await waitFor(() => {
        const counts = document.querySelector('[data-testid="price-sources-counts"]')?.textContent ?? "";
        const n = document.querySelectorAll('[data-testid="price-sources-row"]').length;
        return counts && n ? { counts, n } : null;
      }, 60_000);
      const names = shown && /([\d,]+) names/.exec(shown.counts)?.[1]?.replace(/,/g, "");
      check("the panel shows the report's counts and its names", shown && Number(names) === c.names, shown ? `${names} names, ${shown.n} rows shown` : "nothing shown");
      if (shown) {
        await clickIn('[data-testid="price-sources-row"]');
        const detail = await waitFor(() => {
          const t = document.querySelector('[data-testid="price-sources-detail"]')?.textContent ?? "";
          return /compared/.test(t) ? t.length : null;
        }, 60_000);
        check("a name opens its days", !!detail);
      }
    }
   } catch (e) {
    check("the panel's steps ran", false, String(e?.message ?? e).slice(0, 160));
   }
  } finally {
    await browser.close();
  }
  check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  if (refused.length) console.log(`  refused (blocked, never sent): ${[...new Set(refused)].join(", ")}`);
}
await finish();

async function finish() {
  const after = await snapshot();
  for (const k of Object.keys(before)) {
    const changed = after[k].filter((x) => !before[k].includes(x));
    check(`${k} unchanged`, changed.length === 0, changed.length ? `changed: ${changed.length} entries` : `${before[k].length} entries`);
  }
  const alertsAfter = await alertCount();
  check("no alerts created", alertsBefore !== null && alertsBefore === alertsAfter, `${alertsBefore} before, ${alertsAfter} after`);
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
