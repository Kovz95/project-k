// Hit Conditions on hourly bars (docs/frequency-coverage-plan.md "Hourly"): features named in TIME
// ("Trailing 1M return", "50d MA", "1Y high", "Realized vol 1M") convert to 7-bar sessions; bar-named
// features (RSI(14)) don't; vol annualises with 252 × 7 bars; fundamentals / macro dated D reach an
// hourly bar only from the next session (no lookahead). Daily stays as it was.
//   npx tsx --tsconfig tsconfig.json scripts/test-hourly-hit-conditions.ts
import { inferBarMode, HIT_CONDITION_FEATURES, alignSeriesToDates, type FeatureContext } from "../client/src/components/EvaluatorPanel";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const feat = (id: string) => { const f = HIT_CONDITION_FEATURES.find((x) => x.id === id); if (!f) throw new Error(`no feature ${id}`); return f; };

// 400 sessions × 7 hourly labels; daily dates for the comparison axis.
const sessions: string[] = [];
for (let d = Date.UTC(2024, 0, 2); sessions.length < 400; d += 864e5) { const wd = new Date(d).getUTCDay(); if (wd && wd !== 6) sessions.push(new Date(d).toISOString().slice(0, 10)); }
const HOURS = ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:30"];
const labels = sessions.flatMap((s) => HOURS.map((h) => `${s} ${h}`));
const sessionDates = sessions.flatMap((s) => HOURS.map(() => s));

check("inferBarMode: hourly labels → hourly", inferBarMode(labels) === "hourly");
check("inferBarMode: daily dates → daily (unchanged)", inferBarMode(sessions) === "daily");
const weeks = sessions.filter((_, i) => i % 5 === 4);
check("inferBarMode: weekly dates → weekly (unchanged)", inferBarMode(weeks) === "weekly");
check("inferBarMode: repeated session dates → daily (why the RSI pilot passes bar: \"hourly\")", inferBarMode(sessionDates) === "daily");

// Prices growing at 0.1% a bar: an n-bar return is e^(0.001·n) − 1 whatever the bar size.
const grow = (n: number) => Array.from({ length: n }, (_, k) => 100 * Math.exp(0.001 * k));
const ctxOf = (prices: number[], dates: string[], bar?: FeatureContext["bar"]): FeatureContext => ({ prices, dates, fundamentals: {}, macro: {}, bar });
const H = ctxOf(grow(labels.length), labels, "hourly");
const D = ctxOf(grow(sessions.length), sessions, undefined);
const D2 = ctxOf(grow(sessions.length), sessions, "daily");
const iH = labels.length - 1, iD = sessions.length - 1;
const nRet = (v: number | null) => (v === null ? NaN : Math.log(1 + v) / 0.001); // bars spanned
for (const [id, days] of [["ret_1m", 21], ["ret_3m", 63], ["ret_6m", 126]] as const) {
  check(`${id} on hourly spans ${days * 7} bars (daily ${days})`, Math.abs(nRet(feat(id).compute(H, iH)) - days * 7) < 1e-6 && Math.abs(nRet(feat(id).compute(D, iD)) - days) < 1e-6,
    [nRet(feat(id).compute(H, iH)), nRet(feat(id).compute(D, iD))]);
}
check("ret_1y needs 1764 hourly bars (only 2800 here → defined; 2799 index)", feat("ret_1y").compute(H, iH) !== null && Math.abs(nRet(feat("ret_1y").compute(H, iH)) - 1764) < 1e-6);
check("ret_1y is null before 1764 bars of history", feat("ret_1y").compute(H, 1700) === null);

