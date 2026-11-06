// Market Hours control hints. Engine and timetable: shared/marketHours.ts,
// docs/market-hours-plan.md.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["market-hours"],
  name: "Market Hours", prefix: "mh", files: ["client/src/pages/MarketHours.tsx"],
};

export const MH_HINTS: HintCatalog = {
  "mh-date": {
    does: "Show each market's sessions for this trading date, converted to London time for that date.",
    read: "Pick a date past a clock change to see what moves: on 16 Mar 2027 NYSE opens 1:30pm in London.",
  },
  "mh-prev": { does: "Go back one day." },
  "mh-next": { does: "Go forward one day." },
  "mh-today": {
    does: "Return to live view: each market's current or next trading day, with live status and countdowns.",
    note: "Asian markets can already be on tomorrow's trading day in the London evening, and a market on its weekend shows its next session.",
  },
  "mh-local": {
    does: "Switch the table between London time and each exchange's own local time.",
    note: "The timeline always stays in London time.",
  },
  "mh-col-status": {
    does: "Live state in today's view; the kind of day (Trading, Early close, Holiday, Weekend) on any other date.",
    note: "\"Not confirmed\" means the holiday calendar doesn't reach this date, so a closure can't be ruled out.",
  },
  "mh-col-exchange": { does: "The market. Hover a name for its caveats and how its times were checked." },
  "mh-col-region": { does: "Americas, Europe or Asia-Pacific." },
  "mh-col-offset": {
    does: "Hours the exchange's clock is ahead of or behind London on this date.",
    read: "This changes during the year even for markets with no DST, because London's clock moves.",
  },
  "mh-col-pre": {
    does: "The session before the open.",
    read: "\"Trading\" means orders can execute, as in US pre-market. \"Auction\" means orders are collected but nothing trades until the open.",
  },
  "mh-col-open": { does: "Start of continuous trading." },
  "mh-col-lunch": { does: "Midday break, for markets that have one." },
  "mh-col-close": {
    does: "End of continuous trading.",
    note: "Where a closing auction follows, the official close comes later and is shown in Post.",
  },
  "mh-col-post": {
    does: "Closing auction and any later session.",
    read: "\"Trading\" means at least part of it can execute, often at the closing price only. Hover the exchange name for details.",
  },
  "mh-col-overnight": {
    does: "US overnight session, from 9:00pm ET the evening before the trading date.",
    note: "Target launch 6 Dec 2026, still subject to final regulatory sign-offs.",
  },
  "mh-col-next": { does: "The next session change and the time left until it. Shown in today's view only." },
};

registerHints(MH_HINTS);
