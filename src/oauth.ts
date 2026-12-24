import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import type { StraplineConfig } from "./config.js";
import type { TokenSet } from "./tokens.js";
import { AuthRequiredError, StraplineError } from "./errors.js";
import { escapeHtml } from "./html.js";

export const AUTH_URL = "https://api.prod.whoop.com/oauth/oauth2/auth";
export const TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";

/** Everything Strapline reads, plus offline so WHOOP issues a refresh token. */
export const SCOPES = [
  "offline",
  "read:profile",
  "read:body_measurement",
  "read:recovery",
  "read:sleep",
  "read:cycles",
  "read:workout",
] as const;

export type FetchLike = typeof fetch;

export function newState(): string {
  return randomBytes(12).toString("hex"); // 24 chars; WHOOP requires at least 8
}

export function buildAuthorizeUrl(cfg: Pick<StraplineConfig, "clientId" | "redirectUri">, state: string): string {
  const u = new URL(AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", cfg.redirectUri);
  u.searchParams.set("scope", SCOPES.join(" "));
  u.searchParams.set("state", state);
  return u.toString();
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

async function postToken(body: Record<string, string>, fetchImpl: FetchLike, now: number): Promise<TokenResponse> {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 200);
    try {
      const j = JSON.parse(text) as { error?: string; error_description?: string };
      detail = [j.error, j.error_description].filter(Boolean).join(": ") || detail;
    } catch {
      /* keep raw text */
    }
    if (res.status === 400 || res.status === 401) throw new AuthRequiredError(detail);
    throw new StraplineError("token_error", "WHOOP's token endpoint returned " + res.status + ": " + detail);
  }
  void now;
  return JSON.parse(text) as TokenResponse;
}

function toTokenSet(r: TokenResponse, now: number, previous?: TokenSet): TokenSet {
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token ?? previous?.refreshToken,
    expiresAt: now + r.expires_in * 1000,
    scope: r.scope ?? previous?.scope,
  };
}

export async function exchangeCode(
  cfg: StraplineConfig,
  code: string,
  fetchImpl: FetchLike = fetch,
  now = Date.now(),
): Promise<TokenSet> {
  const r = await postToken(
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    },
    fetchImpl,
    now,
  );
  return toTokenSet(r, now);
}

export async function refreshTokens(
  cfg: StraplineConfig,
  previous: TokenSet,
  fetchImpl: FetchLike = fetch,
  now = Date.now(),
): Promise<TokenSet> {
  if (!previous.refreshToken) throw new AuthRequiredError("no refresh token saved");
  const r = await postToken(
    {
      grant_type: "refresh_token",
      refresh_token: previous.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      scope: "offline",
    },
    fetchImpl,
    now,
  );
  return toTokenSet(r, now, previous);
}

export interface CallbackListener {
  /** Resolves with the authorization code once WHOOP redirects back. */
  result: Promise<string>;
  close(): void;
}

/** Starts a one-shot HTTP listener on the redirect URI's host and port. */
export function listenForCallback(redirectUri: string, expectedState: string, timeoutMs = 5 * 60_000): Promise<CallbackListener> {
  const target = new URL(redirectUri);
  if (target.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)) {
    throw new StraplineError("bad_redirect", "The redirect URI must be an http://localhost URL, got " + redirectUri);
  }
  const port = Number(target.port || 80);
  let server: Server;
  let finish!: (code: string) => void;
  let fail!: (err: Error) => void;
  const result = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  result.catch(() => undefined);
  const timer = setTimeout(() => fail(new StraplineError("auth_timeout", "Timed out waiting for the WHOOP sign-in. Run `strapline auth` to try again.")), timeoutMs);

  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", target.origin);
    if (url.pathname !== target.pathname) {
      res.writeHead(404).end("Not found");
      return;
    }
    const page = (title: string, body: string) =>
      "<!doctype html><meta charset=utf-8><title>Strapline</title><body style=\"font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5\"><h2>" + title + "</h2><p>" + body + "</p>";
    const err = url.searchParams.get("error");
    if (err) {
      res.writeHead(400, { "content-type": "text/html" }).end(page("Sign-in was not completed", escapeHtml(url.searchParams.get("error_description") ?? err)));
      fail(new StraplineError("auth_denied", "WHOOP sign-in failed: " + (url.searchParams.get("error_description") ?? err)));
      return;
    }
    if (url.searchParams.get("state") !== expectedState) {
      res.writeHead(400, { "content-type": "text/html" }).end(page("State mismatch", "This sign-in did not start from Strapline. Close this tab."));
      return;
    }
    const code = url.searchParams.get("code");
    if (!code) {
      res.writeHead(400, { "content-type": "text/html" }).end(page("No code", "WHOOP did not send an authorization code."));
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end(page("Strapline is connected", "You can close this tab and return to your terminal."));
    finish(code);
  });

  return new Promise((resolve, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (e.code === "EADDRINUSE") {
        reject(new StraplineError("port_in_use", "Port " + port + " is already in use. Pick another port in `strapline setup` and update the redirect URI on your WHOOP app to match."));
      } else reject(e);
    });
    server.listen(port, target.hostname === "[::1]" ? "::1" : "127.0.0.1", () => {
      const close = () => {
        clearTimeout(timer);
        server.close();
        server.closeAllConnections?.();
      };
      resolve({ result, close });
    });
  });
}
