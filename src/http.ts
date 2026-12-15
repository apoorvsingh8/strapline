import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { WhoopClient } from "./client.js";
import { loadConfig, resolveTimezone } from "./config.js";
import { errorMessage, NotConfiguredError } from "./errors.js";
import { buildAuthorizeUrl, exchangeCode, newState, type FetchLike } from "./oauth.js";
import type { RawProfile } from "./normalize.js";
import { createServer as createMcpServer } from "./server.js";
import { FailureLimiter, safeEqual, type ServerSecrets } from "./security.js";
import { saveTokens } from "./tokens.js";
import type { ToolContext } from "./tools.js";
import { VERSION } from "./version.js";

export interface HttpServerOptions {
  host: string;
  /** 0 picks a free port (tests). */
  port: number;
  /** Public https origin users and WHOOP reach this server at, e.g. https://strapline.example.com (no trailing slash). */
  publicBaseUrl: string;
  secrets: ServerSecrets;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
  now?: () => number;
  /** Honor fly-client-ip / cf-connecting-ip / X-Forwarded-For when working out the caller's IP for rate limits. */
  trustProxy?: boolean;
  /** Failed-secret attempts allowed per client IP per window before everything from that IP gets 429. */
  maxFailures?: number;
  failureWindowMs?: number;
}

export interface RunningHttpServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

const MAX_MCP_BODY = 1_000_000;
const STATE_TTL_MS = 10 * 60_000;

export const redirectUriFor = (publicBaseUrl: string) => publicBaseUrl.replace(/\/+$/, "") + "/auth/callback";

export function normalizeBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("PUBLIC_BASE_URL must be a full URL such as https://strapline.example.com, got \"" + raw + "\".");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
    throw new Error("PUBLIC_BASE_URL must use https (http is only allowed for localhost). Got " + raw);
  }
  if (u.pathname !== "/" || u.search || u.hash) throw new Error("PUBLIC_BASE_URL must be an origin only, with no path (got " + raw + ").");
  return u.origin;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function baseHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extra,
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, baseHeaders({ "content-type": "application/json", ...extra })).end(JSON.stringify(body));
}

function sendHtml(res: ServerResponse, status: number, title: string, body: string, extra: Record<string, string> = {}): void {
  const html =
    "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>" + escapeHtml(title) + "</title>" +
    "<style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;line-height:1.5}input,button{font:inherit;padding:.5rem;margin:.25rem 0}input{width:100%;box-sizing:border-box}</style></head><body>" +
    "<h2>" + escapeHtml(title) + "</h2>" + body + "</body></html>";
  res.writeHead(status, baseHeaders({ "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", ...extra })).end(html);
}

