// Engine probes for docs/indicator-response-plan.md (Phase 0).
//   npx tsx --tsconfig tsconfig.json verify-response-analog-engine.mts
//
// Mirrors indicator/response_analog_test.go in Stock-market-alert-app: the two
// engines must agree on the same synthetic input.
import { computeResponseAnalog, responseAnalogDetailAt, resolveResponseInput } from "@/lib/responseAnalog";
import { computeWilliamsR } from "@/lib/indicators";
import { computeWilliamsR } from "@/lib/indicators";
import { getIndicatorDef, resolveParams } from "@/lib/indicatorRegistry";
import { getCatalogSignal } from "@/lib/universalSignalCatalog";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`); };
const approx = (a: number | null | undefined, b: number, eps = 1e-6) => a != null && Math.abs(a - b) < eps;

// synthLegs: `cycles` triangle-wave legs of amplitude amp over `half` bars
// each way; price rises responses[c]% over each up-leg and gives it back on
// the down-leg. The final up-leg is half-way with a muted response.
function synthLegs(cycles: number, half: number, amp: number, responses: number[], curResp: number) {
  const x: number[] = [], closes: number[] = [];
  let price = 100;
  for (let c = 0; c < cycles; c++) {
    const start = price;
    for (let b = 0; b <= half; b++) { x.push((amp * b) / half); closes.push(start * (1 + (responses[c] / 100) * b / half)); }
    const top = closes[closes.length - 1];
    for (let b = 1; b <= half; b++) { x.push(amp - (amp * b) / half); closes.push(top - (top - start) * b / half); }
    price = closes[closes.length - 1];
  }
  const start = price;
  for (let b = 1; b <= half / 2; b++) { x.push((amp * b) / half); closes.push(start * (1 + (curResp / 100) * b / (half / 2))); }
  return { x, closes };
}

// P-1 under-response → percentile 0, ratio 0.5/2.75, 4 analogs (Go test parity)
{
  const { x, closes } = synthLegs(4, 10, 20, [4, 5, 6, 7], 0.5);
  const out = computeResponseAnalog(x, closes, { history: 1000, reversal: 5, minAnalogs: 3 });
  const last = x.length - 1;
  check(out.legDir[last] === 1, "P-1 legDir = +1");
  check(approx(out.legMove[last], 10), "P-1 legMove = 10", String(out.legMove[last]));
  check(out.analogs[last] === 4, "P-1 analogs = 4", String(out.analogs[last]));
  check(approx(out.pricePct[last], 0.5), "P-1 pricePct = 0.5", String(out.pricePct[last]));
  check(out.pctile[last] === 0, "P-1 pctile = 0", String(out.pctile[last]));
  check(approx(out.ratio[last], 0.5 / 2.75), "P-1 ratio = 0.5/2.75", String(out.ratio[last]));
}

// P-2 history window limits analogs; below min_analogs pctile is null
{
  const { x, closes } = synthLegs(4, 10, 20, [4, 5, 6, 7], 0.5);
  const last = x.length - 1;
  const a = computeResponseAnalog(x, closes, { history: 30, reversal: 5, minAnalogs: 3 });
  check(a.analogs[last] === 1, "P-2 history=30 → 1 analog", String(a.analogs[last]));
  check(a.pctile[last] === null, "P-2 pctile null below minAnalogs");
  const b = computeResponseAnalog(x, closes, { history: 30, reversal: 5, minAnalogs: 1 });
  check(b.pctile[last] === 0, "P-2 minAnalogs=1 → pctile 0");
}

// P-3 over-response → percentile 100, ratio > 1
{
  const { x, closes } = synthLegs(4, 10, 20, [1, 1, 1, 1], 9);
  const out = computeResponseAnalog(x, closes, { history: 1000, reversal: 5 });
  const last = x.length - 1;
  check(out.pctile[last] === 100, "P-3 pctile = 100", String(out.pctile[last]));
  check((out.ratio[last] ?? 0) > 1, "P-3 ratio > 1", String(out.ratio[last]));
}

// P-4 causal: values at bar i unchanged when later bars are appended
{
  const { x, closes } = synthLegs(4, 10, 20, [4, 5, 6, 7], 0.5);
  const full = computeResponseAnalog(x, closes, { history: 1000, reversal: 5 });
  const cut = x.length - 7;
  const part = computeResponseAnalog(x.slice(0, cut), closes.slice(0, cut), { history: 1000, reversal: 5 });
  let repaints = 0;
  for (let i = 0; i < cut; i++) {
    for (const k of ["pctile", "ratio", "legMove", "analogs"] as const) {
      const a = full[k][i], b = part[k][i];
      if (a === null && b === null) continue;
      if (a === null || b === null || Math.abs(a - b) > 1e-9) repaints++;
    }
  }
  check(repaints === 0, "P-4 no repainting (explicit reversal; auto reversal is a whole-series scale by design)", `${repaints} mismatches`);
}

// P-5 detail snapshot agrees with the series and exposes the analogs
{
  const { x, closes } = synthLegs(4, 10, 20, [4, 5, 6, 7], 0.5);
  const d = responseAnalogDetailAt(x, closes, { history: 1000, reversal: 5 });
  const out = computeResponseAnalog(x, closes, { history: 1000, reversal: 5 });
  const last = x.length - 1;
  check(!!d && d.dir === 1 && d.legStart === last - 5, "P-5 current leg", d ? `dir=${d.dir} start=${d.legStart}` : "null");
  check(!!d && d.analogs.length === 4, "P-5 4 analogs");
  check(!!d && [2, 2.5, 3, 3.5].every((w, i) => approx(d.analogs[i].respPct, w)), "P-5 analog responses 2/2.5/3/3.5");
  check(!!d && [4, 5, 6, 7].every((w, i) => approx(d.analogs[i].fullPct, w)), "P-5 analog full-leg 4/5/6/7");
  check(!!d && approx(d.median, 2.75) && d.pctile === out.pctile[last] && approx(d.ratio, out.ratio[last] ?? NaN), "P-5 median/pctile/ratio agree with series");
}

// P-6 input resolver: RSI source is centred at 0 and aligned to bars
{
  const dates = (n: number) => { const o: string[] = []; const d = new Date(Date.UTC(2020, 0, 1)); while (o.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) o.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return o; };
  const n = 120; const ds = dates(n);
  const bars = ds.map((time, i) => { const c = 100 + 10 * Math.sin(i / 7); return { time, open: c, high: c * 1.004, low: c * 0.996, close: c }; });
  const rsi = resolveResponseInput(bars, 0, 14);
  const finite = rsi.filter((v): v is number => v != null);
  check(rsi.length === n && finite.length > 90, "P-6 RSI aligned full-length", `${finite.length} finite`);
  check(finite.every((v) => v >= -50 && v <= 50), "P-6 RSI centred within ±50");
  for (const src of [1, 2, 3, 4, 5, 6]) {
    const s = resolveResponseInput(bars, src, 14);
    check(s.length === n && s.some((v) => v != null), `P-6 source ${src} resolves`);
  }
  // Alignment: Williams %R from the resolver must equal the direct compute at the same bar time.
  const direct = computeWilliamsR(bars, 14);
  const wr = resolveResponseInput(bars, 4, 14);
  const idx = new Map(bars.map((b, i) => [b.time, i]));
  const misaligned = direct.filter((d) => Math.abs((wr[idx.get(d.time)!] ?? NaN) - d.value) > 1e-9).length;
  check(direct.length > 50 && misaligned === 0, "P-6 Williams %R aligned by bar time", `${misaligned} misaligned of ${direct.length}`);
}

// P-7 registry + catalog wiring
{
  const def = getIndicatorDef("indresp"), legs = getIndicatorDef("indresplegs");
  check(!!def && def.renderTarget === "pane" && !!def.renderPane, "P-7 indresp registered as pane indicator");
  check(!!legs && legs.renderTarget === "overlay" && !!legs.renderOverlay, "P-7 indresplegs registered as overlay");
  const p = def ? resolveParams(def, undefined, "weekly") : {};
  check(p.history === 250 && p.source === 0 && p.show === 0, "P-7 weekly default history 250", JSON.stringify(p));
  const sig = getCatalogSignal("tech.ind_response");
  check(!!sig && sig.paramPresets.length === 4, "P-7 catalog signal present");
  // Catalog detect on the synthetic: a down-leg with price holding → long fires somewhere.
  const { x, closes } = synthLegs(6, 10, 20, [4, 5, 6, 7, 6, 5], 0.5);
  void x;
  const ds2 = Array.from({ length: closes.length }, (_, i) => `2021-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`);
  const prm = { source: 6, period: 14, history: 1000, reversal: 5, pct: 50, minMove: 0, minAnalogs: 1 };
  const fired = sig ? sig.detect({ subject: "T", dates: ds2, closes }, prm, "long") : [];
  const outL = computeResponseAnalog(closes, closes, { history: 1000, reversal: 5, minAnalogs: 1 });
  const inZone = (i: number) => outL.legDir[i] === -1 && (outL.pctile[i] ?? 100) < 50;
  const onEntry = fired.every((i) => inZone(i) && (i === 0 || !inZone(i - 1)));
  check(fired.length > 0 && onEntry, "P-7 catalog long fires on ENTRY into an under-responding DOWN-leg", `${fired.length} firings`);
  const firedS = sig ? sig.detect({ subject: "T", dates: ds2, closes }, prm, "short") : [];
  check(firedS.length > 0 && firedS.every((i) => outL.legDir[i] === 1), "P-7 catalog short fires on UP-legs only", `${firedS.length} firings`);
}

// P-8 (Phase 4) detail at a PAST bar equals the series at that bar (causal replay)
{
  const { x, closes } = synthLegs(6, 10, 20, [4, 5, 6, 7, 6, 5], 0.5);
  const out = computeResponseAnalog(x, closes, { history: 1000, reversal: 5 });
  let agree = 0, checked = 0;
  for (let at = 40; at < x.length; at += 7) {
    const d = responseAnalogDetailAt(x, closes, { history: 1000, reversal: 5 }, at);
    if (!d) continue;
    checked++;
    const same = (a: number | null, b: number | null) => (a === null && b === null) || (a !== null && b !== null && Math.abs(a - b) < 1e-9);
    if (d.bar === at && same(d.pctile, out.pctile[at]) && same(d.ratio, out.ratio[at]) && d.analogs.length === (out.analogs[at] ?? 0)) agree++;
  }
  check(checked > 5 && agree === checked, "P-8 past-bar detail matches series", `${agree}/${checked}`);
  const legs = getIndicatorDef("indresplegs");
  check(!!legs && legs.params.some((p) => p.key === "barsAgo"), "P-8 legs overlay has barsAgo param");
}

// must not change earlier values (a whole-series std-dev would re-segment legs).
{
  const a = synthLegs(6, 10, 20, [4, 5, 6, 7, 6, 5], 0.5);
  const b = synthLegs(4, 10, 60, [9, 9, 9, 9], 1);
  const x = [...a.x, ...b.x], closes = [...a.closes, ...b.closes.map((c) => (c / b.closes[0]) * a.closes[a.closes.length - 1])];
  const prm = { history: 60, reversal: 0 };
  const short = computeResponseAnalog(a.x, a.closes, prm);
  const full = computeResponseAnalog(x, closes, prm);
  let diffs = 0;
  for (let i = 0; i < a.x.length; i++) {
    for (const k of ["pctile", "legDir", "legMove", "analogs"] as const) {
      const p = short[k][i], q = full[k][i];
      if (p === null && q === null) continue;
      if (p === null || q === null || Math.abs(p - q) > 1e-9) diffs++;
    }
  }
  check(diffs === 0, "P-9 auto reversal does not repaint across a regime change", `${diffs} diffs`);
  const d = responseAnalogDetailAt(a.x, a.closes, prm);
  check(!!d && d.dir !== 0 && d.reversal > 0, "P-9 auto reversal establishes legs after warm-up", d ? `rev=${d.reversal.toFixed(2)}` : "null");
  const early = responseAnalogDetailAt(a.x, a.closes, prm, 10);
  check(!early || early.dir === 0, "P-9 no leg before the auto threshold warms up");
}

console.log(`
${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
