// MTF Setups weekly base (docs/frequency-coverage-plan.md F3 low): weekly bars step the scan,
// daily legs are sampled at each week's last day, monthly legs read the last COMPLETED month.
//   npx tsx --tsconfig tsconfig.json scripts/test-mtf-weekly.ts
import * as MTFD from "../client/src/lib/mtfData";
import * as MTFC from "../client/src/lib/mtfConditions";
import * as MTFE from "../client/src/lib/mtfEngine";

let fails = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`); };
const weekdays = (start: string, n: number) => { const out: string[] = []; const d = new Date(start + "T00:00:00Z"); while (out.length < n) { if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; };

const N = 2600;
const dates = weekdays("2014-01-06", N);
let s = 11; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
let px = 50; const closes = dates.map(() => (px *= Math.exp(0.012 * (r() - 0.5))));
const price: MTFD.DailySeriesInput = { dates, opens: closes, highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99), closes, adjCloses: closes, volumes: closes.map(() => 1e6) };
// A close-only bundle on a metric that IS the price (pure builder, no network).
const b = MTFD.metricMtfBundleFrom("SYN", "close", price, dates.map((time, i) => ({ time, value: closes[i] })));

check("weekly base series / dates", MTFE.baseSeriesOf(b, "W") === b.weekly && MTFE.baseDatesOf(b, "W") === b.weeklyEndDates);
const out = MTFE.baseOutcomeOf(b, "W");
check("weekly outcome = the price at each week's last day", out.length === b.weekly.keys.length && out.every((v, i) => v === b.outcome!.daily[b.weeklyDailyIndexMap[i]]));
check("weekly horizons 1W 2W 1M 2M 3M = 1 / 2 / 4 / 9 / 13 weeks", MTFE.horizonsForBase("W").map((h) => `${h.label}:${h.bars}`).join(" ") === "1W:1 2W:2 1M:4 2M:9 3M:13");

const inst = MTFC.conditionInstances(b);
const d = inst.find((i) => i.tf === "D")!, w = inst.find((i) => i.tf === "W")!, m = inst.find((i) => i.tf === "M")!;
const mx = MTFC.computeConditionMatrix(b, "W", [d, w, m]);
const n = b.weekly.keys.length;
const dOwn = d.def.compute(b.daily), mOwn = m.def.compute(b.monthly), wOwn = w.def.compute(b.weekly);
check("W legs: their own weekly states", JSON.stringify(mx.get(w.key)) === JSON.stringify(wOwn));
check("D legs: sampled at each week's last daily bar", mx.get(d.key)!.length === n && mx.get(d.key)!.every((v, i) => v === dOwn[b.weeklyDailyIndexMap[i]]));
let ahead = 0;
const mm = mx.get(m.key)!;
for (let i = 0; i < n; i++) {
  const di = b.weeklyDailyIndexMap[i], mi = b.dailyToMonthly[di];
  if (mi >= 0 && b.monthlyDailyIndexMap[mi] > di) ahead++;
  if (mm[i] !== (mi >= 0 ? mOwn[mi] : null)) ahead += 1000;
}
check("M legs: the last month completed by the week's end (no look-ahead)", ahead === 0, `${ahead}`);

const settings = { ...MTFE.DEFAULT_MTF_SETTINGS, baseTf: "W" as const, ...MTFE.defaultsForBase("W"), deepScan: false, hitRateThreshold: 0, minOccurrences: 4, freqFloorPerYear: 0 };
const res = await MTFE.runMtfScan({ bundle: b, settings, onProgress: () => {}, cancelRef: { current: false } });
check("weekly-base scan runs on weekly bars", res.baseBars === n && res.qualified.length > 0 && res.qualified.every((x) => x.legs.every((l) => l.tf === "W" || l.tf === "M")), `${res.qualified.length} rows, ${n} weeks`);
const dailyRes = await MTFE.runMtfScan({ bundle: b, settings: { ...settings, baseTf: "D", ...MTFE.defaultsForBase("D") }, onProgress: () => {}, cancelRef: { current: false } });
check("the daily base is unchanged (daily bars)", dailyRes.baseBars === b.daily.keys.length);

console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