export async function startHttpServer(opts: HttpServerOptions): Promise<RunningHttpServer> {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const base = normalizeBaseUrl(opts.publicBaseUrl);
  const redirectUri = redirectUriFor(base);
  const { secrets } = opts;

  const mcpLimiter = new FailureLimiter(opts.maxFailures, opts.failureWindowMs, now);
  const adminLimiter = new FailureLimiter(opts.maxFailures, opts.failureWindowMs, now);
  const pendingStates = new Map<string, number>(); // state -> expiry (ms)

  const clientIp = (req: IncomingMessage): string => {
    if (opts.trustProxy) {
      const h = (n: string) => {
        const v = req.headers[n];
        return Array.isArray(v) ? v[0] : v;
      };
      const direct = h("fly-client-ip") || h("cf-connecting-ip");
      if (direct) return direct.trim();
      const xff = h("x-forwarded-for");
      if (xff) return xff.split(",").pop()!.trim();
    }
    return req.socket.remoteAddress ?? "unknown";
  };

  const context = async (): Promise<ToolContext> => {
    const config = await loadConfig(env, { redirectUri });
    return { client: new WhoopClient({ config, fetch: fetchImpl, env, now }), timezone: resolveTimezone(config, env), now };
  };

  // ---------- /mcp ----------
  async function handleMcp(req: IncomingMessage, res: ServerResponse, pathToken: string | null): Promise<void> {
    const ip = clientIp(req);
    const wait = mcpLimiter.blockedFor(ip);
    if (wait > 0) return sendJson(res, 429, { error: "too_many_attempts" }, { "retry-after": String(wait) });

    let presented: string | null = pathToken;
    if (presented === null) {
      const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ""));
      presented = m ? m[1] : null;
    }
    if (presented === null) return sendJson(res, 401, { error: "unauthorized" });
    if (!safeEqual(presented, secrets.mcpToken)) {
      mcpLimiter.fail(ip);
      return sendJson(res, 401, { error: "unauthorized" });
    }

    if (req.method !== "POST") {
      // Stateless server: no standalone SSE stream and no sessions to delete.
      return sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null }, { allow: "POST" });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await readBody(req, MAX_MCP_BODY));
    } catch {
      return sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
    }

    const mcp = createMcpServer({ context });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (err) {
      if (!res.headersSent) sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
      console.error("MCP request failed: " + errorMessage(err));
    }
  }

  // ---------- /auth ----------
  function loginForm(message = ""): string {
    return (
      (message ? "<p><b>" + escapeHtml(message) + "</b></p>" : "") +
      "<p>Enter the admin secret to link a WHOOP account to this Strapline server.</p>" +
      "<form method=post action=/auth/start autocomplete=off><input type=password name=secret placeholder=\"Admin secret\" autofocus required>" +
      "<button type=submit>Continue to WHOOP</button></form>"
    );
  }

  async function handleAuthStart(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" || req.method === "HEAD") return sendHtml(res, 200, "Connect WHOOP", loginForm());
    if (req.method !== "POST") return sendJson(res, 405, { error: "method_not_allowed" }, { allow: "GET, POST" });

    const ip = clientIp(req);
    const wait = adminLimiter.blockedFor(ip);
    if (wait > 0) return sendHtml(res, 429, "Too many attempts", "<p>Try again in " + wait + " seconds.</p>", { "retry-after": String(wait) });

    let secret = "";
    try {
      secret = new URLSearchParams(await readBody(req, 4096)).get("secret") ?? "";
    } catch {
      return sendHtml(res, 400, "Bad request", "<p>Could not read the form.</p>");
    }
    if (!safeEqual(secret, secrets.adminSecret)) {
      adminLimiter.fail(ip);
      return sendHtml(res, 401, "Connect WHOOP", loginForm("That secret is not correct."));
    }

    let authorizeUrl: string;
    try {
      const config = await loadConfig(env, { redirectUri });
      const state = newState();
      const t = now();
      for (const [s, exp] of pendingStates) if (exp <= t) pendingStates.delete(s);
      if (pendingStates.size >= 50) pendingStates.delete(pendingStates.keys().next().value as string);
      pendingStates.set(state, t + STATE_TTL_MS);
      authorizeUrl = buildAuthorizeUrl(config, state);
    } catch (err) {
      const hint = err instanceof NotConfiguredError ? "Set STRAPLINE_CLIENT_ID and STRAPLINE_CLIENT_SECRET on the server and restart it." : errorMessage(err);
      return sendHtml(res, 500, "Server is not configured", "<p>" + escapeHtml(hint) + "</p>");
    }
    res.writeHead(302, baseHeaders({ location: authorizeUrl })).end();
  }

  async function handleAuthCallback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "GET") return sendJson(res, 405, { error: "method_not_allowed" }, { allow: "GET" });
    const url = new URL(req.url ?? "/", base);
    const state = url.searchParams.get("state") ?? "";
    const expiry = pendingStates.get(state);
    pendingStates.delete(state); // one use only
    if (!state || expiry === undefined || expiry <= now()) {
      return sendHtml(res, 400, "Sign-in link expired", "<p>This sign-in was not started from this server, or it took too long. Start again at <a href=\"/auth/start\">/auth/start</a>.</p>");
    }
    const err = url.searchParams.get("error");
    if (err) {
      return sendHtml(res, 400, "WHOOP sign-in was not completed", "<p>" + escapeHtml(url.searchParams.get("error_description") ?? err) + "</p>");
    }
    const code = url.searchParams.get("code");
    if (!code) return sendHtml(res, 400, "No authorization code", "<p>WHOOP did not send a code. Start again at <a href=\"/auth/start\">/auth/start</a>.</p>");

    try {
      const config = await loadConfig(env, { redirectUri });
      const tokens = await exchangeCode(config, code, fetchImpl, now());
      await saveTokens(tokens, env);
      let who = "";
      try {
        const p = await new WhoopClient({ config, fetch: fetchImpl, env, now }).get<RawProfile>("/v2/user/profile/basic", { scope: "read:profile" });
        if (p) who = " as " + p.first_name + " " + p.last_name;
      } catch {
        /* profile is a nicety */
      }
      const note = tokens.refreshToken ? "" : "<p><b>Warning:</b> WHOOP did not return a refresh token, so you will need to sign in again within an hour. Check that the app allows the offline scope.</p>";
      return sendHtml(res, 200, "Strapline is connected", "<p>WHOOP linked" + escapeHtml(who) + ". You can close this tab.</p>" + note);
    } catch (e) {
      return sendHtml(res, 502, "Could not finish sign-in", "<p>" + escapeHtml(errorMessage(e)) + "</p>");
    }
  }

  // ---------- router ----------
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://placeholder").pathname;
    const run = async () => {
      if (path === "/healthz") {
        return sendJson(res, req.method === "GET" || req.method === "HEAD" ? 200 : 405, { status: "ok", version: VERSION });
      }
      if (path === "/auth/start") return handleAuthStart(req, res);
      if (path === "/auth/callback") return handleAuthCallback(req, res);
      if (path === "/mcp" || path === "/mcp/") return handleMcp(req, res, null);
      if (path.startsWith("/mcp/")) {
        let token: string;
        try {
          token = decodeURIComponent(path.slice("/mcp/".length).replace(/\/+$/, ""));
        } catch {
          return sendJson(res, 401, { error: "unauthorized" });
        }
        return handleMcp(req, res, token);
      }
      if (path === "/") return sendHtml(res, 200, "Strapline", "<p>This is a Strapline server. It has nothing to show here.</p>");
      return sendJson(res, 404, { error: "not_found" });
    };
    run().catch((err) => {
      console.error("Unhandled request error: " + errorMessage(err));
      if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
      else res.end();
    });
  });
  server.requestTimeout = 60_000;
  server.headersTimeout = 20_000;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
