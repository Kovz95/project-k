// Data mode at boot (docs/data-source-modes-plan.md, Phase 3). Imported first
// in main.tsx, before anything reads browser storage.
//
// The server serves one vendor's dataset at a time (Bloomberg or FactSet). Any
// browser-side copy of data-derived state — optimizer/screener results, seeded
// chart levels, classification filters, IndexedDB price caches — must not leak
// from one mode into the other. The mode is mirrored in localStorage so it is
// known synchronously here; storage keys of data-derived state are then kept
// per mode. Bloomberg keeps the original key names (prod's existing state stays
// valid); FactSet uses `<key>@factset`. checkBootDataMode() reconciles the
// mirror with the server and reloads once if they disagree (e.g. the mode was
// switched in another browser).
import { setEmptyTaxonomySource } from "@/lib/classTaxonomy";

export type BootDataMode = "bloomberg" | "factset";

const MODE_KEY = "reit-viz:data-mode";

function readMirror(): BootDataMode {
  try { return localStorage.getItem(MODE_KEY) === "factset" ? "factset" : "bloomberg"; } catch { return "bloomberg"; }
}

export const BOOT_DATA_MODE: BootDataMode = readMirror();
// Classification controls before tickers load / in an empty mode.
setEmptyTaxonomySource(BOOT_DATA_MODE === "bloomberg");

/** `key` for Bloomberg, `key@factset` for FactSet. */
export function modeScopedKey(key: string, mode: BootDataMode = BOOT_DATA_MODE): string {
  return mode === "bloomberg" ? key : `${key}@${mode}`;
}

// localStorage / sessionStorage keys that hold data-derived state (Phase 0
// inventory). UI preferences (widths, toggles, dismissals) stay shared.
const SCOPED_KEYS: RegExp[] = [
  // optimizer / screener run results
  /:(results|gridResults|screenRows|screenMeta|scanRows|deepResult|shootout|evalResult|evalEntries)$/,
  /^range:(result|runMeta)$/, /^pca\.result$/, /^auto-trendline-bt:/, /^maslope:(ddRanKey|shootoutRanKey)$/,
  /^reit-viz:pair-rank:results-v1$/, /^pattern-screener:rows$/,
  // seeded chart levels / trendlines (prices computed from the data)
  /^reit-viz-(trendline|srlevel)-(seeds|persistent)-v1$/,
  // classification words differ (BICS vs FactSet)
  /class-filters/, /^reit-viz:scope-handoff$/, /^reit-viz:pca:color-level$/, /^reit-viz:vrr:groupBy$/,
  // (reit-viz:classification-overrides:v1 is NOT here: one override store for both modes
  // since 2026-12-01, mirroring the shared server file — lib/reclassificationOverrides.)
  /^reit-viz-default-metrics-config$/,
  // ranking snapshots built from the data (server prefs mirrors)
  /^reit-viz:(weekly-ranks|pair-rank):snapshots$/, /^reit-viz:pair-rank:overrides$/,
  // per-tab page state (sessionStorage; each mode keeps its own copy, so a
  // switch starts that mode's pages from their last state there) and the
  // loaded workspace; workspaces are tagged with their mode (Phase 5)
  /^reit-viz:(workspace|page):/, /^reit-viz:active-workspace-id$/,
  // ticker / pair lists a page remembers (names exist in one mode's universe)
  /^reit-viz:pair-rank:(legs-v1|group-scope-v1)$/, /^reit-viz:pair-combo-legs:/, /^maslope:ddTicker$/,
  /^sigma-(custom-tickers|custom-pairs|selected-ticker)-v1$/, /^attr-compare-symbols-v1$/,
  /^reit-viz:(dist|rerate|sentiment)-pairs$/, /^reit-viz:mtf-bookmarks$/,
  /^reit-viz:weekly-ranks:lists$/, /^reit-viz:disloc-last-config$/,
  // Weekly Ranks › Vs models: the models' readings come from this mode's data
  /^reit-viz:weekly-ranks:model-runs(-nightly)?$/,
  /^reit-viz:vrr:metricKeys$/, /^pca\.metrics$/,
  // per-ticker bull / bear target multiples (names exist in one mode's universe)
  /^reit-viz:bullbear:targets$/,
];

export const isModeScopedKey = (key: string): boolean => SCOPED_KEYS.some((re) => re.test(key));

/** Server prefs keys (/api/prefs) for data-derived stores, per mode. */
export const modeScopedPrefKey = (key: string): string => (isModeScopedKey(key) ? modeScopedKey(key) : key);

// Unpatched setter, for writing another mode's copy (setLocalInMode).
const rawSetItem = typeof Storage !== "undefined" ? Storage.prototype.setItem : null;

// One choke point instead of ~50 call sites: remap the scoped keys on both
// storages. Identity in Bloomberg mode, so nothing changes there.
if (BOOT_DATA_MODE !== "bloomberg" && typeof Storage !== "undefined") {
  const proto = Storage.prototype;
  const { getItem, setItem, removeItem } = proto;
  // (a name already carrying the suffix is left alone — never "@factset@factset")
  const map = (k: string) => (typeof k === "string" && !k.endsWith(`@${BOOT_DATA_MODE}`) && isModeScopedKey(k) ? modeScopedKey(k) : k);
  proto.getItem = function (k: string) { return getItem.call(this, map(k)); };
  proto.setItem = function (k: string, v: string) { return setItem.call(this, map(k), v); };
  proto.removeItem = function (k: string) { return removeItem.call(this, map(k)); };
}

/** Write a localStorage value as `mode` will read it after the switch reload
 *  (e.g. the active workspace id when switching modes to open a workspace). */
export function setLocalInMode(key: string, mode: BootDataMode, value: string): void {
  try { rawSetItem?.call(localStorage, isModeScopedKey(key) ? modeScopedKey(key, mode) : key, value); } catch { /* quota / private */ }
}

/** Called when the mode changes (switch, or an upload into the other mode). */
export function rememberDataMode(mode: BootDataMode): void {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* private window */ }
}

const RECONCILE_KEY = "reit-viz:data-mode-reload-at";

/** The server is the source of truth. If this page booted under the other
 *  mode's storage names, fix the mirror and reload once (30 s loop guard). */
export function checkBootDataMode(apiBase: string): void {
  fetch(`${apiBase}/api/data-mode`)
    .then((r) => (r.ok && (r.headers.get("content-type") || "").includes("application/json") ? r.json() : null))
    .then((j) => {
      const active = j?.active;
      if ((active !== "bloomberg" && active !== "factset") || active === BOOT_DATA_MODE) return;
      rememberDataMode(active);
      try {
        const last = Number(sessionStorage.getItem(RECONCILE_KEY) ?? 0);
        if (Date.now() - last < 30_000) return;
        sessionStorage.setItem(RECONCILE_KEY, String(Date.now()));
      } catch { return; }
      window.location.reload();
    })
    .catch(() => { /* offline / old server: keep the mirror */ });
}
