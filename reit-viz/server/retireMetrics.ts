// One-time removal of retired metrics (shared/retiredMetrics.ts) from the stored data of
// every data mode. The parsers and "update" merges already drop them from new uploads; this
// clears what earlier uploads left in tickers/*.json and tickers.json.
//
// Run once per mode folder by server/dataMigrations.ts (2026-11-25-retire-implied-cap-rate),
// under the data write lock, for the active mode; the other mode after its next switch.
// Before anything is changed, every series it removes is copied to
// <mode>/audit/retired-metrics/<date>-<mode>.json, so it can be put back. Whole metric arrays
// are removed and nothing else in a file changes, so it's safe on an extended axis too.
import fs from "fs";
import path from "path";
import { isRetiredMetric, RETIRED_METRICS } from "../shared/retiredMetrics";
import { yieldToLoop } from "./dataWriteLock";

export interface RetireResult { at: string; names: number; series: number; listed: number; backup?: string; note?: string }

function writeAtomic(file: string, body: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}
const readJson = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

/** Remove retired metrics from one mode's data folder. */
export async function retireStoredMetrics(dir: string, mode: string, backupDir: string, today = new Date().toISOString().slice(0, 10)): Promise<RetireResult> {
  const at = new Date().toISOString();
  const tdir = path.join(dir, "tickers");
  if (!fs.existsSync(tdir)) return { at, names: 0, series: 0, listed: 0, note: "no data in this mode" };
  const files = fs.readdirSync(tdir).filter((f) => f.endsWith(".json"));

  // First pass: what would go, kept for the backup.
  const removed: Record<string, Record<string, unknown>> = {};
  for (const f of files) {
    let raw: Record<string, unknown>;
    try { raw = readJson(path.join(tdir, f)); } catch { continue; }
    for (const m of Object.keys(raw)) if (isRetiredMetric(m)) (removed[f.slice(0, -5)] ??= {})[m] = raw[m];
    await yieldToLoop();
  }
  const names = Object.keys(removed);
  const series = names.reduce((n, t) => n + Object.keys(removed[t]).length, 0);
  let backup: string | undefined;
  if (series) {
    fs.mkdirSync(backupDir, { recursive: true });
    backup = path.join(backupDir, `${today}-${mode}.json`);
    writeAtomic(backup, JSON.stringify({ mode, removedAt: at, metrics: RETIRED_METRICS, series: removed }));
  }

  // Second pass: remove them.
  for (const t of names) {
    const fp = path.join(tdir, `${t}.json`);
    const raw = readJson(fp);
    for (const m of Object.keys(raw)) if (isRetiredMetric(m)) delete raw[m];
    writeAtomic(fp, JSON.stringify(raw));
    await yieldToLoop();
  }

  // tickers.json lists each name's metrics: drop them there too (even where no file held data).
  let listed = 0;
  const tj = path.join(dir, "tickers.json");
  if (fs.existsSync(tj)) {
    const list: any[] = readJson(tj);
    for (const t of list) {
      if (!Array.isArray(t?.metrics)) continue;
      const kept = t.metrics.filter((m: string) => !isRetiredMetric(m));
      if (kept.length !== t.metrics.length) { listed++; t.metrics = kept; }
    }
    if (listed) writeAtomic(tj, JSON.stringify(list));
  }
  return { at, names: names.length, series, listed, ...(backup ? { backup: path.basename(backup) } : {}) };
}
