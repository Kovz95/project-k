// Nightly screens in the Stock Alerts Inbox
// (docs/alerts-research-setups-overlap-plan.md, Step 2): one card per screen
// per night, never twice, never lost while the alert app is down.
//   npx tsx --test scripts/inbox-screens.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { addPostedColumn, cardFor, createInboxPoster, CARD_HITS } from "../server/alerts/inboxPost";
import { PostScreenResultRequest, InboxNotification } from "../server/stockAlerts/gen/inbox/v1/inbox";
import { toInboxNotificationData } from "../client/src/stock-alerts/lib/inbox-convert";
import { alertPlainText, alertTitle } from "../client/src/stock-alerts/lib/inbox-format";
import { batchPing, pingWorthy, pushText } from "../client/src/stock-alerts/lib/inbox-ping";
import { deviceWants } from "../server/stockAlerts/push/payload";

/** The tables as server/alerts/index.ts makes them, before posted_at. */
function makeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE screen_alerts (id INTEGER PRIMARY KEY, name TEXT, screen_id TEXT, route TEXT);
    CREATE TABLE screen_alert_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id INTEGER, ran_at TEXT, data_date TEXT, new_count INTEGER, error TEXT);
    CREATE TABLE screen_alert_hits (id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id INTEGER, run_id INTEGER, key TEXT, subject TEXT, label TEXT, direction INTEGER, date TEXT, detail TEXT, run_at TEXT);
    INSERT INTO screen_alerts VALUES (3, 'My slopes', 'ma-slope', '/ma-slope'), (4, 'Cheap REITs', 'stock-screener', '/screener');
  `);
  const run = (alertId: number, ranAt: string, subjects: string[]) => {
    const { lastInsertRowid } = db.prepare("INSERT INTO screen_alert_runs (alert_id, ran_at, data_date, new_count) VALUES (?,?,?,?)").run(alertId, ranAt, ranAt.slice(0, 10), subjects.length);
    for (const s of subjects) db.prepare("INSERT INTO screen_alert_hits (alert_id, run_id, key, subject, label, direction, date, detail, run_at) VALUES (?,?,?,?,?,?,?,?,?)").run(alertId, lastInsertRowid, `${s}|up`, s, "▲ flip", 1, null, "EMA 50", ranAt);
    return Number(lastInsertRowid);
  };
  return { db, run };
}
const quiet = () => {};
const fail = (code: number, details = "down") => Object.assign(new Error(details), { code, details });

test("the first night posts nothing from before", async () => {
  const { db, run } = makeDb();
  run(3, "2026-12-01T22:47:00.000Z", ["PLD"]);
  addPostedColumn(db);
  const sent: string[] = [];
  const poster = createInboxPoster({ sqlite: db, post: async (r) => { sent.push(r.key); return { notificationId: 1, alreadyPosted: false }; }, log: quiet });
  await poster.flush();
  assert.deepEqual(sent, []);
  // A restart adds nothing to the column and forgets nothing.
  const id = run(3, "2026-12-11T22:47:00.000Z", ["EQR"]);
  addPostedColumn(db);
  assert.equal(poster.waiting(), 1);
  await poster.flush();
  assert.deepEqual(sent, [`screen:3:${id}:2026-12-11T22:47:00.000Z`]);
  await poster.flush();
  assert.equal(sent.length, 1, "posted twice");
});

test("a card waits while the alert app is down, then goes once, oldest first", async () => {
  const { db, run } = makeDb();
  addPostedColumn(db);
  run(3, "2026-12-10T22:47:00.000Z", ["PLD"]);
  run(4, "2026-12-11T22:47:00.000Z", ["EQR", "AVB"]);
  let up = false;
  const sent: string[] = [], logs: string[] = [];
  const poster = createInboxPoster({
    sqlite: db, retryMs: 20, log: (m) => logs.push(m),
    post: async (r) => { if (!up) throw fail(14); sent.push(r.result!.name); return { notificationId: 1, alreadyPosted: false }; },
  });
  assert.deepEqual(await poster.flush(), { posted: 0, waiting: 2 });
  assert.deepEqual(await poster.flush(), { posted: 0, waiting: 2 });
  assert.equal(logs.length, 1, "says it once, not every try");
  up = true;
  await new Promise((r) => setTimeout(r, 80)); // its own retry
  assert.deepEqual(sent, ["My slopes", "Cheap REITs"]);
  assert.equal(poster.waiting(), 0);
  poster.stop();
});

test("two flushes at once don't post one card side by side", async () => {
  const { db, run } = makeDb();
  addPostedColumn(db);
  run(3, "2026-12-11T22:47:00.000Z", ["PLD"]);
  let n = 0;
  const poster = createInboxPoster({ sqlite: db, log: quiet, post: async () => { n++; await new Promise((r) => setTimeout(r, 10)); return { notificationId: 1, alreadyPosted: false }; } });
  await Promise.all([poster.flush(), poster.flush(), poster.flush()]);
  assert.equal(n, 1);
});

test("a second run the same day adds only what that day's card lacks", async () => {
  const { db, run } = makeDb();
  addPostedColumn(db);
  const sent: string[][] = [];
  const poster = createInboxPoster({ sqlite: db, log: quiet, post: async (r) => { sent.push(r.result!.subjects); return { notificationId: 1, alreadyPosted: false }; } });
  run(3, "2026-12-11T14:00:00.000Z", ["PLD", "EQR"]);
  await poster.flush();
  run(3, "2026-12-11T22:47:00.000Z", ["PLD", "EQR"]); // "every hit", again
  await poster.flush();
  run(3, "2026-12-11T23:30:00.000Z", ["PLD", "EQR", "AVB"]);
  await poster.flush();
  run(3, "2026-12-12T22:47:00.000Z", ["PLD", "EQR"]); // the next night
  await poster.flush();
  assert.deepEqual(sent, [["PLD", "EQR"], ["AVB"], ["PLD", "EQR"]]);
  assert.equal(poster.waiting(), 0);
});

test("a card the alert app refuses doesn't hold up the others", async () => {
  const { db, run } = makeDb();
  addPostedColumn(db);
  run(3, "2026-12-11T22:47:00.000Z", ["PLD"]);
  run(4, "2026-12-11T22:48:00.000Z", ["EQR"]);
  const sent: string[] = [];
  const poster = createInboxPoster({ sqlite: db, log: quiet, post: async (r) => { if (r.result!.screenId === 3) throw fail(3, "bad route"); sent.push(r.result!.name); return { notificationId: 1, alreadyPosted: false }; } });
  assert.deepEqual(await poster.flush(), { posted: 1, waiting: 0 });
  assert.deepEqual(sent, ["Cheap REITs"]);
});

// What the browser and the phone get, through the wire format and back.
const many = Array.from({ length: 60 }, (_, i) => ({ key: `T${i}|up`, subject: `T${i}`, label: "▲ flip", direction: 1, date: null, detail: "EMA 50" }));
const card = cardFor({ run_id: 512, ran_at: "2026-12-11T22:47:03.120Z", data_date: "2026-12-11", alert_id: 3, name: "My slopes", screen_id: "ma-slope", route: "/ma-slope" }, many);
const wired = PostScreenResultRequest.decode(PostScreenResultRequest.encode(card).finish()).result;
const n = toInboxNotificationData(InboxNotification.fromPartial({ id: 9, createdAt: new Date("2026-12-11T22:47:05Z"), source: "screen", alertName: "My slopes", channelIds: ["c1"], screen: wired }));

test("a wide screen is one card: the first names, the count, all searchable", () => {
  assert.equal(n.screen!.kind, "MA Slope");
  assert.equal(n.screen!.hits.length, CARD_HITS);
  assert.equal(n.screen!.newCount, 60);
  assert.equal(n.screen!.subjects.length, 60);
  assert.equal(n.screen!.ranAt, "2026-12-11T22:47:03.120Z");
  assert.equal(alertTitle(n), "My slopes: 60 new");
  const text = alertPlainText(n, "Europe/London");
  assert.match(text, /• T0 · ▲ flip · EMA 50/);
  assert.match(text, /\+20 more/);
});

test("its toast and its phone notification name the first few", () => {
  assert.deepEqual(batchPing([n]), { title: "My slopes: 60 new", body: "T0, T1, T2, T3, T4, T5, +54 more", href: "/inbox?channel=c1" });
  assert.equal(pushText([n]).body, "T0, T1, T2, T3, T4, T5, T6, T7, T8, T9, T10, T11, +48 more\nMA Slope");
});

test("muting its channel silences it, and a phone's channel list applies", () => {
  const channel = (muted: boolean) => ({ channels: [{ id: "c1", muted }], allUnreadCount: 1, starredCount: 0 }) as any;
  assert.equal(pingWorthy(n, channel(false)), true);
  assert.equal(pingWorthy(n, channel(true)), false);
  assert.equal(deviceWants({ channels: null, systemAlerts: false }, n, channel(false)), true);
  assert.equal(deviceWants({ channels: ["other"], systemAlerts: true }, n, channel(false)), false);
});
