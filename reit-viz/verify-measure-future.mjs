// Charts Measure tool → drag into the blank space past the last bar
// (docs/measure-future-plan.md). Drives headless Chrome:
//   room-ahead chips · drag N bars past the last bar (bars / projected date / target)
//   · canvas pixels drawn in the blank space · edge auto-extend · W and M axes
//   (projected date steps by week / month, never before the last bar) · all-panes
//   follower band · no console errors.
//
//   node verify-measure-future.mjs                       # local verify server (5210)
//   node verify-measure-future.mjs https://45-63-20-126.sslip.io/   # prod
//
// Write-safe: ?kiosk=1 (no AutoSaveManager) + every non-GET /api request aborted,
// GET /api/workspaces + /api/custom-charts stubbed to [] (clean default layout).
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "http://localhost:5210/").replace(/\/?$/, "/");
const IS_PROD = BASE.startsWith("https://");
const OUT = process.env.SHOTS || path.join(process.env.TEMP || ".", "verify-measure-future");
fs.mkdirSync(OUT, { recursive: true });

let fails = 0;
const check = (name, ok, detail = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: "new",
  acceptInsecureCerts: true,
  args: ["--ignore-certificate-errors", "--window-size=1700,1100"],
  defaultViewport: { width: 1700, height: 1100 },
  protocolTimeout: 180_000,
});
const page = await browser.newPage();
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e?.message ?? e)));
let aborted = 0;
await page.setRequestInterception(true);
page.on("request", (req) => {
  const u = req.url();
  if (u.includes("/api/") && req.method() !== "GET") { aborted++; return req.abort(); }
  if (req.method() === "GET" && /\/api\/(workspaces|custom-charts)(\?|$)/.test(u)) {
    return req.respond({ status: 200, contentType: "application/json", body: "[]" });
  }
  req.continue();
});

const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});

