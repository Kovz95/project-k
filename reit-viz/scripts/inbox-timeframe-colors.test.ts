// Timeframe colours in the Stock Alerts Inbox (docs/inbox-timeframe-colors-plan.md):
// the one table, every spelling of a timeframe, the condition groups' keys,
// the filter's chips, and the emoji on phone and desktop notifications.
//   npx tsx --test scripts/inbox-timeframe-colors.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TIMEFRAME_COLORS, sharedTimeframe, timeframeColor } from "../client/src/stock-alerts/lib/timeframe-colors";
import { groupConditions, parseTimeframe } from "../client/src/stock-alerts/lib/inbox-format";
import { batchPing, pingTimeframe, pushText, withTimeframeEmoji } from "../client/src/stock-alerts/lib/inbox-ping";
import type { InboxNotificationData } from "../server/stockAlerts/actions/inbox-actions";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const KEYS = ["hourly", "daily", "weekly", "monthly"] as const;

function alert(id: number, over: Partial<InboxNotificationData> = {}): InboxNotificationData {
  return {
    id,
    createdAt: new Date().toISOString(),
    source: "scheduler",
    alertId: `a${id}`,
    alertName: "RSI oversold",
    ticker: "AAPL",
    pair: "",
    stockName: "Apple Inc.",
    timeframe: "daily",
    exchange: "NASDAQ",
    economy: "United States",
    isin: "",
    conditions: [{ text: "rsi(14) < 30", timeframe: "", met: true, valuesText: "**28.40**", readings: [] }],
    channelIds: ["us"],
    starred: false,
    system: null,
    ...over,
  } as InboxNotificationData;
}

test("every spelling parseTimeframe knows lands on its colour", () => {
  const spellings: Record<(typeof KEYS)[number], string[]> = {
    hourly: ["1h", "60m", "60min", "hour", "hourly", "HOURLY", " Hourly "],
    daily: ["1d", "d", "day", "daily", "Daily"],
    weekly: ["1wk", "1w", "w", "week", "weekly"],
    monthly: ["1mo", "mo", "month", "monthly"],
  };
  for (const key of KEYS) {
    for (const s of spellings[key]) {
      assert.equal(parseTimeframe(s).key, key, `parseTimeframe(${JSON.stringify(s)})`);
      assert.equal(timeframeColor(s), TIMEFRAME_COLORS[key], s);
    }
  }
});

test("a blank or unknown timeframe is grey, with its own text and no emoji", () => {
  for (const s of ["", "  ", "15m", "quarterly", null, undefined]) {
    const c = timeframeColor(s);
    assert.equal(c.key, "", String(s));
    assert.equal(c.fill, "bg-border");
    assert.equal(c.emoji, "");
  }
  assert.equal(timeframeColor("15m").label, "15m");
});

test("four colours apart from each other and from errors, warnings and the star", () => {
  const all = KEYS.map((k) => TIMEFRAME_COLORS[k]);
  for (const field of ["tag", "fill", "emoji", "label"] as const) {
    assert.equal(new Set(all.map((c) => c[field])).size, 4, `${field} differs per timeframe`);
  }
  for (const c of all) {
    assert.doesNotMatch(`${c.tag} ${c.fill}`, /\b(?:dark:)?(?:bg|text)-(?:red|rose|amber|yellow|destructive)\b/, c.key);
    // viz's chip rule for light mode (docs/light-mode-plan.md): a 500 tint, 800 text, 300 text in dark.
    assert.match(c.tag, /^bg-(\w+)-500\/15 text-\1-800 dark:text-\1-300$/, `${c.key}'s tag follows the chip rule`);
    assert.equal(c.key, KEYS.find((k) => TIMEFRAME_COLORS[k] === c), "key matches its slot");
  }
});

