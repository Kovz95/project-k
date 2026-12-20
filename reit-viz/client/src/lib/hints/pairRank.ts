// Pair Rank control hints (docs/control-hints-plan.md §3). Keyed by data-testid.
// Templated testids (`prk-mode-${md}`) are keyed either per value (prk-mode-single)
// or by their base (prk-judge-sign). scripts/test-hints.ts checks coverage both ways.
// Keep text plain; the three parts stack as paragraphs. Findings carry their date.
import {
  LADDER_RULES, COMBINE_RULES, JUDGE_PRESETS, ALIGN_BUCKETS, getJudge,
} from "@/lib/pairRank";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";
import { GH } from "@/lib/columns/glossary";

export const HINT_PAGE: HintPageSpec = {
  routes: ["pair-rank"],
  name: "Pair Rank", prefix: "prk", files: ["client/src/pages/PairRank.tsx", "client/src/components/pairRank/JudgeBuilder.tsx", "client/src/components/pairRank/PairBookPanel.tsx", "client/src/components/pairRank/PairSetupsTab.tsx", "client/src/components/pairRank/SetupsLogView.tsx"],
  // Per-row / per-card buttons whose own text says it all.
  exempt: ["prk-row", "prk-cycle", "prk-card"],
};

const LADDER_FINDING =
  "Validated 2026-11-04 on 73 REITs / 2 y, W▸D▸H, trend preset: no rule beat the best single rung (H alone had the strongest 1M IC t); the ladder sat near t 0.2. Aligned pairs ≈ +0.6 %/month, pullbacks ≈ −0.6 %, neither significant. Ladder mode is a view of timeframe agreement, not a proven edge.";

const CLASSIC_FINDING =
  "Validated 2026-11-04, W trend ▸ H fade under Confluence, 73 REITs / 2 y: 1M IC t ≈ −0.18; H alone (fade) −1.0. The pullback-entry framing has not paid on this universe. Keep testing, do not assume an edge.";

