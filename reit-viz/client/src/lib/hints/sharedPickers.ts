// Shared picker / filter hints (docs/control-hints-plan.md, T5). These components get
// their testids from props (`testId`, `testIdPrefix`) or carry none, so the catalog is
// keyed by CONSTANT ids (`shared-<component>-…`) that each component names in its own
// `<Hinted id>` — every page that mounts the component inherits the hint. No `routes`:
// the text must be true wherever the component renders; per-instance detail (current
// value, level label) goes through an inline `hint={{ ...SHARED_PICKER_HINTS[k], read }}`.
// `lib/hints/sharedWidgets.ts` shares the `shared` prefix with component-specific second
// segments, so keys never clash.
import { FAMILY_TITLES } from "@/lib/useMetricFamilyScope";
import { METRIC_FAMILIES } from "@/lib/metricCategories";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  name: "Shared pickers",
  prefix: "shared",
  files: [
    "client/src/components/UnifiedTickerPicker.tsx",
    "client/src/components/MetricPicker.tsx",
    "client/src/components/MetricChangeControl.tsx",
    "client/src/lib/inputSeriesSelector.tsx",
    "client/src/components/ClassificationFilters.tsx",
    "client/src/components/TagsFilterMenu.tsx",
    "client/src/components/BulkAddByGroup.tsx",
    "client/src/components/ClassificationFiltersWithSource.tsx",
    "client/src/components/GroupScopeControl.tsx",
    "client/src/components/valuation/PremiumDiscountLens.tsx",
    "client/src/pages/ValuationRerateResidence.tsx",
    "client/src/components/GroupRunButton.tsx",
    "client/src/components/GroupScopeSlot.tsx",
    "client/src/components/SaveGroupAsBasket.tsx",
    "client/src/components/GlobalTickerPicker.tsx",
    "client/src/pages/GlobalUniverseExplorer.tsx",
    "client/src/components/GlobalNamePicker.tsx",
    "client/src/components/TagColumns.tsx",
    "client/src/components/CanvasMatrix.tsx",
    "client/src/lib/usePairComboPicker.tsx",
    "client/src/components/PairLegSetEditor.tsx",
    "client/src/lib/useFrequency.ts",
    "client/src/lib/useOptimizerClassFilter.ts",
    "client/src/lib/useGeoFilter.tsx",
    "client/src/pages/eventlab/EventLab.tsx",
    "client/src/pages/Setups.tsx",
    "client/src/pages/SensitivityHub.tsx",
  ],
};

const SOURCE_SWITCH_NOTE = "Switching source empties the classification chips, the search box and the manually added names.";
const GLOBAL_UNIVERSE = "the global universe: ~9,400 listed names classified by the active data mode's taxonomy (Bloomberg BICS or FactSet RBICS) and priced from the alert price store";

