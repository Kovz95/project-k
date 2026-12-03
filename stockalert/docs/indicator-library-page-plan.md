# Plan — Indicator Library page (`/indicators`)

## Goal

A read-only reference page under the sidebar **Data** section that shows the full
library of indicators available to alert conditions, and within each indicator
lists the signals/conditions it offers (the signal's human label + a
representative backend expression). It's a "browse the toolbox" page — no data
fetching, no mutations — so a user can quickly see what's available before
building an alert.

## Source of truth

The catalog is derived from the alert-condition definitions in
`app/alerts/add/_components/types.ts` and `ConditionBuilder.tsx` (the same
categories, condition-type labels, and `conditionEntryToExpressionRaw` example
expressions used by the Add-Alert builder), cross-checked against
`apps/ui/web/CLAUDE.md` §9. Rather than importing the builder's UI-coupled
internals, the page reads from a curated, structured data module so it renders
cleanly and stays stable.

## Architecture

Static, client-rendered page (matches other Data pages). No gRPC / server action.

1. **`lib/indicator-library.ts`** — the catalog data module (new).
   ```ts
   export type IndicatorSignal = {
     /** internal condition-type value, e.g. "rsi_oversold" */
     value: string;
     /** human label as shown in the Add-Alert builder, e.g. "Oversold" */
     label: string;
     /** representative backend expression, e.g. "rsi(14)[-1] < 30" */
     example: string;
   };
   export type IndicatorEntry = {
     /** category value, e.g. "rsi" */
     key: string;
     /** display name, e.g. "RSI" */
     name: string;
     /** group heading, e.g. "Momentum / oscillators" */
     group: string;
     /** one-line description */
     description: string;
     signals: IndicatorSignal[];
   };
   export const INDICATOR_LIBRARY: IndicatorEntry[] = [ … ];
   // Plus shared extras: MA types, MA input sources, z-score wrap note.
   ```
   Grouped using the same buckets as `CONDITION_TYPE_GROUPS` (Price, Moving
   averages, Momentum/oscillators, Volatility/bands, Trend, plus Volume and any
   others found: ichimoku, donchian, pivot_sr, trend_magic, supertrend, sar,
   obv_macd, harsi, ma_zscore, ewo, roc, willr, cci, atr, kalman_roc_stoch,
   ma_slope_curve, auto_trendline, indicator, custom).

2. **`app/indicators/page.tsx`** — thin page → renders `IndicatorLibrary`.

3. **`app/indicators/_components/IndicatorLibrary.tsx`** — the UI (client):
   - A search box at the top that filters across indicator name, group, signal
     label, and example expression (predictive — same feel as the alert filters).
   - Indicators grouped by their group heading; each indicator rendered as a
     `Card` (or an accordion/`details`) with its description and a table/list of
     signals: **Signal label** · `example expression` (monospace) · copy button.
   - A small footer/aside with MA types, MA input sources, and the z-score note.
   - Uses existing shadcn primitives (Card, Input, Table, Badge, Separator).
     Dark-mode-safe semantic tokens only.

4. **`components/app-sidebar.tsx`** — add to the `database` array (the "Data"
   section): `{ title: "Indicator Library", url: "/indicators", icon: <BookOpenIcon /> }`.

## Non-goals / decisions

- Static curated catalog (not a live registry read) — most reliable and matches
  the "reference page" intent. If indicators change, this module is the one place
  to update (call it out with a comment pointing at `types.ts`).
- No backend, proto, or deploy changes.

## Verify

`pnpm lint` + `pnpm build` in `apps/ui/web`; click through `/indicators`,
confirm search filters, and confirm the sidebar entry appears under **Data**.