export const PRK_HINTS: HintCatalog = {
  // ── Pair Book (lib/pairBook, docs/pair-book-plan.md) ──
  "prk-book-mode": {
    does: "How the pair list is ordered. Direct: verdict strength × confidence. Excess: only the part of the verdict the name ranking can't express (pair-specific ideas). Tradable: Direct × return correlation × a half-life penalty for reversion runs.",
    read: "When the excess share is near 0 the judge is transitive: Direct's top pairs are just rank #1 vs #N.",
    note: "Pair-level excess had no out-of-sample edge on the 75-REIT walk-forward — read Excess as ideas to check, not signals.",
  },
  "prk-book-cap": { does: "The most times any one name can appear in the list (0 = no cap), so the top isn't one outlier against everyone." },
  "prk-book-min-s": { does: "Hide pairs whose verdict is weaker than this." },
  "prk-book-min-corr": { does: "Hide pairs whose legs' daily returns correlated less than this over the last year (loads prices)." },
  "prk-book-max-hl": { does: "Hide pairs whose ratio half-life is longer than this many days, or that don't mean-revert at all (loads prices)." },
  "prk-book-min-adv": { does: "Hide pairs whose less liquid leg trades less than this many $MM a day (90-day average)." },
  "prk-book-disagree": { does: "Only calls that go against the name ranking: the long leg is ranked below the short leg." },
  "prk-book-hl-penalty": {
    does: "In Tradable mode, shrink the score of pairs whose ratio reverts slowly (half-life over 63 days) or not at all.",
    read: "Auto turns it on when reversion or value judges carry most of the weight; for trend runs reversion speed doesn't matter.",
  },
  "prk-book-limit": { does: "How many pairs to list." },
  "prk-book-vs": {
    does: "Which earlier snapshot of this scope + judge the \"Rank chg vs snapshot\" column and NEW badges compare with. Each day's run saves its top 50 pairs (by Direct and by Excess) with the daily snapshot.",
    read: "Rank chg is the change in a pair's uncapped rank on that list (▲ = moved up); NEW = in today's top 50 but not the snapshot's. Tradable compares with the Direct list.",
  },
  "prk-book-only-new": { does: "Only pairs that entered the top 50 since the comparison snapshot." },
  "prk-book-dropped": { does: "Show the pairs that were in the snapshot's top 50 and aren't any more, with where they rank now (or 'no call' if the verdict faded or flipped)." },
  "prk-book-csv": { does: "Download the listed pairs with every column." },
  "prk-book-pair": { does: "Open the pair's ratio chart and judge detail." },
  // ── Scope ─────────────────────────────────────────────────────────────────
  "prk-add-input": {
    does: "Type a ticker and press Enter (or Add) to put an extra leg into the tournament beyond the basket scope.",
    read: "Any symbol works; off-universe names load from the alert price store.",
  },
  "prk-add-btn": { does: "Add the typed ticker as a leg." },
  "prk-pairing": {
    does: "Which pairs are formed: every pair in scope, or only pairs of names that share a value at a classification level (one tournament per group).",
    read: "Within-level compares a REIT to its peers only, so sector drift cannot decide a pair. Validate then runs one tournament per group and measures IC on pooled within-group ranks.",
    note: "Pair count falls from N·(N−1)/2 to the sum over groups, so within-level runs are much faster on big scopes.",
  },
  "prk-pairing-min": {
    does: "Groups with fewer names than this at the pairing level are skipped.",
    read: "2 = a single pair still counts as a group.",
  },
  "prk-scope-count": {
    does: "Legs in scope, groups (within-level pairing) and the number of pairs that will be scored.",
    note: "Amber items were dropped: over the per-run leg cap, in a group under the minimum, or without a value at the pairing level.",
  },
  "prk-judge-series-count": { does: "Judges that score their own series (a ratio or spread of another metric) add one fetch per leg each." },

  // ── Mode / frequency / ladder ─────────────────────────────────────────────
  "prk-mode-single": {
    does: "Score every pair on one compute frequency (H, D, W or M); that verdict is final.",
    read: "The simplest and, on this universe, the best-validated setup.",
  },
  "prk-mode-ladder": {
    does: "Score every pair once per timeframe rung (default W ▸ D ▸ H) and combine top-down: the highest timeframe sets direction, lower rungs confirm, abstain or (Confluence) add strength — never overrule.",
    read: "Adds a rank column per rung (Weekly rank, Daily rank…) and a Rungs agreeing column; the Calls tab gains rung badges and a Pullbacks view.",
    note: LADDER_FINDING,
  },
  "prk-freq-hourly": {
    does: "Compute on 60-minute price bars (≈7 per session). Price basis only.",
    read: "Judge lookbacks and min bars are trading days, converted to ≈7 hourly bars per day (6M = ~880 bars); Validate rebalances at week-ends over 1W / 1M horizons.",
  },
  "prk-freq-daily": { does: "Compute on daily closes." },
  "prk-freq-weekly": { does: "Compute on the last close of each closed week (the forming week is excluded unless 'forming bar' is on)." },
  "prk-freq-monthly": {
    does: "Compute on the last close of each closed month.",
    note: "Judge lookbacks and min bars are trading days converted to months (126 days = 6 bars, with a 12-bar floor; a 200-day MA = 10 months).",
  },
  "prk-rungs": {
    does: "Pick the ladder's rungs, highest timeframe first. The leftmost selected rung is the top and decides direction.",
    read: "Pick at least two. M is available but gives few bars on this universe.",
  },
  "prk-rung-monthly": { does: "Toggle the monthly rung (closed month-end closes)." },
  "prk-rung-weekly": { does: "Toggle the weekly rung (closed week-end closes). Default top rung." },
  "prk-rung-daily": { does: "Toggle the daily rung." },
  "prk-rung-hourly": { does: "Toggle the hourly rung (60-minute price bars, price basis only). Default lowest rung — the timing rung." },
  "prk-ladder-rule": {
    does: "How the lower rungs change the top rung's verdict once it has decided (|s| ≥ τ and conf ≥ floor).",
    read: LADDER_RULES.map((r) => `${r.label}: ${r.hint}`).join("\n"),
    note: "Only Ladder falls through to a lower rung when the top is undecided; Confluence and Stack keep the top's sub-τ reading (neutral). " + LADDER_FINDING,
  },
  "prk-rung-presets": {
    does: "Judges per rung: the run's own judges ('run judges') or a named preset, so e.g. the weekly can judge trend while the hourly judges stretch.",
    read: "The top rung's judges are the ones the result reports as its composite.",
  },
  "prk-rung-preset-monthly": { does: "Preset the monthly rung scores with ('run judges' = the run's composite)." },
  "prk-rung-preset-weekly": { does: "Preset the weekly rung scores with ('run judges' = the run's composite)." },
  "prk-rung-preset-daily": { does: "Preset the daily rung scores with ('run judges' = the run's composite)." },
  "prk-rung-preset-hourly": { does: "Preset the hourly rung scores with ('run judges' = the run's composite)." },
  "prk-ladder-classic": {
    does: "One click sets the classic multi-timeframe setup: top rung = Ride relative strength, lowest rung = Fade the extreme, rule = Confluence.",
    read: "Trade the higher-timeframe trend, enter on the lower-timeframe pullback. Under Confluence the fade vote counts only when it points with the top rung's trend.",
    note: CLASSIC_FINDING,
  },
  "prk-partial": {
    does: "Weekly / monthly bars: also score the forming (unfinished) week or month as its own bar. Off = closed periods only.",
    note: "On, the ranking can change intraday as the forming bar moves.",
  },

  // ── Basis / judges / aggregation ──────────────────────────────────────────
  "prk-basis": {
    does: "The series each pair is built from: price (close) or a valuation multiple from the workbook.",
    read: "Hourly needs the price basis; the multiple-basis presets (Relative value) need a workbook multiple.",
  },
  "prk-basis-mode": {
    does: "How the two legs' series become one pair chart. Ratio: x = ln(A/B), needs positive values (prices, multiples). Spread: x = A − B, for additive metrics (yields, growth, margins).",
    read: "Auto = spread for %-type metrics, ratio otherwise. Every judge scores x, so both are exactly antisymmetric.",
  },
  "prk-preset": {
    does: "Swap the whole judge set for a named composite — the question the ranking asks of every pair.",
    read: JUDGE_PRESETS.map((p) => `${p.label}: ${p.question}`).join("\n"),
    note: "Picking a preset replaces the custom judge list and its suggested τ / conf floor; open Judges to tweak afterwards (editing any row makes it a Custom composite).",
  },
  "prk-judge-editor-toggle": {
    does: "Show or hide the judge editor: every voter in the composite with its series, weight, sign, veto and parameters, plus the combine rule and saved composites.",
  },
  "prk-aggregation": {
    does: "How a name's N−1 pair verdicts fold into one score and rank.",
    read: "Mean margin: confidence-weighted mean of its pair scores (default, smooth). Copeland: (wins − losses) / (N−1), counts decided pairs only — robust to one huge margin. Bradley–Terry: latent log-strength fitted so that P(A beats B) matches the soft pair scores — the most 'tournament-consistent' order.",
    note: "All three agree on clear cases; they differ where margins are lopsided or many pairs are neutral.",
  },
  "prk-tau": {
    does: "Neutral band: a pair whose |score| is below τ casts no vote (counted as N, not W or L).",
    read: "Raise it for fewer, stronger calls. In ladder mode a rung below τ is 'undecided'; under the Ladder rule the decision passes to the next rung down.",
  },
  "prk-confmin": {
    does: "Confidence floor: pair verdicts with conf below this are treated as neutral everywhere (aggregation, Calls, Logic Check).",
    read: "Conf comes from the judges (e.g. bars available, gate outputs); 0.5 is the presets' default.",
  },
  "prk-minbars": {
    does: "Minimum aligned bars a pair needs before it is scored; thinner pairs are neutral with 'only n bars' as the reason.",
    read: "Set in trading days and converted to each rung's bars: 126 days = 26 weekly bars, 12 monthly bars (the floor), ~880 hourly bars. Judge lookbacks (3M / 6M / 12M, 50 / 200-day MAs) convert the same way, so a monthly rung's trend judge uses a 10-month MA, not a 200-month one.",
  },
  "prk-run": {
    does: "Re-score every pair in scope with the current judges, basis, τ, conf floor and mode, then rebuild the ranking, Pair Matrix, Logic Check and Calls.",
    read: "Ladder mode runs once per rung plus the combine step; expect ~30 s cold on 73 names, far less when the price cache is warm.",
    note: "Results are cached under a hash of the full config; an unchanged config returns instantly. The amber 'stale' flag means scope or judges changed since this result.",
  },
  "prk-run-empty": {
    does: "Run the tournament on the legs and pairs shown, with the preset chosen above.",
  },
  "prk-cancel": { does: "Stop the run; the previous result stays on screen." },
  "prk-export": {
    does: "Download the current ranking as CSV: rank, rank change, score, pairs won / lost / undecided, margin, % agreeing, per-rung ranks and rungs agreeing (ladder), judge ranks when shown, strongest win / worst loss.",
  },

  // ── Judge editor ──────────────────────────────────────────────────────────
  "prk-combine": {
    does: "How the voters' votes become one pair score.",
    read: COMBINE_RULES.map((r) => `${r.label}: ${r.hint}`).join("\n"),
  },
  "prk-combine-minagree": {
    does: "Minimum weighted share of non-abstaining voters that must agree with the verdict's sign; below it the pair is neutral.",
    read: "0 = off. 0.6 means at least 60 % of the voting weight must point the same way.",
  },
  "prk-combine-votetau": {
    does: "|vote| below this counts as abstaining — for the Vote rule, veto and min agree.",
  },
  "prk-comp-select": {
    does: "Load a saved composite (judges + combine rule) into the editor.",
    read: "Composites are stored on the server and shared across scopes and devices.",
  },
  "prk-comp-name": { does: "Name for saving the current judges + combine rule as a composite." },
  "prk-comp-save": {
    does: "Save the current judges + combine rule under this name.",
    note: "Overwrites a same-named composite.",
  },
  "prk-comp-delete": { does: "Delete the saved composite with this name." },
  "prk-selfcheck": {
    does: "Score this composite on random walks and their mirror images and report the worst |s(x) + s(−x)|.",
    read: "A composite that respects 'order does not matter' returns exactly s(−x) = −s(x), so A/B and B/A can never disagree. Non-zero names the judge at fault (e.g. a screener signal with asymmetric long / short rules).",
  },
  "prk-selfcheck-result": { does: "Worst antisymmetry error over the mirrored trials; green ✓ = exact. Hover for the per-member breakdown." },
  "prk-judge-add": {
    does: "Add a voter to the composite. Grouped by family; screener-catalog signals score the ratio like any judge.",
    read: "Then set its series, weight, sign, veto and parameters in the row.",
    note: "Gates (statistical / trend / vol) never vote; they scale the confidence of the voters they target.",
  },
  // ── Custom Judge Builder (docs/pair-rank-judge-builder-plan.md) ──────────
  "prk-judge-build": {
    does: "Open the Judge Builder: pick a source (the basis or any metric, as A/B, A − B or per leg), chain up to three Charts indicators (indicator on indicator), and choose how the final line votes.",
    read: "The builder shows whether the judge can pick a leg (directional) or only measures strength, and previews it on a sample pair.",
  },
  "prk-judge-starter": {
    does: "Add a ready-made builder judge (percentile 80/20 fade, RSI-of-ADX gate, HARSI-of-ADX gate, RSI-of-ADX × +DI/−DI, ADX(A) − ADX(B) on real OHLC) or one you saved to My judges.",
  },
  "prk-judge-edit": { does: "Reopen this custom judge in the builder; saving replaces it in place and keeps its weight, gate target and veto." },
  "prk-judge-preset": { does: "Load one of the screener signal's own presets into the parameter boxes (window, thresholds…). Every number stays editable afterwards." },
  "prk-judge-lean": {
    does: "What this custom judge reads: dir = flips when A/B becomes B/A (can pick a leg); strength = reads the same both ways (ADX-like, use it as a gate or × a direction); mixed = only the flipping part is kept.",
  },
  "prk-judge-source": { does: "The series this custom judge's indicators run on. Change it in the builder." },
  "prk-jb-start": { does: "Start from a starter judge or one of My judges, then edit it." },
  "prk-jb-close": { does: "Close the builder without changing the composite." },
  "prk-jb-metric": { does: "The series the indicators run on: the run's basis, or any metric." },
  "prk-jb-mode": {
    does: "A/B ratio: the indicators run on the ratio line (as a Charts ratio pane draws it). A − B spread: on the difference (for yields, growth rates). Per leg: on each name's own series, and the judge scores the gap f(A) − f(B).",
    note: "Per leg is exactly antisymmetric and is the only mode where ADX / ATR / HARSI can read real highs and lows.",
  },
  "prk-jb-ohlc": { does: "Per leg on price: run the first indicator on each name's real OHLC bars instead of a close-only line." },
  "prk-jb-ind": { does: "The indicator for this step: any Charts indicator or built-in (RSI, MACD, Stochastic, ROC, moving averages, Bollinger, ATR). Each step runs on the line chosen in the step above it." },
  "prk-jb-line": { does: "Which output line of this indicator feeds the next step / the rule (ADX: +DI, −DI or ADX; MACD: line, signal or histogram)." },
  "prk-jb-freq": { does: "Per leg only: compute this step on weekly or monthly bars; values hold flat until the next period closes (no look-ahead)." },
  "prk-jb-param": { does: "Every parameter of this indicator, same ranges as on Charts." },
  "prk-jb-step-add": { does: "Apply another indicator to this step's line (up to three steps — the same chaining depth as Charts)." },
  "prk-jb-step-remove": { does: "Remove this step; the next step then runs on the line above it." },
  "prk-jb-use": {
    does: "Vote: a rule turns the final line into a vote for A or B. Gate: the line scales the other voters' confidence (it never votes). Strength × direction: strength from this line times the side a directional line favours.",
  },
  "prk-jb-rule": { does: "How the final line becomes a vote: level vs a midpoint, zone (above hi / below lo), a cross through hi / lo, its percentile or z-score in its own history, its slope, or line A vs line B." },
  "prk-jb-r-a": { does: "Line A of the last step (or its input)." },
  "prk-jb-r-b": { does: "Line B of the last step (or its input); the vote is tanh((A − B) ÷ the gap's RMS)." },
  "prk-jb-sign": { does: "+ ride: a high reading prefers A. − fade: a high reading prefers B (e.g. percentile above 80 → prefer the cheap leg)." },
  "prk-jb-when": { does: "Whether the gate / strength is on above or below the level, with a soft ramp of ± soft around it." },
  "prk-jb-dir": { does: "The side the strength is credited to: ratio momentum over N bars, or one line of a step against another (e.g. +DI above −DI → prefer A)." },
  "prk-jb-dir-step": { does: "Which step's lines decide the direction." },
  "prk-jb-dir-a": { does: "The line that must be above for A to be preferred." },
  "prk-jb-dir-b": { does: "The line (or a fixed level) it is compared with." },
  "prk-jb-make-gate": { does: "Turn this strength-only judge into a gate: it scales the other voters instead of voting." },
  "prk-jb-make-dir": { does: "Keep the strength reading but credit it to the side a directional line favours." },
  "prk-jb-pair": { does: "The sample pair the preview draws (default: the last run's top vs bottom name)." },
  "prk-jb-pair-a": { does: "Sample leg A." },
  "prk-jb-pair-b": { does: "Sample leg B." },
  "prk-jb-name": { does: "Optional name; shown on the judge row and used for My judges." },
  "prk-jb-lib-save": { does: "Save this judge to My judges (server-side, shared across devices). Composites keep their own copy, so editing or deleting a saved judge never changes a saved composite." },
  "prk-jb-lib-delete": { does: "Remove this name from My judges." },
  "prk-jb-save": { does: "Add the judge to the composite (or update the one being edited)." },
  "prk-judge-series": {
    does: "The pair series this judge scores: the run's basis, or its own metric (ratio A/B or spread A−B).",
    read: "One composite can mix price momentum with a valuation ratio and a growth spread.",
  },
  "prk-judge-series-mode": { does: "Build this judge's own series as a ratio A/B or a spread A−B." },
  "prk-judge-series-clear": { does: "Back to the run's basis for this judge." },
  "prk-judge-gateto": { does: "Which voters this gate scales: all of them, or one family." },
  "prk-judge-sign": {
    does: "Flip the judge: '+ ride' prefers its natural reading, '− fade' bets against it.",
    read: "E.g. ratio momentum ridden = prefer the outperformer; faded = prefer the laggard.",
  },
  "prk-judge-veto": {
    does: "Veto: if this voter opposes the verdict's sign by at least vote τ, the pair goes neutral.",
  },

  // ── Result bar / tabs ─────────────────────────────────────────────────────
  "prk-run-meta": { does: "What this result was computed with: composite, combine rule, frequency or ladder, basis, names / pairs, data end date and run time." },
  "prk-run-ladder": { does: "Top-down ladder: the highest timeframe decides, lower rungs confirm. Shows rungs, rule and any per-rung presets." },
  "prk-consistency": {
    does: "1 − cyclic / decided triangles (Kendall's coefficient of consistency): how transitive the pair verdicts are.",
    read: "Green ≥ 90 %, amber ≥ 75 %. Ladder verdicts are non-linear, so a few cycles are expected there.",
  },
  "prk-stale": { does: "Scope, judges or config changed after this result was computed — Run again to refresh." },
  "prk-tab-rank": { does: "The ranking: one row per name with score, pairs won / lost / undecided, verdict margin, % pairs agreeing, strongest win / worst loss, rung ranks and Rungs agreeing (ladder)." },
  "prk-tab-ratios": { does: "Ratio charts for the legs in scope, independent of the run." },
  "prk-tab-matrix": {
    does: "The N×N verdict matrix: cell (A, B) = how strongly A beats B. Click a cell for the pair detail.",
    read: "Exactly antisymmetric — the lower triangle mirrors the upper with flipped sign.",
  },
  "prk-tab-logic": {
    does: "Transitivity check: cyclic triangles (A ▸ B ▸ C ▸ A), pairs the final order overrules, and your manual overrides.",
  },
  "prk-tab-calls": {
    does: "The strongest pair calls as a trade list, with rung badges and rungs agreeing in ladder mode, plus hand-offs to Weekly Ranks and chart walls.",
  },
  "prk-tab-validate": {
    does: "Walk-forward test of this composite (and the ladder rules / rungs) against forward returns, with alignment buckets and a fitted-weights proposal.",
  },
  "prk-tab-setups": {
    does: "Setups: every pair's long / short call from the MA-extension, pullback, percentile and HARSI criteria (docs/ma-extension-study-results.md), weighted by a model learned walk-forward per horizon, plus the 1..N ranking built from all the pairs. Runs on its own — no Run of the judges needed.",
  },

  // ── Setups tab ────────────────────────────────────────────────────────────
  "prk-setups-run": { does: "Load every name's prices from the alert price store (dividend-adjusted) and VNQ, compute each pair's criteria, fit the model at every month-end and score today's pairs." },
  "prk-setups-h": { does: "Holding period for the calls and the ranking: 1, 2 or 3 months (21 / 42 / 63 trading days). Each horizon has its own model, so switching re-ranks." },
  "prk-setups-detail-close": { does: "Close the pair's detail panel and go back to the list." },
  "prk-setups-pairs-more": { does: "Show the next block of pairs (the table renders a few hundred at a time to stay fast)." },
  "prk-setups-pairs-sort-pair": { does: "Sort the pair calls by pair name; click again to flip the order." },
  "prk-setups-pairs-sort-edge": { does: "Sort the pair calls by the model's expected edge; click again to flip the order." },
  "prk-setups-pairs-sort-z": { does: "Sort the pair calls by the ratio z; click again to flip the order." },
  "prk-setups-pairs-sort-side": { does: "Sort the pair calls by side (long A / short B or the reverse); click again to flip the order." },
  "prk-setups-log-calls-all": { does: "Switch between the first screenful of the month-end's logged calls and all of them." },
  "prk-setups-rank-sort": { does: "Sort the stock ranking by this column; click again to flip the order." },
  "prk-setups-model-sort": { does: "Sort the model's criteria by this column; click again to flip the order." },
  "prk-setups-horizon": {
    does: "Holding period the calls and the ranking are for: 1, 2 or 3 months (21 / 42 / 63 trading days). Each horizon has its own model, so switching re-ranks.",
  },
  "prk-setups-ma-daily": { does: "Moving average for each leg's daily '% from MA' criteria (both above / both below / one of each, extension, percentiles).", read: "The study's best: EMA or SMA 50+ days. Short Hull lengths broke the extension rule." },
  "prk-setups-ma-weekly": { does: "Weekly MA for the daily-on-weekly criterion: today's close vs the last COMPLETED week's MA.", read: "Default EMA 20 weeks." },
  "prk-setups-zmin": {
    does: "A pair is a call when |z| ≥ this. z = the expected spread ÷ its standard error (from how stable each criterion's weight has been).",
    read: "1 = roughly a one-standard-error edge. Raise it for fewer, stronger calls.",
  },
  "prk-setups-agg": { does: "How the N×N pair verdicts become one 1..N order — the same three methods as the Ranking tab." },
  "prk-setups-market": { does: "Use VNQ's HARSI RSI quintile (vs its own history) as a regime input: in the study momentum paid in a hot REIT market and reversed in a washed-out one." },
  "prk-setups-view-rank": { does: "1..N ranking of the names from all their pair calls." },
  "prk-setups-view-pairs": { does: "Every pair: which leg to be long, the expected spread over the horizon, z, and the criteria behind it. Click a row for the detail." },
  "prk-setups-view-model": { does: "What each criterion is worth per horizon: average weight and its t-stat over every month-end of history." },
  "prk-setups-view-validate": { does: "Out-of-sample record: the model re-fit at each month-end on past data only, then judged on what happened next." },
  "prk-setups-view-log": {
    does: "The monthly log: what Setups said on each month-end, saved on the server after that day's close and never edited, scored as 1M / 2M / 3M pass.",
    read: "The 2021–today data was already used to test the model, so only months logged from now on can show whether it works.",
  },
  "prk-setups-log-start": {
    does: "Save these names and settings as a log. From then on the server writes an entry after the close on every month-end — every pair's call and the 1..N ranking — even when the app isn't open.",
    read: "The first entry is the next month-end. Earlier months can't be added from here: an entry written after the fact isn't a forward record.",
  },
  "prk-setups-log-select": { does: "Pick which saved log to show. Each log keeps its own names and settings." },
  "prk-setups-log-check": { does: "Log any finished month-end that's missing now, the same check the nightly does at 22:35 UTC. Does nothing on most days." },
  "prk-setups-log-toggle": { does: "Pause or resume this log. Logged months stay; a resumed log starts again from today, so the paused stretch stays empty." },
  "prk-setups-log-delete": { does: "Delete this log and every month it logged. This can't be undone." },
  "prk-setups-log-stat-tmb": {
    does: "Each closed month: return of the top fifth of the 1..N ranking minus the bottom fifth (vs the names' average), from the next session's close over the horizon. Averaged over the months, with the Newey-West t.",
    read: "For scale (docs/pair-setups-v2-results.md): out of sample the model averaged +53 bp at 1M over 2012–2020 (t 1.9) and about 0 bp since 2021.",
  },
  "prk-setups-log-stat-ic": { does: "Each closed month: Spearman correlation between the names' ranking score and their return over the horizon (×100). Averaged over the months." },
  "prk-setups-log-stat-spread": { does: "Each closed month: the average pair call's spread return in the call's direction (long leg minus short leg), in bp. Averaged over the months, with the Newey-West t." },
  "prk-setups-log-stat-hit": { does: "Each closed month: share of calls that made money, minus 50 % (percentage points). Averaged over the months, with the t against a coin flip." },
  "prk-setups-log-col-asof": { does: "The month-end the entry was run for: the model saw closes up to and including this day." },
  "prk-setups-log-col-logged": {
    does: "When the server wrote the entry. On time = before the next session's close (the entry price). Late = a missed night caught up after it. Back-filled = forced for a past date and kept out of the record.",
  },
  "prk-setups-log-col-names": { does: "Names that had enough price history to be scored that month. Hover for the engine version." },
  "prk-setups-log-col-status": { does: "Pending until the next session closes (the entry), open until the horizon's trading days have passed (marked to the latest close), then closed." },
  "prk-setups-log-col-calls": { does: "Pair calls that month: pairs with |z| at or above the log's call threshold." },
  "prk-setups-log-col-spread": { does: "Average spread return of that month's calls in the call's direction, entry to exit (or to the latest close while open), in bp." },
  "prk-setups-log-col-hit": { does: "Share of that month's calls that made money." },
  "prk-setups-log-col-tmb": { does: "That month's ranking: top fifth minus bottom fifth, return vs the names' average, in bp." },
  "prk-setups-log-col-ic": { does: "That month's rank IC: Spearman correlation of ranking score vs return." },
  "prk-setups-col-rank": { does: "Position in the 1..N order." },
  "prk-setups-col-side": {
    does: "Which side of their own daily MA (the run's, on dividend-adjusted closes, at the run date) the two legs are on: both above, both below, or split — and then which leg is the one above. Hover a cell for both legs' distance and percentile. The ratio chart can't show this.",
    read: "MA / pullback study: since 2021, 'ratio above its MA → long that leg' held up only with both legs above (3M +33 bp vs −47 both below, −52 split; no t above 2). Sort to group them.",
  },
  "prk-setups-col-name": { does: "The company: ticker and name of the stock this row scores." },
  "prk-setups-col-score": { does: "Mean pair verdict ×100: the average of tanh(z / 2) over every pair the name is in (+ = long in most of them)." },
  "prk-setups-col-edge": { does: "Average expected spread of this name against every other name over the horizon, in bp." },
  "prk-setups-col-long": { does: "Pairs where this name is the LONG leg with |z| at or above the call threshold." },
  "prk-setups-col-short": { does: "Pairs where this name is the SHORT leg with |z| at or above the call threshold." },
  "prk-setups-col-neutral": { does: "Pairs below the call threshold (no call)." },
  "prk-setups-col-agree": { does: "Share of this name's calls that agree with the final order (a name ranked above another is the long leg)." },
  // Chart says (docs/absolute-direction-plan.md §4): same text as every Chart says column.
  "prk-setups-col-chart": GH.chartSays(),
  "prk-setups-col-best": { does: "The pair where this name is the strongest long, and its expected spread. Click to open it in Pairs." },
  "prk-setups-col-worst": { does: "The pair where this name is the strongest short, and its expected spread. Click to open it in Pairs." },
  "prk-setups-pairs-search": { does: "Show only pairs containing this ticker." },
  "prk-setups-pairs-callsonly": { does: "Hide pairs below the call threshold." },
  "prk-setups-col-pair": { does: "Long leg (green) / short leg (red) by the model's call." },
  "prk-setups-col-pedge": { does: "Expected log spread of long minus short over the horizon, bp, from the learned weights × this pair's criteria." },
  "prk-setups-col-z": { does: "Expected spread ÷ its standard error. The call threshold applies to this." },
  "prk-setups-col-why": { does: "The criteria contributing most to this call, in bp toward the long leg." },
  "prk-setups-detail-open": { does: "Open this pair on the Pairs page (long leg first)." },
  "prk-setups-val-tmb": { does: "Each month-end: the top fifth of the ranking minus the bottom fifth, forward return over the horizon (bp), averaged; t = Newey-West." },
  "prk-setups-val-ric": { does: "Each month-end: rank correlation between the names' scores and their forward returns, averaged." },
  "prk-setups-val-cs": { does: "Each month-end: the realized spread of every call, in the direction of the call (bp), averaged." },
  "prk-setups-val-hit": { does: "Share of calls whose realized spread went the called way." },
  "prk-setups-val-pic": { does: "Each month-end: correlation between expected and realized spread across every pair, averaged." },
  "prk-setups-val-early": { does: "The same out-of-sample measures over month-ends before 2021 — the 2012–2020 period in which the study's effects held." },
  "prk-setups-val-late": {
    does: "The same out-of-sample measures over month-ends from 2021 on — the recent record. This was the untouched holdout in the v2 experiments (docs/pair-setups-v2-results.md).",
    read: "t near 0 = no edge lately, whatever the full-history numbers say.",
  },
  "prk-setups-model-col-label": { does: "The criterion, signed toward the long leg." },
  "prk-setups-model-col-w": { does: "Weight used for today's calls: the all-history average coefficient shrunk by t² / (t² + 1), in bp of expected spread per unit." },
  "prk-setups-model-col-t": { does: "Newey-West t of the average coefficient over all of history." },
  "prk-setups-model-col-pre": { does: "Average coefficient (bp) and t over month-ends before 2021." },
  "prk-setups-model-col-post": { does: "Average coefficient (bp) and t over month-ends from 2021 on." },
  "prk-setups-model-col-status": {
    does: "How the criterion behaved after 2021, for one that mattered before (|t| ≥ 1.5): flipped sign / held (same sign, t ≥ 1 since) / faded (same sign, weak since). 'New' = only significant since 2021.",
    read: "A flipped criterion still pushes today's calls the old way, because the weights average all history.",
  },

  // ── Ranking tab controls ──────────────────────────────────────────────────
  "prk-judge-ranks": {
    does: "One column per composite member with that judge's OWN rank, computed from its votes alone.",
    read: "See where Trend, Value and Revisions disagree on a name; amber = far from the composite rank.",
  },
  "prk-rankcols": {
    does: "Also rank each name inside its classification group and pool those ranks — from this same run (every group's tournament is a sub-matrix of the full verdict matrix).",
    read: "Adds Group / Rank in group / Pooled rank columns.",
  },
  "prk-rank-view-group": { does: "By group: one block per group, ranked inside it." },
  "prk-rank-view-pooled": {
    does: "Pooled: every name by its percentile within its own group — a group winner outranks a group loser whatever the groups' drift (ties by score).",
  },
  "prk-groupby": {
    does: "Group the ranking rows by a classification level (display only; scores are unchanged).",
    note: "Locked to the pairing level when the run was within-level, since names were only ranked inside their group.",
  },
  "prk-collapse-all": { does: "Collapse or expand every group block." },
  "prk-compare-snap": {
    does: "Which earlier run the Rank chg vs snapshot column compares against: the previous day's snapshot or a specific saved date.",
    read: "+ = moved up since that snapshot.",
  },
  "prk-align-head": {
    does: "Mean count of rungs (of R) agreeing with the top rung, over this name's top-decided pairs.",
    read: "Near R = every timeframe already moving the trade's way on most of its pairs; near R−1 = typically one dissenter (a pullback when it is the lowest rung); lower = counter-trend below the top rung.",
    note: "Describes state, not expected return. " + LADDER_FINDING,
  },
  "prk-group-info": { does: "Group size, best rank and average score of the names in this block." },
  "prk-send-wr-group": { does: "New Weekly Ranks list for this group: its order plus contradiction-free calls as pins." },
  "prk-wall-group": { does: "Chart Wall of this group in rank order." },

  // ── Logic Check ───────────────────────────────────────────────────────────
  "prk-cycles": {
    does: "Triangles where the verdicts go round in a circle (A ▸ B, B ▸ C, C ▸ A). Click one to see the three pairs.",
    read: "Zero cycles = the pair verdicts form a consistent ordering.",
  },
  "prk-conflicts": {
    does: "Decided pairs where the chart says X ▸ Y but Y ranks above X in the final order, plus your overrides.",
    read: "'flip' overrides the pair to agree with the order.",
  },
  "prk-override-flip": { does: "Override this pair's verdict to agree with the final order." },
  "prk-overrides-clear": { does: "Remove every override for this judge + universe." },
  "prk-override-remove": { does: "Remove this override." },
  "prk-logic-ladder-note": {
    does: "Why ladder results can show cycles: a lower rung can flip or mute a pair while leaving its neighbours alone, so transitivity is not guaranteed even for linear judges.",
  },

  // ── Validate ──────────────────────────────────────────────────────────────
  "prk-val-years": { does: "Trailing window of the walk-forward test, in years." },
  "prk-val-all": {
    does: "Run the validation once per preset on this basis and compare them in one table.",
    note: "Ignored in ladder mode — there the rung set and rules are the comparison.",
  },
  "prk-val-run": {
    does: "Walk-forward: at each rebalance date in the window, re-score every pair using only bars before that date, aggregate to a ranking, and check it against the next 1M / 3M (or 1W / 1M for hourly) realised returns.",
    read: "Rank corr. (IC) = Spearman(score, forward return). Top − bottom fifth = top-fifth minus bottom-fifth forward return, annualised. t is across rebalance dates. % periods rank corr. > 0 = share of rebalances with a positive IC.",
    note: "Ladder mode scores every rung as-of each month-end (closed bars only), combines under all three rules and each rung alone, and buckets forward pair returns by alignment.",
  },
  "prk-val-cancel": { does: "Stop the validation; nothing is recorded." },
  "prk-val-ladder-label": { does: "Ladder validation: all three rules plus each rung alone, month-end rebalances on the daily axis." },
  "prk-val-within-note": {
    does: "Each group is validated as its own tournament; rank corr. and top − bottom fifth are measured on pooled within-group percentile ranks (returns demeaned by group), so sector drift cannot masquerade as pair skill.",
  },
  "prk-val-compare": {
    does: "One row per judge / rule / rung: name-level rank corr., its t and top − bottom fifth at both horizons, pair-verdict rank corr., pair-only rank corr. and the top-10 pair book.",
    read: "Read t first: |t| ≥ 2 is the bar; most rows on this universe sit well under it.",
  },
  "prk-val-align": {
    does: "Forward pair returns in the TOP rung's direction, bucketed by how the lower rungs lined up at each rebalance — the direct test of 'trade the highest timeframe's trend'.",
    read: ALIGN_BUCKETS.map((b) => `${b.label}: ${b.hint}`).join("\n"),
    note: LADDER_FINDING,
  },
  "prk-fit": {
    does: "Walk-forward ridge fit of forward returns on the voters' as-of scores, fitting on earlier dates only, proposing new weights and signs.",
    read: "Green when the out-of-sample half confirms the fit (|t| ≥ 2).",
    note: "Fitting on ~24 monthly rebalances overfits easily; prefer presets unless OOS agrees.",
  },
  "prk-fit-apply": {
    does: "Replace the voters' weights / signs with the fitted proposal (becomes a Custom composite).",
    note: "A suggestion — read the OOS IC first.",
  },
  "prk-fit-oos": { does: "Out-of-sample IC of the fitted composite: each date's weights were fitted on earlier dates only." },
  "prk-val-members": { does: "Each voter validated alone, so you can see which member carries (or drags) the composite." },

  // ── Calls ─────────────────────────────────────────────────────────────────
  "prk-calls-view-calls": { does: "Strongest combined calls, with each rung's verdict and the alignment badge." },
  "prk-calls-view-pullbacks": {
    does: "Entry list: the top rung is decided and the lowest rung currently opposes it — the classic 'trade the higher-timeframe trend on the lower-timeframe pullback' setup.",
    note: CLASSIC_FINDING,
  },
  "prk-call-min": { does: "Hide calls whose combined |score| is below this." },
  "prk-call-max": { does: "Show at most this many calls." },
  "prk-calls-min-align": {
    does: "Keep calls whose rungs agree with the top rung at least this many times (of R).",
    read: "Default R−1 = at most one dissenter. R/R = full agreement only.",
  },
  "prk-call-align": {
    does: "Rungs agreeing with the top rung for this pair, of R. Green = all; amber 'pullback' = the lowest rung opposes the top; grey = two or more dissent.",
    note: "Agreement describes the state of the move, not its odds: aligned pairs and pullbacks both validated near zero on this universe (2026-11-04).",
  },
  "prk-pullback-align": { does: "The top rung is decided and the lowest rung currently points the other way." },
  "prk-rung-bars": { does: "Each rung's verdict as a bar (top rung first): height = |s|, green / red = direction, grey = neutral. Hover for the values." },
  "prk-send-wr": {
    does: "Create a new Weekly Ranks list seeded with this order, with the contradiction-free calls as pins. Within-level runs create one list per group.",
    note: "Weekly Ranks is a manual conviction ranking; this only pre-fills it.",
  },
  "prk-open-wall": { does: "Create a Chart Wall in this ranked order (one wall per group for within-level runs) and open Walls." },
  "prk-send-wr-pooled": { does: "ONE Weekly Ranks list in the pooled individual order (percentile within group), intra-group calls as pins." },
  "prk-wall-pooled": { does: "One Chart Wall in the pooled individual order." },
  "prk-wr-select": { does: "Pick a Weekly Ranks ranking (your Book or a basket you have ranked) to compare with this one: shared names, rank correlation and the biggest disagreements." },

  // ── Pair detail ───────────────────────────────────────────────────────────
  "prk-detail-rungs": { does: "Each rung's own verdict for this pair (top rung first) and how many agree with the top." },
  "prk-detail-swap": { does: "Flip numerator and denominator (B/A instead of A/B)." },
  "prk-detail-trust-a": { does: "Override the verdict in favour of the first leg; the ranking and Logic Check use the override until removed." },
  "prk-detail-trust-b": { does: "Override the verdict in favour of the second leg; the ranking and Logic Check use the override until removed." },
  "prk-detail-unoverride": { does: "Drop the manual override and go back to the judges' verdict." },
  "prk-detail-open-pairs": { does: "Open this pair on the Pairs page with the full indicator set." },
  "prk-detail-close": { does: "Close the pair detail." },
  "prk-detail-why": { does: "Each voter's contribution to this pair's score: judge × weight, green = favours the first leg." },
};

