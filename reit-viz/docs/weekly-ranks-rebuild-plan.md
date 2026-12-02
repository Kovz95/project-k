# Weekly Ranks rebuild: rank baskets directly, rank history chart, group standings

Status: PLAN (2026-12-02). Builds on `conviction-ranking-plan.md` and
`weekly-ranks-history-plan.md`; nothing here changes the conviction engine
(`lib/convictionGraph.ts`) or the call/scorecard maths (`lib/rankHistory.ts`,
`lib/rankScorecard.ts`).

## The ask

1. Weekly Ranks keeps its own "lists" next to baskets and the Long/Short Book, which
   feels redundant. Make it rank **baskets directly**.
2. A way to **graph each stock's rank over time**.
3. A way to see whether a **classification group** (a sector, subindustry, tag…) is
   ranked above or below the others.

## Today (what makes it feel odd)

- A Weekly Ranks list = `{ name, basketId, extras, removed, order, pins, ties, notes, log, snapshots }`
  in the server pref `reit-viz:weekly-ranks:lists`. The ranked names are
  *basket members + names added here − names removed here*, so a list is a second,
  private copy of a basket's membership.
- Lists are **per data mode** (`…:lists` vs `…:lists@factset`), while baskets and the
  Book are **shared** across modes. That mismatch is why "Copy lists from Bloomberg"
  exists, and why the FactSet copy of "My Book" points at an auto basket that does not
  exist in FactSet.
- The universe filter narrows the ranked names, and the reconcile step **drops** a name
  that leaves them, logging its calls as removed. A filter can therefore delete ranks.
- History exists only as manual snapshots: there is nothing to chart unless you
  remember to click Save each week.
- Group-by in the Rank view shows best / average rank per group, for the six
  classification levels only. There is no way to tell whether a group's position is
  meaningful, and no view of it over time.

## 1. Rankings belong to baskets

**One idea: you pick what to rank, and its members are the ranked names.**
A ranking is the order, calls, ties, notes, log and snapshots *attached to a basket*.
Weekly Ranks no longer stores a name list of its own.

### 1.1 What you can rank

One picker at the top, "Ranking:", replaces the list selector, its pencil menu, the
separate basket scope dropdown and "Copy lists from…":

| Source | Names come from | Add / remove a name on Weekly Ranks |
|---|---|---|
| **Long/Short Book**: All, Longs, Shorts | `lib/bookStore` | Adds to the Book. When ranking All, you choose Long or Short. Remove asks "Remove X from the Book?" |
| **My baskets** (saved) | `useBaskets` | Edits the basket itself (`updateBasket`) |
| **Auto baskets** (Sector, Subindustry, Country, Exchange, your tags) | `getAutoBaskets` | Read-only, because the members follow the classifications. **Save as my basket** copies the members into a saved basket and moves the ranking with them. |
| **New basket…** | — | Creates an empty saved basket and opens it |

- Each picker row shows whether that basket already has a ranking, e.g.
  `ranked · 3 calls · saved 2026-11-28`.
- The add row uses the shared ticker picker, the same one as Book and Charts, so it
  covers workbook names, Global and any Yahoo symbol. It replaces the "Add ticker…"
  box and the separate Global button.
- **Seed from group** stays, and adds the group's members to the basket.
- A line under the picker spells out the consequence: "Adding or removing names
  changes the basket *Office REITs* everywhere it's used (Charts, Basket Performance,
  walls…)."

### 1.2 Filters hide rows, they never remove ranks

The universe filter, the column filters and data-mode coverage all only **hide** rows.
A ranked name leaves the order only when it leaves the basket. A name the current data
mode doesn't carry stays ranked and shows a small "not in FactSet" marker. This removes
the "filter deleted my calls" hazard and makes cross-mode sharing safe (§1.3).

### 1.3 Storage, shared across data modes

There is one new server pref, `reit-viz:weekly-ranks:rankings`, shared by both data
modes like baskets and the Book. New module `lib/rankingsStore.ts` follows the
`bookStore` pattern: boot from the localStorage copy, then let the server copy win.

```ts
{ v: 2,
  activeKey: "basket:<id>" | "book:all" | "book:long" | "book:short",   // auto baskets: "basket:auto:…"
  rankings: { [sourceKey]: {
      order, pins, ties, pinMeta, tieMeta, log, snapshots, compareId, note?,
      history: Array<{ date: string; order: string[] }>,   // §2.1, automatic
      detachedName?: string,                               // set if its basket was deleted
  } },
  migrated?: { bloomberg?: string; factset?: string } }    // ISO time each mode's lists were folded in
```

