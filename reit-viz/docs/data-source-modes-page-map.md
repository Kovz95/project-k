# Data modes — what each page reads (Bloomberg vs FactSet)

Written 2026-10-19 from the code (App.tsx routes + each page's data calls). Three regions:

- **MODE** — the active mode's workbook dataset (`data/modes/<mode>/`): tickers, prices,
  estimates, multiples, classifications, exclusions, overrides, events. Switching modes
  changes everything in this region; nothing from the other mode is visible.
- **GLOBAL** — the global universe (9,414 names). One file per mode with the *same names*
  but that mode's classification words (BICS 4 levels / FactSet 6 levels). Overlap: the
  names, countries, exchanges, ADV. Mode-specific: the classification columns and filters.
- **SHARED** — external, symbol-keyed feeds, identical in both modes: FRED macro series,
  Yahoo (daily closes past the workbook, intraday bars, off-universe symbols, ADV),
  FMP (earnings calendar, market caps, live quotes). The *list of names* they're applied to
  comes from MODE or GLOBAL.

Saved state: **P** = kept per mode (results, seeds, snapshots, autosave), **T** = shared list,
each item tagged with its mode, **S** = shared and untagged (settings only).

| Page | MODE | GLOBAL | SHARED | Saved state |
|---|---|---|---|---|
| / Charts | prices, metrics, events, pairs/baskets legs | — | Yahoo intraday (1H), Yahoo off-universe symbols, FRED overlays | views T, My Charts T, drawings S, layout autosave P, seeded levels P |
| /universe | ticker list, classifications, exclusions, overrides | nation/exchange/ADV columns + filters | — | filters P |
| /global-universe | — | everything (mode's file) | FMP figures baked in file | column filters S |
| /baskets | member prices (chain-linked index) | names for Add-by-group | FMP market caps (cap weighting) | baskets T, auto baskets rebuilt per mode |
| /ranking | metrics at date | — | — | ranking templates S, results P |
| /weekly-ranks | metrics | — | — | lists S, snapshots P |
| /pair-rank | pairs closes | — | — | legs S, snapshots P, overrides P |
| /walls | tiles' prices/metrics | — | Yahoo off-universe tiles | walls S, wall templates S |
| /alerts | runs against mode data (server) | — | — | alerts T, inbox hits shared |
| /scatter | metrics | — | — | presets S, results P |
| /factor-backtest | metrics, returns | global universe for scope | — | presets S |
| /relative-strength | closes | — | — | presets S |
| /pairs | pair closes + metrics | — | Yahoo off-universe legs | pair presets S, corr templates S |
| /pair-ratios | ratio series | — | — | S |
| /pair-screener | pairs screen (server, mode data) | classification scope | — | presets S |
| /scanner | closes (detection) | — | — | S |
| /macro | — | — | FRED series (all) | S |
| /regime | — | — | FRED series | S |
| /rates-forward | — | — | FRED curve | S |
| /yield-correlation | universe = mode tickers (sectors from mode classification) | — | FRED yields + FMP/Yahoo closes; dataset built per mode | S |
| /macro-sensitivity | returns (betas) | — | FRED factors | presets S |
| /correlation | metrics/closes | — | FRED legs, Yahoo legs | pair templates S, matrix lists S, disloc presets S |
| /valuation | multiples | — | — | presets S |
| /premium-discount | multiples vs peers (mode classification) | — | — | presets S, class filters P |
| /pd-screener | same | — | — | presets S, class filters P |
| /distributions | metrics | — | — | pairs list S |
| /val-rerate, /val-residence | multiples | — | — | pairs S, groupBy P |
| /spread | dividend yield | — | FRED treasury | S |
| /heatmap | metrics at date vs peers (mode classification) | — | — | templates S, results P |
| /event-lab | closes + events (ex-div, earnings from mode events) | — | FRED event dates | sigma custom tickers S, class filters P |
| /performance | returns | — | — | S |
| /earnings-calendar | names filter (mode tickers) | names + exchange mapping (mode file) | FMP earnings feed | S |
| /ranker | metrics | — | — | S |
| /sentiment | Bull/Bear % | — | — | pairs S |
| /short-interest | SI series | — | — | S |
| /research (hub + families) | metrics/closes | — | — | research view parked P |
| /screeners, /universal-screener | signals on closes/metrics | class filters (mode file) | — | saved screens S, settings S, sweep cache P, class filters P |
| /ma-slope, /gap-fill, /fib-analysis | closes | — | — | settings S, results P, seeds P |
| /liquidity-capacity | mode tickers + ADV buckets | names/ADV (mode file) | Yahoo ADV (nightly, shared) | S |
| /screener (Setups/Pairs/RV) | metrics, pairs | class scope (mode file) | — | screener presets S, results P |
| /ratings | Buy/Hold/Sell series | — | — | S |
| /setups-screener, /pattern-screener, /similar-setups | closes, patterns | class filters (mode file) | — | config S, rows P, seeds P |
| /optimizers + every optimizer page (z, pair, momentum, ma-crossover, rsi-regime, combo, roc, oscillators, range, harsi, slow-stoch, dual-ma, tva) | closes/metrics | class filter (mode file) in "Global" scope | — | optimizer presets T, results P, eval P, input selection S |
| /levels, /auto-trendline-backtest, /price-action, /sigma-move | closes | — | — | seeds P, rows P, presets S |
| /attribution, /attribution-screener | estimates, multiples, FY-roll events | — | — | presets S, compare symbols S |
| /setups, /mtf-setups | closes (multi-timeframe) | — | Yahoo intraday | bookmarks S, presets S |
| /data (Data Management) | shows BOTH modes' counts; uploads into a chosen mode | — | source health (FRED/Yahoo/FMP/ADV/earnings) | ratio-source choice S |
| /pca | metrics | — | — | result P |

Notes
- "class filters" on a page = the classification dropdowns; their level names follow the
  mode (BICS: Sector / Industry Group / Industry / Sub-Industry; FactSet: Economy / Sector /
  Subsector / Ind. Group / Industry / Subindustry). The values come from MODE tickers or,
  for the "Global" scope, from the mode's GLOBAL file.
- No page shows the other mode's workbook data. The only cross-mode *visibility* is the
  tagged saved items (T) and Data Management's per-mode counts.
- FactSet mode uses the same FRED/Yahoo/FMP caches; nothing is fetched twice per mode.
  Yield Corr is the one SHARED-fed dataset built per mode (its universe is the mode's names).
