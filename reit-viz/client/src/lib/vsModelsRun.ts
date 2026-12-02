// Weekly Ranks › Vs models: the Run button's job + both stores.
//  - Your runs: pref `reit-viz:weekly-ranks:model-runs` (mode-scoped), written here only.
//    It also keeps the settings of your last run, which the nightly job reuses.
//  - Nightly runs: pref `reit-viz:weekly-ranks:model-runs-nightly` (mode-scoped), written
//    only by the server (server/vsModels). Read straight from the server, never mirrored
//    or written back, so the two writers never overwrite each other.
// The view merges both (lib/vsModels mergeRuns). The compute is lib/vsModelsCompute,
// shared with the nightly job.
//
// The run is a module-level job: it keeps going (and saves) if the view unmounts.
import { useSyncExternalStore } from "react";
import { resolveSettings, type RMName, type RMSettings } from "@/lib/rankMatrixRun";
import { loadServerPref, loadServerPrefInMode, saveServerPref } from "@/lib/serverPrefs";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { addRuns, emptyRunsBlob, normalizeRunsBlob, type ModelRun, type ModelRunsBlob } from "@/lib/vsModels";
import { computeModelRuns, namesOf, type StepKey, type StepState } from "@/lib/vsModelsCompute";
import type { RankPoint } from "@/lib/rankTrends";

export type { StepKey, StepState } from "@/lib/vsModelsCompute";
export const MODEL_RUNS_KEY = "reit-viz:weekly-ranks:model-runs";
export const NIGHTLY_RUNS_KEY = "reit-viz:weekly-ranks:model-runs-nightly";

// ── Stores ───────────────────────────────────────────────────────────────

let blob: ModelRunsBlob = emptyRunsBlob();
let nightly: ModelRunsBlob = emptyRunsBlob();
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function loadModelRuns(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = Promise.all([
      loadServerPref<ModelRunsBlob>(MODEL_RUNS_KEY).then((v) => { blob = normalizeRunsBlob(v); }).catch(() => { /* keep empty */ }),
      refreshNightly(),
    ]).then(() => undefined).finally(() => { loaded = true; emit(); });
  }
  return loading;
}
/** Re-read the nightly store (the view calls this when it opens: a run may have landed overnight). */
export async function refreshNightly(): Promise<void> {
  try { nightly = normalizeRunsBlob(await loadServerPrefInMode<ModelRunsBlob>(NIGHTLY_RUNS_KEY, BOOT_DATA_MODE)); emit(); } catch { /* keep */ }
}
function putRuns(key: string, add: ModelRun[], settings: RMSettings) {
  blob = { ...blob, runs: { ...blob.runs, [key]: addRuns(blob.runs[key] ?? [], add) }, settings };
  saveServerPref(MODEL_RUNS_KEY, blob, 0);
  emit();
}

// ── Job ──────────────────────────────────────────────────────────────────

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

const snapshot = () => ({ blob, nightly, job, loaded });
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

export interface StartArgs {
  /** The ranking's key (runs are stored under it). */
  key: string;
  order: string[];
  points: RankPoint[];
  today: string;
  nameOf: (t: string) => RMName;
}

export async function startModelRun(a: StartArgs): Promise<void> {
  if (job?.running) return;
  cancelFlag = false;
  const cancelled = () => cancelFlag;
  const S = resolveSettings(true);
  const names = namesOf(a.order, a.points).map(a.nameOf);
  setJob({ key: a.key, running: true, steps: {}, settings: S.source });
  try {
    const r = await computeModelRuns({ order: a.order, points: a.points, today: a.today, names, S, mode: BOOT_DATA_MODE, by: "you" }, patchStep, cancelled);
    if (!r || cancelled()) return;
    putRuns(a.key, [...r.rebuilt, r.live], S);
    setJob({ ...job!, running: false, finishedAt: r.live.at });
  } catch (e: any) {
    if (!cancelled()) setJob({ ...(job ?? { key: a.key, steps: {} }), running: false, error: String(e?.message ?? e) });
  }
}
