// The daily price update end to end (server/priceExtension.ts runOnce): extend, find nothing
// new, strip. A temp data folder, Yahoo from a seeded cache (its requests answered "not found")
// and a fake alert price service, so nothing here touches the network or the real data.
// Run from reit-viz/: npx tsx scripts/test-price-extension-run.ts
import fs from "fs";
import os from "os";
import path from "path";
import { lastClosedDay } from "../server/priceSources";

let fails = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)?.slice(0, 600)}` : ""}`);
};

// Weekdays up to the last finished session; the workbook ends 3 days before.
const D: string[] = [];
const CLOSED = lastClosedDay(), LIVE = new Date(Date.parse(`${CLOSED}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
for (let d = new Date(`${CLOSED}T00:00:00Z`); D.length < 900; d = new Date(d.getTime() - 86400_000)) {
  if (d.getUTCDay() % 6 !== 0) D.unshift(d.toISOString().slice(0, 10));
}
const N = D.length, n = N - 3, wb = D.slice(0, n), newDays = D.slice(n);
const px = (seed: number) => D.map((_, i) => 100 + seed + 10 * Math.sin(i / 9 + seed));
const EST = 4;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "price-ext-"));
const dir = path.join(root, "mode");
fs.mkdirSync(path.join(dir, "tickers"), { recursive: true });
fs.mkdirSync(path.join(root, "data", "yahoo-cache"), { recursive: true });

interface Name { seed: number; last?: number; yahoo?: (i: number) => boolean; alert?: number; alertHas?: (i: number) => boolean; drift?: boolean; multLag?: number }
const names: Record<string, Name> = {
  ZZOKA: { seed: 1, yahoo: () => true, alert: 1 },
  ZZOKB: { seed: 2, yahoo: () => true },
  ZZOKC: { seed: 3, yahoo: () => true },
  ZZGAP: { seed: 4, yahoo: (i) => i < N - 1, alert: 0.5 },          // Yahoo served the last day without a close
  ZZDEAD: { seed: 5, alert: 0.5 },                                   // Yahoo doesn't know it
  ZZSTOP: { seed: 6, yahoo: () => true, last: n - 31 },              // closes stopped 30 workbook days early
  ZZDRIFT: { seed: 7, yahoo: () => true, drift: true },
  ZZMOVED: { seed: 10, alert: 2, last: n - 31 },                     // stopped, unknown to Yahoo, still traded
  ZZLAG: { seed: 11, yahoo: () => true, multLag: 5 },                // the vendor stopped its P/FFO 5 days before its closes
  ZZROLL: { seed: 12, yahoo: () => true },                           // reports its Q4 after the workbook
  ZZNONE: { seed: 8 },                                               // no source at all
  ZZOLD: { seed: 9, last: n - 101 },                                 // long delisted
};

async function main() {
  const { rleEncode, rleDecode } = await import("../server/realign");
  const { createServer } = await import("nice-grpc");
  const { PriceServiceDefinition } = await import("../server/stockAlerts/gen/price/v1/price");
  const original: Record<string, any> = {};
  for (const [t, x] of Object.entries(names)) {
    const p = px(x.seed), last = x.last ?? n - 1;
    const close = wb.map((_, i) => (i > last ? null : p[i] * (x.drift ? 1 + (i - n) * 0.001 : 1)));
    const raw = {
      close: rleEncode(close),
      open: rleEncode(close.map((v) => v && v * 0.99)), high: rleEncode(close.map((v) => v && v * 1.01)), low: rleEncode(close.map((v) => v && v * 0.98)),
      "P/FFO FY2": rleEncode(close.map((v, i) => (i > last - (x.multLag ?? 0) ? null : v && v / EST))), "FFO FY2": rleEncode(close.map((v) => v && EST)),
      "Dividend Yield": rleEncode(close.map((v) => v && 400 / v)), "Enterprise Value": rleEncode(close.map((v) => v && v * 50)),
    };
    if (t === "ZZROLL") {
      // Estimates up 5 % a fiscal year; the years before rolled around this date.
      const passed = wb.map((d) => [1, 2, 3].filter((y) => Date.parse(d) >= Date.parse(D[n + 1]) - y * 365 * 864e5).length);
      const f1 = passed.map((y) => EST * 1.05 ** y), f2 = f1.map((v) => v * 1.05);
      Object.assign(raw, { "FFO FY1": rleEncode(f1), "FFO FY2": rleEncode(f2), "P/FFO (FY1)": rleEncode(f1.map((v, i) => close[i]! / v)), "P/FFO FY2": rleEncode(f2.map((v, i) => close[i]! / v)) });
    }
    original[t] = JSON.parse(JSON.stringify(raw));
    fs.writeFileSync(path.join(dir, "tickers", `${t}.json`), JSON.stringify(raw));
    if (x.yahoo) {
      const idx = D.map((_, i) => i).filter(x.yahoo);
      // …and a bar of the day still trading, which isn't a close.
      const at = (f: number) => [...idx.map((i) => p[i] * f), 150 * f];
      fs.writeFileSync(path.join(root, "data", "yahoo-cache", `${t}.json`), JSON.stringify({ ticker: t, dates: [...idx.map((i) => D[i]), LIVE], opens: at(0.99), highs: at(1.01), lows: at(0.98), closes: at(1), adjCloses: at(1), volumes: [...idx.map(() => 1000), 500], fetchedAt: new Date().toISOString() }));
    }
  }
  fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(wb));

  const asked: string[] = [];
  const server = createServer();
  const impl = { async loadPriceData(req: any) {
    asked.push(...req.tickers);
    const rows: any[] = [];
    for (const t of req.tickers) {
      const x = names[t]; if (!x?.alert) continue;
      px(x.seed).forEach((c, i) => { if (new Date(`${D[i]}T00:00:00Z`) >= req.startDate) rows.push({ ticker: t, time: new Date(`${D[i]}T00:00:00Z`), open: c * x.alert! * 0.99, high: c * x.alert! * 1.01, low: c * x.alert! * 0.98, close: c * x.alert!, volume: 500 }); });
    }
    return { rows };
  } };
  server.add(PriceServiceDefinition, new Proxy(impl, { get: (o: any, k) => o[k] ?? (async () => { throw new Error("not faked"); }) }) as any);
  const port = await server.listen("127.0.0.1:0");
  process.env.STOCKALERT_GRPC_ENDPOINT = `127.0.0.1:${port}`;
  globalThis.fetch = (async () => new Response(JSON.stringify({ chart: { result: null, error: { code: "Not Found", description: "No data found, symbol may be delisted" } } }), { status: 404 })) as any;
  process.chdir(root); // the Yahoo cache is under the working directory

  const pe = await import("../server/priceExtension");
  const reports = new Map<string, any[]>();
  pe.initPriceExtension({ dataDir: () => dir, invalidate: () => {}, reports: () => reports }, false);
  const read = (t: string) => JSON.parse(fs.readFileSync(path.join(dir, "tickers", `${t}.json`), "utf8"));
  const axis = () => JSON.parse(fs.readFileSync(path.join(dir, "dates.json"), "utf8")) as string[];
  const val = (t: string, m: string) => rleDecode(read(t)[m], N);
  const near = (a: number | null, b: number, tol = 1e-8) => a != null && Math.abs(a / b - 1) < tol;
  const tail = [n, n + 1, n + 2];

  console.log(await pe.runPriceExtension());
  const st = pe.readExtensionState(dir);
  check("the axis gets the new days, not the one still trading", JSON.stringify(axis().slice(n)) === JSON.stringify(newDays), axis().slice(n - 1));
  check("each name's source", st.sources?.ZZOKA === "yahoo" && st.sources?.ZZGAP === "yahoo+alert-db" && st.sources?.ZZDEAD === "alert-db" && st.sources?.ZZSTOP === "yahoo", st.sources);
  check("closes on every new day, whatever the source", ["ZZOKA", "ZZGAP", "ZZDEAD", "ZZSTOP", "ZZMOVED"].every((t) => tail.every((i) => near(val(t, "close")[i], px(names[t].seed)[i]))));
  check("the multiple is the new close ÷ the held estimate", ["ZZOKA", "ZZGAP", "ZZDEAD", "ZZSTOP", "ZZMOVED"].every((t) => tail.every((i) => near(val(t, "P/FFO FY2")[i], px(names[t].seed)[i] / EST) && val(t, "FFO FY2")[i] === EST)));
  check("the yield moves the other way; EV stays empty", tail.every((i) => near(val("ZZDEAD", "Dividend Yield")[i], 400 / px(5)[i]) && val("ZZDEAD", "Enterprise Value")[i] == null));
  check("stopped closes are filled inside the workbook range", st.filled?.ZZSTOP?.days === 30 && st.filled.ZZSTOP.from === wb[n - 30] && st.filled.ZZSTOP.to === wb[n - 1] && wb.slice(n - 30).every((_, j) => near(val("ZZSTOP", "close")[n - 30 + j], px(6)[n - 30 + j])), st.filled);
  check("a multiple stopped before the closes is filled as close ÷ estimate, then carried on", JSON.stringify(st.lagFilled) === JSON.stringify({ ZZLAG: ["P/FFO FY2"] }) && [...Array(8).keys()].every((j) => near(val("ZZLAG", "P/FFO FY2")[n - 5 + j], px(11)[n - 5 + j] / EST)), [st.lagFilled, val("ZZLAG", "P/FFO FY2").slice(n - 6)]);
  check("the drifting name is updated and says so", JSON.stringify(st.drift) === JSON.stringify(["ZZDRIFT"]) && val("ZZDRIFT", "close")[N - 1] != null, st.drift);
  check("the rest are skipped, with the reason and their last date", JSON.stringify(Object.keys(st.skipped ?? {}).sort()) === JSON.stringify(["ZZNONE", "ZZOLD"]) && st.skippedAsOf?.ZZNONE === wb[n - 1] && st.skippedAsOf?.ZZOLD === wb[n - 101], [st.skipped, st.skippedAsOf]);
  check("a name delisted long ago is still hidden automatically", Object.keys(st.autoExcluded ?? {}).join() === "ZZOLD", st.autoExcluded);
  check("the alert database was asked and counted", asked.includes("ZZDEAD") && st.alertDb?.names === 4 && !st.alertDb.error, st.alertDb);

  // "Compare only": a new workbook against the last one's own values, not the app's additions.
  const { compareRatiosWithLive } = await import("../server/ratioCompare");
  const parsed = path.join(root, "parsed");
  fs.mkdirSync(path.join(parsed, "tickers"), { recursive: true });
  for (const t of ["ZZOKA", "ZZSTOP", "ZZLAG"]) fs.writeFileSync(path.join(parsed, "tickers", `${t}.json`), JSON.stringify({ "P/FFO FY2": rleEncode(px(names[t].seed).map((v, i) => (i < n ? v / EST : v / EST * 1.1))) }));
  const cmp = (await compareRatiosWithLive(parsed, D, dir))["P/FFO FY2"];
  check("the compare report counts the last workbook's own days only", cmp?.ZZOKA?.n === n && cmp.ZZSTOP?.n === n - 30 && cmp.ZZLAG?.n === n - 5 && Object.values(cmp).every((a) => a.within === 1), cmp);

  const msg = await pe.runPriceExtension();
  check("a second run finds nothing new and rewrites nothing", /no new bars/.test(msg) && pe.readExtensionState(dir).appliedAt === st.appliedAt, msg);

  // A name reports its Q4 after the workbook's last day: FY1 becomes the next year the day after.
  const E1 = EST * 1.05 ** 3, E2 = E1 * 1.05, rx = px(12);
  check("before the report FY1 is the workbook's", tail.every((i) => near(val("ZZROLL", "FFO FY1")[i], E1)) && !Object.keys(st.rolled ?? {}).length, st.rolled);
  reports.set("ZZROLL", [{ date: D[n], time: "amc", epsActual: 1, revenueActual: null }]);
  reports.set("ZZOKA", [{ date: D[n], time: "amc", epsActual: 1, revenueActual: null }]); // no yearly history: can't tell which quarter
  const rolledMsg = await pe.runPriceExtension(), ro = pe.readExtensionState(dir);
  check("a new report rebuilds the added days, and only the name with a usual roll date moves on", JSON.stringify(ro.rolled) === JSON.stringify({ ZZROLL: D[n + 1] }) && /FY1 moved to the next year for ZZROLL/.test(rolledMsg), [ro.rolled, rolledMsg]);
  check("…FY1 on the workbook's FY2 estimate from that day, the workbook's days untouched", near(val("ZZROLL", "FFO FY1")[n], E1) && near(val("ZZROLL", "FFO FY1")[n + 1], E2) && near(val("ZZROLL", "P/FFO (FY1)")[N - 1], rx[N - 1] / E2) && near(val("ZZROLL", "P/FFO (FY1)")[n], rx[n] / E1) && near(val("ZZROLL", "FFO FY1")[n - 1], E1));
  check("…FY2 still moves with the price", tail.every((i) => near(val("ZZROLL", "P/FFO FY2")[i], rx[i] / E2)));
  const { computeValuationAsOf } = await import("../server/valuationAsOf");
  fs.writeFileSync(path.join(dir, "tickers.json"), JSON.stringify(Object.keys(names).map((ticker) => ({ ticker }))));
  const aso = await computeValuationAsOf(dir, "factset", ro);
  check("…and the as-of dates say so", aso.tickers.ZZROLL?.rolled === D[n + 1] && !aso.tickers.ZZOKA?.rolled, aso.tickers.ZZROLL);
  check("the same report again rewrites nothing", /no new bars/.test(await pe.runPriceExtension()) && pe.readExtensionState(dir).appliedAt === ro.appliedAt);

  // The alert database is away: Yahoo alone, and the state says so.
  process.env.PRICE_EXTENSION_ALERT_DB = "0";
  await pe.runPriceExtension();
  const off = pe.readExtensionState(dir);
  check("without the alert database: Yahoo's names still update, the others are skipped with the reason", off.state === "extended" && !!off.alertDb?.error && off.sources?.ZZGAP === "yahoo" && /alert price database: not read/.test(off.skipped?.ZZDEAD ?? "") && val("ZZOKA", "close")[N - 1] != null && val("ZZGAP", "close")[N - 1] == null, [off.alertDb, off.skipped]);
  check("…and a name only it serves isn't hidden meanwhile", !off.autoExcluded?.ZZMOVED && !!off.skipped?.ZZMOVED, off.autoExcluded);
  check("…and the stopped name is still filled (strip and refill)", off.filled?.ZZSTOP?.days === 30);

  await pe.stripPriceExtension();
  const back = Object.keys(names).filter((t) => JSON.stringify(read(t)) !== JSON.stringify(original[t]));
  check("the strip puts the workbook back exactly", axis().length === n && back.length === 0 && !fs.existsSync(path.join(dir, "price-overlay.json")), back);

  // A workbook already at the last finished session: nothing to add, and nobody missed an update.
  delete process.env.PRICE_EXTENSION_ALERT_DB;
  for (const t of Object.keys(names)) fs.rmSync(path.join(dir, "tickers", `${t}.json`));
  for (const t of ["ZZOKA", "ZZOKB"]) {
    const c = rleEncode(px(names[t].seed));
    fs.writeFileSync(path.join(dir, "tickers", `${t}.json`), JSON.stringify({ close: c, open: c, high: c, low: c }));
  }
  fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(D));
  const same = await pe.runPriceExtension(), now = pe.readExtensionState(dir);
  check("a workbook with the latest close already: nothing to extend, no name listed as missed", /nothing to extend/.test(same) && now.state === "clean" && Object.keys(now.skipped ?? {}).length === 0 && axis().length === N, [same, now.skipped]);

  server.forceShutdown();
}

main().catch((e) => { fails++; console.error(e); }).finally(() => {
  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
});