- Membership is never stored. `order` is reconciled against the source's current
  members using the existing reconcile logic, including its guard against an empty or
  not-yet-loaded basket.
- **A deleted basket** keeps its ranking, listed under "Rankings without a basket"
  with **Recreate basket** (rebuilds a saved basket from the ranked names) and
  **Delete ranking**.

### 1.4 Migration of today's lists (lossless, idempotent)

For each list in **both** modes' `…:lists` blobs:

- If it points at a saved basket and has no extras or removals, attach the ranking to
  that basket.
- Otherwise, create a saved basket named after the list, holding the list's current
  ranked names (its `order`), and attach the ranking to it.
- Order, calls, ties, notes, log and snapshots carry over unchanged.
- Duplicates across modes: the FactSet "My Book (from Bloomberg)" was copied on
  2026-12-01. If its order, calls and snapshots still match the Bloomberg list, it is
  folded into the same ranking. If you've changed it since, it migrates as its own
  basket "My Book (FactSet)".
- The old `lists` blobs are left untouched as a backup for at least one release. Each
  mode is folded in once, recorded in `migrated`.

On prod today this means the Bloomberg "My Book" becomes a saved basket "My Book"
(74 names) with its 3 calls and 1 snapshot, and the FactSet copy is folded in if it is
unchanged.

### 1.5 Other code that reads lists

| Where | Change |
|---|---|
| `pages/PairRank.tsx` (compare a scan against a Weekly Ranks list, `WR_LISTS_KEY`) | List the rankings from `rankingsStore` instead |
| `lib/pairRankHandoff.ts` (Send to Weekly Ranks) | Creates a saved basket "Pair Rank · <scan> · <date>" holding the legs, with the scanned order and calls attached (today it creates a list) |
| `lib/dataModeBoot.ts` | The new key is shared across modes, so it must **not** join the per-mode key patterns; the old per-mode keys stay listed for the backup |
| Presets (`wr-presets`) | Capture view settings (source, view, group level, filters, scorecard settings). They no longer capture order or calls, which now live with the basket. |
| Workspace tab state | `activeKey`, view, group level, filters |
| Hints (`lib/hints/weeklyRanks.ts`) | New picker, Over time and Groups entries; drop the list-menu entries |

## 2. Rank over time

### 2.1 Automatic history (so there is something to chart)

- Every time the ranking's order changes, the store upserts **today's point**
  `{ date: today, order }`. There is one point per day the order changed, and the
  day's last order wins.
- Points older than 26 weeks are thinned to the last one in each week. At a typical
  ~74 names this keeps the blob under ~40 KB a year.
- Pure helpers go in new `lib/rankTrends.ts`: `recordPoint`, `thinHistory`.
- **Chart points** = automatic points ∪ your saved snapshots ∪ today's live order.
- **History starts at the rebuild**, apart from snapshots you've already saved. The
  call log records calls, not orders, so earlier ranks cannot be reconstructed.

### 2.2 New view: "Over time"

A new tab, Rank · Duel · Changes · **Over time** · Groups · History · Scorecard.

- **Bump chart** (SVG, follows light/dark):
  - x axis = dates; y axis = rank with #1 at the top, or a **Percentile** toggle
    (100 = top). Percentile matters because a basket's size changes over time.
  - Every name is drawn as a faint line. The current top 10 are highlighted by
    default, or the names you pick as chips.
  - Hovering a line highlights it: "O · #4 on 2026-11-28 (was #9)".
  - Names are labelled at the right end. **Colour by** offers a classification level.
- **Table under the chart:**
  - one row per name: rank on each date (newest first), best / worst / average rank,
    and weeks in the top 10;
  - sortable, with sticky headers;
  - cells shaded by move.
- **Rank table extras:**
  - a **Trend** sparkline column (last 12 points) next to the existing Δ column.
- **Changes view:** when no snapshot is chosen, it compares with the ranking **a week
  ago**, taken from the automatic history, instead of only the latest snapshot.

## 3. Group standings

### 3.1 Wider group-by

