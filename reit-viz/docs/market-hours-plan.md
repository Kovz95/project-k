# Market Hours tab — every exchange's sessions in London time — plan

_Drafted 2026-11-06. Status: **P0–P4 BUILT 2026-11-06 on feat/market-hours; see §7 for what P0 changed.** Companions: `client/src/pages/EarningsCalendar.tsx`
(closest page shape), `server/routes.ts` `/api/earnings-calendar` (FMP disk-cache + serve-stale pattern to copy),
`client/src/lib/hints/` (page hint catalogs)._

## 0. Ask (user's words)

> "add a new tab which shows when each stock market opens, closes, pre trades and post trades in
> london local time. And make sure you adjust for daylight savings time adjustments as needed"

## 1. What the checks found

**The app has no market-hours code.** The only timezone logic is `America/New_York` "today" helpers
(`server/routes.ts:2771`, `server/earningsHistory.ts:53`, `pages/EarningsCalendar.tsx:48`) and an ET offset helper
(`server/intradayPrices.ts:157`). `date-fns` is installed, `date-fns-tz` and `luxon` are not. Built-in `Intl` is enough,
so no new dependency.

**FMP cannot be the source of the schedule.** All three market-hours endpoints were called on 2026-11-06:

| Finding | Evidence | Consequence |
|---|---|---|
| No pre/post fields | `all-exchange-market-hours` returns only open, close and a lunch-break pair | Pre/post must come from a curated table |
| Offsets are a snapshot | NYSE reads `09:30 AM -05:00` today, and that offset is wrong from 14 Mar | Use the IANA `timezone`, never the offset |
| Hours go `"CLOSED"` when out of session | ASX, NZE, SAU, KUW and others returned `CLOSED` instead of their hours | Cannot be cached as a static timetable |
| Some rows look wrong | KOE (KOSDAQ) opens 09:30 but KSC (KRX) opens 09:00 | Check values against exchange pages |
| Holiday coverage is uneven | NYSE and JPX return Jan 2027 rows. LSE queried to 30 Apr 2027 stops at 31 Dec 2026, missing New Year's Day, Good Friday and Easter Monday. ASX queried to 31 Jan 2027 also stops at 31 Dec, missing New Year's Day and Australia Day | A missing holiday must read "not confirmed", never "open" |
| Early closes work | NYSE 24 Dec `13:00`, LSE 24 Dec `12:30`, ASX 24 Dec `14:10`, all exchange-local; `isClosed` is `null` on these rows, not `false` | Usable, once treated as local time |

So the **curated table owns the schedule and FMP supplies only holidays and early closes.**

**US hours are about to change.** Nasdaq and NYSE Arca are targeting **6 Dec 2026** for near-24-hour trading: Nasdaq
23/5 with a new 21:00–04:00 ET overnight session, and NYSE Arca a 22-hour day. The date is conditional on SIP readiness
and remaining SEC sign-offs. The table therefore needs effective-dated schedules, so the change is a data edit and not
a rewrite.

## 2. DST: what has to be right

Clock changes in the next 12 months, computed from the `Intl` tz database:

| Zone | Changes |
|---|---|
| London | 28 Mar 2027 (→BST), 31 Oct 2027 (→GMT) |
| New York, Toronto | 14 Mar 2027, then 7 Nov 2027 |
| Paris and the rest of the EU | 28 Mar 2027, 31 Oct 2027 (same instant as London, so the gap never moves) |
| Sydney | 4 Apr 2027, 3 Oct 2027 |
| Auckland | 4 Apr 2027, 26 Sep 2027 |
| Tokyo, Hong Kong, Mumbai, São Paulo | none, but their London time still moves when London changes |

Results that fall out of this and must be handled:

- **US/UK gap weeks.** NYSE opens at **13:30** London instead of 14:30 from 14–27 Mar 2027 and from 31 Oct–6 Nov 2027.
- **Asia moves too.** Tokyo opens at 00:00 London in winter and 01:00 in summer, though Japan has no DST.
- **Sydney has three London open times a year.** ASX is at 23:00 the previous day (GMT), 00:00 (late Mar–early Apr and
  Oct, when both or neither hemisphere has shifted), and 01:00 (Apr–Oct).
