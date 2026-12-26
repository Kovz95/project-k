// The alert engine's own indicators on Charts (docs/one-indicator-library-plan.md step 3 part 3b, lib/engineIndicators):
//   npx tsx --tsconfig tsconfig.json --test scripts/engine-indicators.test.ts
// Each is a registry def made from the list (its `draw` and `panel`), drawn by the engine through the Alert indicator's
// store. These hold the round trip both ways (an alert's call → Charts' settings → the call Charts' indicator sends), the
// numbers (the engine's own on the same bars), and the refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import catalog from "../shared/indicatorCatalog.json";
import { ENGINE_INDICATORS, engineLinesOf } from "@/lib/engineIndicators";
import { ALL_REGISTRY_INDICATORS, getIndicatorDef, resolveParams } from "@/lib/indicatorRegistry";
import { barsCarry, computeCatalog, computeLines } from "@/lib/indicatorCompute";
import { INDICATOR_COLORS } from "@/lib/chartColors";
import { operandDrawing } from "@/stock-alerts/viz/condition-indicators";
import { alertSeriesStatus, resetAlertSeriesForTests } from "@/stock-alerts/viz/alert-series/alert-series";
import { pipesReadEngine } from "@/lib/pairRankPipe";
import { engineSeries } from "@/lib/engine";
import type { OhlcBar } from "@/lib/indicators";
import { engineReadyNode } from "../server/engine";

type Entry = { id: string; label: string; group: string; status: string; charts?: string[]; panel?: unknown };
const entries = (catalog as { entries: Entry[] }).entries;
const day = (i: number) => new Date(Date.UTC(2015, 0, 1) + i * 86400000).toISOString().slice(0, 10);

/** A wandering stock with candles and volume (or a line's bars: open = high = low = close, no volume). */
function stock(n: number, seed = 7, line = false): OhlcBar[] {
  let x = 100, s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: n }, (_, i) => {
    const o = x;
    x *= 1 + (rnd() - 0.5) * 0.04;
    if (line) return { time: day(i), open: x, high: x, low: x, close: x };
    return { time: day(i), open: o, high: Math.max(o, x) * (1 + rnd() * 0.01), low: Math.min(o, x) * (1 - rnd() * 0.01), close: x, volume: 1000 + Math.round(rnd() * 5000) };
  });
}

