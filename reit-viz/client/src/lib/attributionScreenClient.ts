// Main-thread client for workers/attributionScreen.worker.ts. The worker keeps
// the loaded series between calls (sent once per Load). If the worker can't
// start, or dies, calls fall back to an inline engine re-loaded with the same
// series, so the page never ends up with a dead button.
import {
  createAttrEngine,
  type AttrEngine,
  type AttrSeriesInput,
  type ScreenParams,
  type ScreenResult,
  type StudyParams,
  type StudyResult,
} from "@/lib/attributionScreen";

type Pending = { resolve: (v: any) => void; reject: (e: any) => void };

export class AttrEngineClient {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private inputs: AttrSeriesInput[] = [];
  private inline: AttrEngine | null = null;

  constructor() {
    try {
      this.worker = new Worker(new URL("../workers/attributionScreen.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent) => {
        const { id, ok, result, error } = e.data ?? {};
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        if (ok) p.resolve(result); else p.reject(new Error(error));
      };
      this.worker.onerror = () => this.breakWorker();
    } catch {
      this.worker = null;
    }
  }

  private breakWorker() {
    try { this.worker?.terminate(); } catch { /* gone */ }
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("worker-failed"));
    this.pending.clear();
  }

  private inlineEngine(): AttrEngine {
    if (!this.inline) {
      this.inline = createAttrEngine();
      this.inline.load(this.inputs);
    }
    return this.inline;
  }

  private async call<T>(type: string, payload: any): Promise<T> {
    if (this.worker) {
      try {
        return await new Promise<T>((resolve, reject) => {
          const id = ++this.seq;
          this.pending.set(id, { resolve, reject });
          this.worker!.postMessage({ id, type, payload });
        });
      } catch (e: any) {
        if (e?.message !== "worker-failed") throw e;
      }
    }
    // Inline fallback: yield once so the progress UI paints first.
    await new Promise((r) => setTimeout(r, 0));
    return (this.inlineEngine() as any)[type](payload);
  }

  async load(inputs: AttrSeriesInput[]): Promise<void> {
    this.inputs = inputs;
    this.inline = null;
    if (this.worker) await this.call("load", inputs);
  }

  screen(p: ScreenParams): Promise<ScreenResult> { return this.call("screen", p); }
  study(p: StudyParams): Promise<StudyResult> { return this.call("study", p); }
  triggers(ticker: string, params: StudyParams): Promise<string[]> { return this.call("triggers", { ticker, params }); }
  get loadedCount(): number { return this.inputs.length; }

  dispose() {
    this.breakWorker();
    this.inline = null;
    this.inputs = [];
  }
}
