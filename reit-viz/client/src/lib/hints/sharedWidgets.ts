// Shared-widget control hints (docs/control-hints-plan.md, T5). One catalog for the
// small components that are mounted on 10–60 pages each: PresetBar, PagePresets,
// AlertMeButton, DateInput, ColumnFilter, BasketScopeSelect, BasketPicker,
// BasketTickerPill, GridLayoutPicker, GridProminenceToggle, ExportMenu,
// AddPairControl. Their testids come from props (`${testIdPrefix}-save`), so the
// keys here are CONSTANT ids (`shared-<component>-…`) named by `<Hinted id>` in
// the component. Every entry must be true on EVERY page that mounts the widget:
// describe what the widget does, never one page's meaning of it. Per-instance text
// (a preset's name, the active filter) is merged in with an inline `hint=`.
// No `routes`: these register globally.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  name: "Shared widgets",
  prefix: "shared",
  files: [
    "client/src/components/PresetBar.tsx",
    "client/src/components/PagePresets.tsx",
    "client/src/components/AlertMeButton.tsx",
    "client/src/components/DateInput.tsx",
    "client/src/components/ColumnFilter.tsx",
    "client/src/components/BasketScopeSelect.tsx",
    "client/src/components/BasketPicker.tsx",
    "client/src/components/BasketTickerPill.tsx",
    "client/src/components/GridLayoutPicker.tsx",
    "client/src/components/GridProminenceToggle.tsx",
    "client/src/components/ExportMenu.tsx",
    "client/src/components/AddPairControl.tsx",
    "client/src/components/PagedRows.tsx",
  ],
};

const SERVER_PREFS = "Stored on the server under this page's key, so the same list appears on every computer; this browser keeps a copy for instant display and offline use.";

