# Live window against the pattern: does it stay the course? (plan)

_Drafted 2026-11-12. Status: **C1–C4 BUILT 2026-11-12** (build notes §5; projection dropped). Builds on the seasonal windows (`shared/seasonalScan.ts`
`seasonalWindowPaths` / `summarizeSeasonalPaths`, `lib/seasonalWindows.ts` `liveTrack`), the in-window path panel
(`pages/eventlab/SeasonalPathPanel.tsx`), the live-row highlighting (a52694c: yellow row + "against" tag), the Charts
research-view hand-off (`lib/chartIndicatorHandoff.ts`) and the regime band primitive (`lib/regimeShading.ts`)._

## 0. Ask (user's words)

> "have a way to go from one of the rows directly to the charts tab and show the period — either the average move
> across all the years for the period or some way to show the thumbnail chart on the tabs page … have a button to
> jump to the charts tab"
>
> "basically what I want to know is if the pair is bearish or stock is bearish over a time period and the live
> performance is the opposite direction — does it stay the course over the period or not"

The core question is a **conditional**: a window is live, and its return so far is against the pattern. Given that,
how often has it still finished in the pattern's direction, and what did the rest of the window return? Seeing it on
Charts and as a thumbnail are ways to look at the same answer.

## 1. What exists

| Today | Where | Gap |
|---|---|---|
| Live rows tinted; yellow + "against" when the return so far is the wrong way | Seasonal Patterns tables, Upcoming panel, Seasonal Rank windows | Says it is against, not what usually happens next |
| Every year's daily path through the window, plus this year's live path (`SeasonalPaths.years` / `.current`) | `seasonalWindowPaths` (server for workbook names, client for baskets / pairs) | The per-day data is there; nothing conditions on it |
| Path panel: average / median / band / each year, live year drawn | `SeasonalPathPanel` (row click) | No "years that were against by now" view, no today marker |
| Path sparkline column = the average path | `Sparkline` in the rows | Live year not overlaid |
| "Open in Charts" icon | `OpenInChartsButton` | Opens the ticker only — no period, no years shaded |
| Charts hand-off carries series, indicators, dated vertical lines, a range | `chartIndicatorHandoff` | No date bands; the band primitive now exists (regime shading) |

## 2. Design

### 2.1 The "stays the course?" numbers (C1)

For a live window on day *d* (calendar days since its start, = the live path's length), from that window's
**finished past years** (`paths.years`, same pricing as the tables):

```
so_far_y = path_y[d]          final_y = path_y[days]          sgn = +1 bullish, −1 bearish
against at d   : sgn · so_far_y < 0
recovered      : against at d AND sgn · final_y > 0           (finished the pattern's way)
rest_y         : (1 + final_y) / (1 + so_far_y) − 1            (day d → end, %)
```

Reported per live row:
- **Against by day d:** k of N years (how common a bad start is for this window).
- **Recovered:** r of k (r / k %), with the window's unconditional win rate next to it.
- **Rest of window:** mean and median of `rest_y` over the k against-years, in the pattern's direction.
- **As deep or deeper:** the same counts using only years whose `so_far` was at least as far against as this
  year's. That's a stricter comparison when today is far off track.

UI:
- Two compact columns on live rows: **Recovers** (`5/7 · 71%`) and **Rest** (`+2.3%`).
  - They show on the Seasonal Patterns tables, the Upcoming panel and Seasonal Rank windows.
  - Green when most against-years recovered, amber when about half did, red when few did.
  - The tooltip gives the full breakdown.
- The yellow row and "against" tag stay. These columns add what typically happens next.

**Honesty note (shown on the page):** a window is on the list *because* it went the pattern's way in most years.
So its own "recovered" rate is flattered: the years that failed to recover are partly why other windows didn't make
the list. Treat the per-window numbers as description; §2.5 tests it properly.

### 2.2 Path panel: show the against-years (C1)

In the existing panel (row click):
- A vertical **today** line at day *d*.
- A toggle **"Years against by today"** that draws only those years, recovered ones in green and failed ones in red,
  with the live year bold amber. The average of just those years is drawn dashed.
- The §2.1 numbers in the stats box.

### 2.3 Jump to Charts with the period shown (C2)

A **"Period in Charts"** button on every window row (and on Quarterly / Monthly cells and Regimes rows, see §2.6).
It opens Charts as a temporary research view of the stock, basket or **pair ratio** with:
- **Bands for the window in every past year:** green for a bullish window, red for bearish; this year's live window
  amber. Each band is labelled with that year's window return (e.g. `+3.1%`). Failed years get a hatched edge, so
  the misses stand out.
- A **today** line, and the range set to cover the years in the stats (default the last 10).
- Optional **projection:** from this year's window start, the average and median paths drawn forward as dashed
  lines, so you see where price would sit if it followed the typical year. This needs the Charts time axis to extend
  past the last bar; to check in C2, and drop it if the axis can't.

Plumbing:
- The hand-off and `ResearchViewRequest` gain `periods?: {from, to, tone, label}[]`, `range` and `projection?`.
- Dashboard's research view passes the periods to ChartPane through the band primitive (generalised from regime
  shading to coloured, labelled bands).
