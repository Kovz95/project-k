// Weekly Ranks › Vs models: one model run for one ranking — shared by the Run button
// (lib/vsModelsRun, in the browser) and the nightly job (server/vsModels/worker.ts, the
// client's own code in a worker thread), so both compute exactly the same thing.
// No React, no storage: inputs in, runs out.
//
// Runs the Rank Matrix models (lib/rankMatrixRun) on every name the ranking held since its
// first point, then rebuilds past month-ends from the histories those runs return for free
// (+ Seasonal, cheap). Analogs and Macro regime have no point-in-time history here, so
// rebuilt month-ends leave them out.
import { NOT_COUNTED, RM_COLUMNS, type RMCell, type RMColKey, type RMColumn } from "@/lib/rankMatrix";
import { loadOhlc, colStrength, colLevel, colPca, colSeasonal, colAnalogs, colEarnings, colSignal, colRegime, colHarsi, histSeasonal, type RMName, type RMOhlc, type RMSettings } from "@/lib/rankMatrixRun";
import { buildRun, monthEndsSince, yourOrderOn, type ModelRun } from "@/lib/vsModels";
import type { RankPoint } from "@/lib/rankTrends";

export type StepKey = RMColKey | "prices" | "history";
export interface StepState { status: "running" | "done" | "error"; done: number; total: number; error?: string }

export interface ComputeArgs {
  /** Today's order (the live run is scored over these names). */
  order: string[];
  /** Your recorded points (history + snapshots + today): rebuilt month-ends use your order then. */
  points: RankPoint[];
  /** The date the live run is stamped with. */
  today: string;
  /** Every name in `order` and in any point, as the runner wants them. */
  names: RMName[];
  S: RMSettings;
  mode: string;
  by: "you" | "nightly";
}
export interface ComputeResult { live: ModelRun; rebuilt: ModelRun[]; steps: Partial<Record<StepKey, StepState>> }

/** Only these names' cells, so percentiles are within the ranking as it stood. */
function restrict(col: RMColumn, names: Set<string>): RMColumn {
  const cells = new Map<string, RMCell>();
  for (const [t, c] of col.cells) if (names.has(t)) cells.set(t, c);
  return { ...col, cells };
}
function fromHist(k: RMColKey, vals: Map<string, number>, names: Set<string>): RMColumn {
  const cells = new Map<string, RMCell>();
  for (const [t, v] of vals) if (names.has(t) && Number.isFinite(v)) cells.set(t, { v, text: "" });
  return { k, cells, t: null, tNote: "", missing: 0 };
}

/** Seasonal peer groups at the level the seasonal settings use (as Rank Matrix). */
export function peerGroups(names: RMName[], S: RMSettings): Map<string, string> {
  const lvl = S.seasonal.peerLevel;
  return new Map(names.map((n) => [n.ticker, lvl === "scope" ? "scope" : (n.levels?.[lvl] ?? n.group ?? "")]));
}

/** Every name the ranking held: today's order plus every recorded point's. */
export function namesOf(order: string[], points: RankPoint[]): string[] {
  const all = new Set<string>(order);
  for (const p of points) for (const t of p.order) all.add(t);
  return [...all];
}

/** Null when cancelled. Throws when no model returned anything. */
export async function computeModelRuns(
  a: ComputeArgs,
  onStep: (k: StepKey, s: Partial<StepState>) => void,
  cancelled: () => boolean,
): Promise<ComputeResult | null> {
  const { S, names } = a;
  const steps: ComputeResult["steps"] = {};
  const step = (k: StepKey, s: Partial<StepState>) => {
    steps[k] = { ...(steps[k] ?? { status: "running", done: 0, total: 0 }), ...s };
    onStep(k, s);
  };
  step("prices", { status: "running", done: 0, total: names.length });
  const cols: Partial<Record<RMColKey, RMColumn>> = {};
  const prog = (k: RMColKey | "prices", done: number, total: number) => { if (!cancelled()) step(k, { status: "running", done, total }); };
  const settle = (k: RMColKey, p: Promise<RMColumn>) => {
    step(k, { status: "running", done: 0, total: 0 });
    return p.then((c) => { if (!cancelled()) { cols[k] = c; step(k, { status: "done" }); } })
      .catch((e) => { if (!cancelled()) step(k, { status: "error", error: String(e?.message ?? e) }); });
  };
  // Earnings, Live signal and Macro regime have their own loaders — start them at once.
  const early = [settle("earnings", colEarnings(names, prog, cancelled, S)), settle("signal", colSignal(names, prog, cancelled, S)), settle("regime", colRegime(names, prog, cancelled, S))];
  const px: Map<string, RMOhlc> = await loadOhlc(names, prog, cancelled);
  if (cancelled()) return null;
  step("prices", { status: "done", done: px.size, total: names.length });
  const groupOf = peerGroups(names, S);
  await Promise.all([
    ...early,
    settle("strength", colStrength(px, prog, cancelled, S)),
    settle("level", colLevel(px, prog, cancelled, S)),
    settle("pca", colPca(px, prog, cancelled, S)),
    settle("seasonal", colSeasonal(px, groupOf, prog, cancelled, S)),
    settle("analogs", colAnalogs(px, prog, cancelled, S)),
    settle("harsi", colHarsi(names, px, prog, cancelled, { hist: true })),
  ]);
  if (cancelled()) return null;
  const at = new Date().toISOString();
  const ordered = RM_COLUMNS.map((c) => cols[c.k]).filter((c): c is RMColumn => !!c && c.cells.size > 0);
  if (!ordered.length) throw new Error("no model returned a reading for these names");
  const cur = new Set(a.order);
  const live = buildRun(a.order, ordered.map((c) => restrict(c, cur)), a.today, a.mode, "live", at, 3, a.by);

  // Rebuilt month-ends since your first recorded point.
  const rebuilt: ModelRun[] = [];
  const first = a.points.reduce<string | null>((m, p) => (m == null || p.date < m ? p.date : m), null);
  if (first) {
    step("history", { status: "running", done: 0, total: 1 });
    const dates = new Set<string>();
    for (const o of px.values()) for (const d of o.dates) dates.add(d);
    const ends = monthEndsSince([...dates], first, a.today);
    const hists: Partial<Record<RMColKey, Map<string, Map<string, number>>>> = {};
    for (const c of ordered) if (c.hist) hists[c.k] = c.hist;
    if (ends.length && cols.seasonal) {
      try { hists.seasonal = await histSeasonal(px, groupOf, ends, () => {}, S); } catch { /* left out */ }
    }
    if (cancelled()) return null;
    for (const d of ends) {
      const ord = yourOrderOn(a.points, d);
      if (!ord || ord.length < 5) continue;
      const inScope = new Set(ord);
      const cs: RMColumn[] = [];
      for (const c of RM_COLUMNS) {
        const h = hists[c.k]?.get(d.slice(0, 7));
        if (h && h.size) cs.push(fromHist(c.k, h, inScope));
      }
      // Only counted models make a month-end worth rebuilding: your HARSI pullback's history alone adds none.
      if (cs.filter((c) => c.cells.size >= 3 && !NOT_COUNTED.has(c.k)).length < 2) continue;
      rebuilt.push(buildRun(ord, cs.filter((c) => c.cells.size > 0), d, a.mode, "rebuilt", at, 3, a.by));
    }
    step("history", { status: "done", done: rebuilt.length, total: ends.length });
  }
  return { live, rebuilt, steps };
}
