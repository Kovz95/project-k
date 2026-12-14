// Valuation Workbench › Bull / Bear lens hints (docs/bull-bear-multiple-plan.md B1; catalog
// rules in docs/control-hints-plan.md). Keyed by data-testid (Seg buttons by their base id).
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["valuation-workbench", "attribution", "premium-discount"],
  name: "Valuation Workbench · Bull / Bear",
  prefix: "bb",
  files: [
    "client/src/components/valuation/BullBearLens.tsx",
    "client/src/components/valuation/BullBearAllNames.tsx",
    "client/src/components/valuation/bullBearCharts.tsx",
  ],
};

const CALIB = "Validated 2026-11-13 on prod (72 names, monthly 2013–2025, 12M, 20/80): the blend held 52.6% of outcomes vs the 60% target (26.9% fell below, 20.5% above) — too narrow, mostly on the downside. Up ÷ down (upside ÷ |downside|) did not rank 12-month returns (rank corr. −0.04, t −1.3), and neither did plain cheapness.";

export const BULL_BEAR_HINTS: HintCatalog = {
  "bb-view": {
    does: "One name = a single company's ranges, anchors and charts. All names = every company in the scope bar above in one table: bear / mid / bull, the prices, the moves and R/R, with a range bar per row.",
    read: "In All names, click a row to open its charts under it, or Expand all to read the whole list without switching names. Open goes to that name's One name view.",
  },
  "bb-all-expand-all": {
    does: "Open (or close) every row's charts: the range by anchor and the P/FFO history, under each row.",
  },
  "bb-all-csv": {
    does: "Download the All names table in its current order: blended and per-anchor bear / mid / bull, prices, moves, R/R and the valuation dates.",
  },
  "bb-all-refresh": {
    does: "Compute every row again. The view already does this by itself when the scope or a setting changes.",
  },
  "bb-all-open": {
    does: "Switch to the One name view on this company (full-size charts, the outcome distribution, your P/FFO).",
  },
  "bb-period": {
    does: "Which P/FFO the bear / bull multiples and prices are quoted on: FY1, FY2 or trailing (LTM).",
    read: "Prices = multiple × that basis's consensus today. The own-history and rates ranges are computed on the constant-maturity (NTM) multiple either way, so the February fiscal-year roll never shows up as a de-rating.",
  },
  "bb-band": {
    does: "Which percentiles of each anchor's outcomes are the bear and bull case (20/80 = the middle 60%).",
    read: "10/90 is closer to Re-Rate's history extremes; 25/75 a tighter 'likely' range.",
    note: CALIB,
  },
  "bb-horizon": {
    does: "How far ahead the own-history, peer and rates outcomes look (3, 6 or 12 months of trading days).",
    read: "Shorter horizons give narrower ranges. Growth-justified is a same-day cross-section and ignores this.",
  },
  "bb-lookback": {
    does: "How much history each anchor may read: 5Y, 10Y or everything.",
    read: "A short lookback leans on the recent regime (rates, cap rates); Max includes 2008–09.",
  },
  "bb-peers": {
    does: "Where the peer group starts: sub-industry, industry, industry group or sector. It steps up automatically until there are 5 peers (8 with growth data for the growth fit).",
    read: "The anchor note says which level was actually used.",
  },
  "bb-shock": {
    does: "The 10Y move in the rates anchor: Hist = the 80th percentile of 12-month 10Y moves in the lookback, or a fixed ±50 / ±100bp.",
    read: "The anchor pools 10Y up and 10Y down with the rest of the multiple's usual swing, so the shock size changes the range less than you'd think (calibration barely moved between ±50bp and ±100bp).",
  },
  "bb-bear-widen": {
    does: "Widen the blended bear case in log space: ×1.25 turns a −10% downside into about −12.3%, ×1.5 into about −14.6%. Bull and mid are unchanged.",
    read: "The walk-forward check found the 20/80 bear too mild (26.9% of 12-month outcomes fell below it vs the 20% target). Fitted on prod 2026-11-13: ×1.49 would have put exactly 20% below — so ×1.5 is the default (the calibrated choice at 20/80, 12M); with it the walk-forward lands at 19.8% below / 59.7% inside / 20.5% above. Off shows the raw blend. The screener's Validate re-fits it for your settings. Up ÷ down and bear prices use the widened bear.",
  },
  "bb-target": {
    does: "Your own P/FFO for this name and basis. It's saved per ticker (and per data mode) and follows you between machines.",
    read: "Shows the implied price, whether it falls inside the blended range, and which percentile of each anchor's outcomes it sits at.",
  },
  "bb-axis": {
    does: "Draw the range chart in P/FFO multiples or in implied share prices (multiple × today's estimate).",
  },
  "bb-anchor": {
    does: "One anchor's bear / mid / bull, the implied prices and moves. Click to show its outcome distribution below.",
    read: "✗ = computed but left out of the blend (growth that doesn't explain multiples, or a multiple that rose with rates).",
  },
  "bb-field-row": {
    does: "Click an anchor's bar to show its outcome distribution below.",
  },
};

export const BULL_BEAR_EXPLAINERS: ExplainerCatalog = {
  "bb-anchors": {
    title: "Four ways to a bear and a bull P/FFO",
    intro: "Each anchor produces a distribution of 12-month outcomes for the multiple; its 20th / 80th percentiles are the bear / bull case. The blend is the median of the anchors marked ✓. Multiple only: the estimate is held at today's consensus.",
    rows: [
      { label: "Own history", does: "What the multiple did over the next 12 months from past days when it sat at a similar percentile of its own history (±10 pts, widened when there are too few).", reads: "The realistic version of Re-Rate's ↓Cheap / ↑Rich, which use the all-time p10 / p90." },
      { label: "Peer-relative", does: "Where the premium to the peer median (excluding the stock) ended up, plus how much the peer group itself re-rated, over past 12-month windows.", reads: "Wide when the stock's premium swings, or when the whole group re-rates." },
      { label: "Growth-justified", does: "A robust fit of ln(P/FFO) on FFO FY2 ÷ FY1 growth across the peer group today, ± the usual miss.", reads: "Only used when higher growth means a higher multiple (R² ≥ 0.10, slope > 0). How well growth explains P/FFO depends on the data and the peer level: R² 0.58 across Equity REITs on prod data (2026-11-13), under 0.10 on the stale July local copy. The note shows this name's fit." },
      { label: "Rates", does: "The multiple's sensitivity to the 10Y (13-week changes), applied to a typical 12-month 10Y move up or down, plus the rest of the multiple's usual swing.", reads: "Only used when the multiple falls as rates rise." },
    ],
    finding: CALIB,
    more: "docs/bull-bear-multiple-plan.md",
  },
};

registerHints(BULL_BEAR_HINTS, BULL_BEAR_EXPLAINERS, HINT_PAGE);
