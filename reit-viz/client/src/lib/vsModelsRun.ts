// Weekly Ranks › Vs models runner + store. Runs the Rank Matrix models (lib/rankMatrixRun,
// each in its existing worker) on a ranking's names, then rebuilds past month-ends from
// the histories those runs return for free (+ Seasonal, cheap). Analogs and Macro regime
// have no point-in-time history here, so rebuilt month-ends leave them out.
//
// The run is a module-level job: it keeps going (and saves) if the view unmounts.
import { useSyncExternalStore } from "react";
import { RM_COLUMNS, type RMCell, type RMColKey, type RMColumn } from "@/lib/rankMatrix";
import { loadOhlc, colStrength, colLevel, colPca, colSeasonal, colAnalogs, colEarnings, colSignal, colRegime, histSeasonal, resolveSettings, type RMName, type RMOhlc, type RMSettings } from "@/lib/rankMatrixRun";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { addRuns, buildRun, emptyRunsBlob, monthEndsSince, normalizeRunsBlob, yourOrderOn, type ModelRun, type ModelRunsBlob } from "@/lib/vsModels";
import type { RankPoint } from "@/lib/rankTrends";

export const MODEL_RUNS_KEY = "reit-viz:weekly-ranks:model-runs";

// ── Store ────────────────────────────────────────────────────────────────

let blob: ModelRunsBlob = emptyRunsBlob();
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function loadModelRuns(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = loadServerPref<ModelRunsBlob>(MODEL_RUNS_KEY)
      .then((v) => { blob = normalizeRunsBlob(v); })
      .catch(() => { /* keep empty */ })
      .finally(() => { loaded = true; emit(); });
  }
  return loading;
}
export const modelRunsFor = (key: string): ModelRun[] => blob.runs[key] ?? [];
function putRuns(key: string, add: ModelRun[]) {
  blob = { ...blob, runs: { ...blob.runs, [key]: addRuns(blob.runs[key] ?? [], add) } };
  saveServerPref(MODEL_RUNS_KEY, blob, 0);
  emit();
}
// ── Job ──────────────────────────────────────────────────────────────────

export type StepKey = RMColKey | "prices" | "history";
export interface StepState { status: "running" | "done" | "error"; done: number; total: number; error?: string }
export interface VsJob {
  key: string;
  running: boolean;
  steps: Partial<Record<StepKey, StepState>>;
  /** Set when the run finished. */
  finishedAt?: string;
  error?: string;
  settings?: RMSettings["source"];
}
let job: VsJob | null = null;
let cancelFlag = false;
const setJob = (j: VsJob | null) => { job = j; emit(); };
const patchStep = (k: StepKey, s: Partial<StepState>) => {
  if (!job) return;
  const prev = job.steps[k] ?? { status: "running", done: 0, total: 0 };
  setJob({ ...job, steps: { ...job.steps, [k]: { ...prev, ...s } } });
};

const snapshot = () => ({ blob, job, loaded });
let snap = snapshot();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
listeners.add(() => { snap = snapshot(); });
export function useModelRuns() {
  return useSyncExternalStore(subscribe, () => snap);
}

export function cancelModelRun() {
  cancelFlag = true;
  if (job?.running) setJob({ ...job, running: false, error: "Cancelled" });
}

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
function peerGroups(names: RMName[], S: RMSettings): Map<string, string> {
  const lvl = S.seasonal.peerLevel;
  return new Map(names.map((n) => [n.ticker, lvl === "scope" ? "scope" : (n.levels?.[lvl] ?? n.group ?? "")]));
}

export interface StartArgs {
  /** The ranking's key (runs are stored under it). */
  key: string;
  /** Today's order (the live run is scored over these names). */
  order: string[];
  /** Your recorded points (history + snapshots + today): rebuilt month-ends use your order then. */
  points: RankPoint[];
  today: string;
  nameOf: (t: string) => RMName;
}

