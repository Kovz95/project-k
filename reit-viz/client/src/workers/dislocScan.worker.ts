// Dislocation group runs (docs/group-scope-plan.md §2.6). "load" packs each name
// into typed arrays as its bars arrive; "scan" works one stripe of the pairs and
// keeps only flagged rows, so a run never holds every pair.
//
// Protocol:
//   in:  { type: "load", ids, given, window, since, origin }
//        { type: "scan", legs, stripe, stripes, params, groups? }
//   out: { type: "progress", ... } then { type: "result", result } or { type: "error", error }
import { idioGroupRows, packLeg, packedAligner, scanPairRow, type DislocationRow, type IdioRow, type PackedLeg, type ScanParams } from "@/lib/dislocKernel";
import { loadBars } from "@/lib/yahooBars";
import { onEngine } from "@/lib/engine/worker";

const post = (msg: unknown, transfer: Transferable[] = []) => (self as any).postMessage(msg, transfer);
const PROGRESS_EVERY = 2000;

async function load(msg: any) {
  const { ids, given, window, since, origin } = msg as {
    ids: { id: string; label: string }[];
    given: { label: string; points: { time: string; value: number }[] }[];
    window: number; since?: string; origin: string;
  };
  const legs: PackedLeg[] = [];
  const tooShort: string[] = [];
  const add = (label: string, dates: string[], values: ArrayLike<number>) => {
    const leg = packLeg(label, dates, values, window);
    if (leg) legs.push(leg);
    else tooShort.push(label);
  };
  for (const g of given) add(g.label, g.points.map((p) => p.time), g.points.map((p) => p.value));
  const labelOf = new Map(ids.map((x) => [x.id.toUpperCase(), x.label]));
  const report = await loadBars(ids.map((x) => x.id), {
    origin, since, fields: ["adjCloses"],
    onChunk: (rows, done, total) => {
      for (const [sym, row] of Object.entries(rows)) {
        const label = labelOf.get(sym.toUpperCase());
        if (label && row.adjCloses) add(label, row.dates, row.adjCloses);
      }
      post({ type: "progress", phase: "load", done, total });
    },
  });
  const buffers: Transferable[] = [];
  for (const l of legs) for (const s of [l.day, l.week, l.logPx]) buffers.push(s.t.buffer, s.v.buffer);
  const named = (list: string[]) => list.map((m) => labelOf.get(m.toUpperCase()) ?? m);
  post({ type: "result", result: { legs, tooShort, missing: named(report.missing), stale: named(report.stale) } }, buffers);
}

function scan(msg: any) {
  const { legs, stripe, stripes, params, groups } = msg as {
    legs: PackedLeg[]; stripe: number; stripes: number; params: ScanParams;
    groups?: { group: string; members: number[] }[];
  };
  let done = 0, sent = 0;
  const tick = () => {
    if (++done - sent >= PROGRESS_EVERY) {
      post({ type: "progress", phase: "scan", done: done - sent });
      sent = done;
    }
  };
  const skipped = { noHourly: 0, shortHistory: 0 };
  const rows: DislocationRow[] = [];
  const idioRows: IdioRow[] = [];
  if (groups) {
    for (let g = stripe; g < groups.length; g += stripes) {
      idioRows.push(...idioGroupRows(groups[g].group, groups[g].members.map((i) => legs[i]), packedAligner, params, tick));
    }
  } else {
    for (let i = stripe; i < legs.length; i += stripes) {
      for (let j = i + 1; j < legs.length; j++) {
        const row = scanPairRow(legs[i], legs[j], packedAligner, params, skipped);
        if (row) rows.push(row);
        tick();
      }
    }
  }
  post({ type: "progress", phase: "scan", done: done - sent });
  post({ type: "result", result: { rows, idioRows, skipped } });
}

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg?.type === "load") await load(msg);
    else if (msg?.type === "scan") scan(msg);
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
});
