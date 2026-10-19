// Ticker renames: carry a symbol change (EQR → VMRK) through everything the
// user has saved — presets, walls, baskets, workspaces, templates, custom
// charts, annotations — in one step, with a backup and undo.
//
// Matching is by whole token only: a string equal to the old ticker, either
// side of a pair key "A/B", or an object key of that shape. Company names,
// notes and free text are never touched. Two kinds of saved data are listed
// but never rewritten:
//   - history (pref keys containing "snapshot"): records of what was true then;
//   - exclusions: a ticker is usually excluded BECAUSE it went dead — renaming
//     the entry would hide its successor.
// Classification overrides are reported only (the successor's own Bloomberg
// classification may be the right one).
//
// Every apply writes DATA_DIR/ticker-renames/backup-<id>.json with the exact
// original value of everything it changed; undo restores those values.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { storage, sqlite } from "./storage";

export interface RenameRecord {
  id: string;
  from: string;
  to: string;
  appliedAt: string;
  changed: number;
  places: string[];
  undoneAt?: string;
}

interface Hit { store: string; label: string; paths: string[]; kind: "live" | "history" | "report" }

type Backup = {
  id: string;
  prefs: { key: string; value: string }[];
  files: { file: string; value: string }[];
  rows: { table: string; id: number; column: string; value: string }[];
};

const TICKER_RE = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/;
const norm = (t: unknown) => String(t ?? "").trim().toUpperCase();

/** Rewrite one token: the ticker itself or either side of an "A/B" pair key. */
function renameToken(s: string, from: string, to: string): string {
  if (s === from) return to;
  const i = s.indexOf("/");
  if (i > 0 && i < s.length - 1 && s.indexOf("/", i + 1) === -1) {
    const a = s.slice(0, i), b = s.slice(i + 1);
    if (a === from || b === from) return `${a === from ? to : a}/${b === from ? to : b}`;
  }
  return s;
}

const tokenMatches = (s: string, from: string) => renameToken(s, from, "\u0000") !== s;

/** A rename that collapses a pair onto one ticker (EQR/AVB with both → VMRK)
 *  leaves a meaningless self-pair: it is dropped from lists and as a key. */
const isSelfPair = (s: string) => { const i = s.indexOf("/"); return i > 0 && s.slice(0, i) === s.slice(i + 1); };

/** Walk a JSON value; collect paths that reference `from`, and (when `to` is
 *  given) return the rewritten value. Arrays of tickers that end up holding
 *  the new ticker twice (AVB and EQR both → VMRK) are de-duplicated. Any
 *  "…snapshot…" section (e.g. Weekly Ranks lists[i].snapshots) is history:
 *  its references go to `hist` and are never rewritten. */
function walk(v: any, from: string, to: string | null, path: string, hits: string[], hist: string[] = hits): any {
  if (typeof v === "string") {
    if (!tokenMatches(v, from)) return v;
    hits.push(path || "(value)");
    return to ? renameToken(v, from, to) : v;
  }
  if (Array.isArray(v)) {
    let out = v.map((x, i) => walk(x, from, to, `${path}[${i}]`, hits, hist));
    if (to) out = out.filter((x, i) => !(x !== v[i] && typeof x === "string" && isSelfPair(x)));
    if (to && out.some((x, i) => x !== v[i]) && out.every((x) => typeof x === "string")) {
      const seen = new Set<string>();
      return out.filter((x) => (x === to ? !seen.has(x) && !!seen.add(x) : true));
    }
    return out;
  }
  if (v && typeof v === "object") {
    const out: any = {};
    for (const [k, x] of Object.entries(v)) {
      let key = k;
      if (/snapshot/i.test(k)) { walk(x, from, null, `${path}.${k}`, hist, hist); out[k] = x; continue; }
      if (tokenMatches(k, from)) { hits.push(`${path}.${k} (key)`); if (to) key = renameToken(k, from, to); }
      const nx = walk(x, from, to, `${path}.${k}`, hits, hist);
      if (key !== k && isSelfPair(key)) continue;
      // A renamed key colliding with an existing one keeps the existing entry.
      if (key !== k && key in v) out[k] = nx; else out[key] = nx;
    }
    return out;
  }
  return v;
}

function parse(s: string): any { try { return JSON.parse(s); } catch { return undefined; } }

