// One-off prod probe (throwaway branch, never merged): one price source step 5 part 2, the research pages on the
// store's prices (the switch on), with step 4 part 1's checks of the engine. Four optimizers run one name in their workers, once with the engine and once with engine.wasm blocked (the
// TypeScript, as before the release): each finishes with results both ways, the workers start the engine (and say so
// when they can't), and the server computes an on-demand Chart says reading. Prints counts only.
import { createRequire } from "module";
const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
const cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
if (!r.ok || !cookie) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
const SESSION = cookie.slice("viz_session=".length);
const getJson = async (p) => (await fetch(BASE + p, { headers: { cookie: `viz_session=${SESSION}` } })).json();

async function snapshot() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const j = await getJson(p);
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort();
    } catch (e) { out[p] = [`unreadable: ${e.message}`]; }
  }
  return out;
}
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };
const before = await snapshot();

// A workbook name with a long daily history, picked the same way each run, never printed.
const list = await getJson("/api/tickers");
const names = [...new Set(list.map((t) => (typeof t === "string" ? t : t?.ticker ?? t?.id)).filter((t) => typeof t === "string"))].sort();
let NAME = null, nBars = 0;
for (let k = 0; k < names.length && !NAME; k += Math.max(1, Math.floor(names.length / 25))) {
  const d = await getJson(`/api/yahoo-prices/${encodeURIComponent(names[k])}`).catch(() => null);
  if ((d?.dates?.length ?? 0) >= 2000) { NAME = names[k]; nBars = d.dates.length; }
}
check("a name with 2,000+ daily bars", !!NAME, NAME ? `${nBars} bars` : "none found");
// One price source step 5 part 2: with the switch on, the hub answers this name from the store.
{
  const d = NAME ? await getJson(`/api/yahoo-prices/${encodeURIComponent(NAME)}`).catch(() => null) : null;
  check("its bars come from the store (the price source switch on)", d?.source === "store", `source ${d?.source ?? "Yahoo"}, from ${d?.dates?.[0]?.slice(0, 4) ?? "?"}`);
  const src = await getJson("/api/bars/source").catch(() => null);
  check("the switch is on", src?.store === true, `answered ${src?.asks?.answered ?? "?"}, not held ${src?.asks?.notHeld ?? "?"}, failed ${src?.asks?.failed ?? "?"}`);
}

// The server: an on-demand Chart says reading starts the engine in the main thread (engineOnNode); the deploy's log
// check counts "didn't start" lines afterwards.
try {
  const j = await getJson(`/api/abs-direction/symbols?s=${encodeURIComponent(NAME)}`);
  const n = Object.keys(j?.rows ?? {}).length;
  check("server: an on-demand Chart says reading", n === 1, `${n} reading`);
} catch (e) { check("server: an on-demand Chart says reading", false, e.message); }

const PAGES = [
  { label: "MA Cross", route: "#/ma-crossover", view: "ma-view-optimize", mode: "optimizer-mode-single", run: "ma-cross-run" },
  { label: "Z Optimizer", route: "#/z-optimizer", view: "z-view-optimize", mode: "optimizer-mode-single", run: "optimizer-run" },
  { label: "SlowStoch Opt", route: "#/slow-stoch-optimizer", view: "slowstoch-view-optimize", mode: "slowstoch-mode-single", run: "slowstoch-run" },
  { label: "Oscillators", route: "#/oscillators", view: "osc-view-optimize", mode: "optimizer-mode-single", run: "oscillators-run" },
];

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--no-sandbox", "--no-first-run"], protocolTimeout: 600000 });
const refused = [];
const u = new URL(BASE);

