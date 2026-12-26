// One Bull / Bear run over many names (docs/bull-bear-layout-plan.md §2.3), shared by the
// Valuation Screener's Bull / Bear tab and the lens's All names view so the two can't drift.
// Peers come from `all` (the whole universe), not only the subjects. Loads are the
// session-cached ones (lib/bullBearData); compute runs in workers/bullBear.worker.ts, and on
// the main thread in small chunks if the worker fails or stays silent past `timeoutMs`.
import { loadBullBearInputs, loadTenYear, type BBPeriod } from "@/lib/bullBearData";
import { buildContext, bullBearAt, type BBMeta, type BBRow, type BBTickerInput } from "@/lib/bullBearMultiple";
import { runBullBearRows, type BBRunPayload } from "@/lib/bullBearRun";
import { peerPool, settingsFrom } from "@/lib/bullBearUi";
import type { BBUiSettings } from "@/lib/bullBearDefaults";

/** Rows take < 1 s in the worker; a silent worker past this is stuck (seen on the Vite dev
 *  server: module fetches queued behind the peer loads) and the main-thread fallback runs. */
export const BB_WORKER_TIMEOUT_MS = 15_000;

export interface BBUniverseResult {
  rows: BBRow[];
  /** Subjects with no positive P/FFO history. */
  skipped: string[];
  /** What the run used (the screener's Validate reuses it). */
  payload: BBRunPayload;
  /** Every loaded input by ticker (subjects and peers) — the All names view draws histories from it. */
  inputs: Map<string, BBTickerInput>;
}

export async function runBullBearUniverse(opts: {
  subjects: string[];
  all: { ticker: string; subindustry?: string; industry?: string; industryGroup?: string; sector?: string }[];
  ui: BBUiSettings & { period: BBPeriod };
  onProgress?: (msg: string) => void;
  /** Polled between steps; true = stop and resolve null. */
  cancelled?: () => boolean;
  timeoutMs?: number;
}): Promise<BBUniverseResult | null> {
  const { subjects, all, ui, onProgress, cancelled = () => false, timeoutMs = BB_WORKER_TIMEOUT_MS } = opts;
  const pool = peerPool(subjects, all, ui.peerLevel);
  const { inputs, skipped } = await loadBullBearInputs(pool, ui.period, (d, t) => onProgress?.(`Loading P/FFO ${d}/${t} (${subjects.length} names + peers)`));
  if (cancelled()) return null;
  const rates = await loadTenYear();
  const metas: BBMeta[] = all.map((t) => ({ ticker: t.ticker, subindustry: t.subindustry, industry: t.industry, industryGroup: t.industryGroup, sector: t.sector }));
  const settings = settingsFrom(ui);
  const have = new Set(inputs.map((i) => i.ticker));
  const subj = subjects.filter((t) => have.has(t));
  onProgress?.(`Computing ${subj.length} names…`);
  const payload: BBRunPayload = { inputs, metas, rates, settings, subjects: subj };
  let rows: BBRow[];
  const job = runBullBearRows(payload);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    rows = await Promise.race([job.promise, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("worker timeout")), timeoutMs); })]);
  } catch (e: any) {
    job.cancel();
    if (cancelled()) return null;
    // Fallback: the same engine on the main thread, a few names per frame.
    console.warn("bull/bear worker failed — computing on the main thread", e?.message);
    const ctx = buildContext(inputs, metas, rates, settings, subj);
    rows = [];
    for (let i = 0; i < subj.length; i++) {
      const r = bullBearAt(ctx, subj[i]);
      if (r) rows.push(r);
      if (i % 5 === 4) {
        onProgress?.(`Computing ${i + 1}/${subj.length} (main thread)…`);
        await new Promise((res) => setTimeout(res, 0));
        if (cancelled()) return null;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  if (cancelled()) return null;
  const skippedSet = new Set(skipped);
  return {
    rows,
    skipped: subjects.filter((t) => skippedSet.has(t)),
    payload,
    inputs: new Map(inputs.map((i) => [i.ticker, i])),
  };
}
