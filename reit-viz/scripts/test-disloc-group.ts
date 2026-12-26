// Dislocation group runs (docs/group-scope-plan.md §2.6): the packed legs a worker
// scans must flag the same pairs, with the same numbers, as the workbook scan.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-disloc-group.ts
import { runDislocationScan } from "../client/src/lib/correlationDislocationScan";
import { dislocSpread } from "../client/src/lib/dislocDetail";
import { idioGroupRows, packLeg, packedAligner, scanPairRow, type ScanParams } from "../client/src/lib/dislocKernel";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const days: string[] = [];
for (const d = new Date("2021-01-04T00:00:00Z"); days.length < 900; d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10));
}
const mkt = days.map(gauss);
const sec = [days.map(gauss), days.map(gauss)];
const store: Record<string, { time: string; value: number }[]> = {};
const tickers: string[] = [];
const meta: { ticker: string; subindustry: string }[] = [];
for (let i = 0; i < 24; i++) {
  const t = `T${i}`;
  tickers.push(t);
  meta.push({ ticker: t, subindustry: `G${i % 2}` });
  let p = 100, q = 0;
  store[t] = days.map((time, k) => {
    const damp = k > 820 && i % 3 === 0 ? 0.15 : 1; // a late break, so modes flag something
    q = 0.97 * q + 0.004 * gauss();
    p *= Math.exp(0.006 * damp * mkt[k] + 0.012 * damp * sec[i % 2][k] + 0.004 * gauss());
    return { time, value: p * Math.exp(q) };
  }).filter((_, k) => !(i === 5 && k % 37 === 0)); // one name with holes
}

async function main() {
  const legs = tickers.map((t) => packLeg(t, store[t].map((p) => p.time), store[t].map((p) => p.value), 60)!);
  const params: ScanParams = { mode: "breakdown", window: 60, zThreshold: 1, anchorThreshold: 1.5, minBaselineCorr: 0.1, slopeBars: 20 };
  const base = { tickers, tickerMeta: meta, loadDaily: async (t: string) => store[t], ...params };

  const skipped = { noHourly: 0, shortHistory: 0 };
  const rows = [];
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      const r = scanPairRow(legs[i], legs[j], packedAligner, params, skipped);
      if (r) rows.push(r);
    }
  }
  rows.sort((a, b) => b.score - a.score);
  const ref = await runDislocationScan(base);
  // Weekly labels are Fridays here by design; breakdown reads daily only.
  const key = (r: (typeof rows)[number]) => JSON.stringify([r.a, r.b, r.tf.daily, r.spreadZ, r.zGap, r.corrDelta, r.spreadRet, r.kind, r.suggestion, r.legZA, r.legZB]);
  check("packed pairs match the workbook scan", rows.length > 0 && ref.rows.length === rows.length && ref.rows.every((r, i) => key(r) === key(rows[i])), rows.length);

  const idio = ["G0", "G1"].flatMap((g) => idioGroupRows(g, legs.filter((_, i) => meta[i].subindustry === g), packedAligner, { ...params, mode: "idio" }));
  idio.sort((a, b) => b.score - a.score);
  const refIdio = await runDislocationScan({ ...base, mode: "idio" });
  const k2 = (r: (typeof idio)[number]) => JSON.stringify([r.ticker, r.group, r.peers, r.histAvgCorr, r.curAvgCorr, r.z, r.relRet, r.score]);
  check("packed idio matches the workbook scan", idio.length > 0 && refIdio.idioRows.length === idio.length && refIdio.idioRows.every((r, i) => k2(r) === k2(idio[i])), idio.length);

  check("a short history is refused, not scanned", packLeg("S", days.slice(0, 80), days.slice(0, 80).map(() => 1), 60) === null);
  const over = Array.from({ length: 130 }, (_, i) => `T${i % 24}${i < 24 ? "" : `x${i}`}`);
  for (const t of over) store[t] ??= store[`T${over.indexOf(t) % 24}`];
  const big = await runDislocationScan({ ...base, tickers: over, mode: "breakdown" });
  check("no pair limit: 130 names scan every pair", big.scannedPairs === (130 * 129) / 2, big.scannedPairs);

  // Weekly base (frequency plan F3 low): breakdown / spreadZ / recoupling judged on weekly bars.
  const wParams: ScanParams = { ...params, window: 26, baseTf: "weekly" };
  const wRows = [];
  const sk2 = { noHourly: 0, shortHistory: 0 };
  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) { const r = scanPairRow(legs[i], legs[j], packedAligner, wParams, sk2); if (r) wRows.push(r); }
  check("weekly base: flagged rows are judged on weekly bars", wRows.every((r) => r.worstTF === "weekly" && r.anchorTF === "weekly" && r.histCorr === r.tf.weekly!.mean), `${wRows.length} rows`);
  const refW = await runDislocationScan({ ...base, window: 26, baseTf: "weekly" });
  check("weekly base reaches the workbook scan too", refW.rows.length === wRows.length && refW.rows.every((r) => r.worstTF === "weekly"), refW.rows.length);
  const cross = (bt?: "weekly") => legs.flatMap((a, i) => legs.slice(i + 1).map((b) => scanPairRow(a, b, packedAligner, { ...params, mode: "crossTF", ...(bt ? { baseTf: bt } : {}) }, { noHourly: 0, shortHistory: 0 }))).filter(Boolean).length;
  check("crossTF ignores the base setting", cross() === cross("weekly"));

  // A row's chart (lib/dislocDetail): its last z is the row's Spread z, on either base.
  const every: ScanParams = { ...params, zThreshold: -99, minBaselineCorr: -9 };
  for (const wk of [false, true]) {
    let n = 0; const off: string[] = [];
    for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
      const r = scanPairRow(legs[i], legs[j], packedAligner, { ...every, window: wk ? 26 : 60, ...(wk ? { baseTf: "weekly" as const } : {}) }, { noHourly: 0, shortHistory: 0 });
      if (r?.spreadZ == null) continue;
      const d = dislocSpread(store[r.a], store[r.b], wk); n++;
      if (d.lastZ == null || Math.abs(d.lastZ - r.spreadZ) > 0.005001 || d.z.length !== d.ratio.length || d.z.some((p, k) => p.time !== d.ratio[k].time)) off.push(`${r.a}/${r.b} ${r.spreadZ} vs ${d.lastZ}`);
    }
    check(`the chart's last z is the row's Spread z (${wk ? "weekly" : "daily"} base)`, n > 20 && off.length === 0, `${n} pairs ${off.slice(0, 3).join(" | ")}`);
  }
  const dd = dislocSpread([{ time: "a", value: 2 }, { time: "b", value: -1 }, { time: "c", value: 3 }], [{ time: "a", value: 1 }, { time: "b", value: 1 }, { time: "d", value: 1 }]);
  check("the chart joins on shared days and drops unusable prices", dd.ratio.length === 1 && dd.ratio[0].value === 2 && dd.lastZ === null && dislocSpread([], []).ratio.length === 0);

  process.exit(fails ? 1 : 0);
}
void main();