test("the Inbox's filter chips are the same four timeframes, each with its dot", () => {
  const src = read("client/src/stock-alerts/app/inbox/_components/InboxContainer.tsx");
  const block = /const TIMEFRAME_CHIPS = \[([\s\S]*?)\];/.exec(src)?.[1] ?? "";
  const values = [...block.matchAll(/value: "(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(values, [...KEYS]);
  assert.match(src, /<TimeframeDot timeframe=\{t\.value\} \/>/);
});

test("cards carry the tag in the header, not the old grey footer badge", () => {
  const src = read("client/src/stock-alerts/components/inbox/alert-card.tsx");
  assert.doesNotMatch(src, /<Badge variant="secondary" className="capitalize">\{n\.timeframe\}<\/Badge>/);
  assert.equal(src.match(/<TimeframeTag timeframe=\{n\.timeframe\} \/>/g)?.length, 2, "trigger and system cards");
});

test("condition groups name their timeframe; a flat list names none", () => {
  const flat = groupConditions(alert(1));
  assert.deepEqual(flat.map((g) => [g.label, g.timeframe]), [["", ""]]);
  const mixed = groupConditions(
    alert(2, {
      alertName: "Pullback in uptrend",
      timeframe: "1h",
      conditions: [
        { text: "rsi(14) < 30", timeframe: "", met: true, valuesText: "", readings: [] },
        { text: "ema(20) > ema(50)", timeframe: "1wk", met: true, valuesText: "", readings: [] },
        { text: "close > sma_daily(200)", timeframe: "", met: true, valuesText: "", readings: [] },
      ],
    })
  );
  assert.deepEqual(
    mixed.map((g) => [g.label, g.timeframe]),
    [
      ["Trend (Weekly)", "weekly"],
      ["Trend (Daily)", "daily"],
      ["Pullback (Hourly)", "hourly"],
    ]
  );
});

test("sharedTimeframe: one known timeframe across them, else none", () => {
  assert.equal(sharedTimeframe(["1h", "hourly", "60m"]), "hourly");
  assert.equal(sharedTimeframe(["daily", "weekly"]), "");
  assert.equal(sharedTimeframe(["15m", "15m"]), "");
  assert.equal(sharedTimeframe([]), "");
});

test("notifications: the emoji leads the title for alerts of one timeframe only", () => {
  const hourly = alert(1, { timeframe: "hourly" });
  assert.equal(pingTimeframe([hourly]), "hourly");
  assert.equal(pushText([hourly]).title, "\u{1F535} Apple Inc. — AAPL");
  assert.equal(pushText([alert(2, { timeframe: "1wk" })]).title, "\u{1F7E3} Apple Inc. — AAPL");
  assert.equal(pushText([alert(3, { timeframe: "1mo" })]).title, "\u{1F7E0} Apple Inc. — AAPL");
  assert.equal(pushText([alert(4), alert(5, { ticker: "MSFT", stockName: "Microsoft" })]).title, "\u{1F7E2} 2 new alerts");
  assert.equal(pushText([alert(6), hourly]).title, "2 new alerts", "mixed: no emoji");
  assert.equal(pushText([alert(7, { timeframe: "" })]).title, "Apple Inc. — AAPL", "no timeframe: no emoji");

  const job = alert(8, {
    source: "system",
    ticker: "",
    stockName: "",
    alertName: "",
    conditions: [],
    channelIds: [],
    system: { kind: "job_error", level: "error", title: "NYSE daily check failed", lines: ["Timed out"] },
  });
  assert.equal(pushText([job]).title, "NYSE daily check failed", "a job keeps its plain title");
  assert.equal(pingTimeframe([alert(9), job]), "", "a job in the batch: none");
  assert.equal(pingTimeframe([alert(10), alert(11, { source: "screen", screen: {} as InboxNotificationData["screen"] })]), "");

  // The toast keeps the plain title (it shows a dot); the desktop notification gets the emoji.
  assert.equal(batchPing([hourly]).title, "Apple Inc. — AAPL");
  assert.equal(withTimeframeEmoji(batchPing([hourly]), [hourly]).title, "\u{1F535} Apple Inc. — AAPL");
});