export const SHARED_WIDGET_HINTS: HintCatalog = {
  // ── PresetBar (optimizer family: "Presets:" strip) ─────────────────────────
  "shared-preset-select": {
    does: "Pick one of this page's saved input presets; Apply then loads it into the controls.",
    read: "Presets saved while the app was in the other data source (Bloomberg / FactSet) carry that mode's label and are hidden until the show-other-mode toggle is on.",
    note: "One list per optimizer page. " + SERVER_PREFS,
  },
  "shared-preset-apply": {
    does: "Load the selected preset's inputs into the page's controls and flash its name for two seconds.",
    note: "Only inputs are restored: results, the selected ticker and sort state are not part of a preset, so re-run to recompute.",
  },
  "shared-preset-save-new": {
    does: "Open a name box; saving captures the page's current inputs as a new preset.",
    note: "Transient state is left out of the capture: the selected ticker or pair legs, results, expanded rows and sort order.",
  },
  "shared-preset-live": {
    does: "Apply the template and rebuild its universe from the saved basket / group / filters, picking up names added or removed since it was saved.",
  },
  "shared-preset-exact": {
    does: "Apply the template on exactly the tickers the page had when it was saved.",
  },
  "shared-preset-name": { does: "Name for the new preset: Enter saves it, Esc cancels." },
  "shared-preset-save-confirm": { does: "Save the current inputs under this name and select the new preset in the list." },
  "shared-preset-save-cancel": { does: "Close the name box without saving anything." },
  "shared-preset-rename": { does: "Rename the selected preset; its saved inputs are unchanged." },
  "shared-preset-rename-name": { does: "New name for the preset: Enter confirms, Esc cancels." },
  "shared-preset-rename-confirm": { does: "Apply the new name to the selected preset." },
  "shared-preset-rename-cancel": { does: "Keep the old name and close the box." },
  "shared-preset-delete": { does: "Ask for confirmation before deleting the selected preset from this page's list on every computer." },
  "shared-preset-delete-yes": { does: "Delete the preset now (no undo); the list goes back to no selection." },
  "shared-preset-delete-no": { does: "Keep the preset and close the confirmation." },

  // ── PagePresets (bookmark button on config-heavy pages) ────────────────────
  "shared-pagepresets-open": {
    does: "Open this page's saved setups: save the current configuration under a name, or click a saved one to restore it.",
    read: "The number in brackets is how many presets are saved for this page in the current data mode.",
    note: SERVER_PREFS,
  },
  "shared-pagepresets-name": {
    does: "Name for the setup about to be saved; Enter saves. Left blank it becomes \"Preset N\".",
    note: "Saving under an existing name replaces that preset.",
  },
  "shared-pagepresets-save": { does: "Snapshot the page's current configuration as a named preset and push it to the server." },
  "shared-pagepresets-builtin": {
    does: "Apply this ready-made template to the page and close the menu.",
    note: "Built-ins are fixed: they cannot be renamed or deleted and are not stored in your list.",
  },
  "shared-pagepresets-apply": {
    does: "Restore this saved configuration on the page and close the menu.",
    note: "The current settings are replaced without confirmation; save them first if you want them back.",
  },
  "shared-pagepresets-delete": { does: "Delete this preset from the server list for every computer (no undo)." },

  // ── AlertMeButton ("Alert me" on every screen) ─────────────────────────────
  "shared-alertme-open": {
    does: "Open the form that saves this screen's current settings as a nightly alert: the server re-runs the screen after each close and posts new hits to your Stock Alerts Inbox, one card per screen.",
    note: "The alert replays exactly the settings as configured when it is created; to change them later, create a new alert.",
  },
  "shared-alertme-name": { does: "Name shown on its Inbox card and on Nightly Screens; defaults to the screen's own description." },
  "shared-alertme-mode-new": {
    does: "Report a hit only when the same signal was not already reported within the cooldown (7 days by default).",
    read: "The first run records what matches today as the baseline; from the next run on you see only new hits.",
  },
  "shared-alertme-mode-every": {
    does: "Report every hit on every run, including ones already shown, like a watchlist.",
  },
  "shared-alertme-create": {
    does: "Save the alert on the server with these settings and this mode; it runs tonight (22:45 UTC, after the day's prices arrive) and every night after.",
    note: "Disabled while saving and once this alert exists; use Run now for an immediate pass.",
  },
  "shared-alertme-run": {
    does: "Run just this alert now instead of waiting for tonight; its hits land in your Inbox within about a minute.",
    note: "In only-new-hits mode the first run builds the baseline, so new hits appear from the run after.",
  },
  "shared-alertme-inbox": { does: "Go to Nightly Screens, where every saved screen's hits and run history are listed." },

  // ── DateInput (date box + calendar button) ─────────────────────────────────
  "shared-datepicker-input": {
    does: "Date as YYYY-MM-DD: type it, or click the box to open the calendar (the calendar follows what you type).",
    read: "Empty = unset; the page decides what unset means, usually the latest date or no bound.",
    note: "When the page sets a range, days outside it are greyed out in the calendar.",
  },
  "shared-datepicker-calendar": { does: "Open a calendar to pick the date; choosing a day fills the box and closes the calendar." },

  // ── ColumnFilter (funnel in a column header + chips strip) ─────────────────
  "shared-colfilter-button": {
    does: "Filter the table on this column: a checklist for categories, Yes / No for flags, or an expression for numbers, text and dates.",
    read: "A filled funnel means a filter is active on this column; filters on several columns combine (all must pass).",
    note: "Kept for this browser tab, and saved with page presets or workspaces where the page includes them. Page-level filters above the table apply first.",
  },
  "shared-colfilter-clear": { does: "Remove this column's filter only; other columns stay filtered." },
  "shared-colfilter-input": {
    does: "Keep rows whose cell satisfies the expression; applied as you type (a quarter second after the last keystroke), Enter applies and closes, Esc closes.",
    note: "Rows with no value never pass a value test; only the word blank matches them.",
  },
  "shared-colfilter-input-num": {
    does: "Keep rows whose number satisfies the expression; applied as you type (a quarter second after the last keystroke), Enter applies and closes, Esc closes.",
    read: ">5, >=5, <0.5, =0 compare; 1-3 or 1..3 is an inclusive range; a bare 5 means >= 5; |>2| tests the absolute value; blank / !blank test for missing values. K, M, B, T suffixes work (500M, 2B) in the column's displayed units; % and $ are ignored.",
    note: "Rows with no value never pass a value test; only blank matches them. The range line shows the column's min and max before this filter.",
  },
  "shared-colfilter-input-text": {
    does: "Keep rows whose text matches; applied as you type (a quarter second after the last keystroke), Enter applies and closes, Esc closes.",
    read: "office = contains (case-insensitive); office|retail = either; !office = exclude; =Office = exact match; blank / !blank test for empty cells.",
    note: "Empty cells never pass a text test; only blank matches them.",
  },
  "shared-colfilter-input-date": {
    does: "Keep rows whose date satisfies the expression; applied as you type (a quarter second after the last keystroke), Enter applies and closes, Esc closes.",
    read: ">2026-06-01, <=2026-09-30 or a plain 2026-06-01 (that day); 2026-01-01..2026-03-31 = inclusive range; last 30d / next 14d = relative to today; blank / !blank. Anything else matches the date text, so 2026-09 = that month.",
    note: "Rows with no date never pass a value test; only blank matches them.",
  },
  "shared-colfilter-bool": { does: "Choose which rows this flag column keeps." },
  "shared-colfilter-bool-all": { does: "Remove the filter on this flag column so every row passes." },
  "shared-colfilter-bool-yes": { does: "Keep only rows where this flag is set; rows with no value drop out." },
  "shared-colfilter-bool-no": { does: "Keep only rows where this flag is not set; rows with no value drop out." },
  "shared-colfilter-search": {
    does: "Narrow the value list below to values containing this text (shown when there are more than 8 values).",
    note: "Select matches then checks everything still listed.",
  },
  "shared-colfilter-all": { does: "Check every listed value (or every search match) in addition to what is already checked." },
  "shared-colfilter-none": { does: "Uncheck every value, which removes this column's filter." },
  "shared-colfilter-opt": {
    does: "Toggle this value: when any value is checked, only rows with a checked value are kept.",
    read: "The number is how many rows have this value before this column's filter; (blank) stands for empty cells.",
  },
  "shared-colfilter-chip-remove": { does: "Remove this column's filter; the others stay." },
  "shared-colfilter-clear-all": { does: "Remove every column filter on this table at once; the page's own filters are untouched." },

  // ── BasketScopeSelect ──────────────────────────────────────────────────────
  "shared-basketscope-select": {
    does: "Restrict this page to the members of one basket: names outside it drop out of every table, chart and scan on the page. Members outside the workbook run on the alert price store's price where the page can use it; pages that need fundamentals say how many were left out.",
    read: "All tickers = no restriction (the app-wide universe filter still applies). Then your saved baskets and the automatic classification baskets, each with its member count; a basket saved in the other data source carries that mode's label.",
    note: "Most pages remember the choice in this browser. Baskets themselves are server-stored (Baskets page); auto baskets are rebuilt from the universe and cannot be edited.",
  },

  // ── BasketPicker (ticker-list editor with Load / Save / Clear) ────────────
  "shared-basketpicker-load": { does: "Open the saved baskets; clicking one replaces the current tickers with its members (cut off at the maximum shown in the label)." },
  "shared-basketpicker-save": {
    does: "Save the current tickers as a named basket on the server, available to every page that uses baskets.",
    note: "A basket with the same name is overwritten. New baskets are saved equal-weighted with no rebalancing; change that on the Baskets page.",
  },
  "shared-basketpicker-clear": { does: "Remove every ticker from this list; saved baskets are untouched." },
  "shared-basketpicker-chip": { does: "A ticker in this list; the ✕ removes it." },
  "shared-basketpicker-chip-workbook": {
    does: "A ticker from the loaded workbook universe; the ✕ removes it.",
    read: "Blue = in the universe, so workbook metrics are available for it (prices are the alert price store's unless held on the workbook's).",
  },
  "shared-basketpicker-chip-yahoo": {
    does: "A symbol outside the loaded workbook, priced from the alert price store exactly as typed; the ✕ removes it.",
    read: "Amber = not in the universe, so workbook metrics are not available for it.",
  },
  "shared-basketpicker-input": {
    does: "Type a ticker and press Enter, Tab, comma or space to add it; arrow keys pick from the workbook suggestions; paste a list to add many at once.",
    note: "Text matching no workbook ticker is added as a price-only symbol. Backspace in the empty box removes the last ticker. Locked once the list reaches its maximum.",
  },
  "shared-basketpicker-save-name": { does: "Name for the basket: Enter saves, Esc closes. An existing basket with this name has its members replaced." },
  "shared-basketpicker-save-confirm": { does: "Create the basket (or overwrite the one with this name) from the current tickers and close the panel." },
  "shared-basketpicker-load-item": { does: "Replace the current list with this basket's members (cut off at the maximum) and close the panel." },
  "shared-basketpicker-delete": { does: "Delete this saved basket from the server for every page that uses baskets (no undo)." },

  // ── BasketTickerPill ───────────────────────────────────────────────────────
  "shared-basketpill-open": {
    does: "Use a basket as this page's ticker: the page then plots and computes the basket's combined series (members weighted per the basket's setting) instead of a single name.",
    read: "Amber with a count = a basket is active. Pick another basket, or Exit basket mode to go back to the last single ticker. Search matches basket names and member tickers.",
  },

  // ── GridLayoutPicker ───────────────────────────────────────────────────────
  "shared-gridlayout-open": {
    does: "Choose how many chart tiles are visible at once, as columns × rows; the button shows the current layout.",
    note: "Charts beyond the slots wrap onto further rows. Double-click a chart to expand it full-screen.",
  },
  "shared-gridlayout-option": { does: "Switch the tile grid to this layout and close the menu." },

  // ── GridProminenceToggle ───────────────────────────────────────────────────
  "shared-gridprom": {
    does: "Background grid boldness for every chart page except the Charts tab (which has its own per-workspace setting).",
    note: "One global preference saved in this browser; every mounted chart restyles immediately.",
  },
  "shared-gridprom-off": {
    does: "Hide the background grid lines on every chart page except the Charts tab (which has its own per-workspace setting).",
    note: "One global preference saved in this browser; every mounted chart restyles immediately.",
  },
  "shared-gridprom-normal": {
    does: "Show each chart's default faint grid (the setting every chart page starts with).",
    note: "One global preference saved in this browser; every mounted chart restyles immediately.",
  },
  "shared-gridprom-bold": {
    does: "Draw the grid about three times stronger than default so values can be read across the chart.",
    note: "One global preference saved in this browser; every mounted chart restyles immediately.",
  },

  // ── ExportMenu ─────────────────────────────────────────────────────────────
  "shared-export-open": {
    does: "Download this chart as it is drawn now: a PNG at its on-screen size, or a landscape A4 PDF with the chart filling the page.",
    note: "The file is named after the chart (ticker and metric). Only the chart canvas is captured, not the page around it.",
  },

  // ── AddPairControl ─────────────────────────────────────────────────────────
  "shared-addpair-open": {
    does: "Open the pair builder: add legs to get every pair they can form, or pick two legs / type A/B for a single ratio A ÷ B.",
    read: "Any workbook ticker or other symbol works as a leg (WELL/VTR, XLRE/SPY, ^TNX). The count on the button is how many pairs are active. Order does not matter for which pairs exist; A/B and B/A are one pair.",
  },
  "shared-addpair-quick": { does: "Type the pair as A/B and press Enter to add it; it is validated the same way as the pickers (two different plain symbols, not already added)." },
  "shared-addpair-remove": { does: "Remove this pair ratio from the page. A pair the legs still form stays out until it is added again." },
  "shared-addpair-cancel": { does: "Close the pair builder; pairs already added stay." },
  "shared-addpair-add": {
    does: "Add the pair from the two pickers (they win over leftover text in the A/B box); legs must differ, be plain symbols and not already be in the set in either order.",
    note: "The builder stays open so several pairs can be added in one visit.",
  },
  "shared-pairset-from-basket": { does: "Add this basket's members to the leg set, so every pair among them is formed.", note: "The leg set holds 32 names; anything past that is left out and reported." },
  "shared-pairset-from-scope": { does: "Add the names this page is currently filtered to as legs, so every pair among them is formed.", note: "The leg set holds 32 names; anything past that is left out and reported." },
  "shared-pairset-paste-toggle": { does: "Open a box to paste many pairs or legs at once." },
  "shared-pairset-paste": { does: "Paste pairs as A/B and plain symbols as legs, separated by commas, spaces or new lines." },
  "shared-pairset-paste-add": { does: "Add the pasted list; anything that is not a valid pair or symbol is skipped and named." },
  "shared-pairset-flip": { does: "Swap this pair's legs, so its ratio reads B ÷ A.", read: "Flipping turns the numbers over: a move up in A/B is a move down in B/A." },
  "shared-pairset-show-all": { does: "Show every active pair; the list stops at 60 until asked." },
  "shared-pairset-clear-all": { does: "Remove every leg and pair from this page." },
  "shared-rows-prev": { does: "Show the previous page of results. Every row stays reachable; only one page is drawn at a time." },
  "shared-rows-next": { does: "Show the next page of results. Every row stays reachable; only one page is drawn at a time." },
};