try {
  await page.goto(`${BASE}?kiosk=1`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await sleep(1500);
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
  // Same-URL re-navigation can abort on prod (ERR_ABORTED) — reload, retry once.
  for (let k = 0; k < 2; k++) {
    try { await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 }); break; }
    catch (e) { if (k) throw e; await sleep(2000); }
  }

  // ── In-page helpers (installed once) ──
  const installHelpers = () => page.evaluate(() => {
    const w = window;
    w.__mf = {
      panes() { return w.__chartsPanes ? [...w.__chartsPanes.entries()].sort((a, b) => a[0] - b[0]) : []; },
      series(chart) { try { return chart.panes()[0].getSeries(); } catch { return []; } },
      dataLen(chart) { return Math.max(0, ...this.series(chart).map((s) => { try { return s.data().length; } catch { return 0; } })); },
      // Mirror of ChartPane.measureFutureAxis: last real bar = latest series point.
      lastBar(chart) {
        let last = null;
        for (const s of this.series(chart)) {
          try { const d = s.dataByIndex(Number.MAX_SAFE_INTEGER, -1); const t = d?.time; if (typeof t === "string" && /^\d{4}-\d{2}-\d{2}/.test(t) && (!last || t > last)) last = t; } catch {}
        }
        if (!last) return null;
        const idx = chart.timeScale().timeToIndex(last, false);
        return idx == null ? null : { time: last, idx };
      },
      // Client (viewport) x of a logical index in pane `id`; y of a fraction of the pane height.
      client(id, logical, yFrac) {
        const chart = w.__chartsPanes.get(id);
        const el = document.querySelector(`[data-testid="chart-pane-${id}"]`);
        const r = el.getBoundingClientRect();
        let left = 0; try { left = chart.priceScale("left").width(); } catch {}
        const x = chart.timeScale().logicalToCoordinate(logical);
        return { x: r.left + left + x, y: r.top + r.height * yFrac, plotRight: r.left + left + chart.timeScale().width(), top: r.top, bottom: r.bottom };
      },
      range(id) { const r = w.__chartsPanes.get(id).timeScale().getVisibleLogicalRange(); return r ? { from: r.from, to: r.to } : null; },
      box(id) {
        const el = document.querySelector(`[data-testid="measure-box-${id}"]`);
        if (!el) return null;
        return { ahead: +el.dataset.ahead, proj: el.dataset.projDate, bars: +el.dataset.bars, pct: el.dataset.pct, target: el.dataset.target, text: el.innerText };
      },
      // Teal/red measurement pixels inside pane `id` between client x0..x1.
      pixels(id, x0, x1) {
        const el = document.querySelector(`[data-testid="chart-pane-${id}"]`);
        let n = 0;
        for (const c of el.querySelectorAll("canvas")) {
          const cr = c.getBoundingClientRect();
          if (!cr.width || !cr.height) continue;
          const sx = c.width / cr.width, sy = c.height / cr.height;
          const a = Math.max(0, Math.floor((x0 - cr.left) * sx)), b = Math.min(c.width, Math.ceil((x1 - cr.left) * sx));
          if (b <= a) continue;
          let img; try { img = c.getContext("2d").getImageData(a, 0, b - a, c.height).data; } catch { continue; }
          for (let i = 0; i < img.length; i += 4) {
            const [r, g, bl, al] = [img[i], img[i + 1], img[i + 2], img[i + 3]];
            if (al < 60) continue;
            const teal = Math.abs(r - 8) < 40 && Math.abs(g - 153) < 45 && Math.abs(bl - 129) < 45;
            const red = Math.abs(r - 242) < 40 && Math.abs(g - 54) < 45 && Math.abs(bl - 69) < 45;
            if (teal || red) n++;
          }
        }
        return n;
      },
    };
  });

  // ── Wait for a pane with data (click next-ticker if the default one is blank) ──
  let paneId = null;
  for (let attempt = 0; attempt < 10 && paneId == null; attempt++) {
    for (let k = 0; k < 60; k++) {
      // The app may reload itself once at boot (stale-chunk recovery after a
      // deploy, data-mode check) — a destroyed context just means "try again".
      let found = null;
      try {
        await installHelpers();
        found = await page.evaluate(() => {
          for (const [id, chart] of window.__mf.panes()) if (window.__mf.dataLen(chart) > 200 && window.__mf.lastBar(chart)) return id;
          return null;
        });
      } catch (e) {
        if (!/context was destroyed|Cannot find context|detached/i.test(String(e?.message ?? e))) throw e;
      }
      if (found != null) { paneId = found; break; }
      await sleep(500);
    }
    if (paneId == null) {
      const clicked = await page.evaluate(() => { const b = document.querySelector('[data-testid="next-ticker"]'); if (b) { b.click(); return true; } return false; });
      if (!clicked) break;
      await sleep(1500);
    }
  }
  check("a Charts pane with data loaded", paneId != null, { ticker: await page.evaluate(() => document.querySelector('[data-testid="current-ticker"]')?.textContent) });
  if (paneId == null) throw new Error("no data pane");
  await sleep(1200);

  // ── Arm Measure ──
  const armMeasure = async () => {
    if (await page.$('[data-testid="measure-clear"]')) return true;
    await page.click('[data-testid="draw-menu"]');
    await sleep(300);
    const ok = await page.evaluate(() => {
      const opt = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === "Measure");
      if (!opt) return false;
      opt.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      opt.click();
      return true;
    });
    await sleep(400);
    if (!ok || !(await page.$('[data-testid="measure-clear"]'))) {
      // Radix option fallback: keyboard select
      await page.keyboard.press("Escape").catch(() => {});
      return !!(await page.$('[data-testid="measure-clear"]'));
    }
    return true;
  };
  check("Measure armed (Clear + Room-ahead chips shown)", (await armMeasure()) && !!(await page.$('[data-testid="measure-room-250"]')));

  const last = await page.evaluate((id) => window.__mf.lastBar(window.__chartsPanes.get(id)), paneId);
  check("last bar resolved", !!last, last);

  // ── Room ahead ──
  await page.click('[data-testid="measure-room-250"]');
  await sleep(500);
  let rng = await page.evaluate((id) => window.__mf.range(id), paneId);
  check("Room +250 → visible range ends 250 bars past the last bar", rng && Math.abs(rng.to - (last.idx + 250)) <= 1.01, { to: rng?.to, want: last.idx + 250 });
  const otherIds = await page.evaluate((id) => window.__mf.panes().map(([k]) => k).filter((k) => k !== id), paneId);
  if (otherIds.length) {
    const r2 = await page.evaluate((id) => window.__mf.range(id), otherIds[0]);
    check("other panes follow the room (logical sync)", r2 && Math.abs(r2.to - rng.to) <= 1.01, { other: r2?.to, origin: rng.to });
  }
  await shot("1-room-250");

  // ── Drag from the last bar to 150 bars ahead ──
  const AHEAD = 150;
  const p1 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.5), paneId, last.idx);
  const p2 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.3), paneId, last.idx + AHEAD);
  const before = await page.evaluate((id, a, b) => window.__mf.pixels(id, a, b), paneId, p1.x + 6, p2.x + 6);
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, { steps: 6 });
  await page.mouse.move(p2.x, p2.y, { steps: 6 });
  await sleep(250);
  const box = await page.evaluate((id) => window.__mf.box(id), paneId);
  await shot("2-drag-150-ahead");
  await page.mouse.up();
  await sleep(250);
  // The browser rounds mouse x to whole pixels and bars are sub-pixel when zoomed
  // out, so the far end may land ±1 bar; the START must snap to the last bar
  // exactly (bars === ahead).
  check(`readout: ~${AHEAD} bars past the last bar, start snapped to the last bar`, box && Math.abs(box.ahead - AHEAD) <= 1 && box.bars === box.ahead, box && { ahead: box.ahead, bars: box.bars });
  const projDays = box?.proj ? (Date.parse(box.proj) - Date.parse(last.time)) / 86400000 : NaN;
  const projDow = box?.proj ? new Date(`${box.proj}T12:00:00Z`).getUTCDay() : -1;
  check("projected date ≈ 150 trading days later, on a weekday", projDays >= 205 && projDays <= 225 && projDow >= 1 && projDow <= 5, { last: last.time, proj: box?.proj, projDays });
  if (!IS_PROD) {
    const want = await page.evaluate(async (t, n) => (await import("/src/lib/futureBars.ts")).makeFutureCalendar(t, "D")(n), last.time, box?.ahead ?? AHEAD);
    check("projected date matches the NYSE calendar", box?.proj === want, { got: box?.proj, want });
  }
  check("readout shows projected date, target, and %/yr", !!box && /projected/.test(box.text) && /Target/.test(box.text) && /%\/yr/.test(box.text), box?.text);
  const after = await page.evaluate((id, a, b) => window.__mf.pixels(id, a, b), paneId, p1.x + 6, p2.x + 6);
  check("measurement pixels drawn in the blank space", after - before > 150, { before, after });

  // ── Edge auto-extend ──
  const rngBefore = await page.evaluate((id) => window.__mf.range(id), paneId);
  const e1 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.6), paneId, last.idx);
  await page.mouse.move(e1.x, e1.y);
  await page.mouse.down();
  await page.mouse.move(e1.plotRight - 40, e1.y - 30, { steps: 8 });
  await page.mouse.move(e1.plotRight - 10, e1.y - 30, { steps: 3 });
  await sleep(150);
  const a0 = (await page.evaluate((id) => window.__mf.box(id), paneId))?.ahead ?? 0;
  await sleep(1300);
  const a1 = (await page.evaluate((id) => window.__mf.box(id), paneId))?.ahead ?? 0;
  await shot("3-edge-extend");
  await page.mouse.up();
  await sleep(200);
  const rngAfter = await page.evaluate((id) => window.__mf.range(id), paneId);
  check("edge auto-extend: holding at the right edge keeps counting bars", a1 > a0 + 40, { a0, a1 });
  check("edge auto-extend: visible range grew, left edge kept", rngAfter.to > rngBefore.to + 40 && Math.abs(rngAfter.from - rngBefore.from) < 1.01, { before: rngBefore, after: rngAfter });

  // ── Room reset ──
  await page.click('[data-testid="measure-room-0"]');
  await sleep(400);
  rng = await page.evaluate((id) => window.__mf.range(id), paneId);
  check("Room reset → back to the 5-bar right margin", Math.abs(rng.to - (last.idx + 5)) <= 1.01, { to: rng.to, want: last.idx + 5 });
  await page.click('[data-testid="measure-clear"]');
  await sleep(200);

  // ── All-panes follower ──
  if (otherIds.length) {
    await page.click('[data-testid="draw-all-toggle"]');
    await sleep(300);
    await page.click('[data-testid="measure-room-100"]');
    await sleep(500);
    const lastNow = await page.evaluate((id) => window.__mf.lastBar(window.__chartsPanes.get(id)), paneId);
    const f1 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.5), paneId, lastNow.idx - 20);
    const f2 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.35), paneId, lastNow.idx + 60);
    await page.mouse.move(f1.x, f1.y);
    await page.mouse.down();
    await page.mouse.move(f2.x, f2.y, { steps: 10 });
    await sleep(300);
    const fb = await page.evaluate((id) => window.__mf.box(id), otherIds[0]);
    await shot("4-all-panes");
    await page.mouse.up();
    await sleep(200);
    check("all-panes follower: projected span with no invented price", !!fb && fb.ahead > 0 && /to last bar|Projected span/.test(fb.text) && !/Target/.test(fb.text), fb && { ahead: fb.ahead, text: fb.text });
    await page.click('[data-testid="measure-clear"]');
    await page.click('[data-testid="draw-all-toggle"]');
    await page.click('[data-testid="measure-room-0"]');
    await sleep(300);
  } else {
    console.log("skip all-panes check (single pane)");
  }

  // ── Weekly + Monthly axes ──
  for (const [freq, n, lo, hi, stepDays] of [["weekly", 10, 63, 77, 7], ["monthly", 6, 165, 200, 30]]) {
    if (!(await page.$(`[data-testid="btn-freq-${freq}"]`))) {
      await page.click('[data-testid="section-charttype"]').catch(() => {});
      await sleep(400);
    }
    await page.click(`[data-testid="btn-freq-${freq}"]`);
    let lb = null;
    for (let k = 0; k < 40; k++) {
      await sleep(400);
      lb = await page.evaluate((id) => { const c = window.__chartsPanes.get(id); return c ? window.__mf.lastBar(c) : null; }, paneId);
      const cad = await page.evaluate((id) => {
        const c = window.__chartsPanes.get(id); if (!c) return 0;
        const s = window.__mf.series(c).find((x) => { try { return x.data().length > 20; } catch { return false; } });
        if (!s) return 0; const d = s.data(); return (Date.parse(d[d.length - 2].time) - Date.parse(d[d.length - 12].time)) / 86400000 / 10;
      }, paneId);
      if (lb && cad >= stepDays * 0.7) break;
    }
    await sleep(800);
    await armMeasure();
    await page.click('[data-testid="measure-room-100"]');
    await sleep(500);
    lb = await page.evaluate((id) => window.__mf.lastBar(window.__chartsPanes.get(id)), paneId);
    const q1 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.5), paneId, lb.idx);
    const q2 = await page.evaluate((id, l) => window.__mf.client(id, l, 0.4), paneId, lb.idx + n);
    await page.mouse.move(q1.x, q1.y);
    await page.mouse.down();
    await page.mouse.move(q2.x, q2.y, { steps: 8 });
    await sleep(250);
    const wb = await page.evaluate((id) => window.__mf.box(id), paneId);
    await shot(`5-${freq}`);
    await page.mouse.up();
    await sleep(200);
    const dd = wb?.proj ? (Date.parse(wb.proj) - Date.parse(lb.time)) / 86400000 : NaN;
    check(`${freq}: ${n} bars ahead → date ≈ ${n} ${freq === "weekly" ? "weeks" : "months"} past the last bar`, wb && wb.ahead === n && dd >= lo && dd <= hi, { last: lb.time, proj: wb?.proj, days: dd, ahead: wb?.ahead });
    await page.click('[data-testid="measure-clear"]');
    await page.click('[data-testid="measure-room-0"]');
    await sleep(300);
  }
  await page.click('[data-testid="btn-freq-daily"]').catch(() => {});
  await sleep(800);
} catch (e) {
  fails++;
  console.log("FAIL exception —", e?.message ?? e, String(e?.stack || "").split(String.fromCharCode(10)).filter((l) => l.includes("verify-measure-future")).join(" | "));
  await shot("error");
}

const real = consoleErrors.filter((t) => !/Object is disposed/.test(t) && !/Failed to load resource/.test(t) && !/net::ERR_FAILED/.test(t));
check("no console errors", real.length === 0, real.slice(0, 5));
console.log(`(aborted ${aborted} write requests; screenshots in ${OUT})`);
await browser.close();
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
