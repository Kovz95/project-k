// A Discord channel's webhook stays on the server, as a portfolio's does (docs/valuation-alerts-and-lists-plan.md, L0):
// the custom, ticker and timeframe channels reach the browser with whether a webhook is set, never the URL; an update
// left blank keeps the stored one; a write takes only a Discord webhook URL.
// Run: npx tsx --test scripts/discord-webhooks.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_A_WEBHOOK, timeframeChannelView, webhookToSend, withoutWebhook } from "../server/stockAlerts/discordView";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = "https://discord.com/api/webhooks/123456789/abcDEF-ghi_jkl";

test("a custom or ticker channel reaches the browser without its webhook", () => {
  const c = withoutWebhook({ name: "c1", channelName: "#x", description: "", webhookUrl: HOOK, condition: "", enabled: true, createdAt: null });
  assert.equal("webhookUrl" in c, false);
  assert.equal(c.webhookSet, true);
  assert.equal(JSON.stringify(c).includes("discord.com"), false);
  assert.equal(withoutWebhook({ name: "c2", webhookUrl: "  " }).webhookSet, false);
  assert.equal(withoutWebhook({ name: "c3" }).webhookSet, false);
});

test("a timeframe channel keeps `configured` and loses the URL", () => {
  const c = timeframeChannelView({ name: "Tech", channelName: "#tech", description: "", configured: true, webhookUrl: HOOK });
  assert.deepEqual(c, { name: "Tech", channelName: "#tech", description: "", configured: true });
});

test("what a write sends", () => {
  assert.deepEqual(webhookToSend(` ${HOOK} `), { url: HOOK });
  // An update left blank keeps the stored webhook: the page doesn't know it.
  assert.deepEqual(webhookToSend("", { keep: true }), { url: undefined });
  assert.deepEqual(webhookToSend(undefined, { keep: true }), { url: undefined });
  // Setting a timeframe channel's webhook needs one.
  assert.ok("error" in webhookToSend("", { required: true }));
  // A create with none is sent as before, for the discord service to judge.
  assert.deepEqual(webhookToSend(""), { url: "" });
  for (const bad of ["https://example.com/api/webhooks/1/x", "http://discord.com/api/webhooks/1/x", "not a url"]) {
    assert.deepEqual(webhookToSend(bad), { error: NOT_A_WEBHOOK });
    assert.deepEqual(webhookToSend(bad, { keep: true }), { error: NOT_A_WEBHOOK });
  }
});

test("the three Discord action modules send views, not the stored channels", () => {
  const read = (f: string) => fs.readFileSync(path.join(root, "server/stockAlerts/actions", f), "utf8");
  for (const f of ["discord-custom-actions.ts", "discord-ticker-actions.ts"]) {
    const src = read(f);
    const type = /export type \w+DiscordChannel = \{([\s\S]*?)\};/.exec(src)?.[1] ?? "";
    assert.ok(type.includes("webhookSet: boolean"), `${f}: the channel type says webhookSet`);
    assert.ok(!/webhookUrl/.test(type), `${f}: the channel type has no webhookUrl`);
    assert.match(src, /return withoutWebhook\(\{/, `${f}: the channel is mapped through withoutWebhook`);
    assert.match(src, /webhookToSend\(patch\.webhookUrl, \{ keep: true \}\)/, `${f}: an update keeps a blank webhook`);
  }
  const hourly = read("discord-hourly-actions.ts");
  const info = /export type HourlyChannelInfo = \{([\s\S]*?)\};/.exec(hourly)?.[1] ?? "";
  assert.ok(!/webhookUrl/.test(info), "HourlyChannelInfo has no webhookUrl");
  assert.equal((hourly.match(/channels: channelsOf\(res\.channels\)/g) ?? []).length, 4, "all four timeframe configs go through channelsOf");
  assert.ok(!/channels: res\.channels/.test(hourly), "no config passes the stored channels on");
  assert.equal((hourly.match(/webhookToSend\(webhookUrl, \{ required: true \}\)/g) ?? []).length, 4, "all four webhook updates check the URL");
});

test("the timeframe channel form doesn't fill in the stored webhook", () => {
  const src = fs.readFileSync(path.join(root, "client/src/stock-alerts/app/discord/_components/DiscordChannelForm.tsx"), "utf8");
  assert.ok(!/channel\.webhookUrl/.test(src));
  assert.match(src, /useState\(""\)/);
});