- Back-to-page and "Restore my layout" work as for the other hand-offs.

### 2.4 Thumbnail on the page (C3)

- The row's Path sparkline gets the **live year overlaid** (amber) on the average path (grey), with a dot at today.
  You see "typical year vs this year" without opening anything.
- Hovering the sparkline shows a larger card with the path panel's chart: average, against-years and live year.

### 2.5 Does "staying the course" hold out of sample? (C4)

A pooled walk-forward over the scope (stocks, and pairs when the pair set is used):
- For each year Y, pick each name's windows from years **before** Y only (the Seasonal Rank "mined" machinery). Then
  check them in year Y at **25 / 50 / 75 %** of the window.
- Measure P(finish the pattern's way):
  - when against at the check-in
  - when on track
  - unconditionally
- Also measure the mean rest-of-window return in the pattern's direction.
- Placebo: the same on random windows of the same lengths.
- Split by side (bullish / bearish) and by stocks vs pairs.

What the answer looks like: "Against at the halfway mark, bearish pair windows still finished bearish 41% of the
time (placebo 38%); rest of window −0.3% (placebo +0.1%)". That tells you whether to trust a window that has started
badly, or drop it.

Runs on the server for workbook names and in a worker for pairs, like Seasonal Rank's Validate. It's a button on the
Seasonal Rank windows view.

### 2.6 Same jump for the other "period" rows (C2, light)

- **Quarterly / Monthly cell:** that quarter or month shaded in every year.
- **Regimes row:** every spell of the chosen state shaded, which is the regime band primitive as-is.

## 3. Phases

| Phase | Deliverable | Verify |
|---|---|---|
| **C1** | `courseStats(paths, side, d)` in `shared/seasonalScan.ts` (+ "as deep or deeper"); Recovers / Rest columns on live rows (Patterns tables, Upcoming, Seasonal Rank windows); path-panel today line + against-years toggle + stats | Golden tests: hand-made paths with known recoveries; d = 0 and d = days edges; bullish / bearish symmetry; stocks + a pair on prod |
| **C2** | "Period in Charts" on window rows, Quarterly / Monthly cells and Regimes rows → research view with labelled year bands + today line + range; projection if the axis allows | Band count = finished years + live; labels = table returns; pair ratio pane; Back / Restore |
| **C3** | Live-year overlay on the Path sparkline + hover card | Overlay ends at today; matches panel |
| **C4** | Pooled out-of-sample "stays the course?" study + placebo, by side and stocks / pairs | Placebo ≈ unconditional; synthetic momentum / mean-reversion paths recovered |

C1 answers the question for a single live row; C4 says whether that answer can be trusted.

## 4. Decisions to confirm

1. **What counts as "against":** any return the wrong way so far (default), or a minimum, e.g. at least 1% the wrong
   way, so tiny wiggles don't count?
2. **Check-in for the per-row numbers:** today's day-in (default), or the nearest of 25 / 50 / 75 %, so the counts
   aren't built from a single exact day?
3. **Charts projection** (dashed average path forward): in or out?
4. **Order:** C1 → C4 → C2 → C3 (answer and test the question first), or C1 → C2 → C3 → C4 (the on-screen pieces
   first)?

## 5. Build notes (C1–C4, 2026-11-12)

Decisions (user: "use your recommendations"): against = any wrong-way return so far; per-row check-in = today's
day-in; order C1 → C4 → C2 → C3. **Projection dropped**: the Charts axis can't run past the last bar.

- **C1** `courseStats(paths, side, day?, soFar?)` in `shared/seasonalScan.ts`. `scanSeasonalWindows` attaches `course`
  to every live window that has a return so far, so server rows (stocks) and client rows (baskets / pairs) carry
  identical numbers. Shown as:
  - **Course** `↺ r/k` (against: recovered / against-years) or `✓ h/m` (on track: held / on-track years), coloured
    ≥ 60 / 40–60 / < 40 % and muted under 3 years; **Rest** = their average rest of window. Both on the Upcoming
    panel and Seasonal Rank windows (sortable + filterable); the badge also sits in the Seasonal Patterns live chip.
  - Path panel: today line, "Years like this one by today" (green = finished the pattern's way, red = didn't,
    dashed = their average), stats box with the deep / shallow split and the selection-bias caveat.
  - `components/CourseBadge.tsx`.
- **C4** `shared/seasonalCourse.ts` `courseStudy` / `summarizeCourseStudy` (+ `barsPricing` = the page's composite
  pricing): per test year, windows picked from earlier years only, checked at 25 / 50 / 75 %; placebo = same length
  and side, random start. `POST /api/performance/seasonal-course-study` (stocks), `workers/seasonalCourse.worker.ts`
  (pairs). Panel "Does it stay the course?" on Seasonal Rank › Windows (`CourseStudyPanel.tsx`).
- **C2** "Period in Charts": `lib/periodCharts.ts` builds bands (seasonal window per year: pattern colour when it
  worked, grey when it didn't, amber live, label = year + return; calendar quarter / month per year; regime spells);
  the hand-off and research view carry `periods` + `range`; ChartArea passes them to the regime band primitive
  (bands got optional explicit colours). Buttons:
  - `PeriodChartsButton` on Seasonal Patterns, Upcoming and Seasonal Rank window rows
  - "Period in Charts" in the seasonal path panel and the Quarterly / Monthly path panel
  - a calendar icon on Regimes rows (single regime)
- **C3** `seasonalSparkLive` / `useSeasonalSparksLive`: the Path sparkline draws the average path grey with this
  year's live path amber (dot at today), and hovering it shows a 260 × 96 enlarged card.
- **Golden tests** `verify-live-course.mts`, 17/17:
  - hand-made recoveries, the bearish mirror, day-0 edge, on-track comparables
  - scan attaches `course` only to live windows
  - C4 on random walks: picked windows 30 % vs placebo 28 %, no edge
  - C4 with a real seasonal drift: 71 % vs placebo 28 %, rest +5.0 % vs −0.06 %

**Finding (local 5001 data, test years 2019–2026, the page's scan settings).** When a window is against the
pattern halfway through, it finishes the pattern's way no more often than a random window that is equally behind:

| Halfway, against the pattern | Finished the pattern's way | Random-window placebo |
|---|---|---|
| Stocks, bullish (94 names, 7,896 picked windows) | 24 % | 28 % |
| Stocks, bearish | 25 % | 24 % |
| Pairs, bullish (15-pair test set) | 23 % | 26 % |
| Pairs, bearish | 27 % | 31 % |

Overall, picked windows finished their way 49 % (bullish) / 46 % (bearish) vs 52 % / 47 % for random windows.
**Answer to the question: a seasonal window that has started badly has not tended to "stay the course".**

On prod (same test years) the picture is the same: stocks against at halfway finish the pattern's way 25 % vs 25 %
placebo (bullish) and 26 % vs 23 % (bearish); pairs 23 % vs 26 % and 27 % vs 31 %.

## 6. Follow-ups: Course on more tables (2026-11-12, all prod-verified)

Every Course column shows the same reading as C1: of the past years on the same side by the same day, how many
finished the window's way (`↺ r/k` when this year is against, `✓ h/m` when on track), plus **Rest**, the average
return over the rest of the window. All are in the page's CSV.

**Tables with a window of their own.** These read the row's own window or spell.

| Where | Commit | Notes |
|---|---|---|
| Seasonal Patterns bull / bear tables | d890db5 | `SEASONAL_WINDOW_COLUMNS` + `seasonalStat` "course" / "rest"; sortable, filterable |
| Regimes | 7d67161 | `regimeCourseAll` (shared/macroRegimes): today's spell vs the name's usual direction after the state starts, per horizon × basis (abs / vs subind). Skipped when the name's prices end before today's spell starts. CourseBadge `ctx="regime"` |

**Tables that rank names.** These have no period of their own, so they show the name's strongest live window
(highest |t|) on the side the table favours. They use `client/src/lib/liveCourse.ts`:
`useLiveCourses` loads the default Seasonal Patterns scan (same query key, so the cache is shared) and
`liveCourseFor(index, ticker, bull)` picks the window.

| Where | Commit | Favoured side → window | Notes |
|---|---|---|---|
| Seasonal Rank forecast | 9450f1e | forecast side | blank when an as-of date is set |
| Pair Rank | e15cfec | top half of the run (or of its group) → bullish | sortable, filterable |
| Rank Matrix | c18e203 | Agreement ≥ 50 → bullish | sortable; not counted in Agreement / Split |
| Weekly Ranks | 7dcdee3 | top half of your order (long) → bullish | filterable only: the list order is the ranking |
| Heatmap | 2177f48 | Conv ≥ 0 (cheap → long) → bullish | sortable, filterable; blank on an as-of date |

**Decided against:**
- Regimes' Upcoming windows: the user chose "Already there (Seasonal)".
- Further tables: Course is context for a call, not a signal (§5 finding), so it is not a Universal screener
  signal or a ranking input.

**Related change.** Weekly Ranks lists are kept per data mode (`…lists` for Bloomberg, `…lists@factset`). The list
menu got "Copy lists from <other mode>" (07ef9fa; `serverPrefs.loadServerPrefInMode`).

**Verify gotchas:**
- Local 5001 data has no `course` field, so check on prod.
- Several of these tables are grouped. Side-rule probes must read the rank cell or the row's data attribute, not
  the row's position on screen, and sort checks must run within each group.
- Weekly Ranks saves its list after loading. Prod probes must block non-GET `/api/prefs` requests.
