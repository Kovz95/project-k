// Pair Screener (cointegration) on weekly bars (docs/frequency-coverage-plan.md F3 low):
// last joint close per week, day settings → weeks, half-lives back in trading days.
//   npx tsx --tsconfig tsconfig.json scripts/test-coint-weekly.ts
import { screenDensePair, screenTile, engleGrangerStats, daysToBars, type PairScreenSettings } from "../client/src/lib/pairsScreenerMath";
import { barKey } from "../shared/barMode";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

// ~8 years of weekdays: B a random walk, A = B × a slow mean-reverting spread (half-life ~30 days).
const dates: string[] = [];
for (let d = new Date("2017-01-02T00:00:00Z"); dates.length < 2000; d = new Date(d.getTime() + 864e5)) if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
let s = 3; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
const a = new Float64Array(dates.length), b = new Float64Array(dates.length);
let lb = Math.log(40), sp = 0;
const phi = Math.pow(0.5, 1 / 30);
for (let i = 0; i < dates.length; i++) { lb += 0.012 * r(); sp = phi * sp + 0.01 * r(); b[i] = Math.exp(lb); a[i] = Math.exp(lb + sp); }
a[5] = NaN; // a missing bar on one leg

const st: PairScreenSettings = { betaLookback: 52, olsResidWindow: 52, verifyDays: 1000, model: "ols", absZMin: 1.5, btResidMode: "fixed", btRollingWindow: 252 };
const weekKey = Int32Array.from(dates, (d) => barKey(d, "weekly"));
const daily = screenDensePair("A", "B", a, b, dates.length, st)!;
const weekly = screenDensePair("A", "B", a, b, dates.length, { ...st, bars: "weekly" }, weekKey)!;
check("daily and weekly both score the pair", !!daily && !!weekly);
console.log(`     half-life daily ${daily.halfLife}d · weekly ${weekly.halfLife}d (planted ≈ 30d) · p ${daily.pValue} / ${weekly.pValue}`);
check("weekly half-life comes back in trading days, near the daily one", weekly.halfLife > 10 && weekly.halfLife < 90 && Math.abs(weekly.halfLife - daily.halfLife) < 40, [daily.halfLife, weekly.halfLife]);
// The weekly series = the last joint close of each week.
const wa: number[] = [], wb: number[] = []; let last = Number.NaN;
for (let i = 0; i < dates.length; i++) { if (!(a[i] > 0 && b[i] > 0)) continue; if (wa.length && weekKey[i] === last) { wa[wa.length - 1] = a[i]; wb[wb.length - 1] = b[i]; } else { wa.push(a[i]); wb.push(b[i]); last = weekKey[i]; } }
const eg = engleGrangerStats(wa, wb).cointStats!;
check("weekly hedge ratio / p = Engle–Granger on the week-end closes", Math.abs(eg.hedgeRatio - weekly.hedgeRatio) < 1e-12 && eg.pValue === weekly.pValue, [eg.hedgeRatio, weekly.hedgeRatio]);
check("half-life ×5 converts bars to days", Math.abs(weekly.halfLife - Math.round(eg.halfLife * 5 * 10) / 10) < 1e-9, [eg.halfLife, weekly.halfLife]);
check("day settings → weeks", daysToBars(52, { bars: "weekly" }) === 10 && daysToBars(1000, { bars: "weekly" }) === 200 && daysToBars(52, {}) === 52);
const tile = screenTile({ labels: ["A", "B"], series: [a, b], crossAt: 0, limit: dates.length, st: { ...st, bars: "weekly" }, weekKey });
check("a tile carries the week ids to the pair scorer", tile.rows.length === 1 && tile.rows[0].halfLife === weekly.halfLife);
console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
