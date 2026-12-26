// Classification overrides — the user's reclassifications (Universe › Workbook / Global).
//
// ONE store for BOTH data modes (user decision 2026-12-01): data/classification-overrides.json,
// a flat { KEY: { economy?, sector?, subsector?, industryGroup?, industry?, subindustry? } } map.
// KEY is the workbook ticker for a workbook name, else the Global row id
// (client/src/lib/classOverrideApply.ts). Until 2026-12-01 each mode had its own copy under
// data/modes/<mode>/; migrateClassOverridesToShared() folds those into the shared file once.
//
// Every server read of tickers.json that feeds a computation (peer groups, group-bys, the
// class fields stamped on response rows) goes through applyClassOverrides(), so a name the
// user reclassified is in its new group everywhere, not just on the Universe tab.
// /api/tickers itself stays RAW: the client applies the same overrides on top (its live
// copy reacts to edits instantly), and the Universe editor needs the workbook baseline to
// tell "override" apart from "back to the default".
import fs from "fs";
import path from "path";
import { DATA_MODES, modeDataDir, sharedDataDir } from "./dataMode";

export const CLASSIFICATION_FIELDS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
export type ClassificationField = (typeof CLASSIFICATION_FIELDS)[number];
export type ClassOverrideMap = Record<string, Record<string, string>>;

const FILE_NAME = "classification-overrides.json";
export const classOverridesFile = (): string => path.join(sharedDataDir(), FILE_NAME);

// Parsed once per file version: readTickersMeta() runs on every scan request.
let cache: { mtimeMs: number; size: number; map: ClassOverrideMap } | null = null;

const isMap = (v: unknown): v is ClassOverrideMap => !!v && typeof v === "object" && !Array.isArray(v);

/** The shared override map. READ-ONLY — routes that edit it copy first. */
export function loadClassOverrides(): ClassOverrideMap {
  const f = classOverridesFile();
  try {
    const st = fs.statSync(f);
    if (cache && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.map;
    const parsed = JSON.parse(fs.readFileSync(f, "utf8"));
    const map = isMap(parsed) ? parsed : {};
    cache = { mtimeMs: st.mtimeMs, size: st.size, map };
    return map;
  } catch {
    return {};
  }
}

/** Atomic write (tmp + rename) — a crash mid-write must not leave half a file. */
export function saveClassOverrides(map: ClassOverrideMap): void {
  const f = classOverridesFile();
  fs.writeFileSync(f + ".tmp", JSON.stringify(map, null, 2));
  fs.renameSync(f + ".tmp", f);
  cache = null;
}

/** Snapshot the file before a destructive whole-map write (replace / reset) →
 *  data/classification-overrides.json.bak. */
export function backupClassOverrides(): void {
  try {
    const f = classOverridesFile();
    if (!fs.existsSync(f)) return;
    const cur = fs.readFileSync(f, "utf8").trim();
    if (cur && cur !== "{}") fs.writeFileSync(f + ".bak", cur);
  } catch {
    /* best effort */
  }
}

/** mtime of the shared file (0 when absent) — part of the scan-cache signature for
 *  routes whose responses carry classifications. */
export function classOverridesMtime(): number {
  try { return fs.statSync(classOverridesFile()).mtimeMs; } catch { return 0; }
}

/** Keep only known fields with non-empty string values. */
export function sanitizeOverride(input: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (input && typeof input === "object") {
    for (const f of CLASSIFICATION_FIELDS) {
      const v = input[f];
      if (typeof v === "string" && v.trim() !== "") out[f] = v;
    }
  }
  return out;
}

/** One name's override record, whatever the key's case (the server upper-cases keys). */
export function classOverrideFor(ticker: string, map: ClassOverrideMap = loadClassOverrides()): Record<string, string> | undefined {
  return map[ticker] ?? map[String(ticker).toUpperCase()];
}

/**
 * Ticker-meta rows with the user's overrides applied (only the six class fields). Rows
 * without an override keep their identity; with no overrides at all the input array is
 * returned as is.
 */
export function applyClassOverrides<T extends { ticker?: unknown }>(rows: T[], map: ClassOverrideMap = loadClassOverrides()): T[] {
  if (!Array.isArray(rows) || rows.length === 0 || Object.keys(map).length === 0) return rows;
  let changed = false;
  const out = rows.map((r) => {
    const t = r && typeof r === "object" ? String((r as any).ticker ?? "") : "";
    const o = t ? classOverrideFor(t, map) : undefined;
    if (!o) return r;
    let patched: any = null;
    for (const f of CLASSIFICATION_FIELDS) {
      const v = o[f];
      if (typeof v === "string" && v !== "" && v !== (r as any)[f]) (patched ??= { ...r })[f] = v;
    }
    if (!patched) return r;
    changed = true;
    return patched as T;
  });
  return changed ? out : rows;
}

/**
 * Boot-time, once: fold the old per-mode files (data/modes/<mode>/classification-overrides.json)
 * into the shared one. Runs only while the shared file does not exist yet.
 *
 * Field-level union; where both modes overrode the same field of the same name differently,
 * the more recently written file wins (that is the copy the user touched last). The per-mode
 * files are renamed to *.pre-shared (kept as a backup, never read again — a leftover live file
 * could otherwise be "migrated" a second time after a manual delete of the shared one).
 */
export function migrateClassOverridesToShared(): { migrated: boolean; names: number; conflicts: string[]; sources: string[] } {
  const shared = classOverridesFile();
  const none = { migrated: false, names: 0, conflicts: [] as string[], sources: [] as string[] };
  if (fs.existsSync(shared)) return none;
  const found: { mode: string; file: string; mtimeMs: number; map: ClassOverrideMap }[] = [];
  for (const m of DATA_MODES) {
    const file = path.join(modeDataDir(m), FILE_NAME);
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      found.push({ mode: m, file, mtimeMs: fs.statSync(file).mtimeMs, map: isMap(parsed) ? parsed : {} });
    } catch (e) {
      // Unreadable: leave it in place, untouched, for a human to look at.
      console.warn(`[class-overrides] could not read ${file}; not migrated:`, (e as Error).message);
    }
  }
  if (found.length === 0) return none;
  // Oldest first, so the newest file's values land last and win.
  found.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const merged: ClassOverrideMap = {};
  const owner: Record<string, string> = {}; // "KEY.field" → mode that set it
  const conflicts: string[] = [];
  for (const src of found) {
    for (const [rawKey, rec] of Object.entries(src.map)) {
      const key = rawKey.toUpperCase();
      const clean = sanitizeOverride(rec);
      for (const [f, v] of Object.entries(clean)) {
        const slot = `${key}.${f}`;
        const prev = merged[key]?.[f];
        if (prev !== undefined && prev !== v) conflicts.push(`${slot}: ${owner[slot]} "${prev}" → ${src.mode} "${v}" (newer wins)`);
        (merged[key] ??= {})[f] = v;
        owner[slot] = src.mode;
      }
    }
  }
  saveClassOverrides(merged);
  for (const src of found) {
    try { fs.renameSync(src.file, src.file + ".pre-shared"); } catch { /* best effort — the shared file now exists, so it is never re-read */ }
  }
  const names = Object.keys(merged).length;
  console.log(
    `[class-overrides] merged per-mode overrides into ${shared}: ${names} names from ${found.map((s) => `${s.mode} (${Object.keys(s.map).length})`).join(" + ")}` +
      (conflicts.length ? `; ${conflicts.length} conflict(s): ${conflicts.join("; ")}` : ""),
  );
  return { migrated: true, names, conflicts, sources: found.map((s) => s.mode) };
}