export async function startModelRun(a: StartArgs): Promise<void> {
  if (job?.running) return;
  cancelFlag = false;
  const cancelled = () => cancelFlag;
  const S = resolveSettings(true);
  // Every name that was ever in the ranking since its first point, so rebuilt
  // month-ends can score your order as it stood then.
  const all = new Set<string>(a.order);
  for (const p of a.points) for (const t of p.order) all.add(t);
  const names = [...all].map(a.nameOf);
  setJob({ key: a.key, running: true, steps: { prices: { status: "running", done: 0, total: names.length } }, settings: S.source });
  const cols: Partial<Record<RMColKey, RMColumn>> = {};
  const prog = (k: RMColKey | "prices", done: number, total: number) => { if (!cancelled()) patchStep(k, { status: "running", done, total }); };
  const settle = (k: RMColKey, p: Promise<RMColumn>) => {
    patchStep(k, { status: "running", done: 0, total: 0 });
    return p.then((c) => { if (!cancelled()) { cols[k] = c; patchStep(k, { status: "done" }); } })
      .catch((e) => { if (!cancelled()) patchStep(k, { status: "error", error: String(e?.message ?? e) }); });
  };
  try {
    // Earnings, Live signal and Macro regime have their own loaders — start them at once.
    const early = [settle("earnings", colEarnings(names, prog, cancelled, S)), settle("signal", colSignal(names, prog, cancelled, S)), settle("regime", colRegime(names, prog, cancelled, S))];
    const px: Map<string, RMOhlc> = await loadOhlc(names, prog, cancelled);
    if (cancelled()) return;
    patchStep("prices", { status: "done", done: px.size, total: names.length });
    const groupOf = peerGroups(names, S);
    await Promise.all([
      ...early,
      settle("strength", colStrength(px, prog, cancelled, S)),
      settle("level", colLevel(px, prog, cancelled, S)),
      settle("pca", colPca(px, prog, cancelled, S)),
      settle("seasonal", colSeasonal(px, groupOf, prog, cancelled, S)),
      settle("analogs", colAnalogs(px, prog, cancelled, S)),
    ]);
    if (cancelled()) return;
    const at = new Date().toISOString();
    const ordered = RM_COLUMNS.map((c) => cols[c.k]).filter((c): c is RMColumn => !!c && c.cells.size > 0);
    if (!ordered.length) throw new Error("no model returned a reading for these names");
    const cur = new Set(a.order);
    const live = buildRun(a.order, ordered.map((c) => restrict(c, cur)), a.today, BOOT_DATA_MODE, "live", at);

    // Rebuilt month-ends since your first recorded point.
    const rebuilt: ModelRun[] = [];
    const first = a.points.reduce<string | null>((m, p) => (m == null || p.date < m ? p.date : m), null);
    if (first) {
      patchStep("history", { status: "running", done: 0, total: 1 });
      const dates = new Set<string>();
      for (const o of px.values()) for (const d of o.dates) dates.add(d);
      const ends = monthEndsSince([...dates], first, a.today);
      const hists: Partial<Record<RMColKey, Map<string, Map<string, number>>>> = {};
      for (const c of ordered) if (c.hist) hists[c.k] = c.hist;
      if (ends.length && cols.seasonal) {
        try { hists.seasonal = await histSeasonal(px, groupOf, ends, () => {}, S); } catch { /* left out */ }
      }
      if (cancelled()) return;
      for (const d of ends) {
        const ord = yourOrderOn(a.points, d);
        if (!ord || ord.length < 5) continue;
        const inScope = new Set(ord);
        const cs: RMColumn[] = [];
        for (const c of RM_COLUMNS) {
          const h = hists[c.k]?.get(d.slice(0, 7));
          if (h && h.size) cs.push(fromHist(c.k, h, inScope));
        }
        if (cs.filter((c) => c.cells.size >= 3).length < 2) continue;
        rebuilt.push(buildRun(ord, cs.filter((c) => c.cells.size > 0), d, BOOT_DATA_MODE, "rebuilt", at));
      }
      patchStep("history", { status: "done", done: rebuilt.length, total: ends.length });
    }
    putRuns(a.key, [...rebuilt, live]);
    setJob({ ...job!, running: false, finishedAt: at });
  } catch (e: any) {
    if (!cancelled()) setJob({ ...(job ?? { key: a.key, steps: {} }), running: false, error: String(e?.message ?? e) });
  }
}
