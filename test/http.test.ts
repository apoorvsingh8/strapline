import { readFile, stat } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpServer, normalizeBaseUrl, type RunningHttpServer } from "../src/http.js";
import { loadServerSecrets, FailureLimiter, safeEqual } from "../src/security.js";
import { loadTokens } from "../src/tokens.js";
import { tokensPath } from "../src/paths.js";
import { json, mockFetch, tempEnv, recoveryRaw } from "./helpers.js";

const BASE = "https://strap.example.com";
const MCP_TOKEN = "m".repeat(20) + "TOKEN-for-tests-0123456789";
const ADMIN = "a".repeat(20) + "ADMIN-for-tests-0123456789";

const running: RunningHttpServer[] = [];
afterEach(async () => {
  while (running.length) await running.pop()!.close();
});

async function boot(opts: { tokens?: boolean; maxFailures?: number } = {}) {
  const env = await tempEnv(opts.tokens ? undefined : null);
  Object.assign(env, { STRAPLINE_CLIENT_ID: "cid", STRAPLINE_CLIENT_SECRET: "csecret", STRAPLINE_TIMEZONE: "America/Los_Angeles", STRAPLINE_MCP_TOKEN: MCP_TOKEN, STRAPLINE_ADMIN_SECRET: ADMIN });
  const whoop = mockFetch({
    "/oauth/oauth2/token": () => json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, scope: "offline read:profile read:recovery" }),
    "/developer/v2/user/profile/basic": () => json({ user_id: 1, email: "a@b.c", first_name: "Ada", last_name: "Lovelace" }),
    "/developer/v2/recovery": () => json({ records: [recoveryRaw()], next_token: null }),
  });
  const secrets = await loadServerSecrets(env);
  const srv = await startHttpServer({ host: "127.0.0.1", port: 0, publicBaseUrl: BASE, secrets, env, fetch: whoop.fetch, maxFailures: opts.maxFailures });
  running.push(srv);
  const origin = "http://127.0.0.1:" + srv.port;
  return { env, whoop, srv, origin };
}

const rpc = (method: string, params: unknown = {}, id = 1) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const MCP_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const INIT = rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } });

describe("healthz", () => {
  it("answers 200 without credentials and reveals nothing sensitive", async () => {
    const { origin } = await boot();
    const res = await fetch(origin + "/healthz");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", version: expect.any(String) });
  });
});

