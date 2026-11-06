// Pair Rank group runs: loads every price-only leg in bulk and builds the log-price
// panels here, so the main thread never holds a {time, value} object per bar
// (docs/group-scope-plan.md §2.6). Closes wait as typed arrays until the page knows
// which legs have enough history, then one panel per group comes back by transfer.
//
// Protocol:
//   in:  { type: "load", ids, given, log, origin }
//        { type: "panels", groups: string[][] }
//   out: { type: "progress", done, total }
//        { type: "loaded", counts, missing, stale }
//        { type: "panels", panels: { dates, legs, series }[] }
//        { type: "error", error }
import { loadBars } from "@/lib/yahooBars";

interface Leg { days: Int32Array; values: Float64Array }

const legs = new Map<string, Leg>();
const dayOf = new Map<string, number>();
const dayNames: string[] = [];
let useLog = true;

const post = (msg: unknown, transfer: Transferable[] = []) => (self as any).postMessage(msg, transfer);

/** Keeps the points buildPanel would, with each date held once. */
function store(label: string, dates: string[], values: ArrayLike<number>) {
  const ok = (v: number) => (useLog ? v > 0 : Number.isFinite(v));
  let count = 0;
  for (let i = 0; i < dates.length; i++) if (ok(values[i])) count++;
  const days = new Int32Array(count), vals = new Float64Array(count);
  let k = 0;
  for (let i = 0; i < dates.length; i++) {
    if (!ok(values[i])) continue;
    let d = dayOf.get(dates[i]);
    if (d === undefined) { d = dayNames.length; dayNames.push(dates[i]); dayOf.set(dates[i], d); }
    days[k] = d; vals[k++] = values[i];
  }
  legs.set(label, { days, values: vals });
}

function panelOf(labels: string[]) {
  const seen = new Uint8Array(dayNames.length);
  for (const l of labels) { const leg = legs.get(l); if (leg) for (let i = 0; i < leg.days.length; i++) seen[leg.days[i]] = 1; }
  const used: number[] = [];
  for (let d = 0; d < seen.length; d++) if (seen[d]) used.push(d);
  used.sort((a, b) => (dayNames[a] < dayNames[b] ? -1 : dayNames[a] > dayNames[b] ? 1 : 0));
  const at = new Int32Array(dayNames.length);
  used.forEach((d, i) => { at[d] = i; });
  const T = used.length;
  const series = labels.map((l) => {
    const arr = new Float64Array(T).fill(NaN);
    const leg = legs.get(l);
    if (leg) for (let i = 0; i < leg.days.length; i++) arr[at[leg.days[i]]] = useLog ? Math.log(leg.values[i]) : leg.values[i];
    return arr;
  });
  return { dates: used.map((d) => dayNames[d]), legs: labels, series };
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg?.type === "load") {
      useLog = msg.log !== false;
      const ids = msg.ids as string[];
      for (const g of msg.given as { label: string; times: string[]; values: number[] }[]) store(g.label, g.times, g.values);
      const byId = new Map(ids.map((id) => [id.toUpperCase(), id]));
      const report = await loadBars(ids, {
        origin: msg.origin, fields: ["adjCloses"],
        onChunk: (rows, done, total) => {
          for (const [sym, row] of Object.entries(rows)) {
            const label = byId.get(sym.toUpperCase());
            if (label && row.adjCloses) store(label, row.dates, row.adjCloses);
          }
          post({ type: "progress", done, total });
        },
      });
      const counts: Record<string, number> = {};
      for (const [label, leg] of legs) counts[label] = leg.days.length;
      post({ type: "loaded", counts, missing: report.missing.map((m) => byId.get(m) ?? m), stale: report.stale.map((m) => byId.get(m) ?? m) });
    } else if (msg?.type === "panels") {
      const panels = (msg.groups as string[][]).map(panelOf);
      post({ type: "panels", panels }, panels.flatMap((p) => p.series.map((s) => s.buffer)));
    }
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
};
