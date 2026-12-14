# Scan → alerts — plan

**Date:** 2026-12-14 · **Status:** plan, nothing built. Choices A–F (§5) are open.

## 1. Goal

After any Scanner run, one **Create alerts** button that makes alerts for the conditions the scan used, on the
same stocks or pairs it scanned. That covers single symbols or ratio pairs, one timeframe or grouped daily/weekly
conditions, and any universe source: filters and portfolio, a symbol list, a viz universe, a ticker group's pairs or
a portfolio's pairs.

## 2. Does it exist? Only one narrow case

| Path | What it does today | What's missing |
|---|---|---|
| Scanner results › **Create alerts…** (`app/scanner/_components/ScanToAlertDialog.tsx`) | Makes one recurring alert per **matched** symbol, with the scan's exact conditions, timeframe and AND/OR. "Alert once per setup" is pre-ticked only when a condition reads another timeframe (`_weekly[`…). | **Pair scans:** the button is hidden (`isRatioResults` in `app/scanner/page.tsx`). **Grouped (multi-timeframe) scans:** the dialog says "can't be turned into alerts automatically yet" and points to Add Alert. **Universe:** it only offers the matches, never every name scanned. **Lookback:** not carried. **Duplicates:** pressing it twice makes two of each. The alert service accepts identical alerts, and `createAlertsBulk` never counts `skippedDuplicates`, so it always reports 0. |
| **Add Alert** (`app/alerts/add/`) | Can make every shape by hand: "apply to filtered" (filters → one alert each), a pasted ticker list, one ratio pair, a ratio group (every pair of a list), and grouped timeframes. | You rebuild the conditions and the universe yourself. Portfolio pairs aren't a source. |
| Ready-made template › **Create alert** (built 2026-12-14, not deployed) | Opens Add Alert as a ratio alert with the template's daily and weekly groups, alert-once on, and leaves the pair to pick (`?ratio=1`). | One pair at a time; only the two ready-made templates. |
| **Nightly Screens** (`/alerts/screens`, `server/alerts/`) | Re-runs about 30 saved viz screens after the close (22:45 UTC) and posts each run's **new** names to the Inbox as one card. | The alert Scanner isn't one of its screen kinds (`ADAPTERS` in `server/alerts/adapters.ts`). |

So the feature doesn't exist. The one case that works today is a single-stock scan on one timeframe, and only for
the names that matched.

## 3. What "the same" has to mean

- **Conditions.** The exact expression strings the scan sent:
  - a flat list with its AND/OR;
  - or the groups with their inter-group AND/OR, sent as `mixed_timeframe_params`, the shape Add Alert's
    `buildMixedTimeframeParams` produces, which is also strings.

  The Scanner already keeps these strings for the last scan (`scannerLastScanAtom`: `conditions`, `groups`,
  `groupLogic`), so nothing is re-derived from the editor.
- **Timeframe.** The scan's own.
- **Universe.** What the scan actually ran over:
  - single symbols: `filteredSymbolsForScan`, whatever its source;
  - pairs: `pairsForScan`, a ticker group's combinations or a portfolio's pairs.

  Today the snapshot doesn't keep these lists (§6 Step 1).
- **Same bars.** Both run the same expression engine (`stockalert/expr`). A ratio alert builds its series with
  `indicator.RatioOHLCV`, the function the scan uses (`alert/checker.go` `seriesForAlert`). It does this for grouped
  timeframes too, so a name the scan passes on a bar is one the alert would trigger on for that bar.
- **What can't match, so the dialog says it:**
  - **Lookback.** A scan with Lookback N passes a name true on any of the last N bars. An alert reads the newest
    bar.
  - **Timing.** An alert runs at its exchange's close plus 40 minutes. A ratio alert runs on the first leg's
    exchange (`resolveAlertListing`), so a US / Europe pair is checked at whichever close its first leg has.
  - **Frozen universe.** Alerts are one per ticker or pair. A stock that joins the filter or portfolio later gets no
    alert unless option B (§5) is used.

## 4. Scale: why this needs choices