describe("MCP endpoint", () => {
  it("lists the tools over HTTP at the secret path", async () => {
    const { origin } = await boot();
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp/" + MCP_TOKEN)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("daily_summary");
    expect(tools).toHaveLength(9);
    await client.close();
  });

  it("lists the tools with an Authorization: Bearer header on /mcp", async () => {
    const { origin } = await boot();
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + MCP_TOKEN } } }));
    expect((await client.listTools()).tools).toHaveLength(9);
    await client.close();
  });

  it("calls a tool through to (mocked) WHOOP using the stored tokens", async () => {
    const { origin, whoop } = await boot({ tokens: true });
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp/" + MCP_TOKEN)));
    const res = await client.callTool({ name: "get_latest_recovery", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse((res.content as { text: string }[])[0].text).recovery_band).toBe("green");
    expect(whoop.calls.some((c) => c.url.pathname === "/developer/v2/recovery")).toBe(true);
    await client.close();
  });

  it("gives a friendly tool error when WHOOP has not been linked yet", async () => {
    const { origin } = await boot();
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp/" + MCP_TOKEN)));
    const res = await client.callTool({ name: "get_profile", arguments: {} });
    expect(res.isError).toBe(true);
    expect((res.content as { text: string }[])[0].text).toMatch(/not signed in/i);
    await client.close();
  });

  it("rejects missing and wrong tokens with 401", async () => {
    const { origin } = await boot();
    const post = (path: string, headers: Record<string, string> = {}) => fetch(origin + path, { method: "POST", headers: { ...MCP_HEADERS, ...headers }, body: INIT });
    expect((await post("/mcp")).status).toBe(401);
    expect((await post("/mcp/")).status).toBe(401);
    expect((await post("/mcp/not-the-token")).status).toBe(401);
    expect((await post("/mcp", { authorization: "Bearer nope" })).status).toBe(401);
    expect((await post("/mcp", { authorization: "Basic " + MCP_TOKEN })).status).toBe(401);
    expect((await post("/mcp/" + MCP_TOKEN)).status).toBe(200);
    const body = await (await post("/mcp/wrong")).text();
    expect(body).not.toContain(MCP_TOKEN);
  });

  it("does not accept the token as a query parameter", async () => {
    const { origin } = await boot();
    const res = await fetch(origin + "/mcp?token=" + MCP_TOKEN, { method: "POST", headers: MCP_HEADERS, body: INIT });
    expect(res.status).toBe(401);
  });

  it("does not let the admin secret act as the connector token", async () => {
    const { origin } = await boot();
    const res = await fetch(origin + "/mcp/" + ADMIN, { method: "POST", headers: MCP_HEADERS, body: INIT });
    expect(res.status).toBe(401);
  });

  it("rate limits repeated bad tokens, even for the right token afterwards", async () => {
    const { origin } = await boot({ maxFailures: 3 });
    const post = (path: string) => fetch(origin + path, { method: "POST", headers: MCP_HEADERS, body: INIT });
    for (let i = 0; i < 3; i++) expect((await post("/mcp/bad-" + i)).status).toBe(401);
    const blocked = await post("/mcp/bad-again");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post("/mcp/" + MCP_TOKEN)).status).toBe(429);
  });

  it("only allows POST on the MCP endpoint (stateless server)", async () => {
    const { origin } = await boot();
    const res = await fetch(origin + "/mcp/" + MCP_TOKEN, { method: "GET", headers: { accept: "text/event-stream" } });
    expect(res.status).toBe(405);
  });

  it("returns 404 for unknown paths", async () => {
    const { origin } = await boot();
    expect((await fetch(origin + "/nope")).status).toBe(404);
  });
});

describe("WHOOP sign-in on the hosted server", () => {
  it("shows a password form on GET and sets no credentials in the page", async () => {
    const { origin } = await boot();
    const res = await fetch(origin + "/auth/start");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("type=password");
    expect(html).not.toContain(ADMIN);
  });

  const start = (origin: string, secret: string) =>
    fetch(origin + "/auth/start", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ secret }).toString() });

  it("refuses a wrong admin secret and the MCP token", async () => {
    const { origin } = await boot();
    expect((await start(origin, "wrong")).status).toBe(401);
    expect((await start(origin, MCP_TOKEN)).status).toBe(401);
  });

  it("rate limits admin guesses", async () => {
    const { origin } = await boot({ maxFailures: 2 });
    await start(origin, "x1");
    await start(origin, "x2");
    expect((await start(origin, ADMIN)).status).toBe(429);
  });

  it("completes the OAuth flow: redirect to WHOOP, callback, tokens saved with 0600", async () => {
    const { origin, env, whoop } = await boot();
    const res = await start(origin, ADMIN);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://api.prod.whoop.com/oauth/oauth2/auth");
    expect(loc.searchParams.get("redirect_uri")).toBe(BASE + "/auth/callback");
    expect(loc.searchParams.get("client_id")).toBe("cid");
    expect(loc.searchParams.get("scope")).toContain("offline");
    const state = loc.searchParams.get("state")!;
    expect(state.length).toBeGreaterThanOrEqual(8);

    const cb = await fetch(origin + "/auth/callback?code=the-code&state=" + state);
    expect(cb.status).toBe(200);
    expect(await cb.text()).toContain("Ada Lovelace");

    const exchange = whoop.calls.find((c) => c.url.pathname === "/oauth/oauth2/token")!;
    const form = new URLSearchParams(String(exchange.init?.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("the-code");
    expect(form.get("redirect_uri")).toBe(BASE + "/auth/callback");

    expect((await loadTokens(env))?.refreshToken).toBe("new-refresh");
    expect((await stat(tokensPath(env))).mode & 0o777).toBe(0o600);

    // The state is single use.
    expect((await fetch(origin + "/auth/callback?code=the-code&state=" + state)).status).toBe(400);
  });

  it("rejects a callback with an unknown state or no prior start", async () => {
    const { origin, env, whoop } = await boot();
    expect((await fetch(origin + "/auth/callback?code=abc&state=forged-state-123")).status).toBe(400);
    expect((await fetch(origin + "/auth/callback?code=abc")).status).toBe(400);
    expect(whoop.calls).toHaveLength(0);
    expect(await loadTokens(env)).toBeNull();
  });

  it("reports an error cleanly when WHOOP denies access", async () => {
    const { origin } = await boot();
    const loc = new URL((await start(origin, ADMIN)).headers.get("location")!);
    const cb = await fetch(origin + "/auth/callback?error=access_denied&error_description=User%20said%20no&state=" + loc.searchParams.get("state"));
    expect(cb.status).toBe(400);
    expect(await cb.text()).toContain("User said no");
  });

  it("says so when the server has no WHOOP credentials", async () => {
    const { origin, env } = await boot();
    delete env.STRAPLINE_CLIENT_ID;
    delete env.STRAPLINE_CLIENT_SECRET;
    const res = await start(origin, ADMIN);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("STRAPLINE_CLIENT_ID");
  });
});