test("every indicator only the engine had is an indicator of Charts' own, from the list", () => {
  assert.deepEqual(entries.filter((e) => e.status === "engine-only").map((e) => e.id), []);
  const drawn = entries.filter((e) => e.panel);
  assert.equal(drawn.length, 39);
  assert.equal(ENGINE_INDICATORS.length, drawn.length);
  for (const e of drawn) {
    const d = getIndicatorDef(e.charts![0].slice("registry:".length));
    assert.ok(d, e.id);
    assert.equal(d.label, e.label);
    assert.equal(d.category, e.group);
    assert.ok(d.ownCandles, `${e.id} reads the stock's own candles`);
    assert.ok(ALL_REGISTRY_INDICATORS.includes(d));
    for (const k of d.colorKeys ?? []) assert.ok(k in INDICATOR_COLORS, `${e.id}: colour ${k}`);
  }
  // Registry ids are unique.
  const ids = ALL_REGISTRY_INDICATORS.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("an indicator's call, read back by the hand-off, is its settings: at the defaults and at others", () => {
  for (const def of ENGINE_INDICATORS) {
    const lines = engineLinesOf(def.id)!;
    const defaults = resolveParams(def, { enabled: true });
    // Each setting moved off its default in turn (a choice to its next value, a number up by its step or 1).
    const variants = [defaults, ...def.params.map((p) => {
      const next = p.options ? p.options[(p.options.findIndex((o) => o.value === defaults[p.key]) + 1) % p.options.length].value
        : Math.min(p.max ?? Infinity, defaults[p.key] + (p.step ?? 1));
      return { ...defaults, [p.key]: next };
    })];
    for (const p of variants) {
      for (const l of lines) {
        const expr = l.expr(p);
        const back = operandDrawing(expr);
        const drawn = back?.drawn;
        assert.ok(drawn && typeof drawn === "object" && drawn.kind === "registry", `${def.id}: ${expr} isn't drawn back (${JSON.stringify(drawn)})`);
        assert.equal(drawn.id, def.id, expr);
        assert.deepEqual(drawn.params, p, `${def.id}: ${expr}`);
        assert.equal(back!.line, l.key, `${def.id}: ${expr} is its line ${l.key}`);
      }
    }
  }
});

test("each line is the engine's series for its call, on the stock's candles", async () => {
  await engineReadyNode();
  resetAlertSeriesForTests(async () => { throw new Error("the server isn't asked"); });
  const bars = stock(700);
  const cols = { open: bars.map((b) => b.open), high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close), volume: bars.map((b) => b.volume!) };
  for (const def of ENGINE_INDICATORS) {
    const p = resolveParams(def, { enabled: true });
    const got = computeLines(def.id, bars, p);
    for (const l of engineLinesOf(def.id)!) {
      const want = engineSeries(l.expr(p), cols);
      const at = new Map(bars.map((b, i) => [b.time, want[i]]));
      const pts = got[l.key] ?? [];
      const finite = want.filter((v) => Number.isFinite(v)).length;
      assert.equal(pts.length, finite, `${def.id} ${l.key}: ${pts.length} points, the engine reads ${finite} bars`);
      for (const pt of pts) assert.equal(pt.value, at.get(String(pt.time)), `${def.id} ${l.key} at ${pt.time}`);
    }
  }
});

test("what the bars lack is refused, with the engine's reason: volume on a line, candles on closes", async () => {
  await engineReadyNode();
  resetAlertSeriesForTests(async () => { throw new Error("the server isn't asked"); });
  const line = stock(300, 3, true);
  assert.deepEqual(barsCarry(line), { candles: false, volume: false });
  assert.deepEqual(barsCarry(stock(10)), { candles: true, volume: true });
  const mfi = getIndicatorDef("mfi")!;
  assert.deepEqual(computeLines("mfi", line, resolveParams(mfi, { enabled: true })), {});
  assert.match((alertSeriesStatus(engineLinesOf("mfi")![0].expr(resolveParams(mfi, { enabled: true }))) as { message: string }).message, /volume/);
  const natr = getIndicatorDef("natr")!;
  assert.deepEqual(computeLines("natr", line, resolveParams(natr, { enabled: true })), {});
  assert.match((alertSeriesStatus(engineLinesOf("natr")![0].expr(resolveParams(natr, { enabled: true }))) as { message: string }).message, /closes/);
  // What reads only the close draws on a line's bars (indicator-on-indicator: CMO of another line).
  assert.ok((computeLines("cmo", line, resolveParams(getIndicatorDef("cmo")!, { enabled: true })).cmo ?? []).length > 200);
});

test("research pages list them, and a judge on one starts the engine in its worker", () => {
  const ids = new Set(computeCatalog().map((c) => c.id));
  for (const def of ENGINE_INDICATORS) assert.ok(ids.has(def.id), `${def.id} in the research catalog`);
  const pipe = (ind: string) => ({ id: "pipe:x", pipe: { source: { mode: "ratio" }, steps: [{ ind }] } }) as never;
  assert.equal(pipesReadEngine([pipe("cmo")]), true);
  assert.equal(pipesReadEngine([pipe("adx")]), false);
  assert.equal(pipesReadEngine([{ id: "catalog:x" } as never]), false);
});

test("where the engine isn't on they wait for the server, and every chart host draws again when it answers", async () => {
  const { anyDrawsFromAlertStore } = await import("@/lib/indicatorInstances");
  const { drawsFromAlertStore } = await import("@/lib/indicatorRegistry");
  const { REG_OVERLAY_PREFIX } = await import("@/lib/indicatorLines");
  for (const d of ENGINE_INDICATORS) {
    assert.ok(drawsFromAlertStore(d.id), d.id);
    assert.ok(anyDrawsFromAlertStore({ instances: { [d.id]: [{ iid: "i1", params: {} }] } } as never), `${d.id}: an instance`);
  }
  assert.ok(drawsFromAlertStore("alertexpr") && drawsFromAlertStore("alertexprprice"));
  assert.ok(!drawsFromAlertStore("rsi") && !anyDrawsFromAlertStore({ instances: { rsi: [{ iid: "i1", params: {} }] } } as never, undefined));
  // One drawn on another line (indicator-on-indicator) counts too.
  const pane = ENGINE_INDICATORS.find((d) => d.renderTarget === "pane")!;
  assert.ok(anyDrawsFromAlertStore({ indicatorOverlays: [{ id: "o1", type: `${REG_OVERLAY_PREFIX}${pane.id}`, period: 14, source: "price" }] } as never));

  // Every component that draws registry indicators (a def's render, or the band renderer) listens for the answer.
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = path.resolve(import.meta.dirname, "../client/src");
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
  const renderers = new Set(["lib/bandIndicators.ts", "lib/indicatorCompute.ts", "lib/engineIndicators.ts", "lib/indicatorRegistry.ts"]);
  const hosts = walk(root).filter((f) => {
    const rel = path.relative(root, f).replace(/\\/g, "/");
    if (renderers.has(rel)) return false;
    const src = fs.readFileSync(f, "utf8");
    return /\brenderBandIndicators\(|\.render(Pane|Overlay)\(/.test(src);
  });
  assert.ok(hosts.length >= 8, `${hosts.length} hosts`);
  const deaf = hosts.filter((f) => !/\buseAlertStoreRev\(/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(root, f));
  assert.deepEqual(deaf, [], "a chart that draws registry indicators must put useAlertStoreRev(...) in its drawing effect's dependencies");
});
