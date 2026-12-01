// Weekly Ranks control hints (docs/control-hints-plan.md, T4). Keyed by
// data-testid; per-row testids (`wr-up-${t}`, `wr-pin-del-${a}-${b}`) are keyed by
// their base. Semantics: lib/convictionGraph (pins, ties, closure, snap, duel),
// docs/conviction-ranking-plan.md.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["weekly-ranks"],
  name: "Weekly Ranks", prefix: "wr",
  files: ["client/src/pages/WeeklyRanks.tsx", "client/src/pages/weeklyRanks/HistoryView.tsx", "client/src/pages/weeklyRanks/ScorecardView.tsx"],
};

const RET = "Price return from daily closes (dividends excluded), entered at the close on the date (or the last trading day before it).";

const PIN = "A pin is a call you stand behind: A ▸ B means A must rank above B. Pins are the only thing that can contradict each other; the drag order never can.";

export const WR_HINTS: HintCatalog = {
  // ── Lists ─────────────────────────────────────────────────────────────────
  "wr-list-select": {
    does: "Switch to another ranking list; each list is its own book (basket scope + manual adds / removes), order, pins, ties and snapshots.",
    note: "Lists are stored in server prefs and shared across devices. A Pair Rank hand-off always arrives as a new list.",
  },
  "wr-list-menu": { does: "Open the list manager: create, rename or delete lists." },
  "wr-list-name": { does: "Name for a new list, or the new name for the active one." },
  "wr-list-new": { does: "Create an empty list with this name (or 'List n') and switch to it." },
  "wr-list-copy-mode": { does: "Copy every non-empty list saved in the other data mode (Bloomberg ↔ FactSet) into this mode as new lists — order, pins, ties, basket and snapshots — and switch to the first one.", note: "Each mode keeps its own lists. The other mode's lists are left untouched; if this mode's active list is empty it is replaced. Names not in this mode's universe drop out when the list reconciles with its basket." },
  "wr-list-rename": { does: "Rename the active list to the typed name." },
  "wr-list-delete": { does: "Delete the active list and switch to the first remaining one.", note: "The last list cannot be deleted." },

  // ── Views ─────────────────────────────────────────────────────────────────
  "wr-view-rank": { does: "The ranked table: drag or arrow rows into order, pin and tie from the row, with the quick duel and your calls on the right." },
  "wr-view-duel": { does: "Full-screen pairwise duels: the engine serves the least-determined pair each time; answer with ← → T S U on the keyboard." },
  "wr-view-changes": { does: "Week-over-week diff of the current order against the comparison snapshot: total places moved, rank corr. vs snapshot, new and dropped names, and the movers table." },
  "wr-view-history": { does: "Recall what you thought and when: every saved snapshot in full, the calls in force then, a pair lookup (when did I prefer A over B?) and the log of every call made or retracted." },
  "wr-view-scorecard": { does: "Did it work? Each saved ranking scored on what its names did afterwards (top vs bottom, rank IC, pairs right), and every A-over-B call scored from the day you made it (hit rate)." },

  // ── Book ──────────────────────────────────────────────────────────────────
  "wr-add-input": { does: "Type a ticker and press Enter (or Add) to put it in the book beyond the basket; it lands at the bottom, to be placed." },
  "wr-add-btn": { does: "Add the typed ticker to the book (and undo an earlier removal of it)." },
  "wr-seed-group": {
    does: "Pick a classification group and add its names to this list, for ranking by hand.",
    note: "It adds names once; it doesn't follow the group afterwards. Names outside the workbook still show their classification.",
  },
  "wr-seed-apply": { does: "Add every name in the chosen group to the book, at the bottom, to be placed." },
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
    does: "Which saved snapshot the Prior rank and Places moved columns and the Changes view compare against.",
    read: "Default = the most recent snapshot.",
  },
  "wr-snapshot-delete": { does: "Delete the snapshot currently being compared against (no undo)." },
  "wr-snapshot-name": { does: "Name for the snapshot about to be saved (blank = 'Week of <date>')." },
  "wr-snapshot-date": {
    does: "The date the snapshot is dated. Defaults to today; set an earlier date to record a ranking you made before (e.g. from an old spreadsheet).",
    note: "An earlier date marks the snapshot 'backdated'. The Scorecard scores it from that date. Its calls still count only from the day you save it.",
  },
  "wr-snapshot-save": {
    does: "Save the current order, pins and ties (with their dates and notes) as a dated snapshot of this list.",
    note: "Two different rankings saved the same day get different ids; saving the identical ranking twice overwrites.",
  },
  "wr-groupby": {
    does: "Cluster the table by a classification level, keeping each name's global rank; groups are ordered by their best-ranked member and show count, best and average rank.",
    read: "Shows how you rank within sub-categories. Column filters hide rows but never change ranks.",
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
  "wr-col-move": { does: "Nudge the row one place up or down (drag-and-drop also works)." },
  "wr-col-calls": { does: "Row actions: flag = pin this name over another, ≈ = tie it with another (same tier), × = remove it from the book." },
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
  "wr-remove": { does: "Take this name out of the book and drop every pin and tie that involves it; add it back with the ticker box." },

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
  "wr-mv-last": { does: "Rank in the comparison snapshot; blank (—) for names new since then." },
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
    title: "Rank · Duel · Changes · History · Scorecard",
    intro: "The order is what you present (always a valid total order); the pins are the calls you commit to. The engine checks that the order is a linear extension of your pins and that the pins contain no cycle. Every call is dated when you make it and logged when you retract it.",
    rows: [
      { label: "Rank", does: "Drag rows into order; flag to pin, ≈ to tie, × to remove; quick duel and your calls (with dates and notes) on the right.", reads: "Amber row = placed against a pin; red = in a contradiction cycle." },
      { label: "Duel", does: "Answer the least-determined pair repeatedly; implied pairs are never asked.", reads: "Progress = determined pairs ÷ all pairs." },
      { label: "Changes", does: "Diff against a snapshot: total places moved, rank corr. vs snapshot, new / dropped names, movers.", reads: "Save a snapshot first." },
      { label: "History", does: "Any saved snapshot in full, the calls in force then, a pair lookup and the call log.", reads: "Answers 'on this date I liked A over B'." },
      { label: "Scorecard", does: "Each snapshot and each call scored on what happened afterwards (price returns).", reads: "Spread > 0, IC > 0, hit rate > 50% = your calls added value." },
    ],
    more: "lib/convictionGraph.ts · lib/rankHistory.ts · lib/rankScorecard.ts · docs/weekly-ranks-history-plan.md",
  },
};

registerHints(WR_HINTS, WR_EXPLAINERS, HINT_PAGE);
