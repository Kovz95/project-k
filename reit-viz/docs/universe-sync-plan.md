# Stock Alerts price database ↔ Global Universe: sync plan

**Date:** 2026-12-05 · **Status:** built and deployed (4276153c; never-priced count fix b1e17f74), Step E passed on prod. Decisions in §8, all as recommended; as built in §9.
**Spans:** viz (`reit-viz/`, Universe › Global, Universal Screener, Breadth's
universes, Liquidity Capacity) and the alert app (`stockalert/`,
`stock_metadata`, `daily_prices`; the Price Database and Stock Database pages).

## 1. The ask

The Stock Alerts price database and viz's Global Universe should list the same
companies. Find out how far apart they are and why, make them match, and keep
them matched.

## 2. How each list is made today

Both lists come from the **same FactSet Universal Screen export**
(`GLOBAL-UNIVERSE.xlsx`, dated 2026-06-16). They have drifted apart since then
because each side is kept up differently.

| | Global Universe (viz) | Price database (alert app) |
|---|---|---|
| Built by | `scripts/build-global-universe-factset.cjs` → `client/public/data/global-universe.factset.json` (built 2026-07-01). Bloomberg mode's `global-universe.json` has the same 9,414 names, with BICS levels (rebuilt 2026-10-07). | `stockalert/migration/refresh_stock_universe.py` + `.sql`, run by hand on 2026-06-16. It adds and updates rows but never removes them. |
| Changes since | None. Static files in the build; nothing changes which names are in it. | Korea added from a separate screen (2026-06-18, `korea_stage.csv`). ETFs (1,001, from 2025). Manual listings (VMRK, the ASX fixes). 188 delisted symbols retired by migrations 011, 012, 017–019, with their price history kept. |
| Symbol spelling | Charts and Breadth reach the alert DB through `yahooSymbolCandidates` (`server/yahooPrices.ts`) and then `toAlertTicker` (`shared/alertSymbols.ts`). | Python `to_fmp` in `refresh_stock_universe.py` |
| Prices | Yahoo, fetched on demand (`yahooPrices.ts`) | FMP, stored daily (`daily_prices`, …) |

So there are two symbol converters. They disagree on a few markets, and nothing
tells either side when the other adds or drops a name.

## 3. How far apart they are

Measured against the **local** copy of the alert DB, which has migrations
through 020 (the same listings as prod, give or take manual edits). Step A
re-measures on prod.

**9,341 of the 9,414 Global Universe names (99.2%) match an alert listing.** Both
data-mode files give the same counts.

**In the Global Universe only: 73**

