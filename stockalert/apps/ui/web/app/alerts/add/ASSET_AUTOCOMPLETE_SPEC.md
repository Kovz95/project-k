# Add Alert Asset Autocomplete Spec

## Summary

Add a searchable asset autocomplete to the Add Alert page for both:

- single-symbol alerts
- ratio alerts with two asset legs

The autocomplete must search by both asset name and ticker symbol, reuse the existing stock metadata already available in the web app, and avoid introducing a new backend lookup path for this UI.

---

## Client Ask

> Make ratio of 2 asset tickers searchable

Interpretation:

- Add an autocomplete dropdown for asset name and ticker symbol.
- Reuse an existing component or atom where possible.
- Reuse data already available in the app rather than creating a new database fetch flow for this page.

Follow-up decisions:

- Single-symbol mode should also use the same autocomplete.
- In ratio mode, suggestions should respect the page's active filters.

---

## Goals

1. Allow users to search assets by ticker or company/asset name.
2. Support the same autocomplete experience in single-symbol and ratio modes.
3. Reuse existing stock metadata from the cached `useFullStockMetadata()` hook.
4. Keep submission behavior unchanged by continuing to populate the existing alert atoms.
5. Ensure ratio autocomplete suggestions are limited to the currently filtered universe.

---

## Non-Goals

- No new backend endpoint for asset autocomplete.
- No per-leg exchange or country filter overrides for ratio alerts.
- No changes to alert creation payload shape.
- No changes to bulk ticker entry mode.
- No changes to duplicate detection logic.

---

## Current State

### Existing UI

`AlertTickerSection.tsx` currently uses plain text inputs for:

- `stockName`
- `ticker`
- `stockName1`
- `ticker1`
- `stockName2`
- `ticker2`

This means users must manually know and type symbols.

### Existing Data Source

The app already exposes cached stock metadata via:

- `useFullStockMetadata()` in `apps/ui/web/lib/hooks/useStockDatabase.ts`

That metadata includes at least:

- `symbol`
- `name`
- `exchange`
- `country`
- `assetType`
- RBICS fields
- ETF fields

This is sufficient to drive a client-side autocomplete and client-side filtering.

### Existing UI Primitives

The page already uses shared combobox primitives in:

- `apps/ui/web/components/ui/combobox.tsx`

The Add Alert page also already uses those combobox primitives for filter selection, so the autocomplete should follow the same design language.

---

## Proposed Solution

Create a reusable `AssetAutocomplete` component within the Add Alert feature area and use it for:

- single-symbol alert asset selection
- ratio alert first asset selection
- ratio alert second asset selection

This component will:

1. Read cached metadata from `useFullStockMetadata()`.
2. Apply the Add Alert page's current filters to produce a filtered asset universe.
3. Search that filtered universe by both `symbol` and `name`.
4. Display matching options in a combobox dropdown.
5. Update the existing ticker/name atoms together when a user selects an option.

---

## UX Requirements

### Single-Symbol Mode

Replace the current separate freeform `stock name` and `ticker` inputs with one searchable asset autocomplete.

Behavior:

- User can type either a ticker like `AAPL` or a name like `Apple`.
- Dropdown shows matching assets.
- Selecting an option sets:
  - `addAlertTickerAtom`
  - `addAlertStockNameAtom`

Display example:

- `AAPL - Apple Inc.`

Optional secondary info if space allows:

- `NASDAQ`
- `US`

### Ratio Mode

Replace the current freeform inputs for both legs with two autocomplete fields:

- first asset
- second asset

Behavior:

- Each field searches within the page's currently filtered asset universe.
- Selecting the first field sets:
  - `addAlertTicker1Atom`
  - `addAlertStockName1Atom`
- Selecting the second field sets:
  - `addAlertTicker2Atom`
  - `addAlertStockName2Atom`

The adjustment method select remains unchanged.

### Search Behavior

Search should match against both:

- `symbol`
- `name`

Matching can be case-insensitive substring matching.

Examples:

- `AAP` matches `AAPL`
- `apple` matches `Apple Inc.`
- `spy` matches `SPY`

### Empty and Loading States

- While metadata is loading, the field should remain usable but show a loading or disabled state.
- If no results match, show an empty-state message.

---

## Filtering Requirements

Autocomplete suggestions must respect the Add Alert page's active filters.

The filtered asset universe must consider:

- exchange filters
- country filter
- asset type
- RBICS filters
- ETF filters

### Filter Rules

#### Exchange

- If no exchange is selected, do not filter by exchange.
- If one or more exchanges are selected, only include assets whose `exchange` matches one of them.

#### Country

- If country is `All`, do not filter by country.
- Otherwise only include assets whose `country` matches the selected country.

#### Asset Type

- `All` includes all assets.
- `Stocks` includes stock assets only.
- `ETFs` includes ETF assets only.

Implementation should follow the same classification logic already used elsewhere in the Add Alert flow where possible.

#### RBICS

When stock filters are active, narrow stock results based on selected RBICS fields:

- economy
- sector
- subsector
- industry group
- industry
- subindustry

#### ETF

When ETF filters are active, narrow ETF results based on selected ETF fields:

- issuer
- asset class
- focus
- niche

### Ratio Mode Constraint

Both ratio legs use the same filtered universe from the page state.

Implication:

- Users cannot currently pick leg 1 from one exchange universe and leg 2 from another if those assets are excluded by the shared page filters.

This is acceptable for this phase and should be documented as an intentional limitation.

---

## Technical Design

### New Component

Add a feature-local component:

