// Data-source modes (docs/data-source-modes-plan.md). The app holds a Bloomberg
// dataset and a FactSet dataset side by side and never mixes them: each mode has
// its own folder under data/modes/<mode>/ (ticker files, dates/events/tickers.json,
// exclusions, price-extension state, audit/, yield corr).
// External caches keyed by symbol (macro, Yahoo, ADV, market caps, earnings
// calendar), baskets, data.db and the user's classification overrides
// (server/classificationOverrides.ts, shared since 2026-12-01) stay in data/.
//
// One mode is active for the whole server (data/active-mode.json). Every read and
// write goes to the active mode's folder; the other folder is never touched until
// the user switches.
import fs from "fs";
import path from "path";
import { beginDataWrite } from "./dataWriteLock";

export const DATA_MODES = ["bloomberg", "factset"] as const;
export type DataMode = (typeof DATA_MODES)[number];

const ROOT = path.join(process.cwd(), "data");
const ACTIVE_FILE = path.join(ROOT, "active-mode.json");

// Entries of the pre-modes data/ layout that belong to one vendor's dataset.
// Everything else in data/ is shared.
export const PER_MODE_ENTRIES = [
  "tickers", "tickers.json", "dates.json", "events.json", "sources.json", ".ingest-manifest.json",
  // classification-overrides.json is NOT per mode (shared in data/ since 2026-12-01): listing
  // it here would move the shared file into a mode folder on the next boot.
  "excluded-tickers.json",
  "price-extension.json", "audit", "yield-corr",
  // parsed fundamentals (server/fundamentals/): the tables / catalog / upload log are SHARED
  // (data/fundamentals/ …); only the projection manifest is per mode.
  "fundamentals-projection.json",
];

export const isDataMode = (v: unknown): v is DataMode => (DATA_MODES as readonly string[]).includes(v as string);

let active: DataMode = readActiveFile() ?? "bloomberg";
const changeListeners: Array<(mode: DataMode, prev: DataMode) => void> = [];

function readActiveFile(): DataMode | null {
  try {
    const m = JSON.parse(fs.readFileSync(ACTIVE_FILE, "utf8"))?.mode;
    return isDataMode(m) ? m : null;
  } catch { return null; }
}

function writeActiveFile(mode: DataMode): void {
  fs.writeFileSync(ACTIVE_FILE + ".tmp", JSON.stringify({ mode, at: new Date().toISOString() }, null, 1));
  fs.renameSync(ACTIVE_FILE + ".tmp", ACTIVE_FILE);
}

export const getActiveMode = (): DataMode => active;
/** data/ — shared caches, baskets.json, macro … */
export const sharedDataDir = (): string => ROOT;
/** data/modes/<mode>/ — the vendor dataset (defaults to the active mode). */
export const modeDataDir = (mode: DataMode = active): string => path.join(ROOT, "modes", mode);

export function onDataModeChanged(cb: (mode: DataMode, prev: DataMode) => void): void {
  changeListeners.push(cb);
}

/** Which vendor a pre-modes dataset came from: any Bloomberg-parsed name
 *  (classSource "bloomberg-bics" or a ratioSource) means Bloomberg. */
function detectLegacyMode(dir: string): DataMode {
  try {
    const list: any[] = JSON.parse(fs.readFileSync(path.join(dir, "tickers.json"), "utf8"));
    if (Array.isArray(list) && list.some((t) => t?.classSource === "bloomberg-bics" || t?.ratioSource)) return "bloomberg";
  } catch { /* no tickers.json */ }
  return "factset";
}

/**
 * Boot-time, synchronous, before anything reads data: create data/modes/<mode>/
 * for every mode and move a pre-modes dataset (data/tickers, dates.json …) into
 * the folder of the vendor it came from. Renames within data/, so it is instant
 * and never copies. An entry already present at the destination is left alone
 * (and logged) rather than overwritten. Returns the folders created fresh, so
 * the caller can mark one-time migrations as not applicable there.
 */
export function ensureModeLayout(): { created: DataMode[]; moved: string[]; legacyMode: DataMode | null } {
  fs.mkdirSync(ROOT, { recursive: true });
  const legacy = PER_MODE_ENTRIES.filter((e) => fs.existsSync(path.join(ROOT, e)));
  const legacyMode = legacy.length ? detectLegacyMode(ROOT) : null;
  const created: DataMode[] = [];
  for (const m of DATA_MODES) {
    if (!fs.existsSync(modeDataDir(m))) {
      fs.mkdirSync(modeDataDir(m), { recursive: true });
      if (m !== legacyMode) created.push(m);
    }
  }
  const moved: string[] = [];
  if (legacyMode) {
    const dest = modeDataDir(legacyMode);
    for (const e of legacy) {
      const to = path.join(dest, e);
      if (fs.existsSync(to)) { console.warn(`[data-mode] data/${e} left in place: ${legacyMode} already has one`); continue; }
      fs.renameSync(path.join(ROOT, e), to);
      moved.push(e);
    }
    console.log(`[data-mode] moved the existing dataset into data/modes/${legacyMode}/ (${moved.join(", ")})`);
  }
  if (!readActiveFile()) {
    active = legacyMode ?? "bloomberg";
    writeActiveFile(active);
  }
  for (const m of DATA_MODES) fs.mkdirSync(path.join(modeDataDir(m), "tickers"), { recursive: true });
  return { created, moved, legacyMode };
}

/** Per-mode summary for GET /api/data-mode. */
export function dataModeStatus() {
  const modes: Record<string, { tickers: number; lastDate: string | null; updatedAt: string | null }> = {};
  for (const m of DATA_MODES) {
    const dir = modeDataDir(m);
    let tickers = 0, lastDate: string | null = null, updatedAt: string | null = null;
    try {
      const list = JSON.parse(fs.readFileSync(path.join(dir, "tickers.json"), "utf8"));
      tickers = Array.isArray(list) ? list.length : 0;
      updatedAt = fs.statSync(path.join(dir, "tickers.json")).mtime.toISOString();
    } catch { /* empty mode */ }
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, "dates.json"), "utf8"));
      lastDate = Array.isArray(d) && d.length ? d[d.length - 1] : null;
    } catch { /* no dates */ }
    modes[m] = { tickers, lastDate, updatedAt };
  }
  return { active, modes };
}

/**
 * Make `mode` the active dataset. Waits like a data write, so no request is
 * half-way through reading the old folder, but skips the before-write hooks:
 * the price extension must not strip the mode being left (its folder is not
 * written while inactive). Change listeners (caches, prewarm, price extension,
 * yield corr …) run while the lock is held; the after-write listeners run on
 * release, as for any data write.
 */
export async function setActiveMode(mode: DataMode): Promise<boolean> {
  if (mode === active) return false;
  const release = await beginDataWrite(`mode switch → ${mode}`, { skipHooks: true });
  try {
    const prev = active;
    fs.mkdirSync(path.join(modeDataDir(mode), "tickers"), { recursive: true });
    writeActiveFile(mode);
    active = mode;
    console.log(`[data-mode] ${prev} → ${mode}`);
    for (const cb of changeListeners) {
      try { cb(mode, prev); } catch (e: any) { console.warn(`[data-mode] listener failed: ${e?.message ?? e}`); }
    }
    return true;
  } finally {
    release();
  }
}
