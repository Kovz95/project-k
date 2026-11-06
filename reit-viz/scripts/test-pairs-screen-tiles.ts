// Tiled /api/pairs-screen gives the same rows, in the same order, as one request.
//   npx tsx --tsconfig tsconfig.json scripts/test-pairs-screen-tiles.ts
import { screenPairMaps } from "../server/pairsScreen";
import { fetchPairsScreen, pairTiles, TILE_NAMES } from "../client/src/lib/pairsScreenFetch";

let failed = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name} ${extra}`); if (!ok) failed++; };

// Random walks with a shared factor, some with gaps, one too short to score.
function seeded(seed: number) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32; }
const rnd = seeded(7);
const T = 400;
const factor: number[] = [];
for (let t = 0, v = 0; t < T; t++) { v += (rnd() - 0.5) * 0.02; factor.push(v); }
function leg(i: number): Map<number, number> {
  const m = new Map<number, number>();
  let v = Math.log(20 + i);
  for (let t = 0; t < T; t++) {
    v += (rnd() - 0.5) * 0.02;
    if (i % 17 === 3 && t % 11 === 0) continue;
    if (i === 5 && t > 20) continue;
    m.set(t, Math.exp(v + factor[t]));
  }
  return m;
}
const N = 90; // > TILE_NAMES, and > 3,000 pairs, so the tiled path runs
const names = Array.from({ length: N }, (_, i) => `T${i}`);
const maps = new Map(names.map((t, i) => [t, leg(i)]));
const opts = { zWindow: 60, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52, relMult: null, maState: null };
const whole = await screenPairMaps({ validTickers: names, tickerDataA: maps, tickerDataB: maps, relData: new Map(), nDates: T, ...opts });

// Stands in for the route: maps a request body to the same screen call.
let calls = 0;
const post = async (body: any) => {
  calls++;
  const list: string[] = body.tickers;
  const blockA = body.splitAt ? new Set(list.slice(0, body.splitAt)) : null;
  const results = await screenPairMaps({ validTickers: list, tickerDataA: maps, tickerDataB: maps, relData: new Map(), nDates: T, blockA, ...opts });
  return { results, zWindow: 60 };
};

const covered = new Set<string>();
for (const [a, b] of pairTiles(N)) {
  const A = names.slice(a * TILE_NAMES, (a + 1) * TILE_NAMES), B = names.slice(b * TILE_NAMES, (b + 1) * TILE_NAMES);
  if (a === b) A.forEach((x, i) => A.slice(i + 1).forEach((y) => covered.add(`${x}/${y}`)));
  else A.forEach((x) => B.forEach((y) => covered.add(`${x}/${y}`)));
}
check("tiles cover every pair once", covered.size === (N * (N - 1)) / 2, `${covered.size}`);

const seen: number[] = [];
const tiled = await fetchPairsScreen({ tickers: names }, { post, onProgress: (d) => seen.push(d) });
check("tiled row count matches", tiled.results.length === whole.length, `${tiled.results.length} / ${whole.length}`);
check("tiled rows match exactly, in order", JSON.stringify(tiled.results) === JSON.stringify(whole));
check("progress reaches the total", seen.at(-1) === (N * (N - 1)) / 2, String(seen.at(-1)));
check("meta passes through", tiled.meta.zWindow === 60);
check("more than one call", calls === pairTiles(N).length, String(calls));

// A small run stays one request with the body untouched.
calls = 0;
let sent: any = null;
const small = await fetchPairsScreen({ tickers: names.slice(0, 10), zWindow: 60 }, { post: async (b) => { sent = b; return post(b); } });
check("small run is one call", calls === 1 && !("splitAt" in sent));
check("small run rows", small.results.length > 0);

// A tile that keeps failing is reported, not lost.
let bad = 0;
const flaky = await fetchPairsScreen({ tickers: names }, { post: async (b) => { if ((b as any).splitAt && bad++ < 3) throw new Error("x"); return post(b); } });
check("failed tile counted", flaky.failedPairs > 0, String(flaky.failedPairs));

// keep filters rows as they arrive; cancel stops between tiles.
const kept = await fetchPairsScreen({ tickers: names }, { post, keep: (r) => r.isCointegrated });
check("keep filter", kept.results.length === whole.filter((r) => r.isCointegrated).length);
let stops = 0;
const stopped = await fetchPairsScreen({ tickers: names }, { post, isCancelled: () => stops++ > 1 });
check("cancel", stopped.cancelled);

console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