describe("server secrets", () => {
  it("generates strong secrets once, saves them 0600, and reuses them", async () => {
    const env = await tempEnv(null);
    const first = await loadServerSecrets(env);
    expect(first.generated).toEqual({ mcpToken: true, adminSecret: true });
    expect(first.mcpToken.length).toBeGreaterThanOrEqual(32);
    expect(first.adminSecret.length).toBeGreaterThanOrEqual(32);
    expect(first.mcpToken).not.toBe(first.adminSecret);
    const file = env.STRAPLINE_HOME + "/server-secrets.json";
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const second = await loadServerSecrets(env);
    expect(second.generated).toEqual({ mcpToken: false, adminSecret: false });
    expect(second.mcpToken).toBe(first.mcpToken);
    expect(JSON.parse(await readFile(file, "utf8")).mcpToken).toBe(first.mcpToken);
  });

  it("prefers env values, does not write them to disk, and rejects weak ones", async () => {
    const env = await tempEnv(null);
    Object.assign(env, { STRAPLINE_MCP_TOKEN: MCP_TOKEN, STRAPLINE_ADMIN_SECRET: ADMIN });
    const s = await loadServerSecrets(env);
    expect(s.source).toEqual({ mcpToken: "env", adminSecret: "env" });
    await expect(readFile(env.STRAPLINE_HOME + "/server-secrets.json", "utf8")).rejects.toThrow();
    await expect(loadServerSecrets({ ...env, STRAPLINE_MCP_TOKEN: "short" })).rejects.toThrow(/at least 24/);
    await expect(loadServerSecrets({ ...env, STRAPLINE_MCP_TOKEN: "bad/chars/in/the/token/xxxxxxxx" })).rejects.toThrow(/letters, digits/);
  });

  it("honors STRAPLINE_DATA_DIR for where everything is stored", async () => {
    const env = await tempEnv(null);
    const dir = env.STRAPLINE_HOME + "/volume";
    const s = await loadServerSecrets({ STRAPLINE_DATA_DIR: dir } as NodeJS.ProcessEnv);
    expect(s.generated.mcpToken).toBe(true);
    expect((await stat(dir + "/server-secrets.json")).isFile()).toBe(true);
  });
});

describe("helpers", () => {
  it("compares secrets in constant-time style and handles different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });

  it("forgets failures after the window", () => {
    let t = 0;
    const l = new FailureLimiter(2, 1000, () => t);
    l.fail("ip");
    l.fail("ip");
    expect(l.blockedFor("ip")).toBeGreaterThan(0);
    t = 1500;
    expect(l.blockedFor("ip")).toBe(0);
  });

  it("validates PUBLIC_BASE_URL", () => {
    expect(normalizeBaseUrl("https://strap.example.com/")).toBe("https://strap.example.com");
    expect(normalizeBaseUrl("http://localhost:8080")).toBe("http://localhost:8080");
    expect(() => normalizeBaseUrl("http://strap.example.com")).toThrow(/https/);
    expect(() => normalizeBaseUrl("https://strap.example.com/app")).toThrow(/no path/);
    expect(() => normalizeBaseUrl("nonsense")).toThrow(/full URL/);
  });
});