The group-by list everywhere on the page (Rank view and the new Groups view) becomes
the app's full classification list: the six levels plus the BICS levels, Country,
Exchange, every tag column, and Book side (Long / Short). This reuses the tag-aware
group-by already on Ranking (`isTagKey` / `tagColumnIdOf`).

### 3.2 New view: "Groups"

For the chosen level, one row per group:

| Column | Meaning |
|---|---|
| Names | Members in the ranking |
| Avg rank / Median rank | — |
| Avg percentile | 100 = everything at the top, 50 = middle of the pack |
| Top ¼ / Bottom ¼ | Share of the group's names in the top and bottom quartile |
| Best / Worst | — |
| **Tilt z** | Is the group really ranked high or low, or is it just small? See below. |
| Δ vs compare | Change in avg percentile since the comparison point (a week ago or a snapshot) |

**Tilt z.** If the order were random, the average rank of k names out of N would
centre on (N+1)/2, with standard deviation √((N+1)(N−k)/(12k)).

- Tilt z = ((N+1)/2 − average rank) ÷ that standard deviation.
- **+2 or more** means the group sits clearly above the rest of the ranking.
- **−2 or less** means it sits clearly below.
- A one-name group shows no z.

The view also shows:

- **Standings strip:** a bar per group for avg percentile, sorted, with a line at 50
  and bars shaded by tilt z.
- **Head-to-head matrix:** each cell is the share of cross pairs in which the row
  group ranks above the column group (50% = even), plus a count of your **direct
  calls** between the two groups ("you called Industrial over Office 4 times").
  This answers "relative to the others" pair by pair.
- **Over time:** each group's avg percentile at every history point (§2.1), so you can
  see a group rising or falling.

Pure maths, all in `lib/rankTrends.ts`: `groupStats`, `tiltZ`, `headToHead`,
`rankSeries`, `groupSeries`.

## 4. Phases

| Phase | Scope |
|---|---|
| **P0 Store + migration** | `lib/rankingsStore.ts`, migration from both modes' lists (pure, golden-tested on a copy of today's blobs), backups kept |
| **P1 Rank baskets** | Source picker; membership adapter `useRankSource(key)` → `{ members, editable, add(t, side?), remove(t), label }` for saved basket / Book / auto; Save as basket; detached rankings; filters hide instead of drop; Pair Rank compare and hand-off; presets, workspace, hints; remove list UI and Copy-from-mode |
| **P2 Over time** | Automatic history + thinning, bump chart, rank table, Trend column, Changes "a week ago" default |
| **P3 Groups** | Wider group-by, Groups view (stats, tilt z, strip, head-to-head, over time) |
| **P4 Verify** | `scripts/test-rank-trends.ts` (history, thinning, tilt z against a brute-force permutation check, head-to-head); local probes for each phase; guarded prod probe that blocks every prefs and baskets write and compares store snapshots before/after |

P0 and P1 ship together, since the page must not run on half a model. P2 and P3 can
ship separately.

## 5. Risks

- **Editing a basket from here edits it everywhere.** That is the point, but it is
  said on the page (§1.1). Auto baskets stay read-only.
- **Removing from the Book is a real Book change.** It always asks first.
- **Pair Rank sends create saved baskets**, which then appear on the Baskets page.
  They are named "Pair Rank · …" so they are easy to spot and delete.
- **A large auto basket** (200+ names) is fine for the engine (C(N,2) ≈ 20k pairs),
  and the bump chart stays readable because only the highlighted lines are drawn
  strongly.
- **Migration** runs once per mode, never deletes the old blobs, and is tested on
  copies of today's prod blobs before shipping.

## 6. Decisions (recommended defaults; flag any you want different)

1. **No hidden per-ranking exclusions.** To drop a name from an auto basket's ranking,
   save it as your own basket first. This keeps one source of truth for membership.
2. **Rankings shared across Bloomberg and FactSet**, like baskets and the Book.
3. **History:** one point per day the order changes, thinned to weekly after 26 weeks.
4. **The migrated "My Book" keeps its name.** It is a saved basket, not the
   Long/Short Book, so rename it on the Baskets page if the two names get confusing.

## 7. As built (2026-12-02, P0–P4 together)

