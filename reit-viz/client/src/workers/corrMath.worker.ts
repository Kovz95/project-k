// Correlation math worker — runs the static-mode N×N matrix compute and HRP
// clustering off the main thread. Kernels live in lib/corrMatrixMath.ts and
// lib/hrp.ts (shared with the callers' inline fallbacks).
//
// Protocol:
//   in:  { type: "matrix", specs, allData, mode, window, transform, lagBars }
//        { type: "hrp", corr, vols, k }
//   out: { type: "result", result }
//        { type: "error", error }
import { computeMatrixFromSeries } from "@/lib/corrMatrixMath";
import { hrpCluster } from "@/lib/hrp";
import { computeGroupMatrix, type GroupSeries } from "@/lib/groupMatrix";
import { loadBars } from "@/lib/yahooBars";
import { applyLegTransform } from "@/lib/corrMatrixMath";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    if (msg.type === "matrix") {
      const result = await computeMatrixFromSeries(
        msg.specs, msg.allData, msg.mode, msg.window, msg.transform, msg.lagBars);
      (self as any).postMessage({ type: "result", result });
    } else if (msg.type === "groupMatrix") {
      // Bars load here, in chunks, so a large group never sits on the main
      // thread. `given` holds names already resolved there (workbook, baskets).
      const { ids, given, labels, mode, window, transform, lagBars, origin, since, freq } = msg;
      const byLabel = new Map<string, GroupSeries>();
      for (const g of given as { label: string; points: { time: string; value: number }[] }[]) {
        const pts = transform ? applyLegTransform(g.points, transform) : g.points;
        byLabel.set(g.label, { label: g.label, dates: pts.map((p) => p.time), values: pts.map((p) => p.value) });
      }
      const report = await loadBars(ids.map((x: { id: string }) => x.id), {
        origin, since, fields: ["adjCloses"],
        onChunk: (rows, done, total) => {
          for (const x of ids as { id: string; label: string }[]) {
            const r = rows[x.id.toUpperCase()];
            if (!r || byLabel.has(x.label)) continue;
            const closes = r.adjCloses ?? [];
            if (transform) {
              const pts = applyLegTransform(r.dates.map((d, i) => ({ time: d, value: closes[i] })), transform);
              byLabel.set(x.label, { label: x.label, dates: pts.map((p) => p.time), values: pts.map((p) => p.value) });
            } else {
              byLabel.set(x.label, { label: x.label, dates: r.dates, values: closes });
            }
          }
          (self as any).postMessage({ type: "progress", phase: "load", done, total });
        },
      });
      const series = (labels as string[]).map((l) => byLabel.get(l)).filter(Boolean) as GroupSeries[];
      const result = await computeGroupMatrix(series, {
        mode, window, lagBars, freq,
        onRow: (done, total) => {
          (self as any).postMessage({ type: "progress", phase: "compute", done, total });
        },
      });
      const idLabel = new Map((ids as { id: string; label: string }[]).map((x) => [x.id.toUpperCase(), x.label]));
      (self as any).postMessage(
        { type: "result", result: { ...result, missing: report.missing.map((m) => idLabel.get(m) ?? m), stale: report.stale.map((m) => idLabel.get(m) ?? m) } },
        [result.flat.buffer, result.pFlat.buffer, result.nFlat.buffer, result.avg.buffer],
      );
    } else if (msg.type === "hrp") {
      const result = hrpCluster(msg.corr, msg.vols, msg.k);
      (self as any).postMessage({ type: "result", result });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