// ── Explainers ("?" popovers) ───────────────────────────────────────────────
export const PRK_EXPLAINERS: ExplainerCatalog = {
  "prk-mode": {
    title: "Single vs ladder, and the three ladder rules",
    intro: "Single: one frequency, that verdict is final. Ladder: one verdict per rung, combined top-down. The top rung always sets direction; the rule only decides how the lower rungs change the score once the top has decided (|s| ≥ τ, conf ≥ floor).",
    rows: [
      { label: "Ladder", does: "Top rung's score as-is. Lower rungs are ignored unless the top is undecided, then the verdict falls through to the next rung with an opinion.", reads: "The highest timeframe with an opinion decides." },
      { label: "Confluence", does: "Top rung's strength plus each lower rung's strength when it points the same way; counter-trend rungs add 0. Divided by the rung count, capped at 1.", reads: "Lower rungs can only add in the trend's direction." },
      { label: "Stack", does: "Top rung's score × (aligned rungs ÷ rungs). With W▸D▸H one dissenter leaves ⅔, two leave ⅓.", reads: "Strength × how many timeframes agree." },
    ],
    finding: LADDER_FINDING + " Ladder and Stack order fully-aligned pairs identically; Stack demotes pairs with a dissenting rung, Confluence promotes pairs where every rung already confirms.",
    more: "docs/pair-rank-mtf-plan.md §1, §8, §9",
  },
  "prk-align-head": {
    title: "What Rungs agreeing measures",
    intro: "Per pair: how many of the R rungs (top included) are decided and share the top rung's sign; 0 when the top rung is itself neutral. Per name (this column): the mean over the name's top-decided pairs.",
    rows: [
      { label: "R/R", does: "Weekly, daily and hourly all favour the same leg.", reads: "Every timeframe already in gear — entry may be chasing an extended move." },
      { label: "R−1, lowest opposed", does: "All agree except the lowest rung, which is neutral or against. Badged 'pullback'.", reads: "The classic buy-the-dip picture." },
      { label: "R−1, middle dissents", does: "One dissenter that is not the lowest rung (3+ rungs only).", reads: "Mixed." },
      { label: "≤ R−2", does: "Two or more lower rungs neutral or opposed.", reads: "Counter-trend below the top rung." },
    ],
    finding: "Under the Ladder rule Rungs agreeing does not touch the score at all — it is pure context. Under Confluence and Stack it is what scales the score. " + LADDER_FINDING,
    more: "docs/pair-rank-mtf-plan.md §1, §8",
  },
  "prk-ladder-classic": {
    title: "The trend ▸ pullback button",
    intro: "One click configures the textbook multi-timeframe setup.",
    rows: [
      { label: "Top rung", does: "Judges = Ride relative strength: ratio momentum, MA trend, higher highs, Donchian.", reads: "Which way is the weekly trend?" },
      { label: "Lowest rung", does: "Judges = Fade the extreme: z-score reversion, percentile reversion, inverted RSI.", reads: "Is the short-term stretched against that trend?" },
      { label: "Rule", does: "Confluence, so the lowest rung's fade vote adds strength only when it points with the top rung's trend and counts 0 against it.", reads: "Enter on the pullback, never against the trend." },
    ],
    finding: CLASSIC_FINDING,
    more: "docs/pair-rank-mtf-plan.md §9",
  },
  "prk-aggregation": {
    title: "Folding pair verdicts into a ranking",
    rows: [
      { label: "Mean margin", does: "Confidence-weighted mean of the name's pair scores.", reads: "Smooth; rewards winning by a lot." },
      { label: "Copeland (W−L)", does: "(wins − losses) / (N−1) over decided pairs only.", reads: "Robust to one huge margin; ignores how much." },
      { label: "Bradley–Terry", does: "Latent log-strength fitted so P(A beats B) matches the soft pair scores (conf-weighted).", reads: "Most tournament-consistent order." },
    ],
    finding: "All three agree on clear cases and differ where margins are lopsided or many pairs are neutral. Validate uses whichever is selected.",
  },
  "prk-combine": {
    title: "Combining the voters into one pair score",
    rows: COMBINE_RULES.map((r) => ({ label: r.label, does: r.hint })),
    finding: "min agree and vote τ apply on top of the rule: a pair goes neutral when too little voting weight agrees, and small votes count as abstaining.",
  },
  "prk-preset": {
    title: "Judge presets",
    intro: "Each preset is a composite of voters with weights; '− fade' bets against a judge's natural reading.",
    rows: JUDGE_PRESETS.map((p) => ({
      label: p.label,
      does: p.question,
      reads: p.specs.map((s) => `${getJudge(s.id)?.label ?? s.id} ×${s.weight}${s.sign < 0 ? " (fade)" : ""}`).join(", ") + ` · τ ${p.tau} · conf ≥ ${p.confMin}`,
    })),
    finding: "Validated 2026-11-04 on 73 REITs / 2 y: no preset ranked this universe with |t| ≥ 2 at 1M; use Validate › compare all presets to re-check as data accrues.",
  },
  "prk-val-run": {
    title: "Reading the Validate table",
    rows: [
      { label: "Rank corr. fwd {h}", does: "Spearman rank correlation (IC) between the as-of score and the next period's realised return, averaged over rebalance dates.", reads: "Sign = direction right; |IC| 0.05 is decent for a cross-section this small." },
      { label: "Rank corr. t {h}", does: "Mean IC divided by its standard error across rebalance dates.", reads: "|t| ≥ 2 is the bar." },
      { label: "% periods rank corr. > 0", does: "Share of rebalance dates with IC > 0.", reads: "Consistency, not size." },
      { label: "Top − bottom fifth {h}, ann. %", does: "Top-fifth minus bottom-fifth forward log return, annualised.", reads: "What a long/short book of the ranking would have made." },
      { label: "Pair-verdict rank corr.", does: "IC of the pair verdicts against the ratio's own forward move.", reads: "Pair-level skill before aggregation." },
      { label: "Pair-only rank corr.", does: "IC of the pair-only part of the verdict, with each name's drift removed.", reads: "≈ 0 means the composite is just ranking names, not pairs." },
      { label: "Top-10 pair book, ann. %", does: "A name-capped book of the ten strongest direct pair verdicts, annualised.", reads: "The Calls tab as a strategy." },
      { label: "% not explained by name rank", does: "Share of verdict variance one score per name can't reproduce.", reads: "≈ 0 = the pair list just restates the name ranking." },
    ],
    finding: "Within-level runs measure IC on pooled within-group percentile ranks (returns demeaned by group) so sector drift cannot pass as pair skill.",
    more: "docs/pair-rank-plan.md · docs/pair-rank-mtf-plan.md §8",
  },
};

registerHints(PRK_HINTS, PRK_EXPLAINERS, HINT_PAGE);
