// Weekly Ranks control hints (docs/control-hints-plan.md, T4). Keyed by
// data-testid; per-row testids (`wr-up-${t}`, `wr-pin-del-${a}-${b}`) are keyed by
// their base. Semantics: lib/convictionGraph (pins, ties, closure, snap, duel),
// docs/conviction-ranking-plan.md.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["weekly-ranks"],
  name: "Weekly Ranks", prefix: "wr", files: ["client/src/pages/WeeklyRanks.tsx"],
};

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
  "wr-snapshot-save": {
    does: "Save the current order, pins and ties as a dated snapshot of this list.",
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
  "wr-pin-del": { does: "Retract this pin; the order itself does not move." },
  "wr-tie-del": { does: "Retract this tie." },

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
};

export const WR_EXPLAINERS: ExplainerCatalog = {
  "wr-view": {
    title: "Rank · Duel · Changes",
    intro: "The order is what you present (always a valid total order); the pins are the calls you commit to. The engine checks that the order is a linear extension of your pins and that the pins contain no cycle.",
    rows: [
      { label: "Rank", does: "Drag rows into order; flag to pin, ≈ to tie, × to remove; quick duel and your calls on the right.", reads: "Amber row = placed against a pin; red = in a contradiction cycle." },
      { label: "Duel", does: "Answer the least-determined pair repeatedly; implied pairs are never asked.", reads: "Progress = determined pairs ÷ all pairs." },
      { label: "Changes", does: "Diff against a snapshot: total places moved, rank corr. vs snapshot, new / dropped names, movers.", reads: "Save a snapshot first." },
    ],
    more: "lib/convictionGraph.ts · docs/conviction-ranking-plan.md",
  },
};

registerHints(WR_HINTS, WR_EXPLAINERS, HINT_PAGE);