/** One page in its own profile: the write guard, engine.wasm blocked when asked. Worker consoles reach page.on("console"). */
async function openPage(blockWasm) {
  const ctx = await browser.createBrowserContext();
  await ctx.setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
  const page = await ctx.newPage();
  await page.setViewport({ width: 1600, height: 2000 });
  const log = { errors: [], notStarted: 0, workers: 0, withEngine: 0 };
  // Each worker is asked, from its start until it closes, whether the engine is in it (its globals are in the worker's
  // scope once the engine has started). Research workers close when their run ends.
  log.engineMs = [];
  page.on("workercreated", (w) => {
    log.workers++;
    const t0 = Date.now();
    void (async () => {
      for (let i = 0; i < 400; i++) {
        const v = await w.evaluate(() => typeof globalThis.vizEngineSeries === "function").catch(() => null);
        if (v === null) return;
        if (v) { log.withEngine++; log.engineMs.push(Date.now() - t0); return; }
        await sleep(25);
      }
    })();
  });
  page.on("pageerror", (e) => log.errors.push(`pageerror: ${e.message.slice(0, 160)}`));
  page.on("console", (m) => {
    const t = m.text();
    if (/indicator engine didn't start/.test(t)) { log.notStarted++; return; }
    if (m.type() !== "error" || /ERR_BLOCKED_BY_CLIENT|Failed to fetch|Failed to load resource/.test(t)) return;
    log.errors.push(`console: ${t.slice(0, 160)}`);
  });
  const cdp = await page.createCDPSession();
  const patterns = [{ urlPattern: "*/api/*", requestStage: "Request" }];
  if (blockWasm) patterns.push({ urlPattern: "*.wasm*", requestStage: "Request" });
  await cdp.send("Fetch.enable", { patterns });
  cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const url = new URL(request.url);
    if (blockWasm && url.pathname.endsWith(".wasm")) return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    const p = url.pathname;
    const ok = request.method === "GET" || request.method === "HEAD" ||
      (request.method === "POST" && (/^\/api\/batch-[a-z-]+$/.test(p) || /\/api\/sa\/[^/]+\/(list|get|search)[^/?]*$/.test(p)));
    if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
    refused.push(`${request.method} ${p}`);
    return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
  return { ctx, page, log };
}
const waitFor = async (page, fn, ms, what, arg) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn, arg).catch(() => null);
    if (v) return v;
    await sleep(400);
  }
  throw new Error(`timed out: ${what}`);
};
const click = (page, id) => page.evaluate((id) => { const b = document.querySelector(`[data-testid="${id}"]`); if (!b) return false; b.click(); return true; }, id);
const busy = (page) => page.evaluate(() => [...document.querySelectorAll("button")].some((b) => /^(Cancel|Stop|Running|Scanning|Optimizing)/i.test(b.innerText.trim()) && !b.disabled && b.offsetParent));
const resultRows = (page) => page.evaluate(() => [...document.querySelectorAll("#root table tbody tr")].filter((e) => e.offsetParent && e.querySelectorAll("td").length >= 3).map((e) => e.innerText.replace(/\s+/g, " ").trim()));

/** Runs one page's optimizer on NAME: rows, ms, and the first rows' text (compared, never printed). */
async function runPage(page, p) {
  await page.goto(`${BASE}/${p.route}`, { waitUntil: "domcontentloaded", timeout: 90000 }).catch(() => {});
  // Each page opens on its Evaluate view: the optimizer's controls are on Optimize.
  await waitFor(page, (id) => !!document.querySelector(`[data-testid="${id}"]`), 90000, `${p.label} mounted`, p.view);
  await click(page, p.view);
  await waitFor(page, (id) => !!document.querySelector(`[data-testid="${id}"]`), 30000, `${p.label}'s Optimize view`, p.mode);
  await click(page, p.mode); await sleep(800);
  await waitFor(page, (id) => !!document.querySelector(`[data-testid="${id}"]`), 30000, `${p.label}'s run button`, p.run);
  const ok = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('[data-testid="input-ticker-unified"],[data-testid="optimizer-ticker"]')].filter((e) => e.offsetParent && !e.disabled);
    if (!inputs.length) return false;
    inputs[0].setAttribute("data-probe-pick", "1");
    return true;
  });
  if (!ok) throw new Error(`${p.label}: no ticker picker`);
  const input = await page.$('[data-probe-pick="1"]');
  await input.click(); await sleep(200);
  await page.keyboard.down("Control"); await page.keyboard.press("KeyA"); await page.keyboard.up("Control");
  await page.keyboard.type(NAME, { delay: 25 }); await sleep(700);
  await page.keyboard.press("ArrowDown"); await sleep(150); await page.keyboard.press("Enter"); await sleep(800);
  const before = (await resultRows(page)).length;
  const t0 = Date.now();
  if (!(await click(page, p.run))) throw new Error(`${p.label}: no run button`);
  // Done: not busy, more rows than before, and the same rows for five polls running (0.5 s). The time is the streak's
  // first poll.
  let ms = 0, last = "", streak = 0;
  for (let t = Date.now(); Date.now() - t < 300000; await sleep(100)) {
    const st = await page.evaluate(() => {
      const busy = [...document.querySelectorAll("button")].some((b) => /^(Cancel|Stop|Running|Scanning|Optimizing)/i.test(b.innerText.trim()) && !b.disabled && b.offsetParent);
      const rows = [...document.querySelectorAll("#root table tbody tr")].filter((e) => e.offsetParent && e.querySelectorAll("td").length >= 3);
      return { busy, n: rows.length, sig: rows.slice(0, 10).map((e) => e.innerText).join("|") };
    });
    const key = `${st.n}:${st.sig}`;
    if (!st.busy && st.n > before && key === last) { if (++streak >= 5) break; }
    else { streak = 0; ms = Date.now() - t0; last = key; }
  }
  const rows = await resultRows(page);
  return { n: rows.length - before, ms, top: rows.slice(0, 10) };
}

async function pass(blockWasm) {
  const { ctx, page, log } = await openPage(blockWasm);
  const out = {};
  for (const p of PAGES.slice(0, process.env.PROBE_DIAG ? 1 : PAGES.length)) {
    try { out[p.label] = await runPage(page, p); }
    catch (e) { out[p.label] = { n: 0, ms: 0, top: [], error: e.message }; }
  }
  const state = await page.evaluate(() => window.__vizEngine?.state).catch(() => null);
  await ctx.close();
  return { out, log, state };
}