| Count | What | Names |
|---|---|---|
| 48 | **Delisted, already retired from the alert DB** (migrations 011, 017, 018) | AVB, UDR, NSA, 22 more US names (mostly finished SPACs, plus BBBY, SKLZ, EEX, ACH, MDV, NCSM…), 8 Tokyo, 6 Toronto, 5 Europe/UK, and one each in Taiwan, Hong Kong, ASX and Malaysia |
| 17 | **In both, spelled differently** (viz's converter misses them) | 5 Bucharest (`H2O-RO` ↔ `H2O.BU`), 6 Iceland (`ARION-IS` ↔ `ARION.IS`), `BT.A-GB` ↔ `BT.A.L`, `LIVEPOLC.1-MX`, `COMP.EQ-US` ↔ `COMP`, Slovenia `NLBR`, Croatia `KOEI`, Bulgaria `GR6` |
| 6 | SPAC units (`.UT`), which FMP doesn't carry | QLEP, MTNE, FTRA, DGAC, PLUN, OTAI |
| 2 | **Missing from the alert DB, still trading** | LABS.L (Life Science REIT) and GOLD (Gold.com, Inc., NYSE). Both quote on FMP. Migration 012 moved the old `GOLD` row to the ASX ETF it really was, so the NYSE company was never listed. |

**In the alert DB only (stocks): 832**

| Count | What |
|---|---|
| 814 | **Korea**: the KOSPI/KOSDAQ screen added on 2026-06-18, plus two foreign companies listed in Seoul. The Global Universe has 3 Korean names. |
| 17 | The spelling twins above |
| 1 | EQR, still listed locally. Migration 017 retired it on prod once its alert had moved to VMRK. |

**Not compared, by design:**
- **ETFs:** 1,003 in the alert DB. The Global Universe holds no ETFs.
- **Price history with no listing:** 1,317 symbols, from retired or respelled listings. Migrations 017–019 keep a retired listing's bars on purpose.

**16 alert listings have no price bars**, all among the 17 twins (all but COMP).
Checked against FMP on 2026-12-05:

| Listing | On FMP |
|---|---|
| `BT.A.L` | Trades as **`BT-A.L`**: respell it |
| 6 Iceland, `*.IS` | FMP reads `.IS` as **Istanbul**; Iceland is **`.IC`**. ISB, BRIM, HAGA, FESTI and REITIR quote as `.IC`: respell them. ARION has no `.IC` quote. |
| 5 Bucharest, `*.BU` | Not found (neither `.BU` nor `.RO`) |
| `LIVEPOLC.1.MX` | Only the US OTC line (ELPQF) |
| `NLBR.SI` (Ljubljana) | `.SI` is **Singapore** on FMP. NLB trades only as a London GDR. |
| `KOEI.HR` (Zagreb), `GR6.BG` (Sofia) | Not found |

The daily runs ask FMP for these every day and get nothing back.

## 4. What "the same" should mean

One list of companies, two views of it:

- **Which companies exist:** the alert DB's stock listings. That list is
  maintained: delistings are retired there, new names (VMRK) are added there,
  and it is the list that gets priced every day. The Global Universe is a June
  snapshot that nothing maintains.
- **How they are classified, and their fundamentals:** unchanged. The FactSet
  screen covers both sides, and Bloomberg mode keeps its BICS levels.
- **Kept on purpose, and listed by the check:**
  - ETFs stay in the alert DB only.
  - Names FMP can't price stay in the Global Universe only; viz prices them from Yahoo.
  - SPAC units are dropped.

## 5. Design

### 5.1 One symbol rule
- Add `fdsToAlertSymbol(fdsTicker)` to `shared/alertSymbols.ts`, a TypeScript port
  of `to_fmp` with these fixes:
  - Iceland → `.IC`.
  - UK dual class → `BT-A.L`.
  - The Bucharest, Ljubljana, Zagreb and Sofia rows flagged as not on FMP.
- It replaces the Python converter, so the Global Universe build and the
  `stock_metadata` refresh can't disagree.
- Tests: every Global Universe record that has an alert listing maps to it (all
  9,358 pairs, the 17 twins included), and the converter agrees with `to_fmp`
  apart from the deliberate fixes.

### 5.2 Each Global Universe record carries its alert symbol
- The build writes an `alertSymbol` field on each record, plus `fmp: false` for
  markets FMP doesn't carry.
- Joining the two lists becomes a lookup instead of a guess.
- Breadth (`breadth-symbols.ts`), Create alert and Open in Charts read the field.
  They keep today's lookup chain as the fallback.

### 5.3 The Global Universe follows the alert DB, live
New `server/globalUniverseSync.ts`. It joins the mode's static file with the
alert DB's listings (`getFullStockMetadata`, already a bridge read), keeps the
result for 30 minutes, and serves it as the Global Universe. The client loader,
`advNightly` and `alerts/adapters` read the joined list first and fall back to
the static file (kiosk, alert stack down).

- **A file record whose alert listing is gone** is marked `listed: false`, unless
  it is flagged `fmp: false`. It drops out of the Global Universe page, the
  screeners, Breadth's universes and Liquidity Capacity. It **stays in the
  data**, so tags, baskets, classification overrides and exclusions keyed to it
  still resolve.
  - A delisting retired in the alert app (a migration, or the Delete page)
    reaches viz without rebuilding the Global Universe.
- **An alert stock listing with no file record** (Korea; future manual adds) is
  added from its `stock_metadata` row:
  - Fields: name, nation, exchange, the six RBICS levels, price, market cap,
    sales and ADV.
  - `ticker` is the alert symbol, and `fdsTicker` is derived from it, so Yahoo
    prices it as usual.
  - In Bloomberg mode its BICS levels stay blank, so it shows as Unclassified
    until a Bloomberg workbook covers it (D2).

### 5.4 The alert DB follows a new screen export
- `scripts/universe-refresh.ts` replaces `refresh_stock_universe.py`. It reads a
  new `GLOBAL-UNIVERSE.xlsx` once and writes both Global Universe files and the
  `stock_metadata` staging CSV, using the one converter.
- It reports three lists: adds, updates, and names the screen dropped.
- Loading prod:
  - A new manual workflow, `server-universe-refresh.yml`, copies the CSV in and
    runs the existing add-and-update SQL. It does a dry run (counts only) first,
    then applies.
  - Removals stay reviewed migrations, as 017–019 were.
- New listings need no extra step: a ticker with no stored bars gets the full
  history on its next daily run.

### 5.5 The check
- `scripts/universe-sync-check.ts`, read-only, runs as `verify-prod.yml
  what=universe`. It lists:
  - **Global Universe names with no alert listing**, by cause: retired (hidden),
    not on FMP (kept on purpose), or anything else (to add).
  - **Alert stocks with no file record:** shown through the live join, and
    listed so the next build includes them.
  - **Alert listings with no bars after 5 days:** FMP doesn't price them, so
    respell or retire them.
  - **Field drift** between a file record and its listing: name, nation,
    exchange, ISIN, RBICS.
- **A coverage line on Universe › Global**, for example: "9,341 of 9,414 names
  priced by the alert app · 48 delisted hidden · 10 not on FMP".

## 6. Steps

| Step | What | Deploys? |
|---|---|---|
| A | **Measure on prod (read-only).** §3 against prod's listings, plus each listing's newest bar. Confirm prod has bars for Korea, Iceland and Bucharest. Check viz references (tags, baskets, overrides, exclusions, the Book) to the 48 delisted names. Throwaway probe branch, deleted afterwards. | No |
| B | **Alert DB fixes**, one idempotent migration (021). Respell `BT.A.L` → `BT-A.L` and five Iceland names to `.IC`, moving their alerts and portfolio entries as in migration 012. Retire the listings FMP can't price (D4). Add LABS.L and GOLD (NYSE). Also in `schema.sql` if any DDL. | Yes (Go services restart and run it) |
| C | **viz:** the converter, `alertSymbol`/`fmp` written into both Global Universe files (no new export needed), the live join, the coverage line, the check, and tests. | Yes |
| D | **Korea in the Global Universe** (D2), through the join in Step C; no file edit. | With C |
| E | **Prove it on prod.** `what=universe` shows nothing unexplained. The Global Universe, Universal Screener and Breadth counts move by the expected amounts: −54 delisted names and units, +814 Korean names. Stores unchanged. | No |
| F | **Next screen export:** `universe-refresh.ts` plus `server-universe-refresh.yml`, dry run first. | Data only |

## 7. Risks and what's not in this plan

- **Saved work keyed to a hidden name** (tags, baskets, overrides): hidden rows
  stay in the data and only leave the lists. Step A counts these references
  before anything is hidden.
- **Breadth's "not found" list shrinks** once the 17 twins map. Its universes
  gain Korea under the join.
- **FMP usage:**
  - Respelled and added listings add a few daily fetches.
  - Retiring the names FMP can't price removes 10 fetches that fail every day.
  - Korea's fetches already run (Step A confirms).
- **Not in this plan: making the prices the same.** viz charts Global Universe
  names from Yahoo; the alert app uses FMP. viz could read the alert DB's bars
  instead. That is a separate, larger change, with FMP bandwidth costs and
  different symbol coverage. Worth its own plan if wanted.

## 8. Decisions

- **D1: which list decides which companies exist?**
  - (a) The alert DB *(recommended: it's the maintained list, and the one that
    gets priced)*.
  - (b) The Global Universe file. The alert DB would then re-add delisted names,
    and Korea would leave the alert app.
  - (c) The union of both.
- **D2: Korea (814 names) in the Global Universe?**
  - Yes, through the live join *(recommended)*. In FactSet mode they get their
    RBICS levels. In Bloomberg mode they show as Unclassified until a Bloomberg
    workbook covers them.
  - Or keep them in the alert app only.
- **D3: ETFs**
  - Keep them in the alert DB only *(recommended: the Global Universe is an
    equity list, and viz's screens assume companies)*.
  - Or add them to the Global Universe.
- **D4: the 10 listings FMP can't price** (5 Bucharest, Zagreb, Sofia, Ljubljana,
  Liverpool's Mexico line, Arion Banki)
  - Retire them from the alert DB, keeping them in the Global Universe as "not
    on FMP" *(recommended: they have never had a bar, and the daily runs fail on
    them every day)*.
  - Or keep them listed with no prices.
- **D5: delisted names and SPAC units in the Global Universe (54)**
  - Hide them, kept in the data *(recommended)*.
  - Or delete them from the files. That breaks any tag or basket that points
    at them.
- **D6: run Step A's read-only prod probe?** It pushes a throwaway branch and
  runs one manual workflow; nothing deploys. *Recommended: yes.*

## 9. As built (2026-12-05)

All six decisions went with the recommendation. Steps A–D and F are built;
Step E runs after the deploy.

### 9.1 Step A: what prod held (read-only probe, 2026-12-05)
- 11,051 listings. **752 stock listings had never had a daily bar**: Korea 243,
  BSE India 228, Istanbul 168, Toronto 23, Malaysia 18, Taiwan 11, Indonesia 8,
  São Paulo 7, Iceland 6, Xetra 5, Bucharest 5, a few elsewhere.
- Most of these were spelling: the June screen loader stored BSE codes
  (`500002.NS`), Toronto units as `-UT.TO`, Iceland as `.IS` (Istanbul on FMP),
  `BT.A.L`, Santiago classes with a dot. Each was looked up on FMP by ISIN and by
  spelling: **260 have an FMP quote under another symbol** (214 BSE → `NAME.BO`,
  10 BSE → NSE, 23 Toronto, 5 Iceland, 2 Korea `.KQ` → `.KS`, 2 Santiago, one
  each London, Taiwan TPEx, and two renamed companies).
- 10 have no FMP prices at all (D4). The other ~480 (Korea 241 FMP doesn't carry,
  kept on purpose when Korea was loaded; Istanbul 166; Malaysia 16; Indonesia 8;
  …) stay listed: retiring them is a separate decision.
- No alert or portfolio entry on any affected symbol. Bars already stored under
  `BT-A.L`, `FESTI.IC` and `ISB.IC` (from before the screen loader renamed them).
- viz references to names that get hidden: baskets and tags on UDR, exclusions
  AVB and NSA. All keep working: hidden rows stay in the data.

### 9.2 What was built
- **The symbol rule**, `shared/alertSymbols.ts`: `fdsToAlertSymbols(fds)` (the
  candidates, FMP's spelling first, then the screen loader's legacy one) and
  `fdsOnFmp(fds)`. `toAlertTicker` (Charts / screeners → Add Alert) returns the
  new spellings. The respelling list is `shared/alertSymbolRespellings.json`.
- **Migration 021** (`stockalert/database/sql/migrations/021_respell_listings_fmp_quotes.sql`):
  respells the 260 (alerts and portfolios follow, as in 012), retires the 10 with
  no bars, lists GOLD (Gold.com, NYSE). Idempotent; tested locally in a
  rolled-back transaction, twice in a row.
- **The live join**, `server/universeSync.ts` (§5.3's `globalUniverseSync.ts`):
  `GET /api/global-universe/live?mode=` (rows with `alertSymbol`, `listed: false`
  on the ones the alert DB dropped, `fmp: false` on the ones FMP can't price,
  `source: "alert"` on the added ones) and `GET /api/universe-sync?mode=` (the
  report: counts, hidden list, drift, never-priced and stale listings from
  `LoadPriceData` + `ScanStaleDaily`). 30-minute cache; an alert stack that
  doesn't answer, or answers with under 5,000 listings, leaves the file in charge.
  Built once 15 s after boot so the server's own loaders (nightly ADV, RS, Absolute
  Direction, earnings symbols) list it too.
  - The alerts adapters (screen alerts' global universes), walls and saved
    scopes, and `useGlobalUniverse` (every page that lists the Global Universe:
    Universe › Global, Universal Screener, Breadth, Liquidity Capacity, …) read it.
  - Lookups keep every row: `useGlobalAdvMap` / `useGlobalGeoMap`, row-id price
    aliases, basket caps (`loadGlobalUniverseAll`), basket outsiders (a delisted
    member keeps its name), tag auto-baskets.
- **Coverage line** on Universe › Global (`gu-sync-line`): names listed, added by
  country, FMP doesn't price, and an expandable list of the ones left out.
- **Yahoo**: Iceland `.IC` and Bucharest `.RO` now map (they had no Yahoo suffix),
  and Toronto units go out as `-UN.TO`.
- **Breadth** (`breadth-symbols.ts`) tries the join's rule first.
- **The check**: `scripts/universe-sync-check.mjs`, `verify-prod.yml what=universe`
  (action `server` skips the browser).
- **Step F**: `scripts/universe-refresh.ts` (replaces `refresh_stock_universe.py`,
  deleted) and `server-universe-refresh.yml` (dry run with the load rolled back,
  then apply). It leaves out listings FMP can't price, screen rows that would
  rename an ETF, and **symbols with bars but no listing** (retired by a migration:
  the June export still holds 179 delisted names, AVB, EQR and UDR among them),
  unless named in `readd`. The Global Universe files are still built by
  `build-global-universe-factset.cjs` / `build-global-universe.cjs`; membership
  follows the alert DB through the join, so they needn't be rebuilt for it.
- Tests: `scripts/universe-sync.test.ts` (converter, the JSON against migration
  021, the join, both real files); `stock-alerts-crosslinks` and
  `breadth-universe` updated for the new spellings.

### 9.3 Expected on prod after the deploy (Step E)
Measured against prod's listings with 021 applied in a copy: 9,224 of 9,414 file
rows listed, 180 hidden (delisted per 011/017–019, 6 SPAC units, LABS, EQR → its
successor VMRK comes in as its own row), 10 kept as not on FMP, 815 added (812
Korean, 900290.KS, 950160.KQ, VMRK). The 257 respelled listings without bars get
their history on their exchange's next daily run; until then the report lists
them as never priced.

### 9.4 Step E on prod (2026-12-05, after the deploy)
- `verify-prod.yml what=universe`: 16/16. 11,042 listings; 9,224 of 9,414 file
  rows listed, 180 hidden, 10 kept as not on FMP, 815 added (812 Korean); both
  modes list the same 10,049 companies; GOLD listed; the respelled listings
  matched; the page shows the joined list; stores unchanged.
- 711 stock listings without a bar: 228 respelled by 021, waiting for their
  exchange's first daily run, and 483 FMP doesn't carry (Korea 241, Istanbul 168,
  Malaysia 18, Taiwan 11, …), left listed (user's decision, 2026-12-05).
- The first run counted 3,926 never priced: LoadPriceData answers at most 50,000
  rows, and the report read every ticker in one call. Fixed (b1e17f74) to read
  3,000 tickers at a time and refuse an answer at the cap.
- Stock Alerts checker: 113/113.
