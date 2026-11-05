# Sigma analogs plan — "it's making a 3σ move today; what happened the last times it did this?"

Status: PLAN — nothing built yet (2026-11-05).

## 0. What exists already (and why it is not enough)

The question is already half-answered in the app, but nobody can find it:

- **Sigma › Live** (`/sigma-move`, `pages/eventlab/SigmaFamily.tsx`) computes each name's
  move today in σ units: log return of live last vs previous close, divided by the
  trailing σ of daily log returns over the tab's lookback (30d … 2Y; plain and EWMA).
  Live quotes come from `POST /api/quotes/live` (Yahoo chart endpoint, one call per
  symbol) and refresh on a timer.
- **The flask button** on a live row (`sigma-study-<ticker>`) opens the Event Study family
  pre-configured and auto-run: condition `sigma ≥ floor(|σ today|, 0.1)`, today's
  direction, the Sigma tab's window, rolling basis. The study returns forward return
  stats at +1 / +5 / +20 / +60 bars, the distribution, the average path and a baseline
  (`lib/eventStudy.ts` `runEventStudy`, `lib/eventSources.ts` sigma detector).

So "how has it treated in the past" = click the flask. The problems:

1. **Undiscoverable.** A 12px icon in a nameless column that only appears ~10 s after
   live quotes merge, with no tooltip. (Exactly the gap `control-hints-plan.md` is
   closing.)
2. **It is a page jump, not an answer.** You lose the table; to compare three names
   that are all moving today you open three studies.
3. **Floor, not band.** "≥ 2.9σ" lumps a 3σ day with 6σ crashes. The honest analog set
   for a 3σ move is roughly 2.5–3.5σ, with "≥" as the alternative.
4. **No earnings control.** Most 3σ days in REITs are prints; a non-earnings 3σ day is a
   different animal, and the study cannot exclude them with one click.
5. **Live vs close.** Today's σ is live and unfinished; the analogs are close-to-close
   days. The hand-off never says "if it closes here".

The detector itself is sound: `eventSources` z-scores day *i* against the trailing
window `[i−w, i)` only (no look-ahead), forward returns start from the event close.
Minor basis difference to note in the UI: Sigma tab σ-move = log return / σ (no mean
subtraction); `eventSources` uses (r − μ) / σ. On daily REIT returns μ is ≈ 0, so the
two agree to the first decimal; the plan keeps `eventSources` as the single detector
and shows the Sigma-tab number as "today".

## 1. What to build

**An inline "Past moves" answer on every Sigma › Live row**, computed from the price
history the tab already holds, with the full Event Study one click away.

### 1.1 Kernel — `lib/sigmaAnalogs.ts`

```ts
export interface SigmaAnalogQuery {
  z: number;                       // today's σ-move (signed, Sigma-tab definition)
  window: number;                  // trailing σ window in bars (the tab's lookback)
  match: "band" | "atLeast";       // |z_past| within ±bandWidth of |z|, or ≥ |z| (floored to 0.1)
  bandWidth: number;               // default 0.5σ; band is clamped to ≥ 1σ wide
  direction: "same" | "either";    // default same
  excludeEarnings: "none" | "pm1d";// drop events within ±1 bar of an earnings date
  minGap: number;                  // default 3 bars: cluster days of one episode → first day only
  horizons: number[];              // default [1, 5, 20]
}
export interface SigmaAnalogResult {
  n: number; nAll: number;                // after / before earnings exclusion
  events: EventEntry[];                   // date, z, fwd per horizon (eventStudy shape)
  stats: HorizonStats[];                  // mean / median / pUp / p25 / p75 per horizon
  continuation: { h: number; pSameSign: number; n: number }[]; // share of fwd moves with today's sign
  baseline: HorizonStats[];               // unconditional, same sample span
  avgPath: Array<{ day: number; cumret: number; n: number }>;
  thin: boolean;                          // n < 8
  lastEvent: string | null;               // most recent analog date
}
export function runSigmaAnalogs(bundle: EventBundle, q: SigmaAnalogQuery, earningsDates?: string[]): SigmaAnalogResult
```

- Built ON `eventSources` + `eventStudy`: extend `StudyCondition` with an optional
  `sigmaMax?: number` (band upper bound; `undefined` = floor semantics, so every existing
  study, preset and saved condition is unchanged). `conditionLabel` prints
  `2.5–3.5σ 1d (60d)`. The kernel builds the condition, runs the detector, applies
  `minGap` and the earnings exclusion (reusing the calendar vocabulary: AND NOT
  `{earnings, withinBars 1}`), then `runEventStudy`. `continuation` is computed from
  `events[].fwd` (sign agreement with `q.z`).
