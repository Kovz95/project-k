// Trying a Nightly Screen (docs/mcp-tools-sweep-plan.md §4, `run_screen`): an adapter run once, on a saved screen's
// spec or on one given, answering everything that passes now. Nothing is stored: no run row, no hit, no "seen" key, no Inbox card,
// so the nightly run's "new since last time" is exactly what it would have been.
//
// One at a time, and never beside a real run (server/alerts/index.ts makes each wait for the other): a screen's
// worker may hold 2 GB. A finished try is kept a quarter of an hour, so asking again reads it and doesn't run it again.
import crypto from "node:crypto";
import type { AlertHit } from "@shared/alerts";

export const TRY_KEPT_MS = 15 * 60_000;

/** What the worker answered for the one job (server/alerts/worker.ts JobResult, without its id). */
export interface TryOutcome { ok: boolean; hits?: AlertHit[]; data?: unknown; error?: string; ms: number; note?: string | null; resumeAt?: number | null }

export interface TryView {
  /** `alert:<id>` for a saved screen, `adhoc:<hash>` for a spec given (tryKey). */
  key: string;
  status: "running" | "done" | "failed";
  startedAt: string;
  finishedAt: string | null;
  /** The workbook's last day when the try started. */
  dataDate: string | null;
  ms: number;
  /** One per key, as a stored run keeps them (done only). */
  hits?: AlertHit[];
  /** A research run's rows (./research.ts), in place of hits. */
  data?: unknown;
  /** The screen stopped on its time budget: these are the hits it reached. */
  partial?: boolean;
  note?: string | null;
  error?: string;
}

interface Entry { view: TryView; startedMs: number; finishedMs: number | null }

/** A try's key: a saved screen by its id, a given spec by what it is (the same spec asked twice is one try). */
export const tryKey = (job: { alertId: number } | { screenId: string; spec: unknown }): string =>
  "alertId" in job ? `alert:${job.alertId}` : `adhoc:${crypto.createHash("sha1").update(JSON.stringify([job.screenId, job.spec])).digest("hex").slice(0, 20)}`;

export class TryRuns<J> {
  private kept = new Map<string, Entry>();
  private active: { key: string; done: Promise<void> } | null = null;

  constructor(private readonly run: (job: J) => Promise<TryOutcome>, private readonly now: () => number = Date.now) {}

  private prune(): void {
    const t = this.now();
    for (const [id, e] of this.kept) if (e.finishedMs != null && t - e.finishedMs > TRY_KEPT_MS) this.kept.delete(id);
  }

  private view(e: Entry): TryView {
    return e.finishedMs == null ? { ...e.view, ms: this.now() - e.startedMs } : e.view;
  }

  /** The try in progress, for a real run to wait on. Never rejects. */
  busy(): Promise<void> | null {
    return this.active?.done ?? null;
  }

  /** A key's try: the one running, else one finished within TRY_KEPT_MS, else null. */
  get(key: string): TryView | null {
    this.prune();
    const e = this.kept.get(key);
    return e ? this.view(e) : null;
  }

  /** Starts a try and answers at once. A try under this key that is running, or was finished within TRY_KEPT_MS on
   *  the same data day, is answered instead unless `fresh`. Throws while another screen's try is running. */
  start(key: string, job: J, opts: { fresh?: boolean; dataDate: string | null }): TryView {
    this.prune();
    const have = this.kept.get(key);
    if (have && have.finishedMs == null) return this.view(have);
    if (have && !opts.fresh && have.view.status === "done" && have.view.dataDate === opts.dataDate) return have.view;
    if (this.active) throw new Error("another screen is being tried: wait for it to finish");
    const t0 = this.now();
    const entry: Entry = { startedMs: t0, finishedMs: null, view: { key, status: "running", startedAt: new Date(t0).toISOString(), finishedAt: null, dataDate: opts.dataDate, ms: 0 } };
    this.kept.set(key, entry);
    const finish = (r: TryOutcome) => {
      const t1 = this.now();
      entry.finishedMs = t1;
      const base = { ...entry.view, finishedAt: new Date(t1).toISOString(), ms: r.ms || t1 - t0 };
      entry.view = r.ok
        // One hit per key (an engine can emit duplicates), as storeResult keeps them.
        ? { ...base, status: "done", ...(r.data !== undefined ? { data: r.data } : { hits: [...new Map((r.hits ?? []).map((h) => [h.key, h])).values()] }), partial: r.resumeAt != null, note: r.note ?? null }
        : { ...base, status: "failed", error: r.error ?? "failed" };
    };
    const done = (async () => { try { finish(await this.run(job)); } catch (e) { finish({ ok: false, error: (e as Error)?.message ?? String(e), ms: 0 }); } })()
      .finally(() => { if (this.active?.done === done) this.active = null; });
    this.active = { key, done };
    return this.view(entry);
  }
}
