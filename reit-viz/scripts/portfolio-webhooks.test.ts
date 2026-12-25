// A portfolio's Discord webhook stays on the server (docs/valuation-alerts-and-lists-plan.md, L0): the browser sees
// `webhookSet`. Since L5 the portfolio actions are one read: the portfolios are viz's lists, edited on the Lists page,
// and the alert app refuses its old portfolio writes, so the bridge offers none of them.
// Run: npx tsx --test scripts/portfolio-webhooks.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { portfolioView } from "../server/stockAlerts/portfolioView";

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
});

test("the portfolio actions are one read, through the view (L5), and the two the MCP tools still name", () => {
  const src = fs.readFileSync(path.join(root, "server/stockAlerts/actions/portfolio-actions.ts"), "utf8");
  const exported = [...src.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(exported, ["listPortfolios", "addStocksToPortfolio", "removeStocksFromPortfolio"]);
  assert.equal(/alertClient\.(?!(listPortfolios|addStocksToPortfolio|removeStocksFromPortfolio)\b)\w+/.test(src), false, "an action calls the alert app for more than these");
  assert.equal(/Promise<Portfolio\b/.test(src), false, "an action returns the generated Portfolio");
  assert.match(src, /\(response\.portfolios \?\? \[\]\)\.map\(portfolioView\)/);
  const stub = fs.readFileSync(path.join(root, "client/src/stock-alerts/actions/portfolio-actions.ts"), "utf8");
  assert.match(stub, /export const \{ listPortfolios \} = remote<typeof M>\("portfolio-actions"\);/);
});