- **Sessions cross London midnight.** A Tuesday ASX session can open on Monday night in London, so sessions must be
  keyed to the **exchange's local date**, with a "−1 day" tag on the London time.

Rules for the code:

1. Store exchange-local wall times plus an IANA zone. Never store London times, UTC times or offsets.
2. Convert per date: local date + wall time + zone → UTC instant → format in `Europe/London`.
3. Always format with an explicit `timeZone: "Europe/London"`, so the page is still right on a laptop outside the UK.
4. No hardcoded DST dates. Transitions are discovered by scanning `Intl` offsets.

## 3. Design

### Data: `shared/marketHours.ts`

It lives in `shared/` because the deploy ships only `dist/`, so a data file on disk would not reach prod.

```ts
type SessionKind = "pre" | "openAuction" | "core" | "lunch" | "closeAuction" | "post" | "overnight";
interface Session { kind: SessionKind; start: string; end: string; tradable: boolean } // local "HH:mm"; end < start = crosses midnight
interface Schedule { from: string | null; sessions: Session[] }                        // effective-dated
interface ExchangeDef { id: string; name: string; tz: string; fmpCode: string; region: string;
                        weekdays: number[]; schedules: Schedule[]; sourceUrl: string; verifiedOn: string }
```

`tradable` matters because "pre-market" means different things. The US has real extended-hours trading, whereas most
other markets have an order-entry or auction phase in which nothing trades until the uncross. The page labels the two
differently rather than implying that you can trade at 07:50 in London.

### Timetable

The live table is `EXCHANGES` in `shared/marketHours.ts`, with a source and quality flag per market. The seed values
first drafted here were replaced after P0 (§7).

### Engine: same file, pure functions

- `zonedToUtc(localDate, hhmm, tz)`: `Intl` offset lookup with a second pass to settle around a transition.
- `sessionsOn(exchange, localDate, holidays)`: picks the schedule in force and applies closures and early closes.
- `statusAt(exchange, nowUtc)`: pre / auction / open / lunch / post / closed / holiday, plus the next event.
- `clockChanges(tz, from, to)` and `gapWindows(from, to)`: feed the DST panel.

### Server: `GET /api/market-holidays`

Copy the earnings-calendar pattern: disk cache in `sharedDataDir()`, 24h TTL, serve stale and back off for an hour on
failure, and return an empty result when `FMP_API_KEY` is absent (the key exists only on prod). That is about 14 calls a
day. The response includes a `coveredThrough` date for each exchange, and a small manual list in `shared/` fills the
known LSE/ASX gaps.

### Page: `/market-hours`

Wire it up in `client/src/App.tsx`: `links` (~:329, top level, `Clock` icon, not `universeControlled`), the palette
list (~:692) and the `Route` block (~:857). Page root is `h-full overflow-y-auto`.

1. **Header:** live London clock with GMT/BST label, a date picker (default today), and a Local time toggle.
2. **Exchange table:** Status, Exchange, Pre, Open, Lunch, Close, Post, Next event (countdown), UTC offset vs London
   on that date. Sortable, with the usual header filters. A "−1 day" tag appears on times that land on the prior London
   date, plus Holiday / Early close / "Holiday calendar not confirmed" badges.
3. **24-hour timeline:** one row per exchange across 00:00–24:00 London, sessions coloured by kind, with a now line.
   Plain positioned divs, no chart library.