// Distance from the 50d / 200d MA: the hourly window is 350 / 1400 bars.
const distExpect = (prices: number[], i: number, n: number) => { let s = 0; for (let k = i - n + 1; k <= i; k++) s += prices[k]; const sma = s / n; return prices[i] / sma - 1; };
const d50 = feat("dist_50d").compute(H, iH) as number;
check("dist_50d on hourly = vs a 350-bar MA", Math.abs(d50 - distExpect(H.prices, iH, 350)) < 1e-9 || Math.abs(d50 - 100 * distExpect(H.prices, iH, 350)) < 1e-7, [d50, distExpect(H.prices, iH, 350)]);
check("dist_200d on hourly = vs a 1400-bar MA", (() => { const v = feat("dist_200d").compute(H, iH) as number; const e = distExpect(H.prices, iH, 1400); return Math.abs(v - e) < 1e-9 || Math.abs(v - 100 * e) < 1e-7; })());

// Drawdown from the 1Y high: a high 1500 bars back is inside the hourly year (1764), outside a 252-bar one.
const ddPx = Array.from({ length: labels.length }, (_, k) => (k === labels.length - 1500 ? 200 : 100));
const ddH = feat("dd_252").compute(ctxOf(ddPx, labels, "hourly"), labels.length - 1) as number;
const ddAsDaily = feat("dd_252").compute(ctxOf(ddPx, labels, "daily"), labels.length - 1) as number;
check("dd_252 on hourly sees a high 1500 bars back (daily window would not)", ddH < -0.4 && Math.abs(ddAsDaily) < 1e-12, [ddH, ddAsDaily]);

// Realised vol annualises with 252 × 7 bars: alternating ±1% bars → same per-bar σ, √7 × the daily figure.
const alt = (n: number) => { const p = [100]; for (let k = 1; k < n; k++) p.push(p[k - 1] * (k % 2 ? 1.01 : 1 / 1.01)); return p; };
const rvH = feat("rv_21").compute(ctxOf(alt(labels.length), labels, "hourly"), iH) as number;
const rvD = feat("rv_21").compute(ctxOf(alt(sessions.length), sessions, undefined), iD) as number;
check("rv_21 hourly = √7 × daily for the same per-bar σ", Math.abs(rvH / rvD - Math.sqrt(7)) < 0.02, [rvH, rvD, rvH / rvD]);

// Bar-named features don't scale.
const rsiH = feat("rsi_14").compute(ctxOf(alt(labels.length), labels, "hourly"), iH);
const rsiD = feat("rsi_14").compute(ctxOf(alt(labels.length), labels, "daily"), iH);
check("RSI(14) is 14 bars on any bar size", rsiH === rsiD, [rsiH, rsiD]);

// Daily unchanged: bar absent = "daily".
const ids = HIT_CONDITION_FEATURES.filter((f) => !f.id.startsWith("fund") && !f.id.startsWith("macro")).map((f) => f.id);
const sameDaily = ids.every((id) => { try { return Object.is(feat(id).compute(D, iD), feat(id).compute(D2, iD)); } catch { return true; } });
check("daily: bar absent = bar \"daily\" on every price feature", sameDaily, `${ids.length} features`);

// Alignment: a value dated D reaches hourly bars from the next session; daily keeps exact-date carry.
const pts = [{ time: sessions[10], value: 1 }, { time: sessions[12], value: 2 }];
const aH = alignSeriesToDates(pts, labels, true);
const at = (s: number, h: number) => aH[s * 7 + h];
check("hourly: nothing before the first print's next session", at(10, 6) === null && at(11, 0) === 1, [at(10, 6), at(11, 0)]);
check("hourly: the D value never reaches D's own bars", at(12, 0) === 1 && at(12, 6) === 1 && at(13, 0) === 2, [at(12, 0), at(12, 6), at(13, 0)]);
const aD = alignSeriesToDates(pts, sessions);
check("daily alignment unchanged (exact date, then carry)", aD[9] === null && aD[10] === 1 && aD[11] === 1 && aD[12] === 2, aD.slice(9, 13));
const aRep = alignSeriesToDates(pts, sessionDates, true);
check("hourly alignment also works on repeated session dates (RSI pilot axis)", aRep[12 * 7] === 1 && aRep[13 * 7] === 2);

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
