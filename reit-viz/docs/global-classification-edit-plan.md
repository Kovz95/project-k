# Editable classifications on Global, synced with Workbook (plan)

_Drafted 2026-11-16. Status: **COMPLETE.** P0–P3 built 2026-11-16 (4eca8183) with the §4 defaults (D1–D4 as written); **P4 prod-verified 2026-11-20** (scratchpad `verify-gce-prod.mjs`): Global-only NVDA saved under its row id, workbook PLD edited on Global saved under PLD, both persist across reload (amber ●, WB tag), PLD shows on the Workbook tab; every probe key reverted per ticker and the server file matched its snapshot (0 keys)._

## 0. Ask (user's words)

> "in the workbook tab on the workbook page under the universe tab, you can modify the classifications and you can
> also click on global but you can't modify these. can you make it so you can modify the classifications for both
> workbook and global and if you make changes in one, it syncs with the other? if there's a name in workbook that i
> change, it will also change on the global page and baskets obviously should pick up any changes"

## 1. What exists today

| Piece | Where | Behaviour |
|---|---|---|
| Workbook editor | `pages/Universe.tsx` `startEdit` / `commitEdit` | Click a class cell → type → saved as an override. Clearing it, or typing the workbook value, deletes the override. Edited cells are amber with a ● |
| Override store | `lib/reclassificationOverrides.ts` → `/api/classification-overrides[/:ticker]` → `data/classification-overrides.json` (shared by both data modes since 2026-12-01; was `modeDataDir()/…`) | Per-ticker upserts in a serialized queue. localStorage is only a cache. `.bak` written before replace/reset |
| Workbook choke point | `lib/universeContext.tsx` | `allTickers` = workbook rows + overrides; `rawTickers` = the baseline. All `useUniverse()` consumers see the edits |
| Auto baskets | `lib/autoBaskets.ts` | Virtual baskets built from workbook rows + overrides. Rebuilt on the overrides-changed event, so **workbook edits already flow into auto baskets** |
| Global universe | `lib/globalUniverse.ts` `loadGlobalRecords` / `useGlobalUniverse` | A static file per mode (`/data/global-universe[.factset].json`, ~9,400 rows). **No override layer.** About 20 consumers: the explorer, `useGroupScope`, `useOptimizerClassFilter`, `ClassificationFiltersWithSource`, `basketMembers`, screeners, `walls.ts`, `scopeResolve` |
| Global explorer | `pages/GlobalUniverseExplorer.tsx` | Read-only class cells. Shows the raw file values, including for workbook names you've reclassified |
| Workbook + Global pools | `lib/groupScope.ts` `mergeScopePool` | The workbook row wins on overlap. Scoped pages therefore already use your workbook edits for workbook names, **but the Global explorer and every reader of raw global data do not** |
| Nightly alerts | `server/alerts/adapters.ts` `resolveClassRows` | Read `getTickers()` (raw) and the raw global file. **Neither sees any override.** This gap already exists for workbook edits |

**Identity gotcha:** `GlobalRecord.ticker` is a row ID, not a symbol (6,366 of 9,414 differ, e.g. `054052`, `*RY`).
- Workbook names match a global row by `ticker`, falling back to `fdsTicker`, the same way `mergeScopePool` and `useGlobalGeoMap` do.
- Local data check (2026-11-16, FactSet file vs `data/tickers.json`): 179 of 184 workbook names match a global row, and **none has a different baseline classification**. 5 names are not in the global file (BHR, VMRK, NXDT, PKST, VRE).
- Re-check this on prod in P0.

## 2. Design

### 2.1 One override store, one key per company

Both tabs keep using the **existing** override file and per-ticker routes; no second store. Each company gets one key:

- **A workbook name** (including when you edit it from the Global tab): its **workbook ticker**, as today.
- **A global-only name:** its global **row ID** (`GlobalRecord.ticker`, upper-cased). This ID is stable within a dataset build; it is never the price symbol.

A new pure function `overrideKeyFor(globalRow, workbookIndex)` does the matching (ticker, then `fdsTicker`). Everything uses it, so an edit made on either tab lands under the same key, and the sync comes for free: there is only one record.

