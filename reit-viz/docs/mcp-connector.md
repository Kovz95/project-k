# The MCP connector

Claude can read this site as a connector: valuations, prices, indicators and what the pages load, as tools it calls
in a chat or a scheduled task. The server is viz itself: `POST /mcp`, code in `server/mcp/`.

## 1. Connect it

1. In Claude: Plugins (or Customize) → Connectors → Add custom connector.
2. Server URL: `https://stockalertappkovich.com/mcp`. Leave the OAuth fields empty.
3. Press Connect. A browser tab opens on this site: sign in if asked, then press **Allow**.

The address typed into Claude is the one the tokens are for. `https://45-63-20-126.sslip.io/mcp` works too, as a
connection of its own.

To end a connection: remove it in Claude, or `POST /api/mcp/connections/<id>/revoke` while signed in
(`GET /api/mcp/connections` lists them). Changing the site password ends every connection.

## 2. What is on, and when

- On only with the site login (`VIZ_LOGIN_HASH`). Without it the connector is off: nobody would be approving.
- `MCP_DISABLED=1` in viz's `.env` turns it off.
- `MCP_PUBLIC_URL=https://…` pins the address in the metadata. Unset, it is the request's own (`Host` and
  `X-Forwarded-Proto`, which nginx sends).
- `MCP_REDIRECT_URIS=a,b` adds addresses a client may be sent back to (§3).
- `VIZ_SESSION_SECRET` (prod's `.env` has it since `server-p8-login.yml`) keeps the signing key across restarts.
  Without it every restart would end the connections, as it ends the sessions.

## 3. The sign-in (`server/mcp/oauth.ts`)

OAuth 2.1 as Claude's connectors ask for it (claude.com/docs/connectors/building/authentication):

- `POST /mcp` without a token answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`. The two metadata
  documents are `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`.
- Claude registers itself at `/mcp/register`. Nothing is stored: the `client_id` is a signed note of its redirect
  addresses. Only Claude's callbacks (`https://claude.ai/api/mcp/auth_callback`, the `claude.com` one), a loopback
  address (Claude Code, the MCP Inspector) and `MCP_REDIRECT_URIS` are taken.
- `/mcp/authorize` is behind the site login, so the person pressing Allow is signed in. PKCE (S256) is required.
- `/mcp/token` gives an access token (1 hour) and a refresh token (90 days from its last use). A refresh replaces
  the refresh token. A replaced one used again ends the connection, except within two minutes of the replacement,
  when it gets the current one (Claude can refresh twice at once).
- Tokens are signed with a key derived from the password hash and the session secret, like the session cookie.
  A token is for the address it was issued at.
- `data/mcp-grants.json` (gitignored; `/state/data` in the container) holds one entry per connection: the client's
  name, when, and the id of the refresh token it accepts now. No token is in it.

These paths pass the site login and check their own callers: `/mcp`, `/mcp/register`, `/mcp/token`, `/mcp/revoke`
and the two `/.well-known/` documents (`MCP_OPEN_PATHS`, given to `installAuth`).

## 4. The tools (`server/mcp/tools.ts`)

Every tool only reads. Each asks this server's own API over loopback with the internal token, as the worker
threads do, so a tool's numbers are a page's numbers.

| Tool | Reads | Answers |
|---|---|---|
| `search_symbols` | `/api/yahoo-search`, `/api/tickers` | the site's spelling of a name, and whether it has valuation metrics |
| `list_names` | `/api/tickers` | the workbook's names and their classification |
| `list_metrics` | `/api/tickers` | the exact metric names, and which way is cheap |
| `valuation_snapshot` | `/api/batch-trailing` | each name's metric now, its place in its own history, and its rank in its sub-industry |
| `metric_history` | `/api/batch-trailing` | a metric through time, one value a month, week or day |
| `price_bars` | `/api/chart-bars`, else `/api/ticker/:t/ohlc` | daily, weekly or monthly bars as Charts draws them |
| `chart_says` | `/api/abs-direction` | the "Chart says" reading |
| `list_indicators` | `shared/indicatorCatalog.json` | the engine's functions |
| `indicator_readings` | the bars above, then the engine | any engine expression's newest readings |
| `api_get` | any `GET /api/…` | a page's data, whole or a part of it |

- Which way is cheap comes from `shared/valuationRules.ts` (`cheaperWhen`): a price or EV multiple lower, a yield
  higher. A multiple at or below zero has no `cheap_pct`.
- Weekly and monthly bars go through `shared/periodBars.ts`, and an indicator reads finished periods only
  (`shared/formingPeriod.ts`), as an alert does.
- `indicator_readings` computes with `engineAlertLine` on the server's own thread (Go's `expr.ComputeLine`, the
  Alert indicator's code), after `engineOnNode()`.
- `api_get` refuses anything that isn't a GET under `/api/`, the alert section's actions (`/api/sa/`), streams and
  file downloads. A GET for a stock the store doesn't hold makes the store start keeping it, as opening its chart
  does.
- An answer over 100,000 characters is refused with a note to ask for less (Claude takes about 150,000).
- A tool call has 240 seconds on Claude's side; the loopback call gives up at 200.

A new tool that changes something (creating alerts, running a screen) needs a scope of its own beside `viz:read`,
and the consent page (`consentPage`) has to say so.

## 5. Tests

`npx tsx --tsconfig tsconfig.json --test scripts/mcp.test.ts`: the signed notes, the redirect list, the whole
sign-in over HTTP (register, the consent page behind the login, code, tokens, rotation, revoking), and every tool
through a real MCP client against a stand-in for the site's API mounted behind the same login. Where `engine.wasm`
is built (CI), one test computes an expression with the real engine through the tool's own function.

## 6. Not there yet

- Hourly bars and hourly indicators.
- Tools that act: create an alert, run a scan, start a Daily Ranks run.
- A page in the site that lists connections (the two `/api/mcp/connections` routes are there for it).
