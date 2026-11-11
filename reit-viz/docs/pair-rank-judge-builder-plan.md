# Pair Rank — custom Judge Builder (any metric × any indicator × indicator-on-indicator) — plan

_Drafted 2026-11-11. Status: **B0–B5 BUILT 2026-11-11** (build notes §8). Builds on `docs/pair-rank-custom-composite-plan.md`
(C0–C6 all shipped) and `docs/indicator-on-indicator-plan.md` (P0–P4 shipped on Charts)._

## 0. Ask (user's words)

> "I want this to be a custom builder where I can design a custom judge or group of judges myself and
> build a strategy to rank - I want to not only use price but any metric - also be able to change
> parameter values etc - use any indicator available and indicator on indicator functionality etc."

The earlier question in the same thread: judges = **RSI on ADX** + **HARSI on ADX** + **percentile 80/20**.

## 1. What exists today (audit)

| Requirement | Today | Gap |
|---|---|---|
| Group of judges → one strategy | **Yes.** Custom composite: add/remove judges, weight, ride/fade sign, veto, gates (stationarity / trend / vol) scaling chosen voters, combine rule (weighted mean / vote / signed geo / rank mean) + min-agree, MTF ladder, saved composites library (server pref), antisymmetry self-check, per-member Validate, fitted weights, alerts, send to Weekly Ranks. | none |
| Any metric, not just price | **Yes, per judge.** `JudgeSpec.series = { metric, mode: ratio \| spread }` via MetricPicker — any workbook / derived / macro-style metric. | Only as an A/B ratio or spread. No per-leg mode (indicator on A's series minus the same on B's). |
| Change parameter values | **Partly.** The 19 built-in judges show every param as a number box. | The ~33 Universal Screener judges (`catalog:*`) are locked to their **first preset** (e.g. Percentile-rank extreme = 63d, 20/80). Only τ is editable. |
| Any indicator | **No.** The judges are hand-written kernels on the log-ratio (momentum, MA trend, z, percentile, Donchian, RSI, MACD hist, …) plus the screener signals. | The 56 Charts registry indicators (ADX, CCI, Williams %R, Stoch, Aroon, Choppiness, Hurst, Vortex, TTM squeeze, z/robust-z/percentile family, TD/DeMark, MACD-SR, HARSI, …) can't be used. They only **draw** (`renderPane(ctx: IChartApi …)`) and have no pure function returning their lines, and `indicatorRegistry.ts` imports `lightweight-charts`, so it can't go into the worker. |
| Indicator on indicator | **Charts only** (`IndicatorOverlay`, `reg:<id>` targets, chains to depth 3, `lib/indicatorLines`). | Not in Pair Rank at all. |
| Thresholds as a rule (80/20 etc.) | Hard-wired inside individual judges / catalog signals. | No generic rule like "score the final line by zone / cross / level / slope". |

**Bottom line:** the strategy layer (composite) is done. What's missing is the **judge layer**: a user-built judge
made of *source → indicator chain → scoring rule*, with every param editable. That is what this plan builds.

## 2. The crux: direction (antisymmetry)

Every Pair Rank judge must satisfy `s(B,A) = −s(A,B)`: flipping the pair flips the vote. That's what makes
the N×N matrix and the tournament ranking consistent. A ratio judge sees x = ln(A/B), and the flipped pair
sees −x.

- **Directional lines** (odd in x): RSI (RSI(−x) = 100 − RSI(x)), MACD, z-score, percentile, momentum, +DI−−DI,
  CCI, Williams %R, Stoch, HARSI. These can vote.
- **Strength-only lines** (even in x): **ADX**, Choppiness, VHF, efficiency ratio, Hurst, realised vol, BB width,
  half-life, entropy, kurtosis. ADX(−x) = ADX(x). **Anything computed on them stays even**, so RSI-of-ADX and
  HARSI-of-ADX are the same number for A/B and B/A. On their own they **cannot pick a leg**.