- **Files.** `lib/rankTrends.ts` (pure maths), `lib/rankingsModel.ts` (types, keys,
  `migrateLists`), `lib/rankingsStore.ts` (pref `reit-viz:weekly-ranks:rankings`,
  NOT mode-scoped; hydrate → migrate once per mode), `pages/weeklyRanks/RankSourcePicker.tsx`,
  `OverTimeView.tsx`, `GroupsView.tsx`, `rankCharts.tsx` (plain-SVG line chart + Trend
  sparkline). `serverPrefs.loadServerPrefInModeChecked` tells "unreachable" from "nothing
  saved" so a down server never marks a mode migrated. `useBaskets` gained
  `loadSavedBaskets / savedBasketsLoaded / savedBasketsSync / createSavedBasket`.
- **No `useRankSource` hook:** the source is a `useMemo` in the page (`kind`: book /
  saved / auto / detached / loading / none, `members` null until loaded). Add / remove
  write the basket (`updateBasket`) or the Book (`getBook` + `setBook`, so the Book's
  history log records it; removing asks first; adding a name from the other side asks
  to move it). Whole-Book adds use a Long / Short toggle.
- **A ranking is only created when you act** (reorder, call, add / remove, snapshot);
  looking at a basket never writes one (`touchedRef`).
- **Reconcile** runs on `[source.members, loadSeq]`: `loadSeq` bumps on every reload of
  the working state, so deleting a ranking refills the order from the same members.
- **Migration rules learned from the prod blobs:** a list on an auto basket becomes a
  saved basket (auto ids are per mode); stale extras / removals (an extra the basket
  already has, a removal the basket no longer has) don't count as hand edits. Prod dry
  run: "My Book" → new saved basket "My Book" (74 names); "QRT" → existing basket QRT;
  empty "List 2" skipped. Old blobs are never written again.
- **Compare default** = the newest recorded point on or before 7 days ago (automatic or
  snapshot), labelled "a week ago" when it is 7–13 days old, else "last recorded".
- **Group-by** = the six class levels + Country + Exchange (Global records) + every tag
  column (the system Book column groups Long / Short / Not in book). The Groups view
  uses the group-by level (No grouping → Subindustry).
- **Removed:** list select / manager, Copy from other mode, `BasketScopeSelect`, the
  legacy `reit-viz:weekly-ranks:snapshots` write. Presets now capture
  `{ source, view, groupBy, filters, scorecard }`; an old preset's order + calls apply
  to the names in the current ranking only.
- **Verified locally** (scratchpad `verify-wr-rebuild.mjs`, `verify-wr-handoff.mjs`, on
  prod copies): migration, picker, Book + basket edits, auto → Save as my basket,
  history point on reorder, Over time, Groups (incl. tag / country group-by), reload
  persistence, Pair Rank compare + import, no writes to the old keys. Fit scan clean at
  1920 / 1440 / 1024; text contrast clean in both themes; test-hints and
  test-rank-trends (57) pass.

## 8. Vs models (2026-12-02, built after the rebuild)

The ask: "how does this page compare each day to the automated ranking algorithms
elsewhere in the app". A new **Vs models** view; Rank Matrix stays as the user chose it
(no Weekly Ranks column there).

- **Engine, pure** — `lib/vsModels.ts`. A *model run* = every Rank Matrix model's
  percentile for the ranking's names at one date, stored compactly like an RMSnap
  (`rows[name] = [consensus, …one pct per col]`, −1 = none). **Consensus** = equal-weight
  mean of the *directional* models (Level proximity is shown but not counted), ≥3 needed.
  Agreement = Spearman between your order and a model's percentiles over the names both
  rank (≥5). `disagreements` = consensus rank − your rank over common names (+ = you rank
  it higher). `agreementOverTime` compares each run with your order as it stood that day
  (`pointOnOrBefore` over history + snapshots + today). `summarizeVs` scores your order and
  the model's order of the SAME names over the same window with `scoreRanking`, one run a
  week at most (`weeklyRuns`), and counts the dates your spread beat the model's.
