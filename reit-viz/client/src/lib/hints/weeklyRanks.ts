// Weekly Ranks control hints (docs/control-hints-plan.md, T4). Keyed by
// data-testid; per-row testids (`wr-up-${t}`, `wr-pin-del-${a}-${b}`) are keyed by
// their base. Semantics: lib/convictionGraph (pins, ties, closure, snap, duel),
// docs/conviction-ranking-plan.md.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";
import { directionHint } from "@/lib/directionColumns";

export const HINT_PAGE: HintPageSpec = {
  routes: ["weekly-ranks"],
  name: "Weekly Ranks", prefix: "wr",
  files: [
    "client/src/pages/WeeklyRanks.tsx", "client/src/pages/weeklyRanks/HistoryView.tsx", "client/src/pages/weeklyRanks/ScorecardView.tsx",
    "client/src/pages/weeklyRanks/RankSourcePicker.tsx", "client/src/pages/weeklyRanks/OverTimeView.tsx", "client/src/pages/weeklyRanks/GroupsView.tsx",
    "client/src/pages/weeklyRanks/VsModelsView.tsx",
  ],
};

const RET = "Price return from daily closes (dividends excluded), entered at the close on the date (or the last trading day before it).";

const PIN = "A pin is a call you stand behind: A ▸ B means A must rank above B. Pins are the only thing that can contradict each other; the drag order never can.";

