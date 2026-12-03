# Plan: grouped click-through menus for every market-data filter

Goal: replace the long flat option lists for Country, Exchange and the six
RBICS levels with the same click-through group menu the "Indicator type"
picker uses (one heading per group, click to expand, search box flattens
across groups), everywhere the universe is narrowed:

1. **Scanner results toolbar** (`app/scanner/_components/ScannerResultsToolbar.tsx`)
2. **Scanner sidebar** - shared `components/market-data-filters.tsx`, which also
   drives the Stock Database page and the Alerts / Delete-Alerts sidebars
3. **Add Alert page** (`app/alerts/add/_components/AddAlertForm.tsx`,
   `AlertIndustryFilters.tsx`, `AlertEtfFilters.tsx`)

Status: BUILT 2026-10-22 on branch `feat/grouped-filter-menus` (sections 1–4).
Deviations from the plan: the results toolbar shows the six RBICS levels as
six small buttons on their own row (wrapping) instead of one six-tab trigger;
region/cascade behaviour is covered by a tsx probe in the session scratchpad
rather than a checked-in test (`lib/geo-groups.ts` + `lib/hierarchy-groups.ts`
are pure, so a vitest can be added later); the add-alert industry / ETF menus
now derive their options client-side from the already-loaded metadata instead
of the `getIndustryFilterOptions` / `getEtfFilterOptions` server actions (those
actions remain for the symbol-count preview).

---

## 0. What is wrong today

| Surface | Country | Exchange | RBICS | Problem |
|---|---|---|---|---|
| Scanner results toolbar | flat checkbox dropdown | flat checkbox dropdown | Sector + Industry only | Two of six RBICS levels; ~45 exchanges and ~70 countries in one alphabetical list; no cascade (picking a sector does not narrow the industry list) |
| Scanner sidebar / Stock DB / Alerts sidebars | searchable multi-select, flat | searchable multi-select, flat (narrowed by country) | all six, flat, cascading top-down only | Dropdown shows nothing until you type ("Type to search"); no way to browse by region or economy |
| Add Alert | single `Select` of 2-letter codes from a **hard-coded** `COUNTRIES` list | multi combobox from a **hard-coded** `EXCHANGES` list | all six, flat comboboxes with chips | Lists are static constants, not the live universe, so they drift from the database; same browsing problem |

Data facts (from the FactSet universe export; the names match the Go side):

- 45 exchanges, 72 countries, 12 RBICS economies.
- Country is stored as a display name in `stock_metadata` for most rows, but
  the add-alert page and `stock-database-actions.ts` already tolerate either a
  code (`US`) or a name (`United States`); the grouping layer must do the same.
- Exchange is not the same as country: about 130 rows are foreign listings
  (China on NASDAQ, Bermuda on NYSE, etc.), so Exchange and Country are grouped
  independently, each by its own continent.

## 1. Shared building blocks (build once, reuse everywhere)

### 1a. `lib/geo-groups.ts` - static region tables

```ts
export type Region = "North America" | "Latin America" | "Europe" | "Nordics"
  | "Middle East & Africa" | "Asia" | "Oceania" | "Other";
export const EXCHANGE_REGION: Record<string, Region>;   // 45 entries, keyed by DB exchange name
export const COUNTRY_REGION: Record<string, Region>;    // keyed by UPPER display name; codes resolved via COUNTRY_CODE_TO_NAME
export function regionOfExchange(ex: string): Region;   // unknown -> "Other"
export function regionOfCountry(c: string): Region;     // accepts code or name, any case
```

Exchange grouping:

- **North America**: NASDAQ, NYSE, NYSE AMERICAN, NYSE ARCA, CBOE BZX, TORONTO
- **Latin America**: SAO PAULO, MEXICO, BUENOS AIRES, SANTIAGO, COLOMBIA
- **Europe**: LONDON, XETRA, EURONEXT PARIS, EURONEXT AMSTERDAM, EURONEXT BRUSSELS, EURONEXT DUBLIN, EURONEXT LISBON, MILAN, SPAIN, SIX SWISS, VIENNA, WARSAW, PRAGUE, BUDAPEST, ATHENS, ISTANBUL, BUCHAREST SPOT, BULGARIA, LJUBLJANA, ZAGREB
- **Nordics**: OMX NORDIC STOCKHOLM, OMX NORDIC COPENHAGEN, OMX NORDIC HELSINKI, OMX NORDIC ICELAND, OSLO, SPOTLIGHT
- **Middle East & Africa**: JSE
- **Asia**: TOKYO, HONG KONG, TAIWAN, KOREA, SINGAPORE, MALAYSIA, THAILAND, INDONESIA, BSE INDIA, NSE INDIA
- **Oceania**: ASX

