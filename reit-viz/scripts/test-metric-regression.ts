// Correlation › Regression (docs/metric-regression-plan.md). Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-metric-regression.ts
const g0 = globalThis as any;
g0.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }; g0.sessionStorage = g0.localStorage;
g0.window = Object.assign(Object.create(globalThis), { location: { pathname: "/", origin: "http://t", href: "http://t/", search: "", hash: "", host: "t" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true });
g0.self = g0.window;

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
// mulberry32. (The LCG the older tests use overflows 2^53 and gave visibly bad draws here.)
let seed = 5;
const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const near = (a: number | null | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;

async function main() {
  const K = await import("../client/src/lib/metricRegression");
  const L = await import("../client/src/lib/metricRegressionLoad");
  type D = import("../client/src/lib/metricRegression").RegData;
  type C = import("../client/src/lib/metricRegression").RegCfg;
  const LOG = { metric: "m", label: "m", mode: "log" as const, scale: 1, unit: "%" as const, sparse: false };
  const BP = { ...LOG, mode: "level" as const, scale: 100, unit: "bp" as const };
  const cfg = (o: Partial<C> = {}): C => ({ window: 1, lag: 0, peers: true, trim: 0, side: "all", fromYear: null, shifts: 60, ...o });
  const axis = (n: number, y0 = 2010) => Array.from({ length: n }, (_, i) => `${y0 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);

  // ── t distribution ──
  check("t critical values", near(K.tCrit95(10), 2.228, 0.002) && near(K.tCrit95(1), 12.706, 0.01) && near(K.tCrit95(5000), 1.960, 0.002), [K.tCrit95(10), K.tCrit95(5000)]);
  check("t p-value", near(K.tTwoSided(2.228, 10), 0.05, 0.0005));

  /** Panel: x = own + cx·market, y = beta·x(lagged by `lead`) + cy·market + noise. Values are levels built from the changes. */
  function panel(names: number, T: number, o: { beta: number; cx?: number; cy?: number; noise?: number; lead?: number; betaOf?: (i: number) => number }): D {
    const mk = Array.from({ length: T }, () => gauss());
    const ns = Array.from({ length: names }, (_, i) => {
      const dx = Array.from({ length: T }, (_, t) => gauss() + (o.cx ?? 0) * mk[t]);
      const b = o.betaOf ? o.betaOf(i) : o.beta;
      let lx = 100, ly = 20;
      const x: number[] = [], y: number[] = [];
      for (let t = 0; t < T; t++) {
        const src = dx[t - (o.lead ?? 0)] ?? 0;
        lx *= Math.exp(dx[t] / 100); ly *= Math.exp((b * src + (o.cy ?? 0) * mk[t] + gauss() * (o.noise ?? 2)) / 100);
        x.push(lx); y.push(ly);
      }
      return { id: `N${i}`, x, y };
    });
    return { months: axis(T), names: ns, sharedX: false, x: LOG, y: LOG, mech: null };
  }

  // ── Finds a planted slope; peers removes a shared driver ──
  const d1 = panel(30, 120, { beta: 0.6, cx: 1, cy: 3 });
  const r1 = K.runRegression(d1, cfg());
  const r1raw = K.runRegression(d1, cfg({ peers: false }));
  check("recovers the slope vs peers", near(r1.total!.b, 0.6, 0.12) && r1.total!.lo < 0.6 && r1.total!.hi > 0.6, { b: r1.total!.b.toFixed(3), range: [r1.total!.lo.toFixed(2), r1.total!.hi.toFixed(2)] });
  check("without peers the shared driver leaks in", r1raw.total!.b > 1.5 && !r1raw.peers, r1raw.total!.b.toFixed(2));
  check("range is wider without peers", r1raw.total!.se > r1.total!.se * 1.5, [r1.total!.se.toFixed(3), r1raw.total!.se.toFixed(3)]);
  check("counts", r1.total!.n === 30 * 119 && r1.total!.names === 30 && r1.total!.periods === 119, r1.total!.n);
  check("placebo near zero", !!r1.placebo && Math.abs(r1.placebo.mean) < 0.12, r1.placebo?.mean.toFixed(3));
  check("real link beats slid dates", !!r1.luck && r1.luck.strong === 0 && r1.luck.samples > 40, r1.luck);
  check("verdict says clear", /is clear/.test(K.regVerdict(r1)), K.regVerdict(r1));

  // ── Coverage: no link, but x and y share monthly shocks (not vs peers) ──
  let cover = 0, covP = 0, alarms = 0, runs = 0;
  for (let k = 0; k < 150; k++) {
    const d = panel(15, 80, { beta: 0, cx: 0.8, cy: 0, noise: 1 });
    // y gets its own shared shock, unrelated to x's: errors cluster by month.
    const sh = Array.from({ length: 80 }, () => gauss() * 2);
    for (const n of d.names) { let cum = 0; n.y = n.y.map((v, t) => { cum += sh[t]; return (v as number) * Math.exp(cum / 100); }); }
    const a = K.runRegression(d, cfg({ peers: false, shifts: 30 })), b = K.runRegression(d, cfg({ shifts: 30 }));
    runs++;
    if (a.total!.lo <= 0 && a.total!.hi >= 0) cover++;
    if (b.total!.lo <= 0 && b.total!.hi >= 0) covP++;
    if (/is clear/.test(K.regVerdict(b))) alarms++;
  }
  check("95% range covers the truth under shared shocks", cover / runs >= 0.9, `${cover}/${runs}`);
  check("95% range covers the truth vs peers", covP / runs >= 0.9, `${covP}/${runs}`);
  check("few false 'clear' verdicts", alarms / runs <= 0.08, `${alarms}/${runs}`);
  let cov1 = 0;
  for (let k = 0; k < 400; k++) { const d = panel(1, 60, { beta: 0.5, noise: 2 }); const f = K.runRegression(d, cfg({ shifts: 5 })).total!; if (f.lo <= 0.5 && f.hi >= 0.5) cov1++; }
  check("one name: 95% range covers", cov1 / 400 >= 0.92 && cov1 / 400 <= 0.985, `${cov1}/400`);

  // ── Y built from X: price ÷ estimate ──
  const dp = panel(25, 120, { beta: 0.7, noise: 4 }); // y = price reacting 0.7 to the estimate x
  const price = dp.names.map((n) => n.y as number[]);
  const pe: D = { ...dp, names: dp.names.map((n, i) => ({ id: n.id, x: n.x, y: price[i].map((p, t) => p / (n.x[t] as number)) })), mech: { sign: -1 } };
  const rp = K.runRegression(dp, cfg()), rm = K.runRegression(pe, cfg());
  check("arithmetic + rest = total, exactly", near(rm.arithmetic!.b + rm.rest!.b, rm.total!.b, 1e-9), [rm.arithmetic!.b, rm.rest!.b.toFixed(3), rm.total!.b.toFixed(3)]);
  check("a multiple's arithmetic is −1", near(rm.arithmetic!.b, -1, 1e-9));
  check("the rest is the price's own slope", near(rm.rest!.b, rp.total!.b, 1e-9) && near(rm.rest!.se, rp.total!.se, 1e-9), [rm.rest!.b, rp.total!.b]);
  const dn = panel(25, 120, { beta: 0, noise: 4 });
  const pn: D = { ...dn, names: dn.names.map((n) => ({ id: n.id, x: n.x, y: (n.y as number[]).map((p, t) => p / (n.x[t] as number)) })), mech: { sign: -1 } };
  const rn = K.runRegression(pn, cfg());
  check("arithmetic alone is never called a real link", near(rn.total!.b, -1, 0.15) && !/is clear/.test(K.regVerdict(rn)), `${rn.total!.b.toFixed(2)}: ${K.regVerdict(rn)}`);
  check("placebo is judged on the rest", Math.abs(rn.placebo!.mean) < 0.15, rn.placebo!.mean.toFixed(3));
  // A yield in bp: E / P, X = E. Arithmetic ≈ the yield level per 1%.
  const yl: D = { ...dp, names: dp.names.map((n, i) => ({ id: n.id, x: n.x, y: (n.x as number[]).map((e, t) => (e / price[i][t]) * 100) })), y: BP, mech: { sign: 1 } };
  const ry = K.runRegression(yl, cfg());
  const lvl = yl.names.flatMap((n) => n.y as number[]); const avgY = lvl.reduce((a, b) => a + b, 0) / lvl.length;
  check("yield: arithmetic + rest = total", near(ry.arithmetic!.b + ry.rest!.b, ry.total!.b, 1e-6), [ry.arithmetic!.b.toFixed(2), ry.rest!.b.toFixed(2)]);
  check("yield: arithmetic ≈ 1% of the yield, in bp", near(ry.arithmetic!.b / avgY, 1, 0.35), { arithmetic: ry.arithmetic!.b.toFixed(1), yieldPct: avgY.toFixed(1) });

  // ── Timing ──
  const dl = panel(30, 120, { beta: 0.8, lead: 1 });
  const rl = K.runRegression(dl, cfg());
  const best = [...rl.timing].sort((a, b) => Math.abs(b.fit!.b) - Math.abs(a.fit!.b))[0];
  check("timing finds X leading by one window", best.lag === 1 && near(best.fit!.b, 0.8, 0.15), rl.timing.map((t) => `${t.lag}:${t.fit!.b.toFixed(2)}`).join(" "));
  check("lag setting reads the lead", near(K.runRegression(dl, cfg({ lag: 1 })).total!.b, 0.8, 0.15) && near(rl.total!.b, 0, 0.15));

  // ── Filters read X only ──
  const dt = panel(20, 120, { beta: 0.5, noise: 1 });
  dt.names[0].x = dt.names[0].x.map((v, t) => (t >= 60 ? (v as number) * 30 : v)); // one absurd jump
  const full = K.runRegression(dt, cfg()), cut = K.runRegression(dt, cfg({ trim: 0.02 }));
  check("outlier swamps an untrimmed fit", Math.abs(full.total!.b - 0.5) > 0.2 && near(cut.total!.b, 0.5, 0.08), [full.total!.b.toFixed(2), cut.total!.b.toFixed(2)]);
  check("trim reports its cutoff", cut.size.cutoff! < 5 && cut.size.dropped > 0 && cut.size.max > 300, { cutoff: cut.size.cutoff!.toFixed(1), dropped: cut.size.dropped });
  const up = K.runRegression(d1, cfg({ side: "up" }));
  check("raises only", Array.from(up.obs.dx).every((v) => v > 0) && up.total!.n < r1.total!.n && near(up.total!.b, 0.6, 0.25));
  check("split by direction", !!r1.up && !!r1.down && near(r1.up.b, 0.6, 0.25) && near(r1.down.b, 0.6, 0.25));
  check("from year", K.runRegression(d1, cfg({ fromYear: 2015 })).from >= "2015-01" && r1.from === "2010-02", K.runRegression(d1, cfg({ fromYear: 2015 })).from);

  // ── Windows ──
  const step = (n: number) => ({ id: "A", x: Array.from({ length: n }, (_, i) => 100 + i) as (number | null)[], y: Array.from({ length: n }, (_, i) => 50 + (i % 7)) as (number | null)[] });
  const w3 = K.runRegression({ months: axis(50), names: [step(50), { ...step(50), id: "B" }], sharedX: false, x: LOG, y: LOG, mech: null }, cfg({ window: 3, peers: false }));
  check("quarters end Mar/Jun/Sep/Dec and the unfinished one is out", w3.obs.period.length / 2 === 15 && w3.to === "2013-12", { n: w3.obs.period.length / 2, to: w3.to });
  const sparseSide = { ...LOG, sparse: true };
  const sp = (n: number) => Array.from({ length: n }, (_, i) => (i % 3 === 1 ? 10 + i : null));
  const ws = K.runRegression({ months: axis(60), names: ["A", "B"].map((id) => ({ id, x: sp(60), y: step(60).y })), sharedX: false, x: sparseSide, y: LOG, mech: null }, cfg({ window: 3, peers: false }));
  check("a slow metric uses its last reading in the window", ws.total!.n === 38, ws.total!.n);
  const bad = panel(5, 60, { beta: 0.5 }); bad.names[0].x[30] = -1; bad.names[0].x[31] = 0;
  const rb = K.runRegression(bad, cfg({ peers: false }));
  check("a non-positive value is left out, not read as no move", rb.total!.n === 5 * 59 - 3, rb.total!.n);
  const lv = panel(5, 60, { beta: 0.5 });
  lv.names.forEach((n) => { n.x = n.x.map((v) => (v as number) - 100); });
  check("a level-change X may be negative", K.runRegression({ ...lv, x: BP }, cfg({ peers: false })).total!.n === 5 * 59);

  // ── A shared X ──
  const ser = Array.from({ length: 120 }, () => gauss()); let cum = 100; const sx = ser.map((v) => (cum *= Math.exp(v / 100)));
  const ds: D = { months: axis(120), sharedX: true, x: LOG, y: LOG, mech: null, names: Array.from({ length: 12 }, (_, i) => { let p = 10; return { id: `S${i}`, x: sx, y: ser.map((v) => (p *= Math.exp((-0.9 * v + gauss()) / 100))) }; }) };
  const rs = K.runRegression(ds, cfg());
  check("a shared X can't be taken vs peers, and still fits", !rs.peers && near(rs.total!.b, -0.9, 0.15) && rs.placebo === null, rs.total!.b.toFixed(2));

  // ── Per name, pulled toward the group ──
  const dq = panel(40, 60, { beta: 0, betaOf: (i) => (i < 20 ? 0.2 : 1.0), noise: 3 });
  const rq = K.runRegression(dq, cfg());
  const err = (f: (n: any) => number) => Math.sqrt(rq.names.reduce((s, n, i) => s + (f(n) - (Number(n.id.slice(1)) < 20 ? 0.2 : 1.0)) ** 2, 0) / rq.names.length);
  check("pulling toward the group beats raw slopes", rq.names.length === 40 && err((n) => n.shrunk) < err((n) => n.b), { raw: err((n) => n.b).toFixed(3), pulled: err((n) => n.shrunk).toFixed(3) });
  check("a noisier name is pulled further", rq.names.every((n) => n.weight > 0 && n.weight < 1 && n.shrunkSe < n.se));
  const same = K.runRegression(panel(40, 60, { beta: 0.5, noise: 3 }), cfg());
  check("identical names: little real spread", (same.realSpread ?? 1) < 0.5 && (rq.realSpread ?? 0) > 0.15, [same.realSpread?.toFixed(2), rq.realSpread?.toFixed(2)]);

  // ── The typed move ──
  const pr = K.predict({ b: 0.5, lo: 0.3, hi: 0.7 }, 2, LOG, LOG)!;
  check("predict +2%", near(pr.mid, 0.995, 0.01) && pr.lo < pr.mid && pr.hi > pr.mid, pr);
  const prn = K.predict({ b: -0.44, lo: -0.6, hi: -0.28 }, -10, LOG, LOG)!;
  check("predict a fall, range stays ordered", prn.mid > 0 && prn.lo < prn.hi, prn);
  check("predict in bp", near(K.predict({ b: 6, lo: 5, hi: 7 }, 1, LOG, BP)!.mid, 5.97, 0.01));
  check("predict from bp", near(K.predict({ b: -0.05, lo: -0.06, hi: -0.04 }, 100, BP, LOG)!.mid, -4.877, 0.01));
  check("−100% isn't a move", K.predict({ b: 1, lo: 1, hi: 1 }, -100, LOG, LOG) === null);
  check("warns past the data", /beyond the data/.test(K.moveWarning(50, LOG, cut) ?? "") && K.moveWarning(0.5, LOG, cut) === null);
  const sm = K.similarMoves(r1.obs, r1.peers, 1);
  check("moves like this one", sm.n > 200 && near(sm.fit!.b, 0.6, 0.25), { n: sm.n, b: sm.fit!.b.toFixed(2) });
  check("too thin is said", /Too thin/.test(K.regVerdict(K.runRegression(panel(1, 20, { beta: 0.5 }), cfg()))));
  const kink = panel(40, 150, { beta: 0, noise: 1 });
  // Reaction fades for big moves: y = x for small, 0.3x beyond ±1.5.
  kink.names.forEach((n) => { let y = 20; let px = 100; n.y = n.x.map((v) => { const dx = 100 * Math.log((v as number) / px); px = v as number; const m = Math.abs(dx); return (y *= Math.exp(((m < 1.5 ? dx : Math.sign(dx) * (1.5 + 0.1 * (m - 1.5))) + gauss() * 0.5) / 100)); }); });
  const rk = K.runRegression(kink, cfg());
  check("size buckets show a fading response", rk.buckets[0].fit!.b > rk.buckets[3].fit!.b + 0.2, rk.buckets.map((b) => `${b.label}: ${b.fit?.b.toFixed(2)}`));

  // ── What a metric is made of ──
  check("multiple vs its estimate", JSON.stringify(L.builtInMath("P/FFO FY2", "FFO FY2")?.sign) === "-1" && L.builtInMath("P/FFO (FY1)", "FFO FY1")?.sign === -1);
  check("multiple vs price, yield vs price and estimate", L.builtInMath("P/FFO FY2", "close")?.sign === 1 && L.builtInMath("FFO Yield FY2", "close")?.sign === -1 && L.builtInMath("FFO Yield FY2", "FFO FY2")?.sign === 1 && L.builtInMath("Dividend Yield", "close")?.sign === -1);
  check("a different year isn't a part", L.builtInMath("P/FFO FY2", "FFO FY1") === null && L.builtInMath("P/FFO FY2", "AFFO FY2") === null);
  check("shared ingredient is named", L.sharedPiece("P/FFO FY2", "P/AFFO FY2") === "the share price" && L.sharedPiece("EV/EBITDA FY2", "close") === "the share price" && L.sharedPiece("P/FFO FY2", "Short Interest%") === null, [L.sharedPiece("P/FFO FY2", "P/AFFO FY2")]);
  check("roll kinds", L.rollKindOf("FFO FY2")?.op === "mul" && L.rollKindOf("P/FFO FY2")?.op === "div" && L.rollKindOf("P/FFO (FY1)")?.period === "FY1" && L.rollKindOf("AFFO Yield FY2")?.op === "mul" && L.rollKindOf("FFO LTM") === null && L.rollKindOf("close") === null);
  check("per-share estimates default to %, the rest to the app rule", L.regDefaultChange("EPS FY1") === "pct" && L.regDefaultChange("FFO FY2") === "pct" && L.regDefaultChange("FY1 FFO Growth") === "level" && L.regDefaultChange("FFO Yield FY2") === "level" && L.regDefaultChange("P/FFO FY2") === "pct" && L.regDefaultChange("close") === "pct");
  check("slopes are quoted per a readable step", K.stepOf(LOG).label === "+1%" && K.stepOf(BP).step === 100);

  // ── Correlation's Sensitivity (β units) legs ──
  const E = await import("../client/src/lib/correlationEngine");
  const legs = await Promise.all(["ADC:close", "ADC:P/FFO FY2", "ADC:FFO Yield FY2", "ADC:Dividend Yield", "ADC:FY1 FFO Growth", "ADC:Short Interest%", "BASKET:abc"].map((s) => E.sensitivityLeg(s)));
  check("price, multiple and basket legs are unchanged (%)", [0, 1, 6].every((i) => legs[i].kind === "pct"), legs.map((l) => l.kind).join(" "));
  check("yields and growth rates are read in percentage points", [2, 3, 4].every((i) => legs[i].kind === "diff" && (legs[i] as any).perPoint === 100) && (legs[5] as any).perPoint === 1, legs.slice(2, 6));
  check("a z-score or rate of change is read in its own units", (await E.sensitivityLeg("ADC:close", { kind: "zscore", period: 20 })).kind === "level" && (await E.sensitivityLeg("ADC:close", { kind: "rsi", period: 14 })).kind === "pct");
  check("RSI and realized vol of a yield are read as the indicator, not in the yield's points", (await E.sensitivityLeg("ADC:Dividend Yield", { kind: "rsi", period: 14 })).kind === "pct" && (await E.sensitivityLeg("ADC:Dividend Yield", { kind: "vol", period: 20 })).kind === "pct" && (await E.sensitivityLeg("ADC:Dividend Yield", { kind: "sma", period: 20 })).kind === "diff");
  const al2 = { dates: ["a", "b", "c", "d", "e"], valuesA: [10, 11, 12, 13, 14], valuesB: [1, 2, -1, 3, 6] }, pp = { a: { kind: "pct" as const }, b: { kind: "pct" as const } };
  const us = E.usablePeriods(al2, pp), sp2 = E.sensitivityPair(us, pp);
  check("a value at or below zero drops its period; the next change runs from the last usable one", us.skippedDates.join() === "c" && sp2.dates.join() === "b,d,e" && Math.abs(sp2.b[1] - 100 * Math.log(1.5)) < 1e-9 && Math.abs(sp2.a[1] - 100 * Math.log(13 / 11)) < 1e-9, sp2);
  check("a level leg keeps values at or below zero", E.usablePeriods(al2, { a: { kind: "pct" }, b: { kind: "level" } }).dates.length === 5);
  // The change mode can be chosen for a stock metric.
  check("a multiple can be read as a level change, a yield as a % change", (await E.sensitivityLeg("ADC:P/FFO FY2", null, "level")).kind === "level" && (await E.sensitivityLeg("ADC:Dividend Yield", null, "pct")).kind === "pct" && (await E.sensitivityLeg("ADC:close", null, "level")).kind === "pct" && (await E.sensitivityLeg("ADC:P/FFO FY2", { kind: "zscore", period: 20 }, "pct")).kind === "level");
  const lg = await E.sensitivityLegs("ADC:Dividend Yield", "ADC:close"), lr = await E.sensitivityLegs("ADC:Dividend Yield", "MACRO:DGS10");
  check("a yield on a price reads bp per +1%", E.sensitivityBetaUnit(lg.a, lg.b) === "bp per +1%" && (lg.a as any).perPoint === 10000 && (lr.b.kind !== "diff" || E.sensitivityBetaUnit(lr.a, lr.b) === "pp per +100bp"), lg);
  const sp3 = E.sensitivityPair({ dates: ["a", "b", "c"], valuesA: [0.045, 0.046, 0.044], valuesB: [100, 101, 99] }, { a: { kind: "diff", perPoint: 100 }, b: { kind: "pct" } });
  check("a decimal yield moves in points", Math.abs(sp3.a[0] - 0.1) < 1e-9 && Math.abs(sp3.a[1] + 0.2) < 1e-9, sp3.a);
  check("beta units", E.sensitivityBetaUnit({ kind: "pct" }, { kind: "pct" }) === "% per +1%" && E.sensitivityBetaUnit({ kind: "pct" }, { kind: "diff", perPoint: 1 }) === "% per +100bp" && E.sensitivityBetaUnit({ kind: "diff", perPoint: 1 }, { kind: "level" }) === "pp per +1 unit");

  // ── Correlation statistics on part of the history ──
  const days = (n: number) => { const out: string[] = []; for (const d = new Date("2015-01-01T00:00:00Z"); out.length < n; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); return out; };
  const dd = days(1200); let pa = 50, pb = 80;
  const sb = dd.map((time, i) => { const x = gauss(); pb *= Math.exp(x / 100); pa *= Math.exp(((i < 600 ? 0.2 : 1.5) * x + 0.2 * gauss()) / 100); return { a: { time, value: pa }, b: { time, value: pb } }; });
  const ov = { overrideA: sb.map((s) => s.a), overrideB: sb.map((s) => s.b) };
  const all = await E.fetchPairwiseCorrelation("T:close", "U:close", 60, "sensitivity", ov), none = await E.fetchPairwiseCorrelation("T:close", "U:close", 60, "sensitivity", { ...ov, startDate: "" });
  const late = await E.fetchPairwiseCorrelation("T:close", "U:close", 60, "sensitivity", { ...ov, startDate: dd[600] });
  check("no start date = exactly the old result", JSON.stringify(all) === JSON.stringify(none) && all.summary.since === undefined && all.summary.observations === 1199);
  check("a start date limits the statistics", near(late.summary.beta, 1.5, 0.05) && near(all.summary.beta, 0.85, 0.15) && late.summary.observations === 600 && late.summary.since === dd[600], { late: late.summary.beta, all: all.summary.beta, n: late.summary.observations, since: late.summary.since });
  check("rolling lines and levels keep all history", JSON.stringify(late.rolling) === JSON.stringify(all.rolling) && JSON.stringify(late.rollingBeta) === JSON.stringify(all.rollingBeta) && late.levelsA.length === all.levelsA.length);
  check("scatter follows the statistics", late.scatter.every((p) => p.date >= dd[600]) && all.scatter.some((p) => p.date < dd[600]));
  const lagd = await E.fetchPairwiseCorrelation("T:close", "U:close", 60, "sensitivity", { ...ov, startDate: dd[600], lagBars: 2 });
  check("works with a lag", lagd.summary.observations === 600 && Math.abs(lagd.summary.beta) < 0.2, lagd.summary.beta);
  const few = await E.fetchPairwiseCorrelation("T:close", "U:close", 60, "sensitivity", { ...ov, startDate: dd[1195] });
  check("too little since the start date is said", /Only 5 periods since/.test(few.error ?? ""), few.error);

  // ── Macro Sensitivity "Corr →": the Pair tab gives back the row ──
  const MS = await import("../client/src/lib/macroSensitivity"), SE = await import("../client/src/lib/macroSensEngine"), CF = await import("../client/src/lib/chartFrequency");
  check("quarter keys", CF.periodKey("2026-01-02", "quarterly") === "2026-Q1" && CF.periodKey("2026-03-31", "quarterly") === "2026-Q1" && CF.periodKey("2026-04-01", "quarterly") === "2026-Q2" && CF.periodKey("2026-12-31", "quarterly") === "2026-Q4" && CF.periodKey("2026-11-25", "monthly") === "2026-11");
  const qs = CF.downsampleSeries([["2026-01-05", 1], ["2026-03-30", 2], ["2026-04-01", 3], ["2026-06-30", 4], ["2026-07-01", 5]].map(([time, value]) => ({ time: time as string, value: value as number })), "quarterly");
  check("quarterly bars hold the quarter's last value", qs.map((p) => `${p.time}=${p.value}`).join() === "2026-03-30=2,2026-06-30=4,2026-07-01=5", qs);
  const long = days(4200); let fx = 60, yv = 15;
  // Y dips to or below zero for a while (a negative estimate), so the zero rule is exercised.
  const raw4 = long.map((time, i) => { const x = gauss(); fx = Math.max(1, fx * Math.exp(x / 100)); yv *= Math.exp((0.6 * x + 0.5 * gauss()) / 100); return { time, f: fx, y: i > 1500 && i < 1640 ? -2 : yv }; });
  const fP = raw4.map((p) => ({ time: p.time, value: p.f })), yP = raw4.map((p) => ({ time: p.time, value: p.y }));
  const off: string[] = []; let tried = 0;
  for (const freq of ["daily", "weekly", "monthly", "quarterly"] as const) for (const lag of [0, 2]) for (const lookback of ["5y", "all"]) for (const mode of ["pct", "level"] as const) {
    const start = lookback === "all" ? "" : long[long.length - 1300];
    const cfg: any = { factorKind: "pct", factorToBp: 1, lag, startDate: start, rollWindow: 12, regimeWindow: 4, minObs: 8, sparkPoints: 60, yKind: mode === "level" ? "level" : "log", yScale: 1 };
    const row: any = MS.computeMacroSensitivity({ ticker: "T", stock: MS.samplePeriods(yP.map((p) => p.time), yP.map((p) => p.value), freq), factor: MS.samplePeriods(fP.map((p) => p.time), fP.map((p) => p.value), freq), market: null, cfg });
    const h = SE.corrHandoffFor("T", { factorLabel: "", factorKind: "pct", freq, market: null, lag, lookback, rollWindow: 12, regimeWindow: 4, factorSpec: "U:close", yMetric: "P/FFO FY2", yMode: mode, yUnit: "" });
    const pr: any = await E.fetchPairwiseCorrelation(h.specA, h.specB, h.window, h.mode, { freq: h.freq, lagBars: h.lag, startDate: start, changeA: h.changeA, overrideA: yP, overrideB: fP });
    tried++;
    const roll = pr.rollingBeta?.[pr.rollingBeta.length - 1]?.value;
    if (row.skip || pr.error || Math.abs(row.beta - pr.summary.beta) > 6e-5 || row.n !== pr.summary.observations || Math.abs(row.rollNow - roll) > 1e-3) off.push(`${freq} lag ${lag} ${lookback} ${mode}: row ${row.skip ?? `${row.beta} n${row.n} roll ${row.rollNow}`} vs ${pr.error ?? `${pr.summary.beta} n${pr.summary.observations} roll ${roll}`}`);
  }
  check(`the hand-off gives back the row's beta, periods and rolling beta (${tried} set-ups, values at or below zero included)`, off.length === 0, off.slice(0, 4));
  const hq = SE.corrHandoffFor("ADC", { factorLabel: "", factorKind: "diff", freq: "quarterly", market: null, lag: 1, lookback: "10y", rollWindow: 6, regimeWindow: 2, factorSpec: "MACRO:DGS10" });
  check("a price run hands off quarterly bars, its own lag and the table's window floor", hq.freq === "quarterly" && hq.lag === 1 && hq.window === 10 && hq.specA === "ADC:close" && !("changeA" in hq) && hq.timeRange === "all", hq);
  check("own-unit level runs are quoted per +100bp, bp ones per bp", SE.betaUnitLabel({ factorKind: "diff", yMetric: "P/FFO FY2", yMode: "level", yUnit: "", yPer100: true }) === "units of P/FFO FY2 per +100bp" && SE.betaUnitLabel({ factorKind: "diff", yMetric: "Dividend Yield", yMode: "level", yUnit: "bp" }) === "bp of Dividend Yield per bp" && SE.betaUnitLabel({ factorKind: "pct", yMetric: "P/FFO FY2", yMode: "level", yUnit: "", yPer100: true }) === "units of P/FFO FY2 per +1%" && MS.betaScaleOf({ factorKind: "diff", yKind: "level", yPer100: true }) === 100 && MS.betaScaleOf({ factorKind: "diff", yKind: "level" }) === 1 && MS.betaScaleOf({ factorKind: "pct", yKind: "level", yPer100: true }) === 1);
  check("a run saved before that keeps its per-bp label", SE.betaUnitLabel({ factorKind: "diff", yMetric: "P/FFO FY2", yMode: "level", yUnit: "" }) === "units of P/FFO FY2 per bp");
  // Few periods: as few as the table shows.
  const short = long.slice(-9 * 66);
  const sh: any = await E.fetchPairwiseCorrelation("T:close", "U:close", 12, "sensitivity", { freq: "quarterly", overrideA: short.map((time, i) => ({ time, value: 50 + i * 0.1 + gauss() })), overrideB: short.map((time) => ({ time, value: 80 + gauss() })) });
  check("a row with 8 or 9 periods opens", !sh.error && sh.summary.observations >= 8 && sh.summary.observations <= 10 && JSON.stringify(sh).indexOf("NaN") < 0 && [sh.summary.beta, sh.summary.correlation, sh.summary.pValue].every(Number.isFinite) && sh.acfA.every((p: any) => Number.isFinite(p.value)), { n: sh.summary.observations, err: sh.error });

  // ── A Yahoo name: changes on dividend-adjusted closes, levels on the price ──
  const yDays = days(900); let px0 = 100, adjF = 1;
  // A 1% dividend every 60 days: the price drops by it, the adjusted close doesn't.
  const tr = yDays.map(() => gauss() / 100), adjUp: number[] = [], rawPx: number[] = [];
  yDays.forEach((_, i) => { if (i % 60 === 59) px0 *= 0.99; px0 *= Math.exp(tr[i]); rawPx.push(px0); });
  yDays.slice().reverse().forEach((_, r) => { const i = yDays.length - 1 - r; adjUp[i] = rawPx[i] * adjF; if (i % 60 === 59) adjF *= 0.99; });
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async (u: any) => {
    const json = (v: any) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
    if (/yahoo-prices\/ZZYA/i.test(String(u))) return json({ dates: yDays, opens: rawPx, highs: rawPx, lows: rawPx, closes: rawPx, adjCloses: adjUp, volumes: rawPx.map(() => 1) });
    if (/yahoo-prices\/ZZNA/i.test(String(u))) return json({ dates: yDays, opens: rawPx, highs: rawPx, lows: rawPx, closes: rawPx, volumes: rawPx.map(() => 1) });
    return /api\/tickers/.test(String(u)) ? json([]) : new Response("", { status: 404 });
  };
  const mirror = yDays.map((time, i) => ({ time, value: 20 * Math.exp(tr.slice(0, i + 1).reduce((x, v) => x + v, 0)) })); // moves one for one with total return
  const yRun = async (mode: string, o: any = {}) => E.fetchPairwiseCorrelation("T:close", "ZZYA:close", 60, mode, { overrideA: mirror, ...o }) as any;
  const [ySens, yRet, yLev, yMon, ySma] = [await yRun("sensitivity"), await yRun("returns"), await yRun("levels"), await yRun("sensitivity", { freq: "monthly" }), await yRun("returns", { transformB: { kind: "sma", period: 5 } })];
  check("a Yahoo leg's changes have the dividends added back", near(ySens.summary.beta, 1, 1e-3) && near(yRet.summary.beta, 1, 1e-3) && near(yMon.summary.beta, 1, 1e-3) && ySens.summary.correlation > 0.9999, [ySens.summary.beta, yRet.summary.beta, yMon.summary.beta]);
  check("the Levels pane and Levels mode keep the price", near(ySens.levelsB[0].value, rawPx[0], 1e-9) && near(yLev.levelsB[0].value, rawPx[0], 1e-9) && near(yLev.scatter[0].x, rawPx[0], 1e-9) && Math.abs(adjUp[0] - rawPx[0]) > 5 && ySens.levelsB.length === yDays.length);
  check("an indicator leg reads the price it is drawn on", ySma.levelsB[10].time === yDays[14] && near(ySma.levelsB[10].value, rawPx.slice(10, 15).reduce((x, v) => x + v, 0) / 5, 1e-6), ySma.levelsB[10]);
  const yNone: any = await E.fetchPairwiseCorrelation("T:close", "ZZNA:close", 60, "returns", { overrideA: mirror });
  check("with no adjusted closes it reads the close", yNone.summary.correlation < 0.999 && yNone.summary.correlation > 0.9, yNone.summary.correlation);
  (globalThis as any).fetch = realFetch;

  check("last complete month", L.lastCompleteMonth("2026-11-25") === "2026-10" && L.lastCompleteMonth("2026-10-30") === "2026-10" && L.lastCompleteMonth("2026-11-30") === "2026-11");
  const mi = new Map([["2026-01", 0], ["2026-02", 1], ["2026-03", 2]]);
  const pts = [{ time: "2026-01-30", value: 1 }, { time: "2026-02-10", value: 2 }, { time: "2026-03-31", value: 3 }, { time: "2026-03-02", value: 9 }];
  check("month samples: a series that stopped mid-month doesn't count as month-end", JSON.stringify(L.sampleMonths(pts, mi, 3, true)) === "[1,null,3]" && JSON.stringify(L.sampleMonths(pts, mi, 3, false)) === "[1,2,3]", [L.sampleMonths(pts, mi, 3, true), L.sampleMonths(pts, mi, 3, false)]);

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
