// Bulk bars for a group run: POST /api/yahoo-prices/bars in chunks. No DOM or
// React, so it also runs inside Web Workers (docs/group-scope-plan.md §2.4).

export type BarField = "opens" | "highs" | "lows" | "closes" | "adjCloses" | "volumes";
export type BarRow = { dates: string[] } & Partial<Record<BarField, number[]>>;

export interface BarsOptions {
  /** Absolute origin, needed inside a worker. */
  origin?: string;
  since?: string;
  fields?: BarField[];
  onChunk?: (rows: Record<string, BarRow>, done: number, total: number) => void | Promise<void>;
  isCancelled?: () => boolean;
}

export interface BarsReport {
  missing: string[];
  stale: string[];
}

const CHUNK = 100;
const LANES = 3;
// A chunk that can't answer counts as missing, so one bad chunk can't stall a run.
const CHUNK_TIMEOUT_MS = 60_000;
const RETRY_ROUNDS = 4;
const RETRY_WAIT_MS = 4_000;

/** Streams rows to `onChunk` so a caller never has to hold every name at once. */
export async function loadBars(ids: string[], opts: BarsOptions = {}): Promise<BarsReport> {
  const { origin = "", since, fields, onChunk, isCancelled } = opts;
  const missing: string[] = [];
  const stale: string[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  let next = 0, done = 0;
  let pending: string[] = [];
  const ask = async (chunk: string[], counts: boolean) => {
    const res = await fetch(`${origin}/api/yahoo-prices/bars`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tickers: chunk, since, fields }),
      signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`bars ${res.status}`);
    const body = await res.json();
    missing.push(...(body.missing ?? []));
    stale.push(...(body.stale ?? []));
    pending.push(...(body.pending ?? []));
    if (counts) done += chunk.length - (body.pending?.length ?? 0);
    else done += Object.keys(body.results ?? {}).length + (body.missing?.length ?? 0);
    await onChunk?.(body.results ?? {}, Math.min(done, ids.length), ids.length);
  };
  const lane = async () => {
    while (next < chunks.length && !isCancelled?.()) {
      const chunk = chunks[next++];
      try {
        await ask(chunk, true);
      } catch {
        // One failed chunk gets the retry rounds below, not a loss of 100 names.
        pending.push(...chunk);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, chunks.length) }, lane));
  // Names the server was still fetching: ask again while they land in its cache.
  for (let round = 0; round < RETRY_ROUNDS && pending.length && !isCancelled?.(); round++) {
    const todo = pending;
    pending = [];
    await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      try { await ask(part, false); } catch { pending.push(...part); }
    }
  }
  missing.push(...pending);
  return { missing, stale };
}

/** First date worth asking for, given a window of daily bars plus slack. */
export function sinceForWindow(window: number, lagBars = 0, now = Date.now()): string {
  const days = Math.ceil((window + Math.abs(lagBars) + 5) * 1.6) + 10;
  return new Date(now - days * 86400000).toISOString().slice(0, 10);
}