if (process.env.PROBE_DIAG) {
  // Where a page lands: the hash, the title, and the code's test ids (no data).
  const { ctx, page } = await openPage(false);
  for (const p of PAGES.slice(0, 2)) {
    await page.goto(`${BASE}/${p.route}`, { waitUntil: "domcontentloaded", timeout: 90000 }).catch((e) => console.log("goto:", e.message));
    for (const wait of [5000, 20000, 40000]) {
      await sleep(wait);
      const d = await page.evaluate(() => ({
        href: location.pathname + location.hash,
        title: document.title,
        h2: [...document.querySelectorAll("h1,h2")].map((e) => e.innerText.slice(0, 40)).slice(0, 4),
        ids: [...new Set([...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid").replace(/[A-Z0-9.^/-]{2,}$/, "*")))].slice(0, 40),
        n: document.querySelectorAll("[data-testid]").length,
        root: document.getElementById("root")?.childElementCount ?? -1,
      })).catch((e) => ({ error: e.message }));
      console.log(`  diag ${p.label} +${wait / 1000}s:`, JSON.stringify(d));
    }
  }
  await ctx.close();
}

if (process.env.PROBE_ZREPEAT) {
  // The Z Optimizer four times in one page, each way: each run timed in the page, from its Cancel button appearing to
  // its going (a MutationObserver), and each worker from its creation to having the engine.
  const zp = PAGES[1];
  for (const blockWasm of [false, true, false, true]) {
    const { ctx, page, log } = await openPage(blockWasm);
    const times = [];
    try {
      await runPage(page, zp);
      for (let k = 0; k < 4; k++) {
        await page.evaluate(() => {
          window.__zrun = { start: performance.now(), on: null, off: null };
          const mo = new MutationObserver(() => {
            const has = !!document.querySelector('[data-testid="optimizer-cancel"]');
            const r = window.__zrun;
            if (has && r.on == null) r.on = performance.now();
            if (!has && r.on != null && r.off == null) { r.off = performance.now(); mo.disconnect(); }
          });
          mo.observe(document.body, { childList: true, subtree: true });
          document.querySelector('[data-testid="optimizer-run"]').click();
        });
        await waitFor(page, () => window.__zrun?.off != null, 120000, "a Z run");
        const r = await page.evaluate(() => window.__zrun);
        times.push(Math.round(r.off - r.start));
        await sleep(1500);
      }
    } catch (e) { times.push(`error: ${e.message}`); }
    console.log(`  Z ×4 ${blockWasm ? "blocked" : "engine "}: ${times.join(", ")} ms | workers ${log.workers}, with the engine ${log.withEngine}, time to engine ${log.engineMs.join(", ") || "-"} ms`);
    await ctx.close();
  }
  await browser.close();
  process.exit(0);
}

let on, off;
try {
  on = await pass(false);
  off = await pass(true);
  for (const p of PAGES.filter((q) => on.out[q.label])) {
    const a = on.out[p.label], b = off.out[p.label];
    const same = a.top.filter((t, i) => b.top[i] === t).length;
    console.log(`  ${p.label.padEnd(14)} engine ${String(a.n).padStart(5)} rows ${String(a.ms).padStart(6)} ms | blocked ${String(b.n).padStart(5)} rows ${String(b.ms).padStart(6)} ms | first ${a.top.length} rows identical: ${same}${a.error ? ` | engine: ${a.error}` : ""}${b.error ? ` | blocked: ${b.error}` : ""}`);
    check(`${p.label}: finishes with results on the engine`, !a.error && a.n > 0, `${a.n} rows`);
    check(`${p.label}: and with engine.wasm blocked (the TypeScript)`, !b.error && b.n > 0, `${b.n} rows`);
  }
  console.log(`  workers: ${on.log.workers} created, ${on.log.withEngine} with the engine | blocked: ${off.log.workers} created, ${off.log.withEngine} with the engine | main thread ${on.state} / ${off.state}`);
  check("the engine started in the page and in every worker", on.state === "on" && on.log.notStarted === 0 && on.log.workers > 0, `${on.log.notStarted} "didn't start" messages, ${on.log.workers} workers`);
  check("every research worker has the engine", on.log.workers > 0 && on.log.withEngine === on.log.workers, `${on.log.withEngine} of ${on.log.workers}`);
  check("blocked, the page and the workers say so and compute with the TypeScript", off.state === "failed" && off.log.notStarted >= 1, `${off.log.notStarted} messages`);
  check("no console or page errors", on.log.errors.length + off.log.errors.length === 0, [...on.log.errors, ...off.log.errors].slice(0, 4).join(" | "));
} catch (e) { check("the research pages", false, e.message); }

await browser.close();
const after = await snapshot();
const tried = [...new Set(refused)];
console.log(`  refused (blocked, never sent): ${tried.length ? tried.join(", ") : "none"}`);
for (const k of Object.keys(before)) {
  const changed = after[k].filter((x) => !before[k].includes(x));
  check(`${k} unchanged`, changed.length === 0, changed.length ? `${changed.length} changed` : `${before[k].length} entries`);
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