Country grouping follows the same regions (United States / Canada / Bermuda /
Cayman Islands / Puerto Rico / Bahamas / Panama -> North America; Israel, UAE,
Jordan, South Africa, Nigeria, Mauritius -> Middle East & Africa; and so on).
Unknown values fall into "Other" rather than disappearing.

Unit test: every exchange constant in `calendar/exchanges.go` and every
country in `COUNTRY_CODE_TO_NAME` resolves to a region other than "Other".

### 1b. `components/ui/grouped-multi-select.tsx` - the reusable menu

Generalises `IndicatorTypePicker` (Radix Popover with our own rows, so
collapsed groups always render) into a multi-select:

```ts
<GroupedMultiSelect
  label="Exchange"
  groups={[{ name: "Europe", items: [{ value: "LONDON", label: "LONDON", count: 343 }, ...] }, ...]}
  selected={string[]}
  onChange={(next: string[]) => void}
  mode="checkbox" | "chips"      // toolbar uses checkbox rows; sidebars show chips under the trigger
/>
```

Behaviour, copied from the indicator picker and extended for multi-select:

- Trigger button shows the label plus a count badge of selections.
- Group heading row: chevron, name, "n selected / total"; click toggles expand.
- A checkbox on the heading selects or clears the whole group, so "all of
  Europe" is one click.
- Search box flattens to matching items across all groups, ignoring expansion.
- Optional per-item count (right-aligned, muted) so the user sees how many
  rows each option covers.
- Keyboard: arrow keys move, Enter toggles, Escape closes. Enter with nothing
  active does nothing (same fix as the picker).
- Groups with zero items are still listed when `showEmptyGroups` is true
  (sidebars) and hidden in the results toolbar, where they would be noise.

### 1c. `lib/rbics-groups.ts` - cascading RBICS option builder

One pure function used by all three surfaces:

```ts
export function buildRbicsOptions(rows: RbicsRow[], selected: RbicsSelection):
  Record<RbicsLevel, Group[]>
```

- Level order: economy -> sector -> subsector -> industry group -> industry -> subindustry.
- Each level's option list is derived from rows that match the selections on
  **every other level**, not just the parents, so picking a subindustry also
  narrows the economy list to the one it belongs to. That is the "choose one,
  filters the other five" behaviour requested.
- Each level is grouped by its **parent level** (sectors grouped under their
  economy, subsectors under their sector, and so on). Economy, the top level,
  is one flat group of 12.
- Selections that fall out of the narrowed list are kept, never silently
  dropped, but rendered as a chip with a warning tint so the user can remove
  them.

## 2. Scanner results toolbar

Files: `app/scanner/_components/ScannerResultsToolbar.tsx`,
`scannerResultsColumns.tsx`.

1. Add faceted columns for `rbicsEconomy`, `rbicsSubsector`,
   `rbicsIndustryGroup`, `rbicsSubindustry` (same `facetedFilterFn`); keep
   them **hidden by default** in the table (`columnVisibility`) so the grid
   does not widen, but filterable from the toolbar. CSV export already has
   all six.
2. Replace the five `FacetedFilter` dropdowns with `GroupedMultiSelect`:
   - **Exchange** grouped by `regionOfExchange`; options are the faceted
     unique values of the *currently filtered* rows (so the cascade applies
     here too), with counts from the facet map.
   - **Country** grouped by `regionOfCountry`.
   - **Type** stays a plain two-item dropdown (Stock / ETF).
   - **RBICS** collapses into one trigger, "Industry", that opens a six-tab
     menu (Economy, Sector, Subsector, Industry group, Industry, Subindustry);
     each tab is a grouped list from `buildRbicsOptions`. Six separate
     buttons would overflow the toolbar on a laptop.
