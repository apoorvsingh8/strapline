# AGENTS.md

Instructions for coding agents (and humans) working on the Strapline repository. If you are an AI that *uses* the tools to answer a person's questions, read [docs/agent-instructions.md](docs/agent-instructions.md) instead.

## What this project is

Strapline is an MCP server that runs in two modes, **local stdio** (Claude Desktop / Claude Code) and **hosted Streamable HTTP** (apps that can only add a connector by URL), and exposes a user's own WHOOP data to Claude Desktop through WHOOP's official developer API v2. TypeScript, Node 22.12+, ESM. Runtime dependencies are deliberately minimal: `@modelcontextprotocol/sdk` and `zod`. Everything else (OAuth, HTTP, CLI prompts, browser opening) is hand-written on Node built-ins. It is not affiliated with WHOOP.

## Commands

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run build` | Compile `src/` to `dist/` (`tsc`) and mark `dist/cli.js` executable |
| `npm run typecheck` | Type check only |
| `npm test` | Vitest; all WHOOP responses are mocked, no network |
| `npm run smoke` | Spawn the built server over stdio, list tools, make one unconfigured call |
| `node dist/cli.js serve --http` | Run the hosted server (needs `PUBLIC_BASE_URL` etc., see [docs/remote.md](docs/remote.md)) |
| `docker build -t strapline .` | Build the hosted image |
| `npm run skills:zip` | Zip each skill in `skills/` into `dist/skills/` |
| `node dist/cli.js doctor` | Diagnose a local install |

Run `npm run build && npm test && npm run smoke` before finishing any change.

## Architecture

```text
src/
  cli.ts           command dispatcher: setup, auth, doctor, serve [--http], remote-info, claude-config, logout, revoke
  http.ts          hosted mode: node:http router with /healthz, /mcp[/<token>], /auth/start, /auth/callback
  security.ts      constant-time compare, FailureLimiter (bad-secret rate limit), server secret generation/storage
  html.ts          HTML escaping for the sign-in pages
  server.ts        builds the McpServer, registers every ToolDef, converts errors to tool errors
  tools.ts         the tool registry (name, description, zod input shape, handler)
  client.ts        WhoopClient: bearer auth, refresh, 401 retry, 429 handling, pagination (collect)
  oauth.ts         authorize URL, code exchange, refresh, one-shot localhost callback listener
  tokens.ts        read/write ~/.strapline/tokens.json (0600, atomic)
  config.ts        read/write ~/.strapline/config.json, env overrides, time zone resolution
  normalize.ts     raw WHOOP records to friendly shapes (units, bands, local dates)
  time.ts          time zone math, day boundaries, date range validation
  claude-config.ts safe merge of the "strapline" entry into Claude Desktop's config
  doctor.ts        diagnostics behind `strapline doctor`
  errors.ts        StraplineError subclasses with user-facing messages