- Pure, no React, no fetch. Tested on a planted series (known 3σ days, earnings
  overlap, cluster of two consecutive big days → one event, band vs floor counts,
  no-look-ahead: shifting the series' tail never changes earlier events).

### 1.2 Worker

`workers/sigmaAnalogs.worker.ts` takes `{ ticker, bundle, query, earningsDates }[]` and
returns results in a batch — same pattern as the pair-rank chunk workers
(memory: all heavy client compute on Web Workers; never big results in
`usePersistedState`). ~75 names × 2,500 bars is cheap, but the Live table can be the
global universe. Results cached in-memory keyed by
`ticker|window|match|band|dir|excl|zBucket` where `zBucket = round(|z|·10)`, so a quote
refresh that moves 2.93σ → 2.96σ does not recompute, and a move into the next 0.1σ does.

### 1.3 Sigma › Live table

New column group **Past moves**, after the Percentile column, present only when the row
has a σ-move:

| col | content | testid |
|---|---|---|
| N | analog count; grey + "thin" tooltip when < 8; "—" when 0 | `sigma-analog-n-<t>` |
| Next day | median +1d return, coloured by sign, with continuation % underneath (`↑ 64 %` = went on in today's direction) | `sigma-analog-1-<t>` |
| +5d | median, continuation % | `sigma-analog-5-<t>` |
| +20d | median, continuation % | `sigma-analog-20-<t>` |
| ⚗ | existing flask, now labelled "Study" with a hint; opens the study with the SAME condition (band or floor, earnings exclusion carried over) | `sigma-study-<t>` |

All four sortable (`useTableSort`) and filterable (`ColumnFilterButton`), so "names
whose 3σ down days reversed ≥ 60 % of the time, N ≥ 10" is a sort + two filters.

**Row click → inline panel** (`sigma-analog-panel-<t>`, reusing the expand pattern of
the Ranking tab): one line restating the question ("DLR −3.1σ today · 14 past days
between −2.6σ and −3.6σ, 60d σ, earnings days excluded · last 2026-03-07"), a compact
table of the events (date, z, +1d, +5d, +20d) with the earnings-day ones struck when
included, the average path sparkline (`avgPath`) against the baseline, and the Study
button. Pair rows ("A/B") get the panel too once the ratio bundle is there (they already
have a live σ-move); the Study button stays single-symbol only, as today.

**Toolbar controls** (persisted in the tab's workspace state, `sigma-analog-*` testids):
match (band ±0.5σ | at least), direction (same | either), exclude earnings (on by
default), horizons fixed at 1 / 5 / 20 in this phase.

**Live caveat line** at the top of the column group when the market is open
(`marketState` from the quote): "σ today is live; analogs are close-to-close days —
read as 'if it closes here'". After the close it disappears.

### 1.4 Hints

`lib/hints/sigma.ts` for the new controls and columns (follows
`control-hints-plan.md`; this also covers the existing flask), plus one explainer on
the column group: what an analog is, band vs floor, why earnings days are excluded by
default, what continuation % means, and the thin-sample rule.

### 1.5 Stretch (decide after S1–S3 are in use)

- **Intraday "where did it close" analogs.** We hold 180 days of 60-minute bars
  (`/api/intraday`), enough to ask "the last times this name was down ≥ 2σ by 11:30,
  where did it close?". Thin (≤ 180 days → a handful of analogs per name), so it would be
  a per-row panel line, not a column.
- **Nightly alert** "σ-move with history": a screen alert whose condition is today's
  |σ| ≥ k AND analog continuation/reversal ≥ p with N ≥ m, feeding the inbox like the
  other screen alerts. Needs the kernel in the alert worker (no .tsx imports there).
- **Cross-sectional analogs**: the same band over the whole basket ("3σ down days
  across REITs") as a pooled baseline next to the name's own history.

## 2. Phases

| Phase | Scope | Size |
|---|---|---|
| **S0** | Hints on the existing flask + rename "Study"; one-line caveat about live vs close. Ships inside control-hints T4 if that lands first. | XS |
| **S1** | `sigmaMax` on `StudyCondition` (+ label), `lib/sigmaAnalogs.ts` kernel, tests (`scripts/test-sigma-analogs.ts`) | S |
| **S2** | Worker + cache, Past-moves columns on Live, sort / filter, Study hand-off carries band + exclusion | M |
| **S3** | Inline panel (events table, avg path vs baseline), toolbar controls, workspace persistence, pair rows | M |
| **S4** | `lib/hints/sigma.ts` + explainer; probe `verify-sigma-analogs.mjs` (live mode against prod's API: columns populate after quotes merge, sort by Next-day continuation, open a panel, Study hand-off lands with the same condition label) | S |
| **S5** | Stretch items above, each as its own decision | — |

S1–S4 is one branch, `feat/sigma-analogs`.

## 3. Decisions

1. **One detector.** `eventSources` sigma condition (trailing window, no look-ahead) is
   the source of truth; the Sigma tab's own σ-move is only "today". Adding `sigmaMax`
   keeps every saved study valid.
2. **Band by default, ±0.5σ, same direction, earnings excluded.** That is the analog set
   a trader means by "this type of move". Floor and "either" stay one click away.
3. **Continuation %, not "hit rate".** The verdict the user wants is "does it keep going
   or snap back"; share of same-sign forward moves says exactly that, and the median
   return gives the size. Baseline shown so a 55 % continuation on a name that drifts up
   58 % of all days reads as nothing.
4. **Thin-sample rule.** N < 8 greys the numbers and the sort treats them as null, so a
   2-for-2 name never tops the table.
5. **Close-to-close only in this phase.** Intraday analogs are a stretch with 180 days of
   history; they must not masquerade as the same statistic.

## 4. Verification

- `npx tsx scripts/test-sigma-analogs.ts`: planted-series counts (band vs floor, cluster
  → one event, earnings exclusion), no-look-ahead, continuation arithmetic, baseline
  span equals event span, `sigmaMax` undefined ≡ today's study results byte-for-byte on
  a golden ticker.
- `tsc` from `reit-viz/`.
- Probe as in S4 against local (Vite verify server on prod's API) and prod after deploy.
- Manual: pick a name with a known earnings 3σ day; with exclusion on it must drop out
  of N and reappear with exclusion off.

## 5. Build notes — S1–S4 (2026-11-05, branch `feat/sigma-analogs`)

- **Detector split:** the sigma branch of `eventSources.computeStudyMask` moved verbatim
  into pure `lib/sigmaDetect.ts` (`detectSigmaMoves`, also exposes per-bar z;
  `datesToBarIndices` moved there too and is re-exported) so the worker chain never
  imports `dataService`. `StudyCondition.sigmaMax?` added; `studyConditionLabel` prints
  `−2.5–4σ 1d (60d)`; undefined keeps floor semantics (tested identical masks).
- **Kernel:** `lib/sigmaAnalogs.ts` — `analogBand` (band ±0.5σ, min 1σ wide, floor 1σ;
  at-least floors to 0.1σ), `runSigmaAnalogs` (cluster collapse `minGap` 3, earnings
  ±1 bar strike / drop, continuation % per horizon, baseline, avgPath, `thin` < 8,
  `lastEvent`), `runSigmaAnalogBatch`, `analogQueryKey` (0.1σ bucket).
  `workers/sigmaAnalogs.worker.ts` + `createSweepPool(…, 1)` with inline fallback.
- **Page (Sigma › Live, daily bars only):** full close history stashed per name in
  `analogHistoryRef` at load time (universe batch, custom Yahoo, pair ratio) — the rows
  themselves keep only the lookback slice; today's bar is cut off before the study
  (`toLocaleDateString("en-CA")`). Results merge onto `LiveRow.analog` /
  `analogKey`, so sort (`analogN`, `analog1/5/20`, `analogC*`), column filters and CSV
  see them. Columns N / Next day / +5d / +20d (median + "% on" = continuation); N click
  → `SigmaAnalogPanel` (stats with Base, avg path, last 15 events with earnings strike,
  Full study). Toolbar: match / direction / excl. earnings (workspace-persisted
  `analogCfg`), busy spinner, live note when `marketState` ≠ CLOSED.
  **Gate:** |σ| < 1 today → "<1σ", nothing matched (a 0.4σ day is not a move).
- **Hand-off:** `StudyPreset.sigmaMax`; flask and panel button pass the band (or floor)
  + direction; Study's sigma editor gained a "σ max (band)" input (`input-sigma-max`).
- **Hints:** `lib/hints/sigma.ts` (11 keys + `sigma-analog` explainer), registered in
  `test-hints.ts` under prefixes `sigma-analog` + `sigma-study` (test now accepts a
  prefix list and a template base equal to the prefix).
- **Tests / probe:** `scripts/test-sigma-analogs.ts` (29 checks, planted series);
  `verify-sigma-analogs.mjs` local on prod's API: controls + explainer, N fills, sort by
  Next day descending, panel (3 stat rows, 16 event rows, path), earnings toggle raises N
  (320 → 342 on VTR), Full study lands with `+1–2σ 1d (90d)` and σ max = 2.
- **Gotchas:** `TaskStop` on the background Vite task did not kill the node process —
  the next launch failed with "Port 5210 is already in use" while the OLD dev server
  (live source, so still valid) answered the probe; kill by PID (`netstat -ano`).
  Flex containers stretch a `<table>` vertically — `items-start` on the panel row.
