// Golden tests for Level Proximity Rank (lib/levelRank, lib/levelRankRun). Run: npx tsx scripts/test-level-rank.ts
import { nearestSides, validateLevels, LR_DEFAULTS, lrBars, type LRCfg, type LRTicker, type LRPoint } from "../client/src/lib/levelRank";
import { computeLevelTicker, weeklyLRBars, type LRBars } from "../client/src/lib/levelRankRun";
import { barKey } from "../shared/barMode";
import { engineOnNode } from "../server/engine";

// ATR, Fibonacci and Major Levels are the engine's (one-indicator-library step 8).
await engineOnNode();

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

function bars(seed: number, n: number): LRBars {
  const r = rng(seed); const dates: string[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [];
  let p = 40;
  for (let t = Date.parse("2014-01-01T00:00:00Z"); dates.length < n; t += 864e5) {
    const d = new Date(t); if (d.getUTCDay() % 6 === 0) continue;
    const open = p * Math.exp((r() < 0.04 ? 0.03 : 0.002) * g(r)); const close = open * Math.exp(0.012 * g(r));
    dates.push(d.toISOString().slice(0, 10)); o.push(open); h.push(Math.max(open, close) * (1 + Math.abs(0.005 * g(r)))); l.push(Math.min(open, close) * (1 - Math.abs(0.005 * g(r)))); c.push(close); p = close;
  }
  return { ticker: `S${seed}`, dates, opens: o, highs: h, lows: l, closes: c, adj: c.slice() };
}

console.log("1. nearest support / resistance + confluence");
{
  const lv = [{ price: 95, kind: "sr" as const, label: "a" }, { price: 96, kind: "fib" as const, label: "b" }, { price: 104, kind: "gap" as const, label: "c" }, { price: 90, kind: "sr" as const, label: "d" }];
  const { sup, res } = nearestSides(lv, 100, 2, 0.5);
  check(sup?.price === 96 && res?.price === 104, `support 96, resistance 104 (${sup?.price}, ${res?.price})`);
  check(sup!.distAtr === 2 && res!.distAtr === 2 && sup!.confluence.length === 2, `distances 2 ATR each; support confluence = fib 96 + S/R 95 (${sup!.confluence.map((x) => x.price).join(",")})`);
}

console.log("2. no look-ahead: month-end levels don't change when later bars are removed");
{
  const cfg = { ...LR_DEFAULTS, years: 4 };
  const b = bars(3, 1500);
  const t0 = Date.now();
  const full = computeLevelTicker(b, cfg)!;
  const ms = Date.now() - t0;
  const cut = 1300;
  const part = computeLevelTicker({ ...b, dates: b.dates.slice(0, cut), opens: b.opens.slice(0, cut), highs: b.highs.slice(0, cut), lows: b.lows.slice(0, cut), closes: b.closes.slice(0, cut), adj: b.adj.slice(0, cut) }, cfg)!;
  const fm = new Map(full.months.map((p) => [p.ym, p]));
  const key = (p: LRPoint) => `${p.sup?.price.toFixed(6)}|${p.sup?.confluence.length}|${p.res?.price.toFixed(6)}|${p.res?.confluence.length}|${p.atr.toFixed(6)}|${p.lowAtr?.toFixed(6)}`;
  let same = 0, diff = 0; const bad: string[] = [];
  for (const p of part.months) { const q = fm.get(p.ym); if (!q) continue; if (key(p) === key(q)) same++; else { diff++; bad.push(p.ym); } }
  check(diff === 0 && same >= 20, `${same} month-ends identical, ${diff} differ${bad.length ? " (" + bad.slice(0, 3).join(",") + ")" : ""}`);
  check(full.months.length >= 40 && full.months.every((p) => p.sup || p.res), `${full.months.length} month-ends, each with a support or resistance · ${ms}ms per stock`);
  const kinds = new Set(full.months.flatMap((p) => [...(p.sup?.confluence ?? []), ...(p.res?.confluence ?? [])].map((l) => l.kind)));
  check(kinds.size >= 3, `levels come from several sources: ${[...kinds].join(", ")}`);
}

console.log("3. Validate: a planted bounce shows up only in the support test; noise doesn't");
{
  const mk = (seed: number, bounce: number): LRTicker[] => {
    const r = rng(seed); const rows: LRTicker[] = [];
    for (let s = 0; s < 40; s++) {
      const months: LRPoint[] = [];
      for (let k = 0; k < 60; k++) {
        const sd = r() * 4, rd = r() * 4, low = r() * 6;
        months.push({ ym: `20${String(10 + Math.floor(k / 12)).padStart(2, "0")}-${String((k % 12) + 1).padStart(2, "0")}`, m: k, date: "", close: 100, atr: 2,
          sup: { price: 100 - 2 * sd, distPct: sd * 2, distAtr: sd, confluence: [] }, res: { price: 100 + 2 * rd, distPct: rd * 2, distAtr: rd, confluence: [] },
          pos: sd / (sd + rd), lowAtr: low, highAtr: r() * 6, fwd: bounce * (2 - sd) + 3 * g(r) });
      }
      rows.push({ ticker: `T${s}`, now: { ...months[59], levels: [] }, months });
    }
    return rows;
  };
  const v = validateLevels(mk(1, 1), 21);
  const t = (k: string) => v.tests.find((x) => x.k === k)!;
  check((t("supProx").t ?? 0) > 3 && Math.abs(t("lowProx").t ?? 0) < 2.5, `near-support IC t ${t("supProx").t?.toFixed(2)}; 1-year-low control t ${t("lowProx").t?.toFixed(2)}`);
  check((v.zone.diff ?? 0) > 0 && (v.zone.t ?? 0) > 2, `within 0.5 ATR of support minus the rest: ${v.zone.diff?.toFixed(2)}% (t ${v.zone.t?.toFixed(2)})`);
  const n = validateLevels(mk(2, 0), 21);
  check(n.tests.every((x) => Math.abs(x.t ?? 0) < 2.5), `noise: every test |t| < 2.5 (${n.tests.map((x) => `${x.k} ${x.t?.toFixed(2)}`).join(", ")})`);
}

console.log("5. Major mode (docs/level-distance-plan.md)");
{
  const cfg: LRCfg = { ...LR_DEFAULTS, years: 4, mode: "major" }, b = bars(3, 1500), cut = 1300;
  const slice = (n: number): LRBars => ({ ...b, dates: b.dates.slice(0, n), opens: b.opens.slice(0, n), highs: b.highs.slice(0, n), lows: b.lows.slice(0, n), closes: b.closes.slice(0, n), adj: b.adj.slice(0, n) });
  const full = computeLevelTicker(b, cfg)!, part = computeLevelTicker(slice(cut), cfg)!, fm = new Map(full.months.map((p) => [p.ym, p]));
  const shared = part.months.filter((p) => fm.has(p.ym)), same = shared.filter((p) => JSON.stringify({ ...p, fwd: 0 }) === JSON.stringify({ ...fm.get(p.ym)!, fwd: 0 }));
  check(shared.length >= 20 && same.length === shared.length, `no look-ahead: ${same.length} of ${shared.length} month-ends unchanged when later bars are removed`);
  const { sup, res, upDown } = full.now;
  check(full.now.levels.every((l) => l.kind === "major" && l.label.length > 0) && full.since === "2014", `every level says why it is one (${full.now.levels.length} levels, history since ${full.since})`);
  check(!sup || !res || Math.abs(upDown! - res.distPct / sup.distPct) < 1e-9, `upside ÷ downside = ${upDown?.toFixed(2)}`);
  const strict = computeLevelTicker(b, { ...cfg, minTurns: 4 })!;
  check(strict.now.levels.length <= full.now.levels.length, `needing 4 turns leaves fewer levels (${strict.now.levels.length} vs ${full.now.levels.length})`);
  const old = JSON.stringify(computeLevelTicker(b, { ...LR_DEFAULTS, years: 1 })!.now);
  check(!old.includes('"major"') && !old.includes("upDown"), "All levels (Rank Matrix, Weekly Ranks) is untouched by Major mode");
}

console.log("6. weekly bars (frequency plan F3 #11)");
{
  const b = bars(31, 2600);
  const wb = weeklyLRBars(b);
  const weeks = new Set(b.dates.map((d) => barKey(d, "weekly"))).size;
  check(wb.closes.length === weeks && wb.dates[wb.dates.length - 1] === b.dates[b.dates.length - 1], `one OHLC bar per week, dated its last day (${wb.closes.length} of ${weeks})`);
  const k = 10, wk = barKey(wb.dates[k], "weekly");
  const idx = b.dates.map((d, i) => (barKey(d, "weekly") === wk ? i : -1)).filter((i) => i >= 0);
  check(wb.opens[k] === b.opens[idx[0]] && wb.highs[k] === Math.max(...idx.map((i) => b.highs[i])) && wb.lows[k] === Math.min(...idx.map((i) => b.lows[i])) && wb.closes[k] === b.closes[idx[idx.length - 1]], "week = first open, max high, min low, last close");
  const cfg = { ...LR_DEFAULTS, kinds: ["sr", "fib", "gap"] as LRCfg["kinds"], years: 3, bars: "weekly" as const };
  const w = computeLevelTicker(b, cfg)!;
  const d = computeLevelTicker(b, { ...cfg, bars: undefined })!;
  check(!!w && w.months.length >= 30 && w.now.date === b.dates[b.dates.length - 1], `weekly run: ${w?.months.length} month-ends, today = the last day`);
  check(!!w.now.atr && !!d.now.atr && w.now.atr > d.now.atr * 1.5, `weekly ATR > daily ATR (${w.now.atr.toFixed(3)} vs ${d.now.atr.toFixed(3)})`);
  const cut = b.dates.length - 300;
  const part = computeLevelTicker({ ...b, dates: b.dates.slice(0, cut), opens: b.opens.slice(0, cut), highs: b.highs.slice(0, cut), lows: b.lows.slice(0, cut), closes: b.closes.slice(0, cut), adj: b.adj.slice(0, cut) }, cfg)!;
  // Month-ends both runs hold (the full run keeps only its last `years`) read the same.
  let both = 0;
  const same = part.months.every((p) => {
    const q = w.months.find((x) => x.date === p.date);
    if (!q) return true;
    both++;
    return JSON.stringify(q.sup) === JSON.stringify(p.sup) && JSON.stringify(q.res) === JSON.stringify(p.res) && q.atr === p.atr;
  });
  check(same && both >= 15, `weekly: no look-ahead (${both} shared month-ends unchanged when later bars are removed)`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