// The rename log and baskets are shared by both data modes; exclusions and
// classification overrides belong to the active mode (server/dataMode.ts).
export function registerTickerRenameRoutes(app: Express, opts: { sharedDir: string; modeDir: () => string; currentTickers: () => string[] }) {
  const dir = path.join(opts.sharedDir, "ticker-renames");
  const logFile = path.join(dir, "renames.json");
  const basketsFile = path.join(opts.sharedDir, "baskets.json");
  const excludedFile = () => path.join(opts.modeDir(), "excluded-tickers.json");
  const overridesFile = () => path.join(opts.modeDir(), "classification-overrides.json");
  const readLog = (): RenameRecord[] => { try { const j = JSON.parse(fs.readFileSync(logFile, "utf8")); return Array.isArray(j) ? j : []; } catch { return []; } };
  const writeLog = (l: RenameRecord[]) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(logFile, JSON.stringify(l, null, 2)); };
  const readFileJson = (f: string) => { try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : undefined; } catch { return undefined; } };

  // SQLite tables holding JSON blobs: [table, json column, label column].
  const TABLES: [string, string, string][] = [
    ["workspaces", "state", "name"],
    ["custom_charts", "state", "name"],
    ["screener_presets", "conditions", "label"],
    ["chart_view_templates", "metrics", "label"],
    ["ranking_templates", "metrics", "label"],
    ["ma_optimizer_presets", "config", "label"],
    ["screen_alerts", "spec", "name"],
    ["screen_alerts", "config", "name"],
  ];
  const tableExists = (t: string) => !!sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);

  /** Find (and with `to`, rewrite) every reference. Returns hits + a backup of originals. */
  function run(fromRaw: string, toRaw: string | null): { hits: Hit[]; backup: Backup; changed: number } {
    const from = norm(fromRaw), to = toRaw ? norm(toRaw) : null;
    const hits: Hit[] = [];
    const backup: Backup = { id: "", prefs: [], files: [], rows: [] };
    let changed = 0;

    for (const { key } of storage.listPrefs()) {
      const raw = storage.getPref(key);
      if (raw == null) continue;
      const val = parse(raw);
      if (val === undefined) continue;
      const paths: string[] = [], hist: string[] = [];
      if (/snapshot/i.test(key)) {
        walk(val, from, null, "", hist, hist);
        if (hist.length) hits.push({ store: `prefs:${key}`, label: key, paths: hist, kind: "history" });
        continue;
      }
      const next = walk(val, from, to, "", paths, hist);
      if (hist.length) hits.push({ store: `prefs:${key}#snapshots`, label: `${key} (snapshots)`, paths: hist, kind: "history" });
      if (!paths.length) continue;
      hits.push({ store: `prefs:${key}`, label: key, paths, kind: "live" });
      if (to) { backup.prefs.push({ key, value: raw }); storage.setPref(key, JSON.stringify(next)); changed += paths.length; }
    }

    const baskets = readFileJson(basketsFile);
    if (Array.isArray(baskets)) {
      const paths: string[] = [];
      const next = walk(baskets, from, to, "", paths);
      if (paths.length) {
        const names = baskets.filter((b: any) => { const p: string[] = []; walk(b, from, null, "", p); return p.length > 0; }).map((b: any) => b?.name).filter(Boolean);
        hits.push({ store: "baskets", label: `baskets${names.length ? ` (${names.join(", ")})` : ""}`, paths, kind: "live" });
        if (to) { backup.files.push({ file: basketsFile, value: fs.readFileSync(basketsFile, "utf8") }); fs.writeFileSync(basketsFile, JSON.stringify(next, null, 2)); changed += paths.length; }
      }
    }

    for (const [file, label] of [[excludedFile(), "exclusions"], [overridesFile(), "classification overrides"]] as const) {
      const j = readFileJson(file);
      if (j === undefined) continue;
      const paths: string[] = [];
      walk(j, from, null, "", paths);
      if (paths.length) hits.push({ store: label, label, paths, kind: "report" });
    }

    for (const [table, col, labelCol] of TABLES) {
      if (!tableExists(table)) continue;
      const rows = sqlite.prepare(`SELECT id, ${labelCol} AS label, ${col} AS v FROM ${table}`).all() as { id: number; label: string; v: string }[];
      for (const r of rows) {
        const val = parse(r.v);
        if (val === undefined) continue;
        const paths: string[] = [];
        const next = walk(val, from, to, "", paths);
        if (!paths.length) continue;
        hits.push({ store: `${table}#${r.id}`, label: `${table.replace(/_/g, " ")} "${r.label}"`, paths, kind: "live" });
        if (to) {
          backup.rows.push({ table, id: r.id, column: col, value: r.v });
          sqlite.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ?`).run(JSON.stringify(next), r.id);
          changed += paths.length;
        }
      }
    }

    if (tableExists("annotations")) {
      const rows = sqlite.prepare("SELECT id, ticker FROM annotations WHERE upper(ticker) = ?").all(from) as { id: number; ticker: string }[];
      if (rows.length) {
        hits.push({ store: "annotations", label: `chart annotations (${rows.length})`, paths: rows.map((r) => `#${r.id}`), kind: "live" });
        if (to) for (const r of rows) {
          backup.rows.push({ table: "annotations", id: r.id, column: "ticker", value: r.ticker });
          sqlite.prepare("UPDATE annotations SET ticker = ? WHERE id = ?").run(to, r.id);
          changed += 1;
        }
      }
    }
    return { hits, backup, changed };
  }

  const validate = (from: string, to?: string): string | null => {
    if (!TICKER_RE.test(from)) return "invalid old ticker";
    if (to !== undefined) {
      if (!TICKER_RE.test(to)) return "invalid new ticker";
      if (to === from) return "old and new ticker are the same";
    }
    return null;
  };

  // Preview: where the old ticker is referenced (nothing is changed).
  app.get("/api/ticker-renames/preview", (req, res) => {
    const from = norm(req.query.from);
    const err = validate(from);
    if (err) return res.status(400).json({ error: err });
    const { hits } = run(from, null);
    const universe = new Set(opts.currentTickers().map(norm));
    res.json({ from, inUniverse: universe.has(from), hits });
  });

  app.post("/api/ticker-renames/apply", (req, res) => {
    const from = norm(req.body?.from), to = norm(req.body?.to);
    const err = validate(from, to);
    if (err) return res.status(400).json({ error: err });
    try {
      const id = `${Date.now().toString(36)}-${from}-${to}`.replace(/[^A-Za-z0-9-]/g, "_");
      const tx = sqlite.transaction(() => run(from, to));
      const { hits, backup, changed } = tx();
      backup.id = id;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `backup-${id}.json`), JSON.stringify(backup));
      const rec: RenameRecord = { id, from, to, appliedAt: new Date().toISOString(), changed, places: hits.filter((h) => h.kind === "live").map((h) => h.label) };
      writeLog([...readLog(), rec]);
      res.json({ record: rec, hits });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  app.post("/api/ticker-renames/:id/undo", (req, res) => {
    const id = String(req.params.id);
    const log = readLog();
    const rec = log.find((r) => r.id === id);
    if (!rec) return res.status(404).json({ error: "unknown rename" });
    if (rec.undoneAt) return res.status(409).json({ error: "already undone" });
    const later = log.filter((r) => !r.undoneAt && r.appliedAt > rec.appliedAt);
    if (later.length) return res.status(409).json({ error: `undo the later rename${later.length > 1 ? "s" : ""} first (${later.map((r) => `${r.from}→${r.to}`).join(", ")})` });
    const file = path.join(dir, `backup-${id}.json`);
    const b = readFileJson(file) as Backup | undefined;
    if (!b) return res.status(410).json({ error: "backup file missing" });
    try {
      sqlite.transaction(() => {
        for (const p of b.prefs) storage.setPref(p.key, p.value);
        for (const r of b.rows) sqlite.prepare(`UPDATE ${r.table} SET ${r.column} = ? WHERE id = ?`).run(r.value, r.id);
      })();
      for (const f of b.files) fs.writeFileSync(f.file, f.value);
      rec.undoneAt = new Date().toISOString();
      writeLog(log);
      res.json({ record: rec });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  app.get("/api/ticker-renames", (_req, res) => res.json({ renames: readLog() }));

  // Saved references to tickers that are not in the current workbook — the
  // "something you saved points at a dead symbol" warning. Only tokens that
  // look like tickers and appear in a LIVE store count; off-universe Yahoo
  // symbols the user plots on purpose show up too, so the client lets the
  // user dismiss them.
  app.get("/api/ticker-renames/dangling", (_req, res) => {
    const universe = new Set(opts.currentTickers().map(norm));
    if (!universe.size) return res.json({ dangling: [] });
    const counts = new Map<string, Set<string>>();
    const note = (tok: string, where: string) => {
      const sides = tok.includes("/") ? tok.split("/") : [tok];
      for (const s of sides) {
        if (!TICKER_RE.test(s) || universe.has(s) || /^\d+(\.\d+)?$/.test(s)) continue;
        (counts.get(s) ?? counts.set(s, new Set()).get(s)!).add(where);
      }
    };
    // Ticker-bearing fields only — a blind walk would flag every enum/string.
    const TICKER_KEYS = /^(ticker|tickers|legs|symbol|symbols|tickerA|tickerB|a|b|pairs|order|members|names)$/i;
    const scan = (v: any, where: string, inTickerField = false) => {
      if (typeof v === "string") { if (inTickerField) note(v.toUpperCase(), where); return; }
      if (Array.isArray(v)) return v.forEach((x) => scan(x, where, inTickerField));
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (!/snapshot/i.test(k)) scan(x, where, TICKER_KEYS.test(k)); }
    };
    for (const { key } of storage.listPrefs()) {
      if (/snapshot/i.test(key)) continue;
      const raw = storage.getPref(key);
      if (raw) scan(parse(raw), `prefs:${key}`);
    }
    const baskets = readFileJson(basketsFile);
    if (Array.isArray(baskets)) for (const b of baskets) scan(b, `basket "${b?.name ?? b?.id}"`);
    const excluded = readFileJson(excludedFile());
    const excludedSet = new Set<string>(Object.values(excluded ?? {}).flat().map(norm));
    const dangling = [...counts.entries()]
      .map(([ticker, where]) => ({ ticker, excluded: excludedSet.has(ticker), places: [...where] }))
      .sort((a, b) => b.places.length - a.places.length || a.ticker.localeCompare(b.ticker));
    res.json({ dangling });
  });
}
