// How the Performance page asks POST /api/performance/group for names outside the workbook (moved from
// lib/perfGroupRows.ts as it stood): pure, so the page's loader and the connector's tools ask it alike.
// CHUNK names a request (the route reads at most 100), LANES requests at once, and the names answered `pending`
// (cold) or in a request that failed asked for again, RETRY_ROUNDS times RETRY_WAIT_MS apart.
export const CHUNK = 100;
export const LANES = 3;
export const RETRY_ROUNDS = 4;
export const RETRY_WAIT_MS = 4_000;

/** Asks for `ids` in chunks; `ask` answers a chunk's names still pending. Returns the names still pending at the end
 *  (stopped early when `signal` aborts). */
export async function askInChunks(ids: string[], ask: (chunk: string[]) => Promise<string[]>, signal?: AbortSignal): Promise<string[]> {
  let pending: string[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(LANES, chunks.length) }, async () => {
    while (next < chunks.length && !signal?.aborted) {
      const c = chunks[next++];
      try { pending.push(...(await ask(c))); } catch { pending.push(...c); }
    }
  }));
  for (let round = 0; round < RETRY_ROUNDS && pending.length && !signal?.aborted; round++) {
    const todo = pending;
    pending = [];
    await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      try { pending.push(...(await ask(part))); } catch { pending.push(...part); }
    }
  }
  return pending;
}