So "RSI on ADX" can't be a voter as-is. The builder handles this three ways, so the user never has to think about it:

1. **Auto-detect parity.** When a judge is built, run it on random walks and their mirror images (the existing
   `selfCheckAntisymmetry` machinery). Label it **Directional**, **Strength-only** or **Mixed**.
2. **Strength-only → offer two uses:**
   - **As a gate** (default): the final line becomes a confidence multiplier on chosen voters, e.g. "only trust
     the percentile 80/20 fade when RSI-of-ADX < 40 (no trend)". This reuses the C2 gate path (`kind: "gate"`, `gateTo`).
   - **× a direction**: vote = strength × sign of a directional line the user picks (default +DI − −DI from the
     same ADX, or ratio momentum). For example: "strong, rising trend (RSI-of-ADX > 60) in A's favour (+DI > −DI)".
3. **Mixed / unsure → "Force antisymmetric"** (on by default for Mixed): s = ½·(f(x) − f(−x)). This is exactly
   antisymmetric by construction, it returns 0 for a purely even judge, and it costs 2× compute.

Per-leg mode (§3.1) is antisymmetric by construction, s = g(f(A) − f(B)), so it needs none of this.
There, "ADX of A minus ADX of B" is a legitimate vote ("prefer the more strongly trending leg").

## 3. Target design

### 3.1 A Builder judge = Source → Steps → Rule

```ts
interface IndicatorPipe {
  source: {
    metric: string | null;           // null = run basis (price)
    mode: "ratio" | "spread" | "legs"; // legs = compute on A and on B separately
    ohlc?: boolean;                  // legs + price only: real OHLC bars per leg (ADX/HARSI/ATR become exact)
  };
  steps: Array<{                     // 1..3 (matches Charts MAX_OVERLAY_DEPTH)
    ind: string;                     // registry id ("adx", "harsi", "pctrank", …) or built-in ("rsi", "macd", "stoch", "ma")
    params: Record<string, number>;  // every IndicatorParam, min/max/step/options from the registry def
    line?: string;                   // output line feeding the next step / rule (outputs/primaryOutput)
    freq?: "chart" | "weekly" | "monthly"; // per-step compute frequency (resampleIndicatorBars)
  }>;
  rule: Rule;
  parity?: "auto" | "gate" | "direction" | "antisym";
  direction?: { step: number; line: string } | { judge: "mom" };  // for "direction"
}

type Rule =
  | { kind: "level";   mid: number; scale: number }                 // (v − mid)/scale, clamped — RSI 50/±50
  | { kind: "zone";    lo: number; hi: number; tau?: number }       // below lo → +1, above hi → −1 (sign flips), optional decay since entry
  | { kind: "cross";   lo: number; hi: number; tau: number }        // cross back through lo/hi, decayed by bars since
  | { kind: "pctile";  win: number; lo: number; hi: number }        // percentile of the line in its own history → unit-free for any indicator
  | { kind: "z";       win: number }                                // tanh(z of the line)
  | { kind: "slope";   len: number }                                // direction of the line over len bars, σ-scaled
  | { kind: "lines";   a: string; b: string };                      // line a vs line b of the last step (MACD vs signal, +DI vs −DI)
```

Each rule has a sensible default per indicator, for example RSI → level 50/±50, percentile → zone 20/80,
HARSI → level 0/±50, Stoch → zone 20/80. The judge's **sign** (ride/fade) and **weight** stay where they are on
`JudgeSpec`, so a builder judge is a normal composite member: `JudgeSpec { id: "pipe", pipe: IndicatorPipe, weight, sign, gateTo?, veto? }`.

**The user's example as three members:**

| Member | Source | Steps | Rule | Use |
|---|---|---|---|---|
| Percentile 80/20 | price ratio | `pctrank(win 252)` | zone 20/80 (fade) | voter |
| RSI on ADX | price ratio | `adx(14)` → `rsi(14)` | level 50 | **gate** "trend regime" or × (+DI − −DI) |
| HARSI on ADX | price ratio | `adx(14)` → `harsi(14)` | level 0 | **gate**, or × direction |

