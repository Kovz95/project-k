// Research Plot → Charts signal markers:
//  - Momentum Optimizer's sweep records each class's entry bars (lib/momentumSweep), one per scored signal;
//  - a Plot without dates clears the name's old markers instead of leaving the last Plot's (lib/chartIndicatorHandoff).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-plot-signals.ts
let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};

// ── Browser stand-ins ──
const g = globalThis as any;
const store = new Map<string, string>();
g.sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
g.window = { location: { href: "http://app.test/#/momentum", hash: "#/momentum" } };

const { runMomentumSweep } = await import("../client/src/lib/momentumSweep");
const { weeklyDownsample } = await import("../client/src/lib/weeklyDownsample");
const { sendConfigToCharts } = await import("../client/src/lib/chartIndicatorHandoff");
const { stashChartSignals, getChartSignals, onChartSignals } = await import("../client/src/lib/chartBridge");

// ── Sweep entries ──
// 1,500 daily bars: a drifting random walk (seeded) and an estimate that steps up and down.
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const n = 1500, dates: string[] = [], closes: number[] = [], rev: number[] = [];
for (let i = 0, d = new Date("2019-01-02T00:00:00Z"); i < n; d.setUTCDate(d.getUTCDate() + 1)) {
  if (!(d.getUTCDay() % 6)) continue;
  dates.push(d.toISOString().slice(0, 10));
  closes.push(i ? closes[i - 1] * (1 + (rnd() - 0.49) * 0.03) : 50);
  rev.push(2 + 0.3 * Math.sin(i / 90) + (rnd() - 0.5) * 0.02);
  i++;
}
const resampledData = (weeklyDownsample as any)({ dates, closes, adjCloses: closes }, "daily");
const sweep = await runMomentumSweep({
  closes, effectivePrices: resampledData.closes, weeklyAgg: null, resampledData, actualFreq: "daily", fKey: "daily",
  hasRevisions: true, revValues: rev, selectedRevMetric: "FFO FY2", momThreshold: 0.2, revThreshold: 0.02,
  returnMode: "threshold", bandMin: 0, bandMax: 0, targetReturn: 0.05, minHold: 0,
});
check("sweep ran", !!sweep && sweep.configs.length === 12, sweep?.configs.length);
const cats = sweep!.configs.flatMap((c) => c.categories);
check("every class has one entry bar per scored signal (all 12 configs, not only the top ones)",
  cats.every((c) => Array.isArray(c.entries) && c.entries.length === c.summary.count), cats.filter((c) => c.entries?.length !== c.summary.count).length);
check("entry bars are in order and on the series", cats.every((c) => c.entries!.every((v, i, a) => v >= 0 && v < n && (i === 0 || v > a[i - 1]))));
// Each entry lines up with its forward profile: the 1M return is measured from that bar.
const withProfiles = cats.filter((c) => c.profiles?.length);
const aligned = withProfiles.every((c) => c.entries!.every((e, k) => {
  const r = c.profiles![k].returns["1M"];
  return e + 21 >= n ? r == null : r != null && Math.abs(Math.abs(r) - Math.abs(closes[e + 21] / closes[e] - 1)) < 1e-9;
}));
check("entry bars line up with the forward profiles they scored", withProfiles.length > 0 && aligned, withProfiles.length);
const best = sweep!.bestConfig, bestCat = best.categories.find((c) => c.category === best.bestCategory)!;
check("the best class has entries to plot", bestCat.entries!.length > 0, { cat: best.bestCategory, n: bestCat.entries!.length, first: dates[bestCat.entries![0]] });

// ── Hand-off clearing ──
const heard: any[] = []; onChartSignals((p) => heard.push(p));
const base = { label: "test", source: "research:test", indicators: [] };
stashChartSignals({ ticker: "ADC", label: "earlier", signals: [{ date: "2012-05-01" }, { date: "2013-02-01" }] });
check("(setup) an earlier Plot left 2 markers on ADC", getChartSignals("ADC")?.signals.length === 2);
sendConfigToCharts({ ...base, ticker: "ADC" });
check("a Plot without dates clears ADC's old markers", getChartSignals("ADC") === null && store.get("reit-viz:chart-signals:ADC") === undefined);
check("   and tells a chart already showing them", heard.at(-1)?.ticker === "ADC" && heard.at(-1)?.signals.length === 0, heard.at(-1));
sendConfigToCharts({ ...base, ticker: "ADC", signals: [{ date: "2020-03-02", direction: "up" }] });
check("a Plot with dates stores exactly those", JSON.stringify(getChartSignals("ADC")?.signals.map((s) => s.date)) === '["2020-03-02"]');
stashChartSignals({ ticker: "O", signals: [{ date: "2015-01-02" }] });
sendConfigToCharts({ ...base, ticker: "ADC" });
check("clearing one name leaves other names' markers alone", getChartSignals("O")?.signals.length === 1 && getChartSignals("ADC") === null);
stashChartSignals({ ticker: "ADC", signals: [{ date: "2012-05-01" }] });
sendConfigToCharts({ ...base, ticker: "ADC/O" });
check("a pair Plot without dates clears its anchor leg's (A) markers", getChartSignals("ADC") === null);

// "Show on chart" (Event Lab, MTF Setups): emitChartSignals stores the dates, then opens via navigateToTicker.
const { emitChartSignals } = await import("../client/src/lib/chartBridge");
const { navigateToTicker } = await import("../client/src/lib/navigateToTicker");
emitChartSignals({ ticker: "adc", label: "Price Action · 3 signals", signals: [{ date: "2021-01-04" }, { date: "2022-01-03" }, { date: "2023-01-03" }] });
check("\"Show on chart\" keeps the dates it just stored (it opens Charts through the same hand-off)", getChartSignals("ADC")?.signals.length === 3, getChartSignals("ADC"));
navigateToTicker("ADC");
check("a plain open of the name (row click, chart icon) leaves its markers alone", getChartSignals("ADC")?.signals.length === 3);
sendConfigToCharts({ ...base, ticker: "ADC" }, { keepSignals: true });
check("keepSignals leaves them; a config Plot without dates still clears", getChartSignals("ADC")?.signals.length === 3 && (sendConfigToCharts({ ...base, ticker: "ADC" }), getChartSignals("ADC") === null));

// Re-rate banner label: a fundamentals series already carries the name, so it isn't repeated.
const { sendRerateToCharts } = await import("../client/src/lib/chartIndicatorHandoff");
const rvLabel = () => JSON.parse(store.get("reit-viz:research-view") ?? "{}").label;
sendRerateToCharts("adc", "ADC · Total revenues (Q)", 1260, "Data Explorer");
check("re-rate banner: a fundamentals series names the stock once", rvLabel() === "ADC · Total revenues (Q) re-rate", rvLabel());
sendRerateToCharts("ADC", "P/FFO FY2", 756, "Heatmap");
check("re-rate banner: a plain metric still gets the name in front", rvLabel() === "ADC · P/FFO FY2 re-rate", rvLabel());
sendRerateToCharts("O", "ADC · Total revenues (Q)", 756, "test");
check("re-rate banner: another stock's series still gets this stock's name", rvLabel() === "O · ADC · Total revenues (Q) re-rate", rvLabel());

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
