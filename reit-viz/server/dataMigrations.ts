// One-time rewrites of stored ticker data, run in the background after boot.
// Each migration runs once per data directory (marker: data/audit/migrations.json
// — under audit/ so it never touches the scan-cache signature) and takes the
// data write lock like an upload, so readers never see half-rewritten files.
import fs from "fs";
import path from "path";
import { withDataWrite, yieldToLoop } from "./dataWriteLock";
import { execFile } from "child_process";
import { promisify } from "util";
import { realignTickerData } from "./realign";

// Bloomberg-calculated multiples (pe_ratio() on Bloomberg-adjusted EPS;
// ev_to_ebitda() / ev_to_sales() on Bloomberg's own EV). They were briefly
// rebuilt as price ÷ the stored EPS (migration 2026-10-07-rebuild-price-multiples,
// d1efebb); the user chose to keep Bloomberg's values, so the next migration
// copies them back from the newest deploy backup taken before that rebuild.
// The client labels them under "Valuation (Bloomberg adj. EPS / EV)".
const BLOOMBERG_MULTIPLES = [
  "P/E (FY0)", "P/E (FY1)", "P/E FY2", "P/E LTM",
  "EV/EBITDA (FY0)", "EV/EBITDA (FY1)", "EV/EBITDA FY2",
  "EV/S (FY0)", "EV/S (FY1)", "EV/S (FY2)",
];

const execFileP = promisify(execFile);

const MIGRATIONS: { id: string; run: (dataDir: string, done: Record<string, { at: string }>) => Promise<string> }[] = [
  {
    id: "2026-10-07-restore-bloomberg-multiples",
    run: async (dataDir, done) => {
      const rebuiltAt = done["2026-10-07-rebuild-price-multiples"]?.at;
      if (!rebuiltAt) return "nothing to restore (rebuild never ran here)";
      // Deploy backups: <app dir>/backups/reit-viz-*.tar.gz, containing data/
      // relative to the app dir. Picked by file mtime (true UTC), not the name
      // (server-local clock), so a backup taken after the rebuild never wins.
      const backupDir = path.join(path.dirname(dataDir), "backups");
      const cutoff = Date.parse(rebuiltAt);
      const mtime = (f: string) => { try { return fs.statSync(path.join(backupDir, f)).mtimeMs; } catch { return NaN; } };
      const candidates = (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [])
        .filter((f) => /^reit-viz-.*\.tar\.gz$/.test(f) && mtime(f) < cutoff)
        .sort((a, b) => mtime(b) - mtime(a));
      if (!candidates.length) throw new Error(`no backup older than ${rebuiltAt} in ${backupDir}`);
      const backup = path.join(backupDir, candidates[0]);
      const tmp = fs.mkdtempSync(path.join(path.dirname(dataDir), "restore-"));
      try {
        await execFileP("tar", ["-xzf", backup, "-C", tmp, "data/tickers", "data/dates.json"], { maxBuffer: 64 * 1024 * 1024 });
        const oldDates: string[] = JSON.parse(fs.readFileSync(path.join(tmp, "data", "dates.json"), "utf8"));
        const curDates: string[] = JSON.parse(fs.readFileSync(path.join(dataDir, "dates.json"), "utf8"));
        const same = oldDates.length === curDates.length && oldDates.every((d, i) => d === curDates[i]);
        const idxByDate = new Map(curDates.map((d, i) => [d, i] as [string, number]));
        const tickerDir = path.join(dataDir, "tickers");
        let files = 0, series = 0;
        for (const f of fs.readdirSync(tickerDir).filter((x) => x.endsWith(".json"))) {
          await yieldToLoop();
          const src = path.join(tmp, "data", "tickers", f);
          if (!fs.existsSync(src)) continue;
          const old = JSON.parse(fs.readFileSync(src, "utf8"));
          const picked: Record<string, any> = {};
          for (const k of BLOOMBERG_MULTIPLES) if (old[k]) picked[k] = old[k];
          if (!Object.keys(picked).length) continue;
          const vals = same ? picked : realignTickerData(picked, oldDates, idxByDate, curDates.length);
          const p = path.join(tickerDir, f);
          const cur = JSON.parse(fs.readFileSync(p, "utf8"));
          let changed = 0;
          for (const k of BLOOMBERG_MULTIPLES) {
            if (vals[k] && JSON.stringify(cur[k]) !== JSON.stringify(vals[k])) { cur[k] = vals[k]; changed++; }
          }
          if (!changed) continue;
          fs.writeFileSync(p + ".tmp", JSON.stringify(cur));
          fs.renameSync(p + ".tmp", p);
          files++; series += changed;
        }
        return `${series} series restored in ${files} ticker files from ${candidates[0]}${same ? "" : " (realigned)"}`;
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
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
        const result = await withDataWrite(`migration ${m.id}`, () => m.run(dataDir, done));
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