Or, with per-leg OHLC: `ADX(A) − ADX(B)`, which is exact and directional.

### 3.2 A pure indicator-lines layer (the enabling piece)

A new `lib/indicatorCompute.ts` (worker-safe, **no lightweight-charts import**):

```ts
computeLines(id: string, bars: OhlcBar[], p: Record<string, number>): Record<string, DataPoint[]>  // keyed by output line key
```

- Covers **all 56 registry indicators** plus the built-ins Charts has outside the registry (RSI, MACD,
  Stochastic, ROC, ATR, Bollinger, MA of any of the 12 MA types). Each entry calls the same `compute*` function
  the registry's `renderPane` already calls, so this is mostly moving existing code around. `analogMeasures.ts`
  already does this for 40 measures and can be reused.
- Line keys **match** the registry's `outputs` / `ctx.register(s, key)` keys, so a chain built on Charts maps 1:1.
- `worksOnCloseOnly` decides close-only vs needs-OHLC. On a 1-line input (ratio, a metric, or an upstream step),
  OHLC indicators get o=h=l=c bars and are **tagged "approx on a single line"** (the user's Charts decision, 2026-11-11).
- **Parity golden test:** for every registry id, `computeLines` equals what `renderPane` registers on a
  Proxy fake chart (the known probe trick). That guarantees Pair Rank sees exactly what Charts draws.
- Later, Charts' `renderPane` can call `computeLines` itself, leaving one source of truth. This is optional and not in this plan's scope.

### 3.3 Kernel + worker

- `lib/pairRankPipe.ts` (pure): `evalPipe(x | legs, pipe) → { line, s, conf, why }`, plus the rules,
  parity handling, antisymmetrise and direction-multiply. `pairRankCatalog.ts`-style bridge so `lib/pairRank.ts`
  stays import-free.
- **Compute once, read as-of.** Validate currently re-scores every judge on `x.subarray(0, endIdx)` per
  rebalance date. That's fine for O(n) kernels but heavy for depth-3 chains over ~2,800 pairs × dates.
  Indicators are causal, so compute each pipe line once over full history and read it at `endIdx − 1`.
  A golden test proves causality per indicator: the value at t from the full series must equal the value
  computed on the series truncated at t. Any indicator that fails (one that recomputes over the whole sample, e.g.
  the HMM regime) is flagged `nonCausal` and falls back to per-date recompute.
- **Per-leg mode costs N, not N²:** compute each name's line once, then s_ij = g(f_i − f_j). That's much
  cheaper than ratio mode. Per-leg OHLC loads real bars with `fetchTickerOHLCV` (cached; basket legs use `lib/basketOhlc`).
- Hash, payload, alerts: `judgeHash` includes `pipe`, the chunk/validate payloads carry it, `pairRankAlert`
  resolves its sources so the nightly alert worker runs builder judges, and presets / workspaces / composites library carry it.

### 3.4 Catalog judges get their params back

`catalog:*` judges get a preset dropdown plus number boxes for every param of the signal (window, lo, hi, …).
They're stored in `JudgeSpec.params` alongside τ. Today they're locked to `paramPresets[0]`.

### 3.5 The Builder UI

The "+ Judge" menu gets **"Build custom judge…"**, which opens a drawer:

1. **Source:** price / any metric (MetricPicker) · Ratio / Spread / Per leg · Real OHLC (per-leg price only).
2. **Steps:** up to 3 rows. Each row has the indicator picker (the same grouped, searchable list as the Charts
   Indicators panel), every param from the registry def (with min/max/step/options), a Line dropdown
   (outputs) and a frequency (chart / weekly / monthly). "＋ Apply indicator to this line" adds the next step.
   The label builds itself, e.g. "RSI(14) of ADX(14) · A/B".
3. **Rule:** kind + thresholds, defaulted per indicator.
4. **Direction:** a parity badge (Directional / Strength-only / Mixed) from the auto-check. Strength-only shows
   *Use as gate* (target voters) or *× direction* (pick the line). Mixed shows the *Force antisymmetric* toggle.
5. **Preview:** a sample pair (defaults to the run's top pair) shows the ratio, each step's line, and the
   judge's vote over time with thresholds drawn (reuses `PairDetailCharts`/`MiniChart`), plus today's
   reading and the `why` string.
6. **Save** → adds it to the composite, and optionally to a **Custom judges library** (server pref
   `reit-viz:pair-rank:judges`: reusable building blocks; composites store a *copy*, so deleting a library
   entry never breaks a saved strategy).

Builder judges show up everywhere a judge does: rank columns, pair detail breakdown, By-member Validate, fitted
weights, self-check, ladder, alerts.

### 3.6 Charts → Pair Rank handoff

On a Charts pair/ratio pane, the indicator-overlay chip menu gets **"Use as Pair Rank judge"**. It turns the
pane's chain (`ovl:` sources → `reg:` steps, params, lines, freq) into an `IndicatorPipe` and opens Pair Rank
with the builder pre-filled. So you can design a chain visually on Charts and rank on it.

## 4. Phases

| Phase | Deliverable | Files |
|---|---|---|
| **B0 — pure lines layer** | `lib/indicatorCompute.ts` for all 56 registry ids + built-ins (RSI, MACD, Stoch, ROC, ATR, BB, MA×12); line keys = registry outputs; `closeOnly`/`nonCausal` flags; golden parity test vs `renderPane` on a fake chart; causality test | new `lib/indicatorCompute.ts`, golden tests |
| **B1 — pipe kernel** | `IndicatorPipe` + `evalPipe`, 7 rules, chaining depth 3, per-step freq, ratio/spread/legs modes, parity auto-detect, gate / direction / antisym modes; golden tests (antisymmetry for every rule × mode, the user's 3-member example, per-leg exact antisymmetry) | new `lib/pairRankPipe.ts`, `lib/pairRank.ts` (JudgeSpec.pipe, hash) |
| **B2 — wiring** | worker + inline fallback, compute-once-read-as-of in Validate, per-leg OHLC loader, alert worker, catalog param overrides (§3.4), presets/workspace/composite library carry `pipe` | `workers/pairRank.worker.ts`, `pages/PairRank.tsx`, `lib/pairRankAlert.ts`, `lib/pairRankCatalog.ts` |
| **B3 — builder UI** | drawer (§3.5) with preview chart, parity badge, custom judges library, hints catalog entries | new `components/pairRank/JudgeBuilder.tsx`, `lib/hints/pairRank.ts`, `pages/PairRank.tsx` |
| **B4 — Charts handoff + starter templates** | "Use as Pair Rank judge" from overlay chips; seeded library entries: *Percentile 80/20 fade*, *RSI-of-ADX trend gate*, *HARSI-of-ADX trend gate*, *ADX(A) − ADX(B) per-leg*; a starter composite with the user's three | `components/ChartPane.tsx` (chip menu), `lib/pairRankPipe.ts` |
| **B5 — verify + prod** | probe below on the read-only proxy, then prod after deploy | scratchpad `verify-pair-rank-builder.mjs` |

B0 + B1 are the bulk of the risk. B3 is the bulk of the work the user will see.

## 5. Verify

- Golden: B0 parity for every registry id (`computeLines` ≡ registered series) and causality; B1 antisymmetry
  to 1e-12 for every rule in ratio, spread and legs modes; even indicators detected as strength-only; antisym of
  an even judge = 0; gate never changes sign; direction-multiply is odd.
- Probe (read-only proxy, prod data): build *Percentile 80/20* + *RSI-of-ADX gate* + *HARSI-of-ADX × (+DI − −DI)*,
  run, check finite antisymmetric matrix, per-member parts in the pair detail equal single-member runs, preview
  lines match a Charts pane with the same chain (pixel-free: compare `__chartsPanes` series data), Validate
  By-member rows populated, self-check ✓, save/load through the library (in-memory prefs), alert spec carries `pipe`.
  Plus per-leg OHLC ADX(A) − ADX(B) against a hand computation for one pair.
- Cost: readout shows "+k pipe lines · per-leg: N computes / ratio: P computes"; a 75-name, depth-3 chain run
  and its 3y Validate must finish under the current custom-composite timings ×2.

## 6. Decisions (recommendations; flag any to change)

1. **Strength-only judges default to "use as gate"** (not × direction). This matches what ADX is for.
2. **Single-line OHLC indicators are allowed but tagged "approx"** (consistent with the Charts decision).
   Per-leg + real OHLC is the exact path.
3. **Composites copy builder judges** rather than referencing library entries, so strategies never break.
4. **No free-form formula language** (e.g. `0.5*RSI(ADX)+…`). The source → steps → rule pipeline plus the composite
   covers the ask, and a parser would undercut the antisymmetry guarantees. Revisit if wanted.
5. **Learned weights stay suggest-only** (existing C4 rule).

## 7. Risks

- **Antisymmetry** is the one hard invariant. Every new path is odd by construction (rule on an odd line,
  legs difference, antisymmetrise, direction-multiply) or is a gate. The UI self-check stays as the backstop.
- **Cost of depth-3 chains in Validate.** Mitigated by compute-once-read-as-of, which needs the causality test,
  plus per-leg N-scaling.
- **Registry drift:** a new Charts indicator without a `computeLines` entry. The B0 golden test fails when a
  registry id has no entry, so the gap can't stay hidden.

## 8. Build notes (2026-11-11)

**B0: `lib/indicatorCompute.ts`.** No re-implementation. `computeLines` runs each registry def's own
`renderPane` / `renderOverlay` against a recording fake chart (a Proxy for anything not modelled) and reads back
the registered lines with Charts' `collectLines` keys (tagged key, else `l<n>`). So the numbers are Charts' numbers
by construction, and a new registry indicator is picked up automatically. The built-ins are wrapped directly:
RSI, MACD, Stochastic, ROC, MA (12 types), Bollinger and ATR. The catalog has 59 entries. Output lines of defs that
don't declare `outputs` are found once by probing a synthetic series. Only the marker-drawing defs (cusumcp, tdseq,
tdcombo, indresplegs) have no lines. `lightweight-charts` imports fine without a DOM: the worker loads it lazily
as the `pairRankPipe` chunk (114 kB), and the alert worker loads it under Node.
**Causality** (golden B0.3): all causal except `NON_CAUSAL_INDICATORS` = ichimoku (chikou), kalman (smoother),
hmmregime (whole-sample fit) and macdsr (levels re-anchor). Pipes using one of these fall back to per-date re-scoring.

**B1: `lib/pairRankPipe.ts`.** `IndicatorPipe` = source (basis or metric; ratio / spread / legs; OHLC) → ≤ 4 steps
(a Charts chain is a base indicator + 3 overlays) → use (vote rule / gate strength / strength × direction).
There are 7 rules. Parity is measured on 6 random walks and their mirrors:
- Exact parity decides enforcement: vote = ½(r(x) − r(−x)) when not exactly odd, gate = ½(g(x) + g(−x)) when not exactly even.
- `lean` (odd vs even magnitude, 4:1) drives the UI badge.
- **Finding:** ADX on an A/B *ratio* is only approximately even, because its DM / TR smoothing runs in price
  units. It is exactly even on a spread. So the badge keys off `lean`, not exact parity.
- Every starter and every zoo pipe is antisymmetric to 0 through the composite (golden B1.2).

**Walk-forward fast path** (`scorePairsAtDatesFast`): pairs outer. Judges with `scoreAt` (causal pipes) read all
rebalance dates from one full-history pass; the rest re-score prefixes. It runs on bar-native frequencies only
(D/H), where the as-of series is an exact prefix (`alignedWithCounts`). It is identical to the per-date path in
the golden B1.5 test (worst 0). `scoreSeries` takes `pre` readings.

**Per leg:** a per-leg pipe's spec scores `series = { metric: legPipeKey(pipe), mode: "spread" }`, so every existing
per-judge-series path (panels, Validate, self-check, alerts) works unchanged. `lib/pairRankPipeLoad.loadLegPipeCloses`
computes each name's final line from real OHLC (`fetchTickerOHLCV`) or a single line, with per-step W/M frequency
forward-filled onto the input's dates. The page and the alert runner share it. `resolvePipeSpecs` re-derives every
pipe spec's series per run. A run-basis pipe whose ratio/spread choice differs from the run gets the basis as its own series.

**§3.4:** catalog judges expose every numeric param (defaults = preset 0) plus a preset picker on the row.
**Bug found and fixed:** the catalog bridge passed all-`""` dates, so the 18 of 31 screener judges that align by
date (`alignToBars`) never fired on a pair. One of them was Percentile-rank extreme, the 80/20 judge. After the fix
29/31 fire on a random walk; the other 2 are trend template and capitulation, which need real conditions.
Existing composites that use catalog judges will now produce non-zero votes from those members.

**B3:** `components/pairRank/JudgeBuilder.tsx`: source, steps (grouped indicator list, every param, line and frequency
pickers, a "1-line input" tag), use / rule / sign, the parity badge with make-gate / make-direction buttons, and an
SVG preview of the base, each step and the reading on a sample pair (default: the run's top vs bottom name). The
**My judges** library lives in server pref `reit-viz:pair-rank:judges`. Starters are percentile 80/20 fade,
RSI-of-ADX gate, HARSI-of-ADX gate, RSI-of-ADX × +DI/−DI, and ADX(A) − ADX(B) on real OHLC. Judge rows get a
lean badge and "Edit in builder…".

**B4:** Charts chip menu › "Use as Pair Rank judge…" (`IndicatorChips` → `lib/pairRankChartsHandoff`) converts the
overlay chain into a pipe step for step: `reg:*`, rsi / roc / macd / zscore / pctrank / autocorr / MA types, with
each overlay's `sourceLine` becoming the previous step's line. The page opens the builder pre-filled. The event
carries the pipe, so a second module instance still works.

**Verified.** Golden `scripts/test-pair-rank-pipe.ts` passes (B0 coverage / causality, B1 parity /
antisymmetry / scoreAt / fast path / legs / ids, §3.4, §3.6 chain incl. RSI-of-ADX = the direct chain);
`test-pair-rank.ts`, tsc, vite build and hints are clean. Headless probe (scratchpad `verify-judge-builder.mjs`,
local 5210 → 5001 data, 99 names / 4,851 pairs): 30/30 checks.
- Starters added; lean badges are dir / strength / strength.
- Self-check ✓ (0.0e+0).
- Builder: HARSI-of-ADX badged strength-only, preview draws, make-gate works, edit-in-place works.
- Run: 24 s. Detail lists every member and the gate.
- Per-leg OHLC run: 29 s; ADX(A) − ADX(B) votes.
- Validate: 93 s, with per-member rows for builder judges.
- Charts hand-off opens the builder pre-filled. No page errors.

**Prod (bc6234f, deploy run 43055213719):** the same probe ran read-only against `https://45.63.20.126` (pref /
alert / workspace writes blocked; single mode, daily, because prod had restored a ladder whose rungs use
presets). 72 names / 2,556 pairs; all steps pass (the Charts hand-off step is dev-only).
- Run: 25 s.
- Validate with builder judges: 49 s.
- Per-leg OHLC run: 35 s; `ADX / DMI 14 −39.09 → −1`.
- No page errors.
Probes: scratchpad `verify-judge-builder.mjs` and `verify-legs-prod.mjs`.