export const SHARED_PICKER_HINTS: HintCatalog = {
  // ── UnifiedTickerPicker ───────────────────────────────────────────────────
  "shared-ticker-search": {
    does: "Type part of a ticker or company name to filter the universe list (first 50 matches); Enter takes the exact symbol, or the highlighted row after arrow-key navigation.",
    read: "Any symbol works when no universe name matches (AAPL, ^GSPC, BRK-B, EURUSD=X): Enter, or the 'Use as price-only symbol' row, loads its prices from the alert price store instead of workbook data.",
    note: "The chips above the list narrow it by classification level. Esc closes; clicking outside the box closes it too.",
  },
  // Universe-only pickers (allowYahoo=false): pages whose data is workbook-only.
  "shared-ticker-search-universe-only": {
    does: "Type part of a ticker or company name to filter the universe list (first 50 matches); Enter takes the exact symbol, the highlighted row after arrow-key navigation, else the first match.",
    read: "This page reads workbook data only, so unknown symbols are ignored and the box snaps back to the current pick.",
    note: "The chips above the list narrow it by classification level. Esc closes; clicking outside the box closes it too.",
  },
  "shared-ticker-yahoo-row": {
    does: "Use this exact symbol as an off-universe name: the page loads its prices from the alert price store instead of the workbook. A name the store doesn't hold yet can take a few seconds the first time.",
    note: "Prices (and series derived from them) only — workbook metrics, estimates and classifications are empty for an off-universe name.",
  },
  "shared-ticker-source-badge": {
    does: "Where the current pick's data comes from: Universe = the uploaded workbook (metrics, estimates, classifications); Price only = an off-universe symbol with the alert price store's prices only.",
  },

  // ── FilterDropdown (classification level chips, in filter bars and inside ticker pickers) ──
  "shared-clf-level-chip": {
    does: "Keep only names whose value at this classification level is one of the ticked options; ticks within a level are OR-ed, levels are AND-ed with each other and with the search.",
    read: "All = no filter on this level. The chip turns primary-coloured while something is ticked; the dropdown has its own search and a Clear all.",
    note: "Levels that only repeat another level in this universe (Bloomberg BICS fills six fields from four) are hidden unless they carry a tick.",
  },
  "shared-clf-dropdown-search": {
    does: "Narrow the option list to values containing this text (case-insensitive); existing ticks are kept even when hidden.",
  },
  "shared-clf-dropdown-clear": {
    does: "Untick every value on this level (back to All) without touching the other levels.",
  },
  "shared-clf-row-clear": {
    does: "Reset every classification chip in this row to All.",
  },
  "shared-vrr-levels": {
    does: "Narrow the table to workbook names at any classification level. Tick several values to keep them all.",
    read: "Six levels on FactSet data, four on BICS. The counts on each option follow the picks at the other levels.",
    note: "Pair mode forms legs from the same names. Pinned pairs are explicit picks and ignore these filters. This page needs fundamentals, so it has no Global source.",
  },
  "shared-vrr-pairs-run-anyway": {
    does: "Start this pair run. Runs above about 4,000 pairs wait for this click, because they can keep the tab busy for a while.",
    note: "Nothing is dropped: every leg in scope forms pairs. The filters shorten the run.",
  },
  "shared-pd-peer-levels": {
    does: "Narrow the peer set inside the chosen peer group, at any classification level. The peer median, the relative-return charts and the PEERS count all use the narrowed set.",
    read: "Blank means the whole peer group. The subject never counts as its own peer.",
    note: "Applies to Peer Group comparisons only. If no peer matches, the page says so and shows no peer comparison.",
  },

  // ── useGeoFilter (Country / Exchange) ─────────────────────────────────────
  "shared-geo-nation": {
    does: "Keep only names whose primary listing is in one of the ticked countries (OR within, AND with the classification chips and the Exchange filter).",
    read: "The number beside each country is how many names of the current pool it covers.",
    note: "Geography is looked up per ticker in the global-universe map, so a workbook name missing from that map drops out as soon as any country is ticked.",
  },
  "shared-geo-exchange": {
    does: "Keep only names listed on one of the ticked stock exchanges (OR within, AND with the classification chips and the Country filter).",
    read: "The number beside each exchange is how many names of the current pool it covers.",
    note: "Geography is looked up per ticker in the global-universe map, so a workbook name missing from that map drops out as soon as any exchange is ticked.",
  },

  // ── ClassificationFilters bar ─────────────────────────────────────────────
  "shared-clf-search": {
    does: "Keep only names whose ticker or company name contains this text (case-insensitive), on top of the classification chips.",
    note: "Manually added names bypass the search and the chips.",
  },
  "shared-clf-manual-add": {
    does: "Force a name into the scope by symbol or company name, whatever the chips and search exclude; Enter takes the exact match, else the top suggestion.",
    read: "Suggestions rank symbol-prefix matches first, then name-prefix, then substrings (8 shown). Added names appear as removable chips to the right.",
    note: "Where the page allows it, a symbol absent from the universe (AAPL, ^GSPC) is added as an off-universe name: prices from the alert price store only, no workbook metrics.",
  },
  "shared-clf-manual-add-unknown": {
    does: "Add this exact symbol although no universe name matches; the page loads it from the alert price store (prices only, no workbook metrics or classification).",
  },
  "shared-clf-manual-remove": {
    does: "Drop this manually added name from the scope (the chips and search are unchanged).",
  },
  "shared-clf-clear": {
    does: "Reset every chip to All, empty the search and drop the manually added names in one click.",
    note: "Shown only while something is active. The Universe Source and Country / Exchange filters (where present) are not touched here.",
  },

  // ── Group scope (GroupScopeControl, docs/group-scope-plan.md) ──
  "shared-scope-add-ticker": {
    does: "Add a name to the run: type part of a company name or ticker and pick it from the list, or type any symbol (XLK, HSBA-GB) and press Enter.",
    note: "Typed names ignore the filters and Top N. With Start from Blank and no group picked, the run is just the names you add. A symbol FMP has no prices for shows up as skipped after the run.",
  },
  "shared-scope-start": {
    does: "What the run covers before you pick anything. Blank: nothing until you pick a group or add names (Global starts here). All names: every name in the source, narrowed by any filter (Workbook starts here).",
    note: "Once a group, country or exchange is picked the two agree: the group plus any names you add.",
  },
  "shared-scope-start-blank": {
    does: "Start from no names: build the run from the groups you pick and the names you add.",
  },
  "shared-scope-start-all": {
    does: "Start from every name in the source. On Global that is about 9,400 names, a long run.",
  },
  "shared-scope-top-n": {
    does: "Optional. Keep only the N largest names by market cap. Blank runs every match.",
    note: "Pages never trim a group on their own; this is the only thing that does.",
  },
  "shared-matrix-find": {
    does: "Find a name in this run. A row and column mark it on the matrix.",
    note: "Matches the start of the listing. Says so if the name isn't in the run.",
  },
  "shared-global-search": {
    does: "Search the Global Universe by listing or company name.",
    note: "Names outside the workbook carry the alert price store's price and volume only.",
  },
  "shared-pair-combo-add-group": {
    does: "Add every name in the current group to the leg set, so all their pairs run.",
    note: "Pairs grow with the square of the names.",
  },
  "shared-scope-run": {
    does: "Start the run on the names in scope.",
    note: "Group runs never start by themselves, so changing a filter is free until you press this. It goes away once the results match the scope, and comes back when you change it. While a run is going this button cancels it.",
  },
  "shared-run-cancel": { does: "Stop this run. Names already loaded stay on the page, and the note says how far it got." },
  "shared-picker-global-switch": {
    does: "Swap this list for the whole Global Universe, with classification filters and search. Names outside the workbook plot from the alert price store.",
    note: "Price-only names have close, open, high, low and volume. Their prices are in local currency.",
  },
  "shared-global-pick-button": {
    does: "Pick a name from the whole Global Universe, with classification filters and search. It goes into the box next to it; you can still type any symbol.",
    note: "Names outside the workbook plot from the alert price store: close, open, high, low and volume, in local currency.",
  },
  "shared-tag-add-column": {
    does: "Add your own tag column (e.g. Theme, Book). It appears on Universe › Workbook and Global; click a name's cell to type its value.",
    read: "Every ticker picker in the app then offers a filter for that column. The ⋮ menu on the column renames it, tags every row shown, or deletes it.",
  },
  "shared-tag-members": {
    does: "Give every name in this basket the same tag (pick a tag column or make a new one, then a value). The basket then works as a filter on every ticker picker.",
    note: "An empty value clears that column for these names. A name that already has a value in the column is overwritten.",
  },
  "shared-tags-filter": {
    does: "Filter by your own tag columns (made on Universe › Workbook or Global), all in one list: each tag is a heading with its values under it.",
    read: "Same tag: names with any ticked value stay. Different tags: a name must match all of them. Counts are names in this list with that value; a tag nobody here has doesn't show.",
  },
  "shared-tags-add": {
    does: "Add names by your own tag columns: tick values under any tag and every name carrying one of them is added.",
    read: "Here each tick adds its names (a union), the same as the level dropdowns beside it.",
  },
  "shared-tags-search": { does: "Find a tag or a value: typing a tag's name shows all its values; typing a value shows the tags that have it." },
  "shared-tags-clear-col": { does: "Untick every value of this tag." },
  "shared-tags-clear-all": { does: "Untick every value of every tag." },
  "shared-book-filter": {
    does: "Filter by your Long/Short Book: tick Long, Short or both.",
    read: "Follows the Long/Short Book page; edit the book there. Counts are book names in this list.",
  },
  "shared-tag-book-empty": {
    does: "Your Long/Short Book as a filter. It has nothing to filter here yet: the book is empty, or none of its names are in this list.",
    read: "Click for a link to the Long/Short Book page. Once you add longs and shorts, this becomes a Book dropdown with Long and Short.",
  },
  "shared-scope-go-global": {
    does: "Swap the workbook filters for the group control, so the page can run on any group in the Global Universe.",
    note: "Names outside the workbook get the alert price store's price and volume only, in local currency. The Workbook button there brings the old filters back.",
  },
  "shared-scope-run-on-group": {
    does: "Open a page with this group already chosen in its group control, source Global.",
    note: "It carries the classification levels. Search, pasted tickers and column filters don't travel; Save as basket keeps exactly the rows on screen.",
  },
  "shared-scope-save-basket": {
    does: "Save the names in this group as a basket, equal weight. The basket then works on every page that takes baskets, in Charts and as a ratio leg.",
    note: "It stores today's names, so it won't follow later universe changes. Names outside the workbook price from the alert price store, in local currency.",
  },
  "shared-scope-clear": {
    does: "Clear the group, country, exchange, typed names and Top N in one click, and go back to the source's starting point (Global: Blank, Workbook: All names).",
    note: "The source stays as it is.",
  },

  // ── Universe source (ClassificationFiltersWithSource, useOptimizerClassFilter) ──
  "shared-source-workbook": {
    does: "Scope the page to the uploaded workbook universe: the names that carry workbook metrics, estimates and classifications.",
    note: SOURCE_SWITCH_NOTE,
  },
  "shared-source-global": {
    does: `Scope the page to ${GLOBAL_UNIVERSE} — instead of the workbook.`,
    read: "The count in brackets fills in once the list has loaded; the chips then offer the global taxonomy's values.",
    note: "Global names have prices and classification only: no workbook metrics, estimates or fundamentals. " + SOURCE_SWITCH_NOTE,
  },

  // ── useFrequency (optimizer bar frequency) ───────────────────────────────
  "shared-freq-daily": {
    does: "Run on daily bars: one bar per trading day; signals, lookbacks and forward horizons are counted in trading days.",
  },
  "shared-freq-weekly": {
    does: "Down-sample to weekly bars (last close of each week) before computing indicators and signals, so lookbacks and horizons are counted in weeks.",
    note: "Fewer bars than daily: expect smaller samples and coarser entry timing.",
  },
  "shared-freq-monthly": {
    does: "Down-sample to calendar-month bars (last close of each month) before computing indicators and signals, so lookbacks and horizons are counted in months.",
    note: "Very few bars on a 10-year history; treat statistics as small-sample.",
  },
  "shared-freq-weekly_on_daily": {
    does: "Compute the indicators on weekly bars, then project them back onto every daily bar so signals are detected at daily resolution against weekly values.",
    note: "Horizons stay in daily bars (1M = 21 trading days).",
  },
  "shared-freq-hourly": {
    does: "Hourly pilot: run on 60-minute bars (about 7 per session), dividend-adjusted with each day's factor. RSI, signals and entries are hourly; forward horizons keep their calendar labels (1W = 35 hourly bars).",
    note: "A few years of intraday history and at most 60 names a run; single names only (no pairs or baskets).",
  },
  "shared-freq-daily_on_hourly": {
    does: "Hourly pilot: the indicator on daily bars, projected onto the hourly bars from each day's close — a daily regime timed and measured hourly.",
    note: "Horizons in hourly bars (1W = 35); at most 60 names a run; single names only.",
  },
  "shared-freq-monthly_on_daily": {
    does: "Compute the indicators on calendar-month bars, then project them back onto every daily bar so signals are detected at daily resolution against monthly values.",
    note: "Horizons stay in daily bars (1M = 21 trading days).",
  },

  // ── InputSeriesSelector ───────────────────────────────────────────────────
  "shared-input-series": {
    does: "Which price series the engine computes on: Close, HL/2 = (high + low) / 2, OHLC/4 = the bar's mean, Heikin Ashi (smoothed synthetic candles) or Log Close (natural log of the close).",
    read: "Where the page offers them, workbook metrics appear here too, so a sweep can run on a multiple or fundamental instead of price.",
    note: "Saved presets and workspaces restore the choice; an unrecognised saved value falls back to Close.",
  },
  "shared-input-series-metric": {
    does: "The metric the signal is computed on when the input series is \"Metric…\" (a multiple, yield, estimate, short interest or macro series). Entries, hit rates, forward returns and P&L stay on the stock's price.",
    read: "The metric is carried forward onto price dates as of its own date, so no later value leaks into an earlier signal. Pick Price to go back to the close.",
    note: "Pairs and baskets run on price. Names without the metric are skipped.",
  },

  // ── usePairComboPicker (leg set → all A/B combinations) ──────────────────
  "shared-pair-combo-add-leg": {
    does: "Add a name to the leg set; the scope becomes every A/B pair the legs can form (N·(N−1)/2), each as a ratio series.",
    read: "Any universe name or other symbol; duplicates are ignored. The box clears after each add so the next leg can be typed straight away.",
    note: "Capped at 32 legs = 496 pairs (500 pairs max). The leg set is remembered in this browser per page.",
  },
  "shared-pair-combo-clear-legs": {
    does: "Empty the leg set; no pairs are formed until at least two legs are added again.",
  },
  "shared-pair-combo-leg-remove": {
    does: "Drop this leg from the set; every pair it formed disappears from the scope.",
  },

  // ── MetricPicker ──────────────────────────────────────────────────────────
  "shared-metric-trigger": {
    does: "Open the metric list: every series the loaded data can plot or rank, grouped by category (Price, Valuation, Yields, Estimates, Reported fundamentals …), with a search box and the All / Market / Fundamentals family tabs.",
    note: "The list is narrowed to what this page can use and, where names are chosen, to metrics they have data for; a current value no longer offered stays reachable under 'Current'. '(Default)' metrics pick the right basis per name (EPS vs FFO).",
  },
  "shared-metric-search": {
    does: "Filter the list to metrics whose name (or label) contains this text, or every metric of a category whose name matches; the family-tab counts follow the query.",
    note: "Case-insensitive substring match. Collapsed categories re-expand while a search is active.",
  },
  "shared-metric-category": {
    does: "Collapse or expand this category; the number on the right is how many metrics it holds after the current family scope and search.",
    note: "Collapsed categories are remembered in this browser across every metric picker; an active search shows everything regardless.",
  },
  "shared-metric-show-all": {
    does: "Switch the family scope back to All so the metrics hidden by the current tab are listed.",
    note: "The family scope is one app-wide setting, so this also changes which tab other metric pickers open on.",
  },
  // ── MetricChangeControl (docs/metric-expansion-plan.md §1.6) ──────────────
  "shared-metric-change-mode": {
    does: "Choose how a change in the metric is measured: Change % (relative, as for prices and multiples) or Level (the difference, in bp for yields and other percent metrics, in the metric's own units otherwise).",
    note: "Each metric starts on its natural default: % for multiples, level for yields, cap rates and series that can be zero or negative (spreads, revisions, 2s10s). Hidden for price, which is always % change.",
  },
  "shared-metric-density": {
    does: "How often the chosen series actually changes value: daily, semi-monthly (like short interest), monthly (macro prints) or quarterly or sparser (reported fundamentals).",
    note: "Seasonal and sigma studies are blocked on quarterly series and on monthly ones outside monthly views, because the result would mostly reflect the reporting calendar; a series that rarely changes gets a sparse warning.",
  },

  // ── Family tabs: Event Lab ────────────────────────────────────────────────
  "shared-family-eventlab-performance": {
    does: "Performance: period returns for every name in scope — trailing windows, calendar months, seasonality averages and event-window returns, ranked and grouped.",
  },
  "shared-family-eventlab-study": {
    does: "Event Study: what a name (or scope) did after a condition — a technical trigger, an earnings or ex-dividend date, a macro print or a calendar window — with the average forward path and hit rates.",
  },
  "shared-family-eventlab-sigma": {
    does: "Sigma: today's (or a trailing or earnings-day) move for every name in σ units of its own recent volatility, with the percentile rank and, per row, what happened the last times it moved like this.",
  },
  "shared-family-eventlab-earnings": {
    does: "Earnings: how a name moved after prints like its latest one (Playbook), and who just reported or reports next with a Follow / Fade / Noise verdict (Screen).",
  },
  "shared-family-eventlab-guidance": {
    does: "Guidance: one company's guidance walk — the low–high band and midpoint at every issuance, the Street's FY1 consensus at those prints and the eventual actual, with raises / cuts per year.",
    note: "Needs uploaded fundamentals carrying guidance low / high / midpoint rows.",
  },
  "shared-family-eventlab-drivers": {
    does: "Drivers: which reported KPI explains this stock's print-day reactions — the reaction regressed on each KPI's level, QoQ, YoY, acceleration and vs-Street reading, ranked by |t|.",
    note: "Needs uploaded fundamentals for the name.",
  },
  "shared-family-eventlab-calendar": {
    does: "Earnings Calendar: a month grid of upcoming earnings dates (FMP forward calendar) with the classification and Country / Exchange filters.",
    note: "Near-term dates are company-confirmed; further-out ones are FMP's projection from past cadence.",
  },

  // ── Family tabs: Setups ───────────────────────────────────────────────────
  "shared-family-setups-similar": {
    does: "Similar Setups: one name (or pair / basket) — find the past dates whose technical setup most resembles today's and what followed them.",
  },
  "shared-family-setups-screener": {
    does: "Setups Screener: the Similar Setups engine fanned out over a universe — every name's current analog verdict in one table.",
  },
  "shared-family-setups-analogs": {
    does: "Analogs: pick a stock and some indicators, take today's readings, and see what followed past dates that matched, together and each alone.",
  },
  "shared-family-setups-mtf": {
    does: "MTF Setups: which cross-timeframe condition conjunctions (hourly RSI AND daily trend …) were most predictive historically, custom combos to test, and the current setup grid.",
  },

  // ── Family tabs: Macro › Sensitivity ──────────────────────────────────────
  "shared-family-sens-sensitivity": {
    does: "Sensitivity: every name in scope ranked by its β to one macro factor (a FRED series or any ticker), optionally net of the equity market, with rolling β, regimes and lag.",
  },
  "shared-family-sens-yields": {
    does: "Yield Corr: REIT returns against Treasury yield changes — rolling correlations, betas, curve, regimes and spreads (the 16 views of the former standalone app).",
  },
};

