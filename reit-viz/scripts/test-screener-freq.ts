// Stock Screener weekly / monthly conditions (docs/frequency-coverage-plan.md F3 #2).
// HTTP is stubbed; the engine is the one the page and its nightly alert run.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-screener-freq.ts
let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

const BASE = "http://screener.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
g.window = Object.assign(Object.create(globalThis), { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "screener.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout });
g.self = g.window;

// Weekdays to Thu 2026-11-19 (mid-week: the forming week must be left out). The close rises
// for years, then falls hard over the last 6 weeks: daily close is below its 50-DAY SMA, but
// still above its 40-WEEK SMA (≈ 200 days) — the condition's bar size decides.
const dates: string[] = [];
for (const d = new Date("2019-01-07T00:00:00Z"); d.toISOString().slice(0, 10) <= "2026-11-19"; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
const n = dates.length;
const close = dates.map((_, i) => (i < n - 30 ? 50 + i * 0.05 : 50 + (n - 30) * 0.05 - (i - (n - 30)) * 0.1));
g.fetch = async (u: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/dates") return json(dates);
  if (url.pathname === "/api/tickers") return json([{ ticker: "T", name: "Test" }]);
  if (url.pathname === "/api/ticker/T") return json({ dates, metrics: { close } });
  if (url.pathname.startsWith("/api/excluded-tickers/")) return json({ tickers: [] });
  if (url.pathname === "/api/data-mode") return json({ active: "factset" });
  return new Response(JSON.stringify({ error: "not stubbed" }), { status: 404 });
};

async function main() {
  const eng = await import("../client/src/lib/stockScreenerEngine");
  // seriesOnBars: completed periods only
  const s = dates.map((t, i) => ({ time: t, value: close[i] }));
  const wk = eng.seriesOnBars(s, "weekly"), mo = eng.seriesOnBars(s, "monthly");
  check("weekly bars end on the last COMPLETED Friday (2026-11-13), not the forming week", wk[wk.length - 1].time === "2026-11-13", wk.slice(-2).map((p) => p.time));
  check("monthly bars end on October's close", mo[mo.length - 1].time === "2026-10-30", mo.slice(-2).map((p) => p.time));

  const base = { id: "c1", sourceType: "metric" as const, leftMetric: "close", operator: ">" as const, rightType: "metric" as const, rightMetric: "close" };
  // close > SMA(50) of close — daily: fails after the drop
  const daily = await eng.evaluateCondition("T", { ...base, rightIndicator: { type: "SMA", period: 50 } } as any);
  // weekly: close > SMA(40) of close on weekly bars — the 40-week MA lags far below
  const weekly = await eng.evaluateCondition("T", { ...base, rightIndicator: { type: "SMA", period: 40 }, freq: "weekly" } as any);
  check("daily close > SMA(50): fails after the 6-week drop", daily.pass === false, daily);
  check("weekly close > SMA(40 weeks): still passes", weekly.pass === true, weekly);
  check("weekly left value is the last completed week's close (Fri 2026-11-13)", Math.abs((weekly.leftVal ?? 0) - close[dates.indexOf("2026-11-13")]) < 1e-9, { got: weekly.leftVal, want: close[dates.indexOf("2026-11-13")] });

  // Lookback "any in 3M" converts to bars: a weekly crossing within 13 weeks is found.
  const cross = await eng.evaluateCondition("T", { ...base, operator: "crosses_below", rightIndicator: { type: "SMA", period: 10 }, freq: "weekly", lookbackMode: "preset", lookbackPresetDays: 63 } as any);
  check("weekly 'crosses below 10-week SMA, any in 3M' finds the recent cross", cross.pass === true && !!cross.matchDate && cross.matchDate >= "2026-08-01", cross);

  // Labels + chart hand-off carry the bar size.
  check("label marks a weekly condition", eng.conditionLabel({ ...base, rightIndicator: { type: "SMA", period: 40 }, freq: "weekly" } as any).startsWith("[W] "));
  const cfg = eng.screenerChartConfig([{ ...base, leftIndicator: { type: "RSI", period: 14 }, freq: "monthly" } as any]);
  check("chart hand-off draws the indicator on monthly bars", cfg.indicators.length === 1 && (cfg.indicators[0] as any).freq === "monthly", cfg.indicators);
  const cfgD = eng.screenerChartConfig([{ ...base, leftIndicator: { type: "RSI", period: 14 } } as any]);
  check("daily conditions hand off unchanged", cfgD.indicators.length === 1 && !(cfgD.indicators[0] as any).freq, cfgD.indicators);

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
