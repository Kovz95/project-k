// A portfolio's Discord webhook stays on the server (docs/valuation-alerts-and-lists-plan.md, L0): the browser sees
// `webhookSet`, an update keeps the stored webhook unless a new one is typed or it is cleared, and the test send
// posts to a Discord webhook URL only.
// Run: npx tsx --test scripts/portfolio-webhooks.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDiscordWebhookUrl, portfolioView, portfolioViewOf, webhookToWrite } from "../server/stockAlerts/portfolioView";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = "https://discord.com/api/webhooks/123456789/abcDEF-ghi_jkl";

const portfolio = {
  portfolioId: "p1",
  name: "Test",
  tickers: ["AAA"],
  discordWebhook: HOOK,
  enabled: true,
  createdDate: "",
  lastUpdated: "",
  pairs: [],
};

test("the view has no webhook, only whether one is set", () => {
  const v = portfolioView(portfolio);
  assert.equal("discordWebhook" in v, false);
  assert.equal(v.webhookSet, true);
  assert.equal(JSON.stringify(v).includes("discord.com"), false);
  assert.equal(portfolioView({ ...portfolio, discordWebhook: "  " }).webhookSet, false);
  assert.equal(portfolioViewOf(undefined), undefined);
});

test("an update keeps the stored webhook unless a new one is typed or it is cleared", () => {
  assert.equal(webhookToWrite(HOOK, {}), HOOK);
  assert.equal(webhookToWrite(HOOK, { discordWebhook: "   " }), HOOK);
  assert.equal(webhookToWrite(HOOK, { clearWebhook: true }), "");
  assert.equal(webhookToWrite(HOOK, { clearWebhook: true, discordWebhook: HOOK + "x" }), "");
  const next = "https://discord.com/api/webhooks/987654321/zzz";
  assert.equal(webhookToWrite(HOOK, { discordWebhook: ` ${next} ` }), next);
  assert.equal(webhookToWrite("", {}), "");
  assert.throws(() => webhookToWrite(HOOK, { discordWebhook: "https://example.com/hook" }), /Discord webhook/);
});

test("the test send posts to a Discord webhook URL only", () => {
  assert.equal(isDiscordWebhookUrl(HOOK), true);
  assert.equal(isDiscordWebhookUrl("https://ptb.discord.com/api/v10/webhooks/1/x"), true);
  for (const bad of [
    "",
    "http://discord.com/api/webhooks/1/x",
    "https://discord.com.example.com/api/webhooks/1/x",
    "https://example.com/api/webhooks/1/x",
    "https://discord.com/api/channels/1",
    "http://127.0.0.1:3000/api/kv",
    "not a url",
  ]) assert.equal(isDiscordWebhookUrl(bad), false, bad);
});

test("every portfolio action returns the view, never the stored portfolio", () => {
  const src = fs.readFileSync(path.join(root, "server/stockAlerts/actions/portfolio-actions.ts"), "utf8");
  assert.equal(/Promise<Portfolio\b/.test(src), false, "an action returns the generated Portfolio");
  assert.equal(/return response\.portfolios?\b/.test(src), false, "an action returns a response's portfolio as is");
  assert.equal(/portfolio: response\.portfolio\b/.test(src), false, "the CSV import returns the portfolio as is");
  assert.match(src, /\(response\.portfolios \?\? \[\]\)\.map\(portfolioView\)/);
  // The test send checks the address before posting.
  const send = src.slice(src.indexOf("export async function sendPortfolioWebhookTest"));
  assert.ok(send.indexOf("isDiscordWebhookUrl(url)") > 0 && send.indexOf("isDiscordWebhookUrl(url)") < send.indexOf("fetch(url"));
});