- `apps/ui/web/app/alerts/add/_components/AssetAutocomplete.tsx`

Responsibilities:

- render combobox UI
- accept filtered options
- support searching by symbol and name
- notify parent on selection
- optionally support manual text editing if needed

Suggested props:

- `label`
- `placeholder`
- `ticker`
- `stockName`
- `onSelect`
- `disabled`

Optional:

- `description`
- `emptyMessage`

### New Filtering Helper

Create a feature-local helper or hook to centralize filtering logic, for example:

- `useFilteredAssetOptions()`

Suggested location:

- `apps/ui/web/app/alerts/add/_components/useFilteredAssetOptions.ts`

Responsibilities:

- read:
  - `useFullStockMetadata()`
  - add-alert filter atoms
- produce:
  - filtered asset option list
- return:
  - `options`
  - `isLoading`

Suggested option shape:

```ts
type AssetOption = {
  symbol: string;
  name: string;
  exchange: string;
  country: string;
  assetType: string;
};
```

### State Integration

Do not introduce new persisted form atoms for selected assets unless needed.

Continue using the existing atoms:

- single mode:
  - `addAlertTickerAtom`
  - `addAlertStockNameAtom`
- ratio mode:
  - `addAlertTicker1Atom`
  - `addAlertStockName1Atom`
  - `addAlertTicker2Atom`
  - `addAlertStockName2Atom`

Selection should update both related atoms together to prevent ticker/name drift.

### Submit Flow

`AddAlertForm.tsx` can remain mostly unchanged because it already reads those atoms when constructing the payload.

No alert creation API contract changes are required.

---

## Implementation Plan

1. Add `AssetAutocomplete.tsx`.
2. Add `useFilteredAssetOptions.ts` or equivalent helper.
3. Reuse `useFullStockMetadata()` as the source dataset.
4. Implement client-side filtering from current add-alert page atoms.
5. Replace the single-symbol freeform inputs in `AlertTickerSection.tsx`.
6. Replace the two ratio-leg freeform inputs in `AlertTickerSection.tsx`.
7. Preserve the existing adjustment method select.
8. Verify that alert submission still uses the selected ticker/name values without payload changes.

---

## Acceptance Criteria

### Functional

- In single-symbol mode, user can search by ticker or asset name.
- In single-symbol mode, selecting an option sets both ticker and stock name.
- In ratio mode, each leg has its own autocomplete.
- In ratio mode, both autocompletes search by ticker and asset name.
- In ratio mode, suggestions respect the page's active filters.
- Selected values still submit successfully through the existing Add Alert form.

### UX

- Dropdown options are readable and distinguish ticker from name.
- No-results state is shown when search finds nothing.
- Loading state is handled gracefully.
- The component matches the page's existing combobox styling.

### Technical

- No new backend autocomplete endpoint is introduced.
- Metadata comes from the existing `useFullStockMetadata()` query.
- Filtering logic is centralized rather than duplicated per field.
- Existing form atoms remain the source of truth for submission.

---

## Testing Plan

### Manual Test Cases

1. Single mode:
   - Type `AAPL`
   - Confirm `AAPL - Apple Inc.` appears
   - Select it
   - Confirm form submits successfully

2. Single mode name search:
   - Type `Apple`
   - Confirm `AAPL` appears

3. Ratio mode:
   - Enable ratio mode
   - Search `SPY` in first leg
   - Search `QQQ` in second leg
   - Confirm both populate and submit successfully

4. Filtered exchange:
   - Select a specific exchange
   - Confirm autocomplete results only include that exchange

5. Filtered country:
   - Select a country
   - Confirm autocomplete results only include that country

6. Asset type filter:
   - Switch to `ETFs`
   - Confirm stock-only names no longer appear

7. RBICS filter:
   - Apply a stock industry filter
   - Confirm autocomplete narrows accordingly

8. ETF filter:
   - Apply ETF issuer or niche filter
   - Confirm autocomplete narrows accordingly

9. No results:
   - Enter a term with no matches
   - Confirm empty-state text appears

10. Form regression:
   - Create one single-symbol alert
   - Create one ratio alert
   - Confirm existing submit behavior still works

---

## Risks

### Large Client-Side Dataset

`useFullStockMetadata()` may return a large dataset. Client-side filtering and search should be kept efficient.

Mitigations:

- filter first, then search
- limit visible results
- memoize derived options

### Filter Logic Drift

If autocomplete filtering logic differs from the rest of the Add Alert page, users may see inconsistent behavior.

Mitigation:

- centralize filtering in one helper
- mirror existing asset classification/filter semantics used elsewhere in the page

### Shared Ratio Filter Limitation

Using page-level filters for both ratio legs may be too restrictive for some future cross-market ratio use cases.

Mitigation:

- document this limitation
- defer per-leg filters to a future enhancement if requested

---

## Future Enhancements

- Add per-leg exchange or country filters for ratio alerts.
- Promote `AssetAutocomplete` into a broader shared component if other pages need the same behavior.
- Preload metadata higher in the app if cold-load latency becomes noticeable.
- Add keyboard-first selection polish if needed after initial rollout.

---

## File Targets

Expected implementation touchpoints:

- `apps/ui/web/app/alerts/add/_components/AlertTickerSection.tsx`
- `apps/ui/web/app/alerts/add/_components/AssetAutocomplete.tsx`
- `apps/ui/web/app/alerts/add/_components/useFilteredAssetOptions.ts`
- `apps/ui/web/lib/hooks/useStockDatabase.ts`

`useStockDatabase.ts` may not need functional changes, but it is the primary source dependency for this feature.
