// One-time rewrites of stored ticker data, run in the background after boot.
// Each migration runs once per data directory (marker: data/audit/migrations.json
// — under audit/ so it never touches the scan-cache signature) and takes the
// data write lock like an upload, so readers never see half-rewritten files.
import fs from "fs";
import path from "path";
import { withDataWrite, yieldToLoop } from "./dataWriteLock";
import { REBUILT_MULTIPLES, rebuildMultiple } from "@shared/priceMultiples";

type Encoded = (number | string | null)[];

function decodeDense(enc: Encoded | undefined, n: number): (number | null)[] {
  const out: (number | null)[] = new Array(n).fill(null);
  if (!Array.isArray(enc)) return out;
  let i = 0;
  for (const item of enc) {
    if (typeof item === "string" && item.startsWith("~")) { i += parseInt(item.slice(1), 10) || 0; continue; }
    if (i < n && typeof item === "number" && Number.isFinite(item)) out[i] = item;
    i++;
  }
  return out;
}

function encodeRle(vals: (number | null)[]): Encoded {
  const out: Encoded = [];
  let gap = 0;
  for (const v of vals) {
    if (v == null) { gap++; continue; }
    if (gap) { out.push(`~${gap}`); gap = 0; }
    out.push(v);
  }
  if (gap) out.push(`~${gap}`);
  return out;
}

/** Rebuild the price / EV multiples in one ticker record (shared/priceMultiples.ts).
 *  Returns the names changed. Leaves a multiple alone when its inputs give
 *  nothing (never wipes a series it can't rebuild). */
export function rebuildTickerMultiples(raw: Record<string, any>, n: number): string[] {
  const changed: string[] = [];
  for (const [name, [num, den]] of Object.entries(REBUILT_MULTIPLES)) {
    if (!raw[num] || !raw[den]) continue;
    const vals = rebuildMultiple(decodeDense(raw[num], n), decodeDense(raw[den], n));
    if (!vals.some((v) => v != null)) continue;
    const enc = encodeRle(vals);
    if (JSON.stringify(enc) !== JSON.stringify(raw[name])) { raw[name] = enc; changed.push(name); }
  }
  return changed;
}

const MIGRATIONS: { id: string; run: (dataDir: string) => Promise<string> }[] = [
  {
    id: "2026-10-07-rebuild-price-multiples",
    run: async (dataDir) => {
      const tickerDir = path.join(dataDir, "tickers");
      if (!fs.existsSync(tickerDir)) return "no tickers";
      let n = 0;
      try { n = JSON.parse(fs.readFileSync(path.join(dataDir, "dates.json"), "utf8")).length; } catch { return "no dates"; }
      let files = 0, series = 0;
      for (const f of fs.readdirSync(tickerDir).filter((x) => x.endsWith(".json"))) {
        await yieldToLoop();
        const p = path.join(tickerDir, f);
        let raw: Record<string, any>;
        try { raw = JSON.parse(fs.readFileSync(p, "utf8")); } catch { continue; }
        const changed = rebuildTickerMultiples(raw, n);
        if (!changed.length) continue;
        const tmp = p + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(raw));
        fs.renameSync(tmp, p);
        files++; series += changed.length;
      }
      return `${series} series rebuilt in ${files} ticker files`;
    },
  },
];

export function scheduleDataMigrations(dataDir: string, delayMs = 20_000): void {
  setTimeout(async () => {
    const markerFile = path.join(dataDir, "audit", "migrations.json");
    let done: Record<string, { at: string; result: string }> = {};
    try { done = JSON.parse(fs.readFileSync(markerFile, "utf8")); } catch { /* none yet */ }
    for (const m of MIGRATIONS) {
      if (done[m.id]) continue;
      try {
        const result = await withDataWrite(`migration ${m.id}`, () => m.run(dataDir));
        done[m.id] = { at: new Date().toISOString(), result };
        fs.mkdirSync(path.dirname(markerFile), { recursive: true });
        fs.writeFileSync(markerFile, JSON.stringify(done, null, 1));
        console.log(`[migration] ${m.id}: ${result}`);
      } catch (e: any) {
        console.error(`[migration] ${m.id} failed: ${e.message}`);
      }
    }
  }, delayMs);
}

export function migrationStatus(dataDir: string): Record<string, unknown> {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, "audit", "migrations.json"), "utf8")); } catch { return {}; }
}