**The baseline** (what "clear to revert" goes back to):
- workbook names: the workbook value (`rawTickers`), as today;
- global-only names: the raw global file value.

### 2.2 An effective Global layer at the choke point

Mirror what `UniverseProvider` does for the workbook:

- `loadGlobalRecords()` stays **raw**. The geo, ADV and symbol lookups need that.
- `useGlobalUniverse()` applies the overrides reactively (`useReclassificationOverrides`), so every consumer gets the edits with no per-page work: explorer, group scope, optimizer and class filters, basket members, pickers, screeners. It also exposes `rawRecords` as the baseline.
- A new `loadEffectiveGlobalRecords()` serves non-hook callers (`walls.ts`, `scopeResolve`).
- Workbook names in the Global view show the **workbook's effective value**, the same rule `mergeScopePool` already uses. The two tabs therefore can never disagree about one company, even where the source files differ (D2).
- **Cost:** copy only the rows that have overrides (a handful out of 9.4k) and keep the original objects for the rest, so memo identity holds and nothing re-renders the whole table.

### 2.3 Editing on the Global tab

- **Share the cell editor.** Move the Universe tab's cell editor (input + datalist, Enter / Escape / blur, amber ● marker, "clear to revert" tooltip) into a shared `components/ClassCellEditor.tsx`. Both pages use it, so they behave identically.
- **What a Global commit does:** `commitClassificationOverride(overrideKeyFor(row), field, value, base)`, where `base` comes from §2.1.
- **Datalist suggestions** come from the effective global pool at that level (~9.4k names' values). Typos are visible, and a new value is still allowed, as on Workbook.
- **Cell markers:**
  - amber ● = edited;
  - a small "WB" tag on workbook names, with the tooltip "Also changes this name on the Workbook tab".
- Filters, column filters, sort, CSV export and **Save group as basket** all read the effective values.
- **Excluded (trashed) global rows** keep their overrides; restoring the row brings them back.

### 2.4 Sync between tabs, browsers and pages

- **Same browser:** the existing `OVERRIDES_CHANGE_EVENT` / `storage` events. Both providers subscribe, so an edit on Global shows on Workbook at once, and vice versa.
- **Other browsers and devices:** the existing hydrate-merge on load (server wins except for this session's edits).
- **Data modes:** overrides stay **per mode**. A FactSet sub-industry edit does not appear in Bloomberg/BICS mode, because the level names differ (D3).

### 2.5 Baskets and everything downstream

| Consumer | Change |
|---|---|
| Auto baskets (`lib/autoBaskets.ts`) | Already re-derive from workbook rows + overrides. A workbook name edited **from the Global tab** writes the workbook key, so it moves baskets too. Check it uses `overrideKeyFor` semantics |
| Group scope on ~21 pages, optimizer class filters, `ClassificationFiltersWithSource` | Automatic through `useGlobalUniverse` |
| Walls + saved scopes (`walls.ts`, `scopeResolve`) | Switch to `loadEffectiveGlobalRecords()` |
| Basket editor / BasketManager group pickers | Automatic (they read `useGlobalUniverse`) |
| **Saved (named) baskets** | They are fixed ticker lists, so membership does **not** change when a name is reclassified (D1). A basket saved with a live group definition (template universe pin "live" mode) re-resolves |
| Nightly alerts (`server/alerts/adapters.ts`) | Apply the override file to **both** `getTickers()` and `globalUniverseMetas()` before filtering. This also fixes the existing workbook gap |
| Ticker renames (`server/tickerRenames.ts`) | Already move workbook override keys. Leave global row IDs alone (they aren't symbols) |

### 2.6 Housekeeping

- **Orphans.** A global dataset rebuild can retire row IDs. The Global tab shows "N edits on names no longer in the file" with a one-click clean-up (per-ticker deletes, never a bulk replace).
- **Import / Export / Reset** on the Universe tab cover global keys too, and the label says so ("all reclassifications, Workbook + Global"). Reset keeps writing `.bak` first.

## 3. Phases

| Phase | Scope | Done when |
|---|---|---|
| **P0** | Pure helpers: `overrideKeyFor`, `applyClassOverrides(rows, overrides, keyOf)`. Effective layer in `useGlobalUniverse` + `loadEffectiveGlobalRecords`. Workbook-wins display rule. Prod baseline-divergence check (§1) | `scripts/test-class-overrides-global.ts` green: ticker/fdsTicker match, global-only row-ID key, revert to the right baseline, workbook wins, untouched rows keep identity |
| **P1** | Shared `ClassCellEditor`. Editable Global cells, datalists, markers, "WB" tag. Universe tab moved onto the shared editor (no behaviour change) | Probe: edit a global-only name, then reload → persists. Clear → reverts. Universe tab unchanged |
| **P2** | Sync paths: Global edit on a workbook name shows on Workbook, and the reverse. Cross-tab events; the second browser hydrates | Probe both directions in one session and across two browser contexts |
| **P3** | Downstream: walls/scopeResolve, nightly alerts adapter (workbook + global), auto-basket check, orphan notice, Import/Export/Reset labels | Probe: reclassify a name → its auto basket membership, a Global group scope on one page, and an alert dry run all follow |
| **P4** | Prod deploy + verify (per house rule) | Every probe override reverted through the per-ticker delete route; `.bak` untouched |

**Verify caution:** UI edits write the **shared server file**. Probes must revert every test override (per-ticker delete), and should use a global-only name plus one known workbook name (UDR), never a bulk route.

## 4. Decisions (defaults chosen; say if you want otherwise)

- **D1 Saved baskets:** named baskets keep their fixed ticker lists, and auto baskets + live group scopes follow edits. _Alternative:_ prompt "3 saved baskets were built from Self-Storage, add EXR?" when a reclassification moves a name into or out of a group a basket came from.
- **D2 Workbook wins:** for names in both, the Global tab always shows the workbook's (effective) classification, even unedited. Locally they never differ today.
- **D3 Per data mode:** edits stay inside the mode they were made in (FactSet 6 levels vs BICS 4).
- **D4 Scope of Global edits:** all ~9.4k names are editable, not only workbook names.

## 5. Build notes (2026-11-16)

**Files:**
- `client/src/lib/classOverrideApply.ts` (pure): `workbookKeyIndex`, `overrideKeyFor`, `overrideFor` (case-insensitive), `applyClassOverrides`, `effectiveGlobalRows` (workbook wins; untouched rows keep identity), `overrideBaseFor`, `orphanOverrideKeys`.
- `client/src/lib/globalUniverse.ts`: `useGlobalUniverse` applies overrides reactively and exposes `rawRecords` + `rawWorkbook`. New `loadEffectiveGlobalRecords()`. `loadGlobalRecords` stays raw (geo / ADV / symbols).
- `client/src/components/ClassOverrideCell.tsx`: the shared cell editor. `pages/Universe.tsx` uses it (no behaviour change); `pages/GlobalUniverseExplorer.tsx` now has editable class cells, level datalists, a WB tag, a reclass bar (count of Global-only edits, orphan clean-up).
- `client/src/lib/walls.ts`: group walls apply overrides to the workbook metas AND the global rows. It used to read raw `getTickers()`, so it ignored workbook edits too.
- `server/alerts/adapters.ts`: `classifiedMetas()` + an effective `globalUniverseMetas()` (the override file is fetched once per worker run). Covers class universes, wall alerts and the attribution screener's group field.
- `scripts/test-class-overrides-global.ts`: 23 checks (keys, sync both ways, baselines, scope pools, orphans, perf 3 ms / 9.4k rows).

**Verified locally** (Vite on the local 5001 API, headless Chrome, scratchpad `verify-gce.mjs`), 18 checks:
- A Workbook edit shows on Global (amber + WB tag).
- A Global edit on a workbook name saves under the workbook ticker, appears on Workbook and creates "Auto Sub: …" with that name.
- A Global-only edit (NVDA) saves under the row id, reaches `loadEffectiveGlobalRecords`, and survives a reload.
- Clearing the text reverts both: to the file value (global-only) and to the workbook value (ADC: Bloomberg file "Retail REIT" vs workbook "NNN Equity REITs", workbook wins).
- The server file is empty again afterwards, and there were no page errors.

**Not covered:** Global › paste-tickers alone still unions onto every name (existing behaviour). Alert universes cannot reference auto baskets (existing; unrelated).