export const WR_HINTS: HintCatalog = {
  // ── What is ranked ────────────────────────────────────────────────────────
  "wr-source": {
    does: "Pick what to rank: your Long/Short Book (all, longs or shorts), one of your saved baskets, or an auto basket. Its names are the names ranked here.",
    note: "Each one keeps its own ranking (order, calls, notes, snapshots, history), shared by the Bloomberg and FactSet modes. Just looking at a basket doesn't create a ranking; ranking it does.",
  },
  "wr-source-search": { does: "Filter the list by name; matching auto-basket groups open by themselves." },
  "wr-source-opt": { does: "Rank this one. The purple tag says it has a ranking already (and how many calls, and the last snapshot); the number is how many names it holds." },
  "wr-source-group": { does: "Open or close this group of auto baskets." },
  "wr-source-new-name": { does: "Name for a new, empty saved basket to rank (Enter creates it)." },
  "wr-source-new": { does: "Create an empty saved basket with this name and switch to it; then add tickers with the box on the toolbar.", note: "A name already taken gets “(ranked)” added." },
  "wr-save-basket": {
    does: "Copy this auto basket's names into a new saved basket of your own and move the ranking to it, so you can add and remove names.",
    note: "An auto basket's names follow its group, so they can't be edited here.",
  },
  "wr-recreate-basket": { does: "This ranking's basket was deleted: make a new saved basket of the ranked names and attach the ranking to it." },
  "wr-delete-ranking": { does: "Delete this ranking (order, calls, notes, snapshots and history). The basket or Book itself stays.", note: "Asks first; no undo." },
  "wr-add-side-long": { does: "Ranking the whole Book: names you add join the long side." },
  "wr-add-side-short": { does: "Ranking the whole Book: names you add join the short side." },
  "wr-universe-hidden": { does: "Names in this ranking that the app-wide universe filter leaves out. They are hidden here but keep their ranks; clear the filter to see them." },

  // ── Views ─────────────────────────────────────────────────────────────────
  "wr-view-rank": { does: "The ranked table: drag or arrow rows into order, pin and tie from the row, with the quick duel and your calls on the right." },
  "wr-view-duel": { does: "Full-screen pairwise duels: the engine serves the least-determined pair each time; answer with ← → T S U on the keyboard." },
  "wr-view-changes": { does: "Week-over-week diff of the current order against the comparison point (by default the ranking a week ago): total places moved, rank correlation, new and dropped names, and the movers table." },
  "wr-view-trend": { does: "Over time: every name's rank at every recorded point (each day the order changed, every snapshot, and today) as a chart, plus a table of best, worst and average rank." },
  "wr-view-groups": { does: "Groups: is a sector, subindustry, country, tag or Book side ranked above or below the rest? Average percentile, tilt z, a head-to-head matrix and each group over time." },
  "wr-view-history": { does: "Recall what you thought and when: every saved snapshot in full, the calls in force then, a pair lookup (when did I prefer A over B?) and the log of every call made or retracted." },
  "wr-view-models": { does: "Your order next to the app's automated rankings (the Rank Matrix models): how closely each one agrees with you today and over time, where you differ most, and which ranked your names better afterwards." },
  "wr-view-scorecard": { does: "Did it work? Each saved ranking scored on what its names did afterwards (top vs bottom, rank IC, pairs right), and every A-over-B call scored from the day you made it (hit rate)." },

  // ── Book ──────────────────────────────────────────────────────────────────
  "wr-add-input": {
    does: "Type tickers (several at once: spaces or commas) and press Enter to add them to what you are ranking: the saved basket, or your Long/Short Book. They land at the bottom, to be placed.",
    note: "This edits the basket or Book itself, so other pages see the change too.",
  },
  "wr-add-btn": { does: "Add the typed tickers to the basket or Book being ranked." },
  "wr-seed-group": {
    does: "Pick a classification group and add its names to the basket or Book being ranked.",
    note: "It adds names once; it doesn't follow the group afterwards. Names outside the workbook still show their classification.",
  },
  "wr-seed-apply": { does: "Add every name in the chosen group to the basket or Book, at the bottom, to be placed." },
  "wr-committed-pct": {
    does: "Share of all C(N, 2) pairs you have explicitly pinned or tied.",
    read: "Rises only with direct calls; implied calls do not count here.",
  },
  "wr-determined-pct": {
    does: "Share of all pairs settled by your calls, directly or by transitivity (A ▸ B and B ▸ C settles A ▸ C).",
    read: "100 % = your calls pin down the whole order; the duel then has nothing to ask.",
  },
  "wr-snap-btn": {
    does: "Reorder to the arrangement closest to your current order that honors every pin and groups every tie (a topological sort tie-broken by your positions).",
    note: "Disabled when the order already satisfies every call, or when the pins contradict each other (retract one first).",
  },
  "wr-export": { does: "Download the ranked list as CSV: rank, ticker, name, last-week rank, Δ (rows as filtered)." },
  "wr-open-wall": { does: "Create a Chart Wall whose tiles follow this order, then open Walls." },

  // ── Snapshots ─────────────────────────────────────────────────────────────
  "wr-snapshot-select": {
    does: "What the Prior rank, Places moved and Trend columns, the Changes view and the Groups view's Δ compare against.",
    read: "Default = the ranking a week ago (recorded automatically each day the order changes); before a week of history exists, the latest snapshot.",
  },
  "wr-snapshot-delete": { does: "Delete the snapshot currently being compared against (no undo)." },
  "wr-snapshot-name": { does: "Name for the snapshot about to be saved (blank = 'Week of <date>')." },
  "wr-snapshot-date": {
    does: "The date the snapshot is dated. Defaults to today; set an earlier date to record a ranking you made before (e.g. from an old spreadsheet).",
    note: "An earlier date marks the snapshot 'backdated'. The Scorecard scores it from that date. Its calls still count only from the day you save it.",
  },
  "wr-snapshot-save": {
    does: "Save the current order, pins and ties (with their dates and notes) as a named, dated snapshot of this ranking.",
    note: "Two different rankings saved the same day get different ids; saving the identical ranking twice overwrites.",
  },
  "wr-groupby": {
    does: "Cluster the table by a classification level, country, exchange or tag column (incl. the Book's Long / Short), keeping each name's overall rank; groups are ordered by their best-ranked member.",
    read: "Also sets the level the Groups view compares. Column filters hide rows but never change ranks.",
  },
  "wr-collapse-all": { does: "Collapse or expand every classification group at once." },
  "wr-pin-cancel": { does: "Disarm the pending pin without asserting anything." },
  "wr-tie-cancel": { does: "Disarm the pending tie without asserting anything." },

  // ── Rank table ────────────────────────────────────────────────────────────
  "wr-col-rank": { does: "Current rank, 1 = highest conviction. Drag the grip or use the arrows to change it." },
  "wr-col-ticker": { does: "Ticker, with badges: ≈n = indifference tier n (amber 'gap' when its members are not contiguous), ⟳ = in a contradiction cycle, ⚠ = placed against one of your pins." },
  "wr-col-name": { does: "Company name." },
  "wr-col-sector": { does: "Narrowest classification the data carries for the name." },
  "wr-col-lw": { does: "Rank in the comparison snapshot (by default the latest, e.g. last week); blank for names not ranked then." },
  "wr-col-delta": {
    does: "Places moved since the comparison snapshot (+ = moved up), counted among names ranked both times: both orders are re-ranked over just those names, then diffed, so an add or drop does not shift everyone below it. New = not in the snapshot.",
    read: "Same number as the Changes view's movers table and its Total places moved. Can differ from Prior rank − Rank now when names were added or dropped.",
  },
  "wr-col-chart": directionHint(),
  "wr-against-toggle": { does: "Shows only the names your ranking puts on the opposite side from their own chart — in your top fifth (or held long in the Book) while the chart says Down, or in your bottom fifth (or short) while it says Up.", read: "Click again to show every name. The same filter is in the Chart says column's filter menu as \"Against the chart\".", note: "The chart reading is a trend state, not a forecast (see the Chart says column hover for its record) — a flag to look again, not a verdict on your call." },
  "wr-col-trend": { does: "The name's rank over the last 12 recorded points (#1 at the top). Green = it has climbed, red = it has fallen." },
  "wr-col-move": { does: "Nudge the row one place up or down (drag-and-drop also works)." },
  "wr-col-calls": { does: "Row actions: flag = pin this name over another, ≈ = tie it with another (same tier), × = remove it from the basket or Book." },
  "wr-up": { does: "Move this name one rank up." },
  "wr-down": { does: "Move this name one rank down." },
  "wr-pin-from": {
    does: "First click arms this name as the winner; clicking another row's flag then asserts winner ▸ that name. Click the same flag again to disarm.",
    read: PIN,
  },
  "wr-tie-from": {
    does: "First click arms this name; clicking another row's ≈ asserts the two are indifferent (same tier). Click again to disarm.",
    note: "A tie plus a strict pin between the same two names is a contradiction.",
  },
  "wr-remove": {
    does: "Take this name out of the basket or Book being ranked and drop every pin and tie that involves it.",
    note: "Removing from the Book asks first; the Book's own history log records it.",
  },

  // ── Right rail ────────────────────────────────────────────────────────────
  "wr-duel-a": { does: "Assert the left name over the right one (left ▸ right) and move on to the next least-determined pair." },
  "wr-duel-b": { does: "Assert the right name over the left one (right ▸ left)." },
  "wr-pin-del": { does: "Retract this pin; the order itself does not move.", note: "The call log keeps a record of it (History view); the Scorecard still scores it from the day you made it." },
  "wr-tie-del": { does: "Retract this tie.", note: "The call log keeps a record of it." },
  "wr-pin-date": { does: "When you made this call. 'by <date>' = made before calls were dated, first seen in the snapshot of that date." },
  "wr-tie-date": { does: "When you made this tie. 'by <date>' = made before calls were dated, first seen in the snapshot of that date." },
  "wr-pin-note-btn": { does: "Write down why you made this call. It is kept with the call, in snapshots and in the call log." },
  "wr-tie-note-btn": { does: "Write down why these two are a tie." },
  "wr-pin-note": { does: "The reason for this call. Enter or click away saves; Esc cancels." },
  "wr-tie-note": { does: "The reason for this tie. Enter or click away saves; Esc cancels." },

  // ── Duel view ─────────────────────────────────────────────────────────────
  "wr-duel-pick-a": { does: "Prefer the left name: pins it over the right one (← on the keyboard)." },
  "wr-duel-pick-b": { does: "Prefer the right name: pins it over the left one (→)." },
  "wr-duel-tie": { does: "Call the pair indifferent (same tier); they will be grouped on snap (T)." },
  "wr-duel-skip": { does: "Pass on this pair for now; it is excluded from the duel queue until skips are reset (S)." },
  "wr-duel-undo": { does: "Retract the last duel answer, pin or tie (U)." },
  "wr-duel-reset-skips": { does: "Put every skipped pair back into the duel queue." },
  "wr-duel-apply": { does: "Snap the order to your calls (closest arrangement honoring every pin and tie) and return to the Rank view.", note: "Disabled when the order already honors every call or the pins contradict." },

  // ── Changes view ──────────────────────────────────────────────────────────
  "wr-mv-ticker": { does: "Ticker of a name in the current order." },
  "wr-mv-name": { does: "Company name." },
  "wr-mv-last": { does: "Rank at the comparison point; blank (—) for names new since then." },
  "wr-mv-now": { does: "Rank in the current order; blank (—) for names dropped since the snapshot." },
  "wr-mv-delta": {
    does: "Places moved since the snapshot (+ = moved up), counted among names ranked both times: both orders are re-ranked over just those names, then diffed, so an add or drop does not shift everyone below it. New = not in the snapshot; Dropped = in the snapshot but not ranked now.",
    read: "Same number as the Rank view's Places moved column. Can differ from Prior rank − Rank now when names were added or dropped. Default order: biggest move either way first; New and Dropped rows sort last.",
  },
  "wr-churn": {
    does: "Total places moved: the sum of |rank change| across names ranked both now and in the snapshot (re-ranked over just those names, the same Places moved used in both tables).",
    read: "0 = the same order. Adds and drops do not count.",
  },
  "wr-spearman": {
    does: "Rank correlation (Spearman) between the current order and the snapshot, over names in both.",
    read: "1 = same order, 0 = unrelated, negative = largely reversed.",
  },
  "wr-entered-count": { does: "Names in the current order that were not in the snapshot." },
  "wr-dropped-count": { does: "Names in the snapshot that are no longer in the current order (listed below the table)." },

  // ── Over time view ────────────────────────────────────────────────────────
  "wr-ot-mode-rank": { does: "Plot each name's rank (#1 at the top)." },
  "wr-ot-mode-pct": { does: "Plot each name's percentile (100 = top, 0 = bottom): fair when the number of names changed over time." },
  "wr-ot-color": { does: "Colour the drawn lines by a classification group instead of one colour per name." },
  "wr-ot-chip": { does: "A drawn name; click to take it off the chart. Click a table row to add a name." },
  "wr-ot-top10": { does: "Draw your current top 10." },
  "wr-ot-clear": { does: "Draw no names (the faint field stays); then click rows to pick." },
  "wr-ot-col-ticker": { does: "Ticker. Click the row to draw or hide its line." },
  "wr-ot-col-name": { does: "Company name." },
  "wr-ot-col-now": { does: "The name's rank in your current order." },
  "wr-ot-col-best": { does: "Best (highest) rank at any recorded point." },
  "wr-ot-col-worst": { does: "Worst (lowest) rank at any recorded point." },
  "wr-ot-col-avg": { does: "Average rank across the recorded points it was ranked in." },
  "wr-ot-col-top": { does: "How many recorded weeks it sat in your top 10." },

  // ── Groups view ───────────────────────────────────────────────────────────
  "wr-g-col-group": { does: "The group (pick the level with “group by”). Click a row to list its names and ranks." },
  "wr-g-col-count": { does: "Names of this group in the ranking." },
  "wr-g-col-avg": { does: "Average rank of the group's names." },
  "wr-g-col-median": { does: "Median rank of the group's names." },
  "wr-g-col-pct": { does: "Average percentile (100 = top of the ranking, 0 = bottom, 50 = middle of the pack)." },
  "wr-g-col-topq": { does: "Share of the group's names in the top quarter of the ranking." },
  "wr-g-col-botq": { does: "Share of the group's names in the bottom quarter." },
  "wr-g-col-best": { does: "The group's best rank." },
  "wr-g-col-worst": { does: "The group's worst rank." },
  "wr-g-col-z": {
    does: "Tilt z: how far the group's average rank sits from where randomly placed names would sit, in standard errors.",
    read: "+2 or more = clearly ranked above the rest; −2 or less = clearly below; in between = could be chance. None for a one-name group or one holding every name.",
  },
  "wr-g-col-delta": { does: "Change in average percentile since the comparison point (+ = the group moved up). New = no names in it then." },
  "wr-g-chip": { does: "Draw or hide this group's line on the over-time chart (average percentile at each recorded point)." },

  // ── History view ──────────────────────────────────────────────────────────
  "wr-hist-asof": { does: "Jump to the latest snapshot dated on or before this date: your ranking as it stood then." },
  "wr-hist-snap": { does: "Open this snapshot: its full ranking, how each name has moved since, and the calls in force then.", read: "ρ vs now = rank correlation between that ranking and your current order (1 = same order)." },
  "wr-hist-rename": { does: "Rename this snapshot." },
  "wr-hist-rename-input": { does: "New name for the snapshot; Enter saves, Esc cancels." },
  "wr-hist-rename-save": { does: "Save the new snapshot name." },
  "wr-hist-compare": { does: "Use this snapshot as the baseline for the Prior rank and Places moved columns and the Changes view." },
  "wr-hist-restore": { does: "Replace your current order with this snapshot's order. Names added since go to the bottom; names no longer in the list are skipped.", note: "Your calls are not changed, so the order may now conflict with some of them (amber rows)." },
  "wr-hist-csv": { does: "Download this snapshot as CSV: rank then, ticker, name, rank now, places moved since." },
  "wr-hist-delete": { does: "Delete this snapshot (asks first; no undo)." },
  "wr-hist-col-then": { does: "The name's rank in this snapshot." },
  "wr-hist-col-ticker": { does: "Ticker of a name ranked in this snapshot." },
  "wr-hist-col-name": { does: "Company name." },
  "wr-hist-col-now": { does: "The name's rank in your current order; — when it is no longer ranked." },
  "wr-hist-col-delta": { does: "Places moved from this snapshot to now (+ = moved up), among names ranked both times — the same measure as the Changes view. Dropped = no longer ranked." },
  "wr-hist-pair-a": { does: "First name of the pair to look up." },
  "wr-hist-pair-b": { does: "Second name of the pair to look up.", read: "The result shows your call between them now (direct, implied or none), every call on record between them, and who ranked higher in each snapshot." },
  "wr-hist-log-filter": { does: "Show only log entries whose tickers or note contain this text." },
  "wr-hist-log-csv": { does: "Download the call log (as filtered) as CSV: when, call, made / retracted, source, note." },

  // ── Scorecard view ────────────────────────────────────────────────────────
  "wr-sc-horizon": { does: "How long after each snapshot / call to measure returns: up to the latest close, or a fixed number of trading days (1 week = 5, 1 month = 21, 3 months = 63, 6 months = 126, 1 year = 252).", note: "A snapshot or call younger than the horizon is not scored yet." },
  "wr-sc-bucket": { does: "How many names make up the top and bottom of each ranking for the spread: a fixed 5 or 10, or a fifth / third of the names priced.", note: "Never more than half the names." },
  "wr-sc-snaps-scored": { does: "Snapshots old enough for the horizon and with at least two priced names, out of all saved snapshots." },
  "wr-sc-avg-spread": { does: "Average of the snapshots' spreads (top-bucket return minus bottom-bucket return).", read: "Positive = your top names beat your bottom names on average." },
  "wr-sc-avg-ic": { does: "Average rank IC across the scored snapshots.", read: "+1 = every ranking exactly right, 0 = no better than random, −1 = reversed. 0.05–0.10 sustained is already useful." },
  "wr-sc-pos-share": { does: "Share of scored snapshots whose top bucket beat their bottom bucket." },
  "wr-sc-col-date": { does: "The date the ranking is dated (backdated = recorded later with an earlier date)." },
  "wr-sc-col-name": { does: "Snapshot name. Click a row to see its per-name returns and return by fifth below." },
  "wr-sc-col-n": { does: "Names with a price at both ends of the window, out of the names in the snapshot.", read: "'too recent' = the horizon hasn't passed yet." },
  "wr-sc-col-top": { does: "Average return of your top-ranked names (bucket size from Buckets).", read: RET },
  "wr-sc-col-bottom": { does: "Average return of your bottom-ranked names.", read: RET },
  "wr-sc-col-spread": { does: "Top return minus bottom return: what a long-top / short-bottom book would have made.", read: "Positive = the ranking worked." },
  "wr-sc-col-ic": { does: "Rank IC: Spearman correlation between your order and the order of returns over the window.", read: "+1 = exactly right, 0 = random, −1 = reversed." },
  "wr-sc-col-pairs": { does: "Of every pair of names in the ranking, the share where the one you ranked higher did better.", read: "50% = coin flip. Equal returns count half." },
  // ── Vs models ─────────────────────────────────────────────────────────────
  "wr-vm-run": { does: "Run every Rank Matrix model on this ranking's names (about a minute; each in its own worker) and save today's readings. The first run also rebuilds past month-ends from each model's own history.", note: "Each model uses the settings its own page last used, as Rank Matrix does. You don't have to press it: the server also runs every ranking with 5+ names each trading night after the close, with the settings of your last run. The latest reading for a day wins." },
  "wr-vm-cancel": { does: "Stop the run; nothing is saved." },
  "wr-vm-ot-chip": { does: "Show or hide this model's line on the chart. Level proximity starts hidden: it isn't a bullish or bearish view. Your HARSI pullback is shown but isn't in the consensus." },
  "wr-vm-horizon": { does: "How long after each reading to measure returns. A reading is scored only once the window has passed." },
  "wr-vm-bucket": { does: "How many names count as the top and the bottom when working out the spread (a fixed count, or a share of the names priced)." },
  "wr-vm-col-ticker": { does: "Ticker of a name in this ranking." },
  "wr-vm-col-name": { does: "Company name." },
  "wr-vm-col-you": { does: "Your rank now (1 = top), as on the Rank view." },
  "wr-vm-col-consensus": { does: "The models' consensus rank of your names: the average percentile of the directional models (Level proximity and your HARSI pullback aren't counted), ranked.", read: "Green = the consensus's top fifth, red = its bottom fifth." },
  "wr-vm-col-chart": directionHint(),
  "wr-vm-col-gap": { does: "Consensus rank minus your rank, over the names both rank.", read: "+ = you rank it higher than the models do; − = lower. Bold = a big gap (a quarter of the names or more)." },
  "wr-vm-col-daily": { does: "Your names in the order of your Daily Ranks list, which compares every pair after each close: 1 = beats the others by the most.", read: "Green = its top fifth of your names, red = its bottom fifth. Hover for the place on the whole list.", note: "Unproven, like the models: its track record is on the Daily Ranks page." },
  "wr-vm-daily-list": { does: "Which saved Daily Ranks list to compare your order with.", read: "Only lists holding at least five of these names are offered." },
  "wr-vm-col-strength": { does: "Technical strength (Trend Template, relative strength, MA slope, timeframes up): that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-earnings": { does: "Earnings momentum (latest print's reaction, surprise, drift, guidance; workbook names only): that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-pca": { does: "PCA cheapness: how cheap the name is against its PCA factors (residual s-score, cheapest first): that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-seasonal": { does: "Seasonal: the better seasonal month ahead versus peers: that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-analogs": { does: "Analogs: returns after the name's own past look-alike setups, versus normal: that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-signal": { does: "Live signal: a live long signal with a strong walk-forward record (short signals rank low): that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-regime": { does: "Macro regime: how the name did versus its subindustry in today's macro regime before: that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth." },
  "wr-vm-col-level": { does: "Level proximity: how close the name is to its nearest support (in ATR): that model's rank of your names, 1 = the one it likes most, among the names it scores.", read: "Green = its top fifth, red = its bottom fifth. Not a bullish or bearish view, so it isn't in the consensus." },
  "wr-vm-col-harsi": { does: "Your HARSI pullback on the name's own chart, as the Book's Find reads it: the weekly HARSI back near 0 after a high and turning green, the trend holding (above the 20-week EMA, or the EMAs rising), the daily HARSI at or below 0. A quarter for each part of the long setup, minus a quarter for each of the short's. That model's rank of your names, 1 = the most of the long setup.", read: "Green = its top fifth, red = its bottom fifth. Shown, not in the consensus: its own test on names found no record (too rarely in setup to test).", note: "Past month-ends are read on the research bars the other models use; today's on the candles Charts draws." },
  "wr-vm-sc-col-model": { does: "The model your ranking is scored against (Consensus = the models' average)." },
  "wr-vm-sc-col-dates": { does: "Readings old enough for the window, at most one a week, with at least 4 names both you and the model ranked and priced." },
  "wr-vm-sc-col-yspread": { does: "Your order's top-bucket return minus bottom-bucket return, averaged over the dates, on the names the model also scored.", read: RET },
  "wr-vm-sc-col-mspread": { does: "The same for the model's order of the same names over the same windows.", read: "Higher than yours = the model ranked these names better." },
  "wr-vm-sc-col-yic": { does: "Rank correlation between your order and the returns that followed, averaged over the dates.", read: "+1 = exactly right, 0 = no skill, −1 = reversed." },
  "wr-vm-sc-col-mic": { does: "The same rank correlation for the model's order." },
  "wr-vm-sc-col-won": { does: "On how many of the dates your spread beat the model's (same names, same window)." },
  "wr-sc-quintiles": { does: "Average return of each fifth of the ranking: Q1 = your top fifth … Q5 = your bottom fifth.", read: "A ranking that works slopes down from Q1 to Q5." },
  "wr-sc-ncol-rank": { does: "The name's rank in the selected snapshot." },
  "wr-sc-ncol-ticker": { does: "Ticker of a priced name in the selected snapshot." },
  "wr-sc-ncol-name": { does: "Company name." },
  "wr-sc-ncol-ret": { does: "The name's return over the window.", read: RET },
  "wr-sc-ncol-excess": { does: "Return minus the average return of all priced names in the snapshot." },
  "wr-sc-ncol-now": { does: "The name's rank in your current order." },
  "wr-sc-calls-scope": { does: "Score every call ever made (retracted ones too, each from the day made), or only the calls you hold now." },
  "wr-sc-calls-scored": { does: "Calls old enough for the horizon with both names priced, out of the calls in scope." },
  "wr-sc-hit-rate": { does: "Share of scored calls where the name you preferred did better than the other one.", read: "50% = coin flip. Exact dead heats are left out." },
  "wr-sc-avg-diff": { does: "Average of (preferred name's return − other name's return) across scored calls." },
  "wr-sc-ccol-date": { does: "The day you made the call. '(by)' = made before calls were dated; dated by the first snapshot that holds it." },
  "wr-sc-ccol-a": { does: "The name you preferred (ranked above)." },
  "wr-sc-ccol-b": { does: "The name you preferred it over." },
  "wr-sc-ccol-aRet": { does: "The preferred name's return from the day of the call.", read: RET },
  "wr-sc-ccol-bRet": { does: "The other name's return over the same window.", read: RET },
  "wr-sc-ccol-diff": { does: "Preferred return minus other return.", read: "Positive = the call was right." },
  "wr-sc-ccol-hit": { does: "Whether the preferred name did better. — = not scored yet (too recent or no price)." },
  "wr-sc-ccol-status": { does: "Live = you still hold the call; Retracted = taken back or dropped (with the date)." },
  "wr-sc-ccol-note": { does: "The reason you wrote down for the call." },
};

export const WR_EXPLAINERS: ExplainerCatalog = {
  "wr-view": {
    title: "Rank · Duel · Changes · Over time · Groups · History · Scorecard · Vs models",
    intro: "The order is what you present (always a valid total order); the pins are the calls you commit to. The engine checks that the order is a linear extension of your pins and that the pins contain no cycle. Every call is dated when you make it and logged when you retract it.",
    rows: [
      { label: "Rank", does: "Drag rows into order; flag to pin, ≈ to tie, × to remove; quick duel and your calls (with dates and notes) on the right.", reads: "Amber row = placed against a pin; red = in a contradiction cycle." },
      { label: "Duel", does: "Answer the least-determined pair repeatedly; implied pairs are never asked.", reads: "Progress = determined pairs ÷ all pairs." },
      { label: "Changes", does: "Diff against a week ago (or a snapshot you pick): total places moved, rank correlation, new / dropped names, movers.", reads: "Needs a week of history or a saved snapshot." },
      { label: "Over time", does: "Each name's rank at every recorded point: a chart plus best / worst / average.", reads: "Points: each day the order changed, every snapshot, and today." },
      { label: "Groups", does: "Each group's average percentile and tilt z, head-to-head between groups, and each group over time.", reads: "Tilt z beyond ±2 = the group really is ranked above / below the rest." },
      { label: "History", does: "Any saved snapshot in full, the calls in force then, a pair lookup and the call log.", reads: "Answers 'on this date I liked A over B'." },
      { label: "Scorecard", does: "Each snapshot and each call scored on what happened afterwards (price returns).", reads: "Spread > 0, IC > 0, hit rate > 50% = your calls added value." },
      { label: "Vs models", does: "Your order next to each Rank Matrix model: agreement today and over time, the biggest disagreements, and which ranked the same names better afterwards.", reads: "Agreement +1 = same order, 0 = unrelated. Your spread above the model's = you ranked them better." },
    ],
    more: "lib/convictionGraph.ts · lib/rankHistory.ts · lib/rankScorecard.ts · lib/rankTrends.ts · lib/vsModels.ts · docs/weekly-ranks-rebuild-plan.md",
  },
};

registerHints(WR_HINTS, WR_EXPLAINERS, HINT_PAGE);