There were 175 alerts on prod on 2026-12-14 (the checker's count). Scanning "the same universe" can mean far more:

| Scan | Alerts |
|---|---|
| 500 symbols from filters | 500 |
| Ticker group of 50 → pairs | 1,225 |
| Ticker group of 200 → pairs | 19,900 (the scan's cap is 20,000) |

Each alert is checked every run on its exchange. A triggered one goes to the Inbox, phone pushes and Discord, when
Discord is on. A **recurring** alert fires on every bar while it stays true, so "RSI(14) < 50" on 500 names can mean
hundreds of pings a day. **Hourly** alerts make the worker fetch hourly bars for every alert ticker each hour (the
hourly gate, `alert.NeedsHourly`). Creating is one gRPC call per alert, so 20,000 would take a long time.

## 5. Choices

- **A. Which names.**
  - (1) Matches only: today's behaviour, extended to every scan shape.
  - (2) Everything scanned.
  - (3) Both, offered in the dialog with the count of each.

  *Recommended: (3).*
- **B. Separate alerts, or one saved scan.** Per-name alerts work through the normal pipeline: Discord, Inbox, push,
  alert-once, the Alerts pages. A **scan alert** instead saves the scan once, re-runs it after the close and posts
  the names that newly pass as one Inbox card plus one push, like Nightly Screens. It needs no thousands of alerts,
  and it re-reads the universe each night, so new members count. *Recommended: both. Per-name alerts up to a cap
  (1,000; 100 for hourly). Above the cap, the dialog offers only the scan alert.*
- **C. Alert once per setup** (`trigger_on_change`) on by default. *Recommended: yes for every scan-made alert,
  with a box to untick.*
- **D. Duplicates.** Skip a name that already has an alert with the same ticker(s), timeframe and conditions, and
  count the skips. *Recommended: yes.*
- **E. Names.** "Scan · \<short summary or template name\> · TICKER" (or A/B), so the batch can be found and
  deleted together through the alert-name search in Delete Alerts' filter sidebar (`nameSearch`). The result
  screen links there. *Recommended: yes.*
- **F. Hourly scans.** Per-name hourly alerts only up to 100. The scan alert runs nightly, so it can't stand in for
  an hourly scan. *Recommended: cap and say so.*

## 6. Build steps

1. **Keep what the scan ran over.** `scannerLastScanAtom` also saves:
   - the mode (symbols or pairs);
   - the universe: symbols with exchange and country, or pairs;
   - the lookback;
   - a short summary or the template's name.

   A pure function `scanAlertInputs(snapshot, which)` in `viz/scan-alerts.ts` turns it into create requests:
   - single → `ticker`;
   - pair → `isRatio`, `ticker1`, `ticker2`, `ratio: "Yes"`;
   - flat → `conditions.condition_1`;
   - grouped → `mixedTimeframeParams`.
2. **Server.**
   - `createAlertsBulk` takes ratio items.
   - It checks duplicates once per batch against the existing alerts (normalised tickers, timeframe, conditions)
     and counts `skippedDuplicates`.
   - It refuses more than the cap even if the client asks.
3. **The dialog.** "Create alerts…" shows after every finished scan, whatever its shape. It shows:
   - the conditions and timeframe;
   - Matches (N) or Everything scanned (M);
   - alert-once, ticked;
   - how many would be skipped as duplicates;
   - the cap and hourly warnings, and the lookback and timing notes from §3.

   Then it shows progress, and created / skipped / failed with a link to the batch. The ready-made template's
   "Create alert" stays for picking one pair by hand.
4. **Scan alert** (if B). "Save as scan alert" stores the scan in Nightly Screens' store as a new kind,
   `alert-scanner`:
   - It stores the conditions or groups, the timeframe, and the universe *source* (filters, portfolio, list or
     pairs), not the frozen list.
   - Its adapter runs `PriceService.RunScan` in batches, as the page does.
   - It posts new names through the existing `inboxPost.ts`, never to Discord.
   - The card's link opens the Scanner with that scan loaded.
5. **Checks.**
   - Unit tests: every shape gives the same strings the scan sent; duplicates are skipped; the cap holds.
   - A Go test: a ratio alert's series equals `RatioOHLCV` for both groups' timeframes.
   - The checker runs a single scan and a pair scan, opens the dialog and presses Create with the create call
     refused, then checks what it would have sent, as it does for Add Alert's save.
   - The same read-only on prod, after the deploy.
6. **Docs.** Root `CLAUDE.md` (the Scanner bullet), and this plan's "as built".

## 7. Out of scope

- Editing a batch later: delete it and make a new one.
- Changing how alerts are scheduled.
- Making a scan's lookback into an alert rule.