test/              vitest suites and shared fixtures (helpers.ts)
scripts/           smoke.mjs, postbuild.mjs, package-skills.sh
skills/            Claude Agent Skills (SKILL.md each)
docs/              user and agent documentation
```

Hosted (HTTP) mode, in `src/http.ts`:

- `/mcp/<token>` or `/mcp` + `Authorization: Bearer` is the MCP endpoint. It is **stateless**: each POST builds a fresh `McpServer` (via `createServer`) and a `StreamableHTTPServerTransport` with `sessionIdGenerator: undefined` and `enableJsonResponse: true`, so there are no sessions to clean up and GET/DELETE return 405.
- The token is checked with `safeEqual` (sha256 + `timingSafeEqual`). Wrong tokens are counted per client IP by `FailureLimiter`; once over the limit even the right token gets 429 until the window passes. Missing tokens are not counted. Never log URLs, tokens or secrets; the first-run banner in `cli.ts` is the only place a generated secret is printed.
- `/auth/start` (GET form, POST admin secret) issues a one-time in-memory `state` and redirects to WHOOP with redirect URI `<PUBLIC_BASE_URL>/auth/callback`. The callback only accepts a state it issued (single use, 10 minute expiry), exchanges the code, and saves tokens with `saveTokens` in the data directory (`STRAPLINE_DATA_DIR`). The callback itself needs no admin secret because an unguessable state can only exist after admin login.
- Credentials come from env (`STRAPLINE_CLIENT_ID/SECRET`); the redirect URI is passed to `loadConfig` as an override so it cannot drift from `PUBLIC_BASE_URL`.
- The tools, client and normalization code are shared unchanged between modes. Only the transport and auth differ. Keep it that way: do not add mode-specific behavior inside `tools.ts`.
- Tests (`test/http.test.ts`) boot the real server on port 0 with a mocked WHOOP `fetch` and talk to it with the SDK's `StreamableHTTPClientTransport`.

Data flow for a stdio tool call: Claude calls a tool, `server.ts` builds a context (config, `WhoopClient`, time zone), the handler in `tools.ts` calls `client.get` or `client.collect`, `normalize.ts` shapes the records, and the result is returned as JSON text. Any thrown error is converted by `errorMessage()` into an `isError` result; the server never crashes on a bad call.

Important behaviors to preserve:

- **Tokens are read from disk on every call**, so running `strapline auth` while the server is running takes effect without a restart. Refresh is single-flight across every `WhoopClient` in the process (`WhoopClient.refresh`), because each tool call builds its own client and WHOOP invalidates a refresh token once it is used. Separate processes sharing one token file are not coordinated.
- **Days are "wake-up days".** Sleeps are dated by their end, cycles by start + 12h, workouts by start, and recoveries like their sleep. Range tools query WHOOP with a padded UTC window and then filter by local date (only matches count against `max_records`), so day boundaries and DST are correct.
- **Scopes are checked locally** against the saved scope string before calling WHOOP, and a 403 maps to `MissingScopeError`.
- **stdout belongs to the MCP protocol** when running `serve`. Never `console.log` in server code paths; use `console.error`.
- Output values use explicit units in field names (`_ms`, `_bpm`, `_hours`, `_minutes`, `_percent`).

## How to add a tool

1. If WHOOP returns a new record type, add its raw interface and a `shapeX()` function to `src/normalize.ts`.
2. Add a `ToolDef` to the `tools` array in `src/tools.ts`:
   - `name`: snake_case, verb first (`get_…`).
   - `description`: written for an AI. Say what it returns, units and scales, how dates work, and when to prefer it over another tool.
   - `inputSchema`: a zod raw shape. Reuse `rangeShape` for date ranges; describe every field.
   - `handler(args, ctx)`: use `ctx.client`, `ctx.timezone`, `ctx.now()`. Always pass the WHOOP `scope` to `client.get/collect`. Use `resolveRange` for ranges and `wrap()` for range responses. Return a plain object.
3. Add tests in `test/tools.test.ts` using `ctx({...routes})` with fixtures from `test/helpers.ts`. Update the expected tool list in the first test and the count in `test/server.test.ts` and `scripts/smoke.mjs`.
4. If a new scope is needed, add it to `SCOPES` in `src/oauth.ts` and to the scope tables in `README.md` and `docs/setup.md`.
5. Document the tool in `docs/tools.md` (params, example output) and mention it in `docs/agent-instructions.md` if it changes how agents should choose tools.
6. Build, test, smoke.

## Conventions

- TypeScript strict, ESM with `.js` extensions in relative imports (NodeNext resolution).
- No new runtime dependencies without a strong reason. Prefer Node built-ins.
- No secrets in the repo, logs or tests. Tests use fake credentials and temp directories (`tempEnv()` sets `STRAPLINE_HOME`); never read or write the real `~/.strapline` from tests.
- Every network call is injectable (`fetch` option) so tests never hit WHOOP.
- User-facing error messages are complete sentences that say what to do next (often "run `strapline auth`").
- Keep tool outputs compact and flat enough for a model to read; do not pass raw WHOOP payloads through.
- Docs are part of the change: update `docs/tools.md` and the README when behavior changes.
- Commit messages: imperative, one logical change each.
- Do not add real tokens, client ids or secrets to fixtures, docs or issues.

## Things not to do

- Do not run a live OAuth flow or call WHOOP from automated tests or CI (HTTP tests inject a mocked `fetch`).
- Do not write to Claude Desktop's real config in tests; use `CLAUDE_DESKTOP_CONFIG` pointing at a temp file.
- Do not log to stdout in stdio `serve` mode. (In `serve --http` stdout is free, but still never log secrets, tokens or request URLs.)
- Do not accept credentials from query strings, and do not weaken the rate limit or the constant-time comparison.
- Do not widen scopes beyond read access.