4. **Clock changes panel:** the next transitions and any gap window, in plain words ("NYSE opens 13:30 London until
   28 Mar, one hour earlier than usual").

The date picker is what makes DST checkable: pick 16 Mar 2027 and NYSE should read 13:30. Selected exchanges persist per
user. Hints go in `lib/hints/marketHours.ts`, which `test-hints` discovers automatically.

## 4. Phases

| Phase | Work | Done when |
|---|---|---|
| **P0** | Check every seed value against the exchange's own page, recording `sourceUrl` + `verifiedOn`. Confirm the 6 Dec go-live and the exact Arca windows, and that the prod FMP key can reach `/stable/holidays-by-exchange` (only the MCP connector was tested) | No unticked cell left |
| **P1** | `shared/marketHours.ts` + `scripts/test-market-hours.ts` | Golden table passes |
| **P2** | Page with table, header and date picker; nav, route, hints | Renders on the Vite proxy |
| **P3** | `/api/market-holidays`, badges, `coveredThrough`, manual gap list | Closures and early closes show; JSON, not 200 HTML |
| **P4** | Timeline and clock changes panel | Wraps correctly across midnight |
| **P5** | Deploy, then functional prod check | `verify-market-hours.mjs` passes on prod |

### Golden test cases (London time)

Rows marked † are computed from the `Intl` zone data during planning. The rest follow from the same rules.

| Local date | NYSE 09:30 | Tokyo 09:00 | ASX 10:00 |
|---|---|---|---|
| 2026-11-06 † | Fri 14:30 | Fri 00:00 | Thu 23:00 |
| 2027-03-16 † (US gap) | Tue 13:30 | Tue 00:00 | Mon 23:00 |
| 2027-03-30 † (UK on BST) | Tue 14:30 | Tue 01:00 | Tue 00:00 |
| 2027-04-06 † (Sydney back) | Tue 14:30 | Tue 01:00 | Tue 01:00 |
| 2027-10-05 † (Sydney forward) | Tue 14:30 | Tue 01:00 | Tue 00:00 |
| 2027-11-02 (autumn gap) | Tue 13:30 | Tue 00:00 | Mon 23:00 |

Also test: the 2026-12-24 NYSE early close reads 18:00 London, 2026-11-26 shows NYSE closed, a date before and after
6 Dec picks the right US schedule, and results are identical with the process `TZ` set to `Asia/Tokyo`.

## 5. Decisions (defaults in use unless changed)

1. **Placement:** top-level "Market Hours" tab.
2. **Markets:** the 13 rows above. Adding one later is a table entry.
3. **Pre/post meaning:** show auctions and extended hours together, tagged tradable or auction-only.
4. **US overnight session:** a separate "Overnight" lane from 6 Dec, so Pre and Post keep their usual meaning. Move
   the date in the table if the launch slips.

## 6. Risks

- **Hand-kept timetable goes stale.** Exchanges do change hours (Tokyo moved its close to 15:30 in Nov 2024). The
  `verifiedOn` date is shown in the row tooltip.
- **Holiday feed gaps.** Handled by the "not confirmed" state; the manual list needs a yearly top-up.
- **Future DST rule changes** arrive only via browser tz updates. Low risk, and no code change would be needed.

## 7. What P0 changed

Checking every value against exchange sources on 2026-11-06 corrected the plan:

- **B3 follows US clocks.** Brazil has no DST, yet B3's close moved to 17:55 on 3 Nov 2026 (16:55 during US summer). FMP
  still showed 16:55. Handled by `Schedule.usDst`. B3 sets each switch by circular, so a switch date could differ from
  the rule.
- **NSE changed twice.** A closing auction began on 3 Aug 2026 (15:15–15:35) and moves to 15:30–15:40 from 7 Dec 2026
  (SEBI circular of 15 Oct 2026, secondary sources only).
- **KRX** launched an after-market to 20:00 on 14 Sep 2026. The KRX pre-market is delayed, and Nextrade is a separate venue.
- **SIX** continuous trading ends at 17:20, with the auction to 17:30 and Trading at Last to 17:40.
- **Tokyo** continuous trading ends at 15:25, with the auction to 15:30.
- **TSX** post session is 16:15–17:00, at the last sale price only.
- **Early-close times mean different things.** FMP quotes Euronext's auction end (14:05) and ASX's auction start (14:10).
  Handled by `earlyCloseShiftMin`.
- **Holiday coverage is thinner than §1 says.** Only the US reaches through 2027. Most others stop at the end of 2026,
  JPX and HKEX stop at 1 Jan 2027, and Shanghai ends at 7 Oct 2026, so it reads "Not confirmed" from then on.
- **Live view** shows a market's next session while it is on its weekend, or Asian rows go blank on a London Friday night.

Not modelled: special sessions such as NSE Muhurat trading, and B3's option-expiry after-market.