export const SHARED_PICKER_EXPLAINERS: ExplainerCatalog = {
  "shared-metric-families": {
    title: "Metric families",
    intro: "One app-wide, persisted scope: pick Fundamentals once and every metric picker opens there. Tabs for empty families are hidden; the counts follow the search.",
    rows: [
      { label: "All", does: FAMILY_TITLES.all, reads: "Every category, pinned groups first." },
      ...METRIC_FAMILIES.map((f) => ({
        label: f.label,
        does: FAMILY_TITLES[f.key],
        reads: f.key === "fundamental" ? "Includes the uploaded 'TICKER › Category › Sub' groups." : f.key === "other" ? "Usually empty; a catch-all for unrecognised names." : "Workbook market data, derived series and client metrics.",
      })),
    ],
    more: "docs/metric-picker-rollout-plan.md §2.2",
  },
  "shared-source": {
    title: "Universe source",
    intro: "Which pool the classification chips, search and manual add draw from. Switching clears all three.",
    rows: [
      { label: "REIT Workbook", does: "The uploaded workbook's names, with their metrics, estimates, fundamentals and classifications.", reads: "Full data; the default." },
      { label: "Global", does: "~9,400 listed names classified by the active data mode's taxonomy (Bloomberg BICS or FactSet RBICS), priced from the alert price store.", reads: "Prices and classification only — no workbook metrics." },
    ],
  },
  "shared-freq": {
    title: "Bar frequency",
    intro: "What one bar is for the engine. D / W / M change the bars themselves; W/D and M/D keep daily bars and only compute the indicator on the coarser series.",
    rows: [
      { label: "D", does: "Daily bars; everything counted in trading days.", reads: "Most bars, finest timing." },
      { label: "W", does: "Weekly bars (last close of each week); indicator lookbacks in weeks.", reads: "Horizons stay calendar time: 1M = 4 weekly bars, 1Y ≈ 50." },
      { label: "M", does: "Calendar-month bars; indicator lookbacks in months.", reads: "Horizons stay calendar time: 1M = 1 bar; 1W / 2W are blank. Few bars: small samples." },
      { label: "W/D", does: "Indicator on weekly bars, projected onto every daily bar; signals at daily resolution.", reads: "Horizons stay in trading days." },
      { label: "M/D", does: "Indicator on monthly bars, projected onto every daily bar; signals at daily resolution.", reads: "Horizons stay in trading days." },
    ],
    finding: "Only the frequencies a page's engine supports in its current mode are offered; a saved choice outside that set falls back to D (a saved W/D or M/D falls back to W or M) so a run never differs from what the picker shows.",
  },
};

registerHints(SHARED_PICKER_HINTS, SHARED_PICKER_EXPLAINERS, HINT_PAGE);
