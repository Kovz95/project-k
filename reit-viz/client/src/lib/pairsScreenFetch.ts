// POST /api/pairs-screen for a group of any size. The screen is O(n²) with an
// Engle-Granger run per pair, so a large group in one request can outlive its
// connection. Past SINGLE_CALL_PAIRS it goes as tiles: each call loads two blocks
// of names and scores the pairs across them. One at a time, because every tile
// runs on the server's one thread. Small runs stay one request, exactly as before.

export const TILE_NAMES = 48;
export const SINGLE_CALL_PAIRS = 3_000;
const TILE_TRIES = 3;
const TILE_RETRY_MS = 2_000;

export interface PairsScreenBody {
  tickers: string[];
  [key: string]: unknown;
}

export interface PairsScreenOptions {
  onProgress?: (donePairs: number, totalPairs: number) => void;
  isCancelled?: () => boolean;
  /** Tiled runs only: drop rows as they arrive, so memory follows what's kept. */
  keep?: (row: any) => boolean;
  /** Tests pass their own. */
  post?: (body: PairsScreenBody) => Promise<any>;
}

export interface PairsScreenResult {
  results: any[];
  /** Every other field of the server's answer. */
  meta: Record<string, unknown>;
  /** Pairs in tiles that failed after retries. Never dropped quietly. */
  failedPairs: number;
  cancelled: boolean;
}

/** The tiles that cover every pair of `n` names once: [first block, second block], block index. */
export function pairTiles(n: number, size = TILE_NAMES): Array<[number, number]> {
  const blocks = Math.ceil(n / size);
  const out: Array<[number, number]> = [];
  for (let a = 0; a < blocks; a++) for (let b = a; b < blocks; b++) out.push([a, b]);
  return out;
}

async function defaultPost(body: PairsScreenBody): Promise<any> {
  const { apiRequest } = await import("@/lib/queryClient");
  return (await apiRequest("POST", "/api/pairs-screen", body)).json();
}

export async function fetchPairsScreen(body: PairsScreenBody, opts: PairsScreenOptions = {}): Promise<PairsScreenResult> {
  const { onProgress, isCancelled, keep, post = defaultPost } = opts;
  const tickers = body.tickers.map((t) => t.toUpperCase());
  const n = tickers.length;
  const total = (n * (n - 1)) / 2;
  if (total <= SINGLE_CALL_PAIRS) {
    const { results, ...meta } = await post(body);
    onProgress?.(total, total);
    return { results: results ?? [], meta, failedPairs: 0, cancelled: false };
  }

  const blockOf = (k: number) => tickers.slice(k * TILE_NAMES, (k + 1) * TILE_NAMES);
  const rows: any[] = [];
  let meta: Record<string, unknown> = {};
  let done = 0, failedPairs = 0;
  for (const [a, b] of pairTiles(n)) {
    if (isCancelled?.()) return { results: rows, meta, failedPairs, cancelled: true };
    const A = blockOf(a), B = blockOf(b);
    const pairs = a === b ? (A.length * (A.length - 1)) / 2 : A.length * B.length;
    if (pairs === 0) continue;
    // Names can't repeat across blocks, so a tile needs at least two to be valid.
    const tile: PairsScreenBody = a === b ? { ...body, tickers: A } : { ...body, tickers: [...A, ...B], splitAt: A.length };
    let got: any = null;
    for (let t = 0; t < TILE_TRIES && !got; t++) {
      if (t > 0) await new Promise((r) => setTimeout(r, TILE_RETRY_MS));
      try { got = await post(tile); } catch { got = null; }
    }
    if (got) {
      const { results, ...rest } = got;
      meta = rest;
      for (const r of results ?? []) if (!keep || keep(r)) rows.push(r);
    } else {
      failedPairs += pairs;
    }
    done += pairs;
    onProgress?.(done, total);
  }
  // Same order as one big request: by first leg, then second, as the names came in.
  const at = new Map(tickers.map((t, i) => [t, i]));
  const key = (r: any): [number, number] => {
    const x = at.get(String(r.tickerA).toUpperCase()) ?? 0, y = at.get(String(r.tickerB).toUpperCase()) ?? 0;
    return x < y ? [x, y] : [y, x];
  };
  rows.sort((p, q) => { const [a, b] = key(p), [c, d] = key(q); return a - c || b - d; });
  return { results: rows, meta, failedPairs, cancelled: false };
}