3. Cascading: option lists come from `table.getFilteredRowModel()` rows minus
   the column being edited (TanStack facets already exclude the column's own
   filter), so choosing a European exchange leaves only European countries,
   and choosing a sector narrows every other RBICS level.
4. Active-filter chip strip under the toolbar ("LONDON x", "Finance x",
   "Banking x") so it is obvious what is applied; "Reset filters" clears all.

## 3. Scanner sidebar, Stock Database page, Alerts sidebars

File: `components/market-data-filters.tsx` (one change covers all four pages).

1. Country and Exchange: swap `MultiSelectCombobox` for `GroupedMultiSelect`
   in chips mode, grouped by region, counts from the current `data`. Keep the
   existing country -> exchange narrowing and add the reverse (exchange ->
   country) via the same "every other level" rule.
2. RBICS six levels: keep six labelled fields (the sidebar has vertical room)
   but each opens the grouped menu, with options from
   `buildRbicsOptions(stocksOnly, filters)` so all six cascade on each other.
3. ETF (Issuer / Asset class / Focus / Niche): same component, grouped by the
   parent level, logic otherwise unchanged.
4. `applyStockDatabaseFilters` in `app/database/stock/_components/types.ts`
   is unchanged: it already ANDs across all levels, which is what the cascade
   presents.

## 4. Add Alert page

Files: `AddAlertForm.tsx` (exchange + country block, around lines 370-430),
`AlertIndustryFilters.tsx`, `AlertEtfFilters.tsx`, `lib/store/add-alert.ts`.

1. **Source the lists from the live universe**, not the `EXCHANGES` /
   `COUNTRIES` constants: `useFullStockMetadata()` is already loaded on this
   page for the ticker autocomplete, so derive exchanges and countries from
   it. Keep the constants only as the fallback while metadata is loading.
2. Exchange -> `GroupedMultiSelect` by region (multi, as today).
3. Country: today a single-select of codes. Keep it single-select (the alert
   record stores one `country`) but render it with the grouped menu in single
   mode (radio rows, closes on pick) so it browses by region. Display
   `COUNTRY_CODE_TO_NAME` labels; the stored value stays the code.
4. Industry filters -> the six grouped fields, options from
   `buildRbicsOptions` over rows already narrowed by the selected exchanges /
   country (today's behaviour), cascading across all six.
5. ETF filters -> same treatment as section 3.3.
6. The symbol-count preview (`countSymbols` server action) and
   `useFilteredAssetOptions` keep their inputs, so bulk-create behaviour is
   unchanged.

## 5. Order of work and checks

| Step | Scope | Check |
|---|---|---|
| A | 1a geo tables + unit test | tsx probe asserting no exchange or country maps to Other |
| B | 1b GroupedMultiSelect + 1c RBICS builder | tsc, eslint; manual check on /scanner results |
| C | 2 scanner results toolbar | scan "rsi(14) < 30" daily, pick a European exchange, confirm Country list shrinks and RBICS tabs cascade; CSV export unchanged |
| D | 3 shared sidebar component | /scanner, /database/stock, /alerts, /alerts/delete all render; scanner match counts identical for the same selections before and after |
| E | 4 add-alert | bulk-create preview count matches the scanner for the same filters |
| F | Deploy on branch `feat/grouped-filter-menus`, merge on request | `pnpm lint && pnpm build` green; GitHub Actions test job green |

Estimated size: about 900 lines added, 300 removed, UI only. No proto or Go
changes: `SymbolFilter` already carries all six RBICS levels, countries and
exchanges.

## 6. Decisions taken

- Regions are hand-maintained in `lib/geo-groups.ts` rather than fetched: the
  exchange set changes a few times a year at most, and the unit test flags a
  new unmapped exchange on the next CI run.
- "Nordics" is split out of Europe because the OMX / Oslo names are a natural
  sub-list; it can be folded back in by editing one table.
- One "Industry" trigger with six tabs in the results toolbar instead of six
  triggers, to keep the toolbar on one line. The sidebars keep one field per
  level; only the dropdown behind each field changes.