- **Runner + store** — `lib/vsModelsRun.ts`. Runs the Rank Matrix column adapters
  (`lib/rankMatrixRun`, each model in its existing worker, page settings as Rank Matrix's
  default) on every name the ranking ever held since its first point. The live run is
  restricted to today's names. **Rebuilt month-ends**: since your first recorded point,
  from the point-in-time histories the runs return for free (strength, earnings, pca,
  level, signal) plus `histSeasonal` at those month-ends; Analogs and Macro regime have no
  history here, so rebuilt runs leave them out (the UI says so). Only complete months are
  rebuilt (a month-end that is the data's last bar has no history entry). Store pref
  `reit-viz:weekly-ranks:model-runs` — **mode-scoped** (added to `SCOPED_KEYS`): `{v:1,
  runs: {rankingKey: ModelRun[]}}`, same date+mode replaces, a live run beats a rebuilt
  one, keep the latest 60 per ranking. The run is a module-level job
  (`useSyncExternalStore`), so it keeps going and saves if you leave the view.
- **View** — `pages/weeklyRanks/VsModelsView.tsx` (`wr-vm-*`): Run / Cancel bar with
  per-model progress; **Today** (agreement card per model, "No reading from …" line, the
  biggest disagreements both ways, a sortable/filterable table of your rank vs each
  model's rank of your names); **Over time** (one agreement line per model, chips to hide;
  Level hidden by default); **Who was right** (window + bucket selects; per-model your vs
  model spread and IC, "you did better N of M", click for each date). Window/bucket ride
  the workspace and presets (`vsModels`).
- Verified locally (5210): `scripts/test-vs-models.ts` (pure maths, all pass) + scratchpad
  `verify-vm.mjs` 25/25 (run ≈ 10 s on 14 names, survives leaving the view, rebuilt
  Jan–Jun month-ends on the local data, shown agreement = recomputed from the saved run,
  a month-end compares against the snapshot then in force, chart chips, scoring at 1 month,
  1 year empty, sort, reload). Fit scan clean at 1920 / 1440 / 1024; contrast: no new
  failures; test-hints pass. Locally Macro regime fails (the baked 5001 image has no
  regimes route) and Seasonal gives no reading for a 14-name scope (it needs 3+ peers in
  a subindustry).

## 9. Vs models nightly (2026-12-02)

The models now run by themselves every trading night; Run stays for an on-demand reading.

- **Compute, shared** — `lib/vsModelsCompute.ts` `computeModelRuns(args, onStep, cancelled)`
  is the whole model run (moved out of `vsModelsRun`). The page's Run button and the nightly
  worker both call it, so a nightly reading is exactly what the button would give.
- **Server** — `server/vsModels/index.ts`: 23:15 UTC (`VS_MODELS_UTC`), after the 22:15
  price extension; skips NYSE holidays/weekends. Reads `reit-viz:weekly-ranks:rankings`,
  takes every ranking with 5+ names (most recently edited first, at most 10), one worker
  thread each (`server/vsModels/worker.ts`, 2 GB heap, 20-min timeout; dev via
  `workerDev.mjs`, build entry `dist/vsModelsWorker.mjs`). The worker installs the alerts'
  browser stand-ins and runs the client code against the server's own API. No Web Workers
  in Node: `colPca` gained an inline fallback (the sweep pool, Seasonal and Analogs already
  had one). Scheduled in production or with `VS_MODELS_NIGHTLY=1`.
  `GET /api/vs-models/state`, `POST /api/vs-models/run` (`{}` = all, `{key}` = one).
- **Settings** — the ones from your last manual run: Run now saves `settings` into your
  store (`model-runs`); the job lays them over each model's defaults section by section.
  Until you run once, defaults.
- **Two stores, one writer each** — the job writes only
  `reit-viz:weekly-ranks:model-runs-nightly` (mode-scoped; `SCOPED_KEYS` regex covers both),
  re-reading and merging after every ranking, plus a `status` (`at`, `date`, per-ranking
  line). The page reads it straight from the server (`loadServerPrefInMode`, never mirrored
  or written back) and re-reads it when the view opens. The view shows
  `mergeRuns(yours, nightly)`: one reading per date+mode, a live run beats a rebuilt one,
  otherwise the later computed wins. Each run carries `by: "you" | "nightly"`, shown in the
  "Latest reading" line, the over-time tooltip and the who-was-right detail.
  `wr-vm-nightly` = "Runs automatically every trading night after the close · last nightly
  run …".
- Verified locally against a copy of the 5001 data on a server running this code (5310)
  + a verify client proxying it (5211), scratchpad `verify-vm-nightly.mjs` 21/21: the job
  ran a 14-name ranking in 31 s with all 8 models; server = browser on every cell of the
  live run and every rebuilt month-end; the saved settings were used; the page showed the
  nightly reading without a click; your later run won the day and saved settings without
  touching the nightly store. The esbuild-bundled worker gave identical results (29 s).
