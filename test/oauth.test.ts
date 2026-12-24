import { describe, expect, it } from "vitest";
import { buildAuthorizeUrl, exchangeCode, listenForCallback, refreshTokens, SCOPES, TOKEN_URL } from "../src/oauth.js";
import { AuthRequiredError } from "../src/errors.js";
import { CONFIG, json, mockFetch } from "./helpers.js";

describe("oauth", () => {
  it("builds an authorize URL with offline scope and state", () => {
    const u = new URL(buildAuthorizeUrl(CONFIG, "abcdef123456"));
    expect(u.origin + u.pathname).toBe("https://api.prod.whoop.com/oauth/oauth2/auth");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("redirect_uri")).toBe(CONFIG.redirectUri);
    expect(u.searchParams.get("state")).toBe("abcdef123456");
    const scopes = u.searchParams.get("scope")!.split(" ");
    expect(scopes).toContain("offline");
    expect(scopes).toEqual([...SCOPES]);
  });

  it("exchanges a code for tokens", async () => {
    let body = "";
    const m = mockFetch({
      "/oauth/oauth2/token": async (_u, init) => {
        body = String(init?.body);
        return json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: "offline read:recovery" });
      },
    });
    const t = await exchangeCode(CONFIG, "the-code", m.fetch, 1_000);
    expect(t).toEqual({ accessToken: "a", refreshToken: "r", expiresAt: 1_000 + 3_600_000, scope: "offline read:recovery" });
    const p = new URLSearchParams(body);
    expect(p.get("grant_type")).toBe("authorization_code");
    expect(p.get("code")).toBe("the-code");
    expect(p.get("client_secret")).toBe("csecret");
    expect(TOKEN_URL).toContain("/oauth/oauth2/token");
  });

  it("keeps the old refresh token if WHOOP does not send a new one", async () => {
    const m = mockFetch({ "/oauth/oauth2/token": () => json({ access_token: "a2", expires_in: 3600 }) });
    const t = await refreshTokens(CONFIG, { accessToken: "a", refreshToken: "keep", expiresAt: 0, scope: "offline" }, m.fetch, 0);
    expect(t.refreshToken).toBe("keep");
    expect(t.scope).toBe("offline");
  });

  it("turns a rejected refresh into an 'run strapline auth' error", async () => {
    const m = mockFetch({ "/oauth/oauth2/token": () => json({ error: "invalid_grant" }, 400) });
    await expect(refreshTokens(CONFIG, { accessToken: "a", refreshToken: "r", expiresAt: 0 }, m.fetch)).rejects.toThrow(AuthRequiredError);
    await expect(refreshTokens(CONFIG, { accessToken: "a", refreshToken: "r", expiresAt: 0 }, m.fetch)).rejects.toThrow(/strapline auth/);
  });

  it("catches the redirect on a localhost listener and checks state", async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const redirect = "http://localhost:" + port + "/callback";
    const l = await listenForCallback(redirect, "state-123456");
    try {
      const bad = await fetch("http://127.0.0.1:" + port + "/callback?code=x&state=wrong");
      expect(bad.status).toBe(400);
      const ok = await fetch("http://127.0.0.1:" + port + "/callback?code=abc&state=state-123456");
      expect(ok.status).toBe(200);
      expect(await l.result).toBe("abc");
    } finally {
      l.close();
    }
  });

  it("escapes the error text WHOOP (or anyone) puts in the redirect URL", async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const l = await listenForCallback("http://localhost:" + port + "/callback", "state-123456");
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/callback?error=x&error_description=" + encodeURIComponent("<script>alert(1)</script>"));
      const html = await res.text();
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
      await expect(l.result).rejects.toThrow(/sign-in failed/);
    } finally {
      l.close();
    }
  });

  it("rejects non-localhost redirect URIs", () => {
    expect(() => listenForCallback("https://example.com/cb", "s")).toThrow(/localhost/);
  });
});
