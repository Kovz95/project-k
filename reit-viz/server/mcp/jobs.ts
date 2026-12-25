// Long runs for the MCP connector (docs/mcp-connector.md §5): a tool call has 240 seconds on Claude's side and one
// answer carries about 100,000 characters, so a scan of a whole universe or a list of a thousand names is started
// (start_job), asked after (job_status) and read in pages (job_result).
//
// Held in this process's memory: a restart (every deploy) forgets them, and job_status then says so. Two run at a
// time, and a finished one is kept for two hours.
import crypto from "node:crypto";

export const JOBS_RUNNING = 2;
export const JOBS_KEPT = 20;
export const JOB_KEPT_MS = 2 * 60 * 60_000;
/** One page of a job's answer. */
export const JOB_PAGE_CHARS = 90_000;

export interface Job {
  id: string;
  tool: string;
  status: "running" | "done" | "failed";
  startedAt: number;
  finishedAt?: number;
  /** The whole answer, as JSON text (done), or why it failed. */
  text?: string;
  error?: string;
}

export class JobStore {
  private jobs = new Map<string, Job>();
  constructor(private readonly now: () => number = Date.now) {}

  private prune(): void {
    const t = this.now();
    for (const [id, j] of this.jobs) if (j.status !== "running" && t - (j.finishedAt ?? t) > JOB_KEPT_MS) this.jobs.delete(id);
    const finished = [...this.jobs.values()].filter((j) => j.status !== "running").sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    for (const j of finished.slice(0, Math.max(0, finished.length - JOBS_KEPT))) this.jobs.delete(j.id);
  }

  /** Starts `run` and answers at once; it throws when two are already running. */
  start(tool: string, run: () => Promise<string>): Job {
    this.prune();
    const running = [...this.jobs.values()].filter((j) => j.status === "running");
    if (running.length >= JOBS_RUNNING) throw new Error(`${JOBS_RUNNING} jobs are already running (${running.map((j) => j.id).join(", ")}): wait for one to finish`);
    const job: Job = { id: `job_${crypto.randomBytes(9).toString("base64url")}`, tool, status: "running", startedAt: this.now() };
    this.jobs.set(job.id, job);
    void run().then(
      (text) => Object.assign(job, { status: "done", text, finishedAt: this.now() }),
      (e) => Object.assign(job, { status: "failed", error: (e as Error)?.message ?? String(e), finishedAt: this.now() }),
    );
    return job;
  }

  get(id: string): Job | undefined {
    this.prune();
    return this.jobs.get(id);
  }

  /** What job_status answers. */
  describe(j: Job): Record<string, unknown> {
    const seconds = Math.round(((j.finishedAt ?? this.now()) - j.startedAt) / 1000);
    return {
      job_id: j.id, tool: j.tool, status: j.status, seconds,
      ...(j.status === "done" ? { characters: j.text!.length, pages: Math.max(1, Math.ceil(j.text!.length / JOB_PAGE_CHARS)) } : {}),
      ...(j.status === "failed" ? { error: j.error } : {}),
    };
  }
}
