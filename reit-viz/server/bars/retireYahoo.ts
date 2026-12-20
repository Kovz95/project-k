// The one-time retirement of Yahoo's files (docs/one-price-source-plan.md step 8 part 3b). Nothing reads them since
// Yahoo went: the daily cache (data/yahoo-cache), the hourly store (data/intraday-store) and the hourly cache before it
// (data/yahoo-intraday-cache). index.ts runs this a minute after start-up; it logs what it deleted and
// /api/bars/source shows it (`yahooRetired`). Safe to run again: it finds nothing. The deploy's data backups from
// before hold the hourly files (the daily cache was never backed up).
import fs from "fs";
import path from "path";

export const YAHOO_FOLDERS = ["yahoo-cache", "intraday-store", "yahoo-intraday-cache"] as const;

export interface YahooRetire {
  at: string;
  /** Per folder: the files deleted and their size; a folder that wasn't there is 0. */
  folders: Record<string, { files: number; bytes: number }>;
  files: number;
  bytes: number;
  errors: number;
}

let last: YahooRetire | null = null;
export function yahooRetireStatus(): YahooRetire | null { return last ? { ...last } : null; }

async function sizeOf(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  let entries: fs.Dirent[] = [];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return { files, bytes }; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const s = await sizeOf(p);
      files += s.files; bytes += s.bytes;
    } else {
      files++;
      try { bytes += (await fs.promises.stat(p)).size; } catch { /* gone */ }
    }
  }
  return { files, bytes };
}

/** Deletes Yahoo's folders under `root` (the server's data folder). Counts only. */
export async function retireYahooFiles(root = path.join(process.cwd(), "data")): Promise<YahooRetire> {
  const out: YahooRetire = { at: new Date().toISOString(), folders: {}, files: 0, bytes: 0, errors: 0 };
  for (const name of YAHOO_FOLDERS) {
    const dir = path.join(root, name);
    const s = await sizeOf(dir);
    out.folders[name] = s;
    if (!fs.existsSync(dir)) continue;
    try {
      await fs.promises.rm(dir, { recursive: true, force: true });
      out.files += s.files;
      out.bytes += s.bytes;
    } catch {
      out.errors++;
    }
  }
  last = out;
  return out;
}