export const SHARED_WIDGET_EXPLAINERS: ExplainerCatalog = {
  "shared-colfilter-input": {
    title: "Column filter expressions",
    intro: "One expression per column; the table keeps the rows that pass every column's filter. Rows with no value in the column fail every test except blank.",
    rows: [
      { label: ">5  >=5  <0.5  =0", does: "Numeric comparison. A bare number (5) means >= 5.", reads: "num" },
      { label: "1-3  1..3", does: "Inclusive numeric range.", reads: "num" },
      { label: "|>2|", does: "Apply the inner test to the absolute value (big moves either way).", reads: "num" },
      { label: "500M  2B  1.5T", does: "Unit suffixes K / M / B / T, in the column's displayed units; % and $ are ignored (>5% = >5).", reads: "num" },
      { label: "office", does: "Text contains (case-insensitive).", reads: "text" },
      { label: "a|b   !x   =X", does: "Either of a or b; exclude x; exact match X. Combine: office|retail|!mall.", reads: "text" },
      { label: ">2026-06-01", does: "Date comparison with > >= < <= or a plain date (that day).", reads: "date" },
      { label: "2026-01-01..2026-03-31", does: "Inclusive date range.", reads: "date" },
      { label: "last 30d   next 14d", does: "Relative to today (calendar days).", reads: "date" },
      { label: "2026-09", does: "Any other text matches the date string, so a month or a year.", reads: "date" },
      { label: "blank   !blank", does: "Rows with no value / with a value, for every column type.", reads: "all" },
    ],
    more: "client/src/lib/columnFilters.ts",
  },
};

registerHints(SHARED_WIDGET_HINTS, SHARED_WIDGET_EXPLAINERS, HINT_PAGE);
