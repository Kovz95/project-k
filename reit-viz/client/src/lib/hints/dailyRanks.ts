// Daily Ranks control hints (docs/control-hints-plan.md). Keyed by data-testid or column.
import { registerHints, type Hint, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["daily-ranks"], name: "Daily Ranks", prefix: "dr",
  files: ["client/src/pages/DailyRanks.tsx", "client/src/components/dailyRanks/SetupEditor.tsx", "client/src/components/dailyRanks/TodayTab.tsx", "client/src/components/dailyRanks/OverTimeTab.tsx", "client/src/components/dailyRanks/RecordTab.tsx", "client/src/components/dailyRanks/SizesTab.tsx"],
  // Their own words say it: plain buttons and the row expander (it has an aria-label).
  exempt: ["dr-cancel", "dr-expand", "dr-chart-toggle", "dr-quick", "dr-row", "dr-ot-row", "dr-size-row"],
};

const ALONE = "The same measures used on the pairs, read for this stock against holding cash.";

export const DR_HINTS: HintCatalog = {
  // Page
  "dr-setup": { does: "Show this list.", read: "A red dot means its last run failed; open it to see why." },
  "dr-new": { does: "Choose a group of stocks, and how each pair is judged, and save it. It is ranked at once and then every trading night." },
  "dr-change": { does: "Change this list's stocks, judging or name.", note: "Changing the stocks or the judging starts a new history, so a place from one method is never read as a move under another." },
  "dr-direction": { does: "Open these stocks in Direction Ranks: which way each one, and each pair, is pointing on its 1H, 1D and 1W chart.", read: "This page is about how much to own, from 3 to 12 months of relative strength. That one is about right now." },
  "dr-run": { does: "Rank it again now on the closes the site has.", read: "It isn't needed: every list runs by itself after the close." },
  "dr-nightly": { does: "Turn this list's nightly run on or off. Off keeps its history." },
  "dr-delete": { does: "Remove this list.", note: "Asks first." },
  "dr-csv": { does: "Download the list as a spreadsheet file, with the date and how it was judged on every row." },
  "dr-tab-today": { does: "The newest list, from the stock that beats the others by the most to the one that loses to them by the most." },
  "dr-tab-sizes": { does: "How big each position would be if the list set the sizes, next to what your Book holds." },
  "dr-tab-history": { does: "Each stock's place on every saved day." },
  "dr-tab-record": { does: "Whether higher places went on to do better, live and over ten years." },
  // Editor
  "dr-how-pick": { does: "Rank your whole workbook, your Book, one of your baskets, or a sector, country, exchange or tag group." },
  "dr-how-build": { does: "Build the group here: filter by sector, country, exchange or tag, in your workbook or the Global Universe, and add names by hand." },
  "dr-group": { does: "Pick the group to rank. It is read again every night, so it follows your basket, Book or tags as they change." },
  "dr-paste": { does: "Paste tickers separated by commas, spaces or lines, then press Enter. They join whatever the filters pick." },
  "dr-paste-add": { does: "Add every pasted ticker to the group." },
  "dr-composite": { does: "Judge pairs with a set of judges you saved in Pair Rank.", note: "The list keeps its own copy. Editing it later in Pair Rank doesn't change this list." },
  "dr-within": { does: "Compare every stock with every other, or only with those in the same group.", read: "Within groups, the list is ordered by place inside the group: first of 4 comes before second of 9.", note: "No cash line then, since each group is its own contest." },
  "dr-smooth": { does: "Average each pair's result over the last five closes, or use the last close alone.", read: "The average holds places steadier. On your workbook it cut day-to-day reshuffling with no loss in the ten-year test." },
  "dr-name": { does: "What this list is called. Left empty, it takes the name shown." },
  "dr-save": { does: "Save the list. Its first ranking starts straight away." },
  // Today
  "dr-today-grouprow": { does: "A classification group in this list: how many names it holds and their average place, margin, own reading and volatility. Click to fold or open it." },
  "dr-cash": { does: "Where holding cash would rank if it were one of the stocks.", read: "Cash early in the list means most of the group is falling, so the top of the list is only the least bad." },
  "dr-dropped": { does: "The names in the group that couldn't be ranked, each with the reason." },
  // Sizes
  "dr-size-long": { does: "How much of the book the longs add up to." },
  "dr-size-short": { does: "How much of the book the shorts add up to.", read: "Equal to the longs is dollar neutral." },
  "dr-size-match": { does: "Set both targets to what your Book's positions on this list add up to now, so current and suggested sizes compare like for like." },
  "dr-size-even": { does: "Lower both targets to what the side that can't fill is able to hold, so the book leans no more than you asked." },
  "dr-size-max": { does: "No position gets more than this. What it cuts off is spread over the rest of that side." },
  "dr-size-band": { does: "Leave a position alone when the suggestion is this close to what you hold.", read: "Places shift a little every day. Without this you would trade every day." },
  "dr-size-abs": { does: "Cut the weight by half when the stock's own reading points against the position, and by a quarter when it is flat." },
  "dr-size-vol": { does: "Weight each name by the group's middle volatility over its own, so a jumpy stock and a calm one carry similar risk.", read: "Held between × 0.5 and × 2." },
  "dr-size-cap": { does: "Never suggest more than the stock's trading volume supports, by your Liquidity Capacity rules." },
  "dr-size-held": { does: "Share the targets between the names your Book holds and leave out the rest.", read: "Their places still come from the whole list, so a holding is judged against everything on it." },
  "dr-size-copy": { does: "Write the suggested sizes onto positions your Book already holds.", note: "Shows the changes and asks first. A snapshot of your Book is saved before. It never adds, removes or switches a position, and leaves the ones marked Hold." },
  "dr-size-csv": { does: "Download the sizes with every number behind them." },
  // Over time
  "dr-ot-mode-r": { does: "Draw each stock's place in the list, 1 at the top." },
  "dr-ot-mode-a": { does: "Draw each stock's own reading, −100 to +100." },
  "dr-ot-chip": { does: "Take this stock's line off the chart." },
  "dr-ot-top": { does: "Draw today's top eight." },
  "dr-ot-bottom": { does: "Draw today's bottom eight." },
  // Track record
  "dr-rec-ic": { does: "How closely the order of the list matched the order of what the stocks returned next.", read: "+1 is a perfect match, 0 is none, −1 is backwards. Real signals are often only +0.03 to +0.05." },
  "dr-rec-diff": { does: "Average return of Up calls minus Down calls made on the same day, averaged over days.", read: "The averages beside it mix good and bad markets. This compares like with like, so it can disagree with them." },
  "dr-rec-t": { does: "How far the result stands out from chance.", read: "Under 2, luck explains it easily. Above 2 is worth attention, not proof." },
};
/** What each column of Today means. */
export const DR_COLUMNS: HintCatalog = {
  r: { does: "Place among these stocks when every pair is compared.", read: "1 beats the others by the widest average margin. Click a row for why." },
  d1: { does: "Places moved since the list before this one. ▲ is up the list." },
  w1: { does: "Places moved since the list a week earlier." },
  t: { does: "The stock. The chart icon opens it on Charts." },
  name: { does: "Company name." },
  kind: { does: "Its narrowest industry group, or the group it is compared within and its place there." },
  side: { does: "Whether your Long/Short Book holds it long or short. The ranking doesn't use this." },
  w: { does: "How many of the others it beats and loses to, and how many are too close to call." },
  s: { does: "Its average margin over all its pairs, from −100 (loses every one clearly) to +100 (wins every one clearly).", read: "This sets the rank." },
  range: { does: "Its best and worst place if each measure ranked the stocks alone.", read: "A narrow range means the measures agree. A wide one means the place depends on which you trust." },
  reading: { does: `${ALONE} Up is +50 or more, Lean up +20 or more, Flat in between, and the same below zero.`, note: "Not a forecast: these readings haven't been shown to predict moves." },
  a: { does: `How strongly it reads up or down, from −100 to +100. ${ALONE}` },
  own: { does: "Place when the stocks are ordered by their own reading instead of against each other. 1 is the most up." },
  exp: { does: "The average one-month move in the ten-year test, plus what a reading this strong has added.", note: "Shown only when stronger readings have been followed by bigger moves on this group." },
  v: { does: "How much it moves: yearly volatility from the last 60 sessions." },
};
/** What each column of Sizes means. */
export const DR_SIZE_COLUMNS: HintCatalog = {
  rank: { does: "Place in the list." },
  t: { does: "The stock." },
  name: { does: "Company name." },
  kind: { does: "Its narrowest industry group." },
  side: { does: "Long or short.", read: "For a name in your Book this is your side, whatever the list says. For the rest the list picks it: long if it beats the others on average, short if it loses.", note: "“Against you” marks a position the list would take the other way." },
  now: { does: "The size your Long/Short Book gives it." },
  size: { does: "Rank score × own reading × volatility, scaled so the side adds up to its target.", read: "“vol” means its trading volume held it down, “max” the largest size allowed. Hover for dollars." },
  change: { does: "Suggested size less the size in your Book." },
  act: { does: "What the change means.", read: "Hold: closer than the band, so leave it. New: not in your Book." },
  tier: { does: "The Liquidity Capacity tier the suggested size reaches, or “below” when it is under the smallest." },
  conviction: { does: "Its place as a score from 0 to 100, toward its side.", read: "100 is the first name for a long, or the last for a short. A long ranked last gets 0, and so no size." },
  absMult: { does: "× 1 when its own reading agrees with the side, × 0.75 when flat, × 0.5 when it disagrees." },
  volMult: { does: "The group's middle volatility over its own, between × 0.5 and × 2." },
  capPct: { does: "The largest position its trading volume supports, by your Liquidity Capacity rules." },
};
/** What each column of Over time means. */
export const DR_HISTORY_COLUMNS: HintCatalog = {
  now: { does: "Place on the newest list." },
  t: { does: "The stock. Click its row to draw or remove its line." },
  back20: { does: "Places moved since 20 saved days ago." },
  best: { does: "Its best place over the saved days." },
  worst: { does: "Its worst place over the saved days." },
  avg: { does: "Its average place over the saved days." },
  topfifth: { does: "Share of the saved days it was in the top fifth of the list." },
  a: { does: `${ALONE} As of the newest list.` },
};

registerHints(DR_HINTS, undefined, HINT_PAGE);

/** The Group by row above Today's list (components/GroupByBar, id `dr-today-group-by`): passed inline,
 *  the testid lives in the shared component. docs/universe-group-by-plan.md §16. */
export const DR_GROUP_BY_HINT: Hint = {
  does: "Groups the list by a classification level. With Nested on, it groups by every level from the top down to the one picked. With Nested off, it groups by that level only. One setting for every list.",
  read: "Each header shows how many names it holds and their average place, margin, own reading, own rank and volatility (every name counts the same). Click a header to fold it, in this list only.",
  note: "Sorting by a number column (Rank, the moves, Margin, Strength…) also orders the groups by their average, so sorted by Rank the best-placed group comes first. The Cash line shows only when the list isn't grouped. A name found in neither universe goes under —.",
};
