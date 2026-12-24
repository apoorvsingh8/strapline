import { describe, expect, it } from "vitest";
import { WhoopClient } from "../src/client.js";
import { loadTokens } from "../src/tokens.js";
import { AuthRequiredError, MissingScopeError, RateLimitError } from "../src/errors.js";
import { CONFIG, json, makeClient, mockFetch, tempEnv } from "./helpers.js";

describe("WhoopClient", () => {
  it("sends the bearer token", async () => {
    const { client, calls } = await makeClient({ "/developer/v2/user/profile/basic": () => json({ user_id: 1 }) });
    await client.get("/v2/user/profile/basic");
    expect((calls[0].init?.headers as Record<string, string>).authorization).toBe("Bearer access-1");
  });

  it("follows next_token pagination and respects the 25 page size", async () => {
    const pages = [
      { records: Array.from({ length: 25 }, (_, i) => ({ id: i })), next_token: "t1" },
      { records: Array.from({ length: 10 }, (_, i) => ({ id: 25 + i })), next_token: null },
    ];
    let n = 0;
    const { client, calls } = await makeClient({ "/developer/v2/recovery": () => json(pages[n++]) });
    const res = await client.collect<{ id: number }>("/v2/recovery", { scope: "read:recovery", maxRecords: 100 });
    expect(res.records).toHaveLength(35);
    expect(res.truncated).toBe(false);
    expect(calls[0].url.searchParams.get("limit")).toBe("25");
    expect(calls[0].url.searchParams.get("nextToken")).toBeNull();
    expect(calls[1].url.searchParams.get("nextToken")).toBe("t1");
  });

  it("stops at max_records and reports truncation", async () => {
    const { client } = await makeClient({
      "/developer/v2/recovery": () => json({ records: Array.from({ length: 25 }, (_, i) => ({ id: i })), next_token: "more" }),
    });
    const res = await client.collect("/v2/recovery", { scope: "read:recovery", maxRecords: 10 });
    expect(res.records).toHaveLength(10);
    expect(res.truncated).toBe(true);
  });

  it("refreshes an expired token before calling and saves the new one", async () => {
    const { client, env, calls } = await makeClient(
      {
        "/oauth/oauth2/token": () => json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600, scope: "offline read:profile" }),
        "/developer/v2/user/profile/basic": () => json({ user_id: 1 }),
      },
      { tokens: { expiresAt: Date.now() - 1000 } },
    );
    await client.get("/v2/user/profile/basic", { scope: "read:profile" });
    expect(calls[0].url.pathname).toBe("/oauth/oauth2/token");
    expect((calls[1].init?.headers as Record<string, string>).authorization).toBe("Bearer access-2");
    expect((await loadTokens(env))?.refreshToken).toBe("refresh-2");
  });

  it("shares one refresh between concurrent calls", async () => {
    const { client, calls } = await makeClient(
      {
        "/oauth/oauth2/token": () => json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
        "/developer/v2/user/profile/basic": () => json({ user_id: 1 }),
      },
      { tokens: { expiresAt: 0 } },
    );
    await Promise.all([client.get("/v2/user/profile/basic"), client.get("/v2/user/profile/basic"), client.get("/v2/user/profile/basic")]);
    expect(calls.filter((c) => c.url.pathname.includes("oauth2/token"))).toHaveLength(1);
  });

  it("shares one refresh between separate clients, as separate tool calls use", async () => {
    const env = await tempEnv({ expiresAt: 0 });
    let valid = "refresh-1";
    const m = mockFetch({
      "/oauth/oauth2/token": (_u, init) => {
        if (new URLSearchParams(String(init?.body)).get("refresh_token") !== valid) return json({ error: "invalid_grant" }, 400);
        valid = "refresh-2";
        return json({ access_token: "access-2", refresh_token: valid, expires_in: 3600 });
      },
      "/developer/v2/user/profile/basic": () => json({ user_id: 1 }),
    });
    const call = () => new WhoopClient({ config: CONFIG, fetch: m.fetch, env }).get("/v2/user/profile/basic");
    await expect(Promise.all([call(), call(), call()])).resolves.toHaveLength(3);
    expect(m.calls.filter((c) => c.url.pathname.includes("oauth2/token"))).toHaveLength(1);
  });

  it("does not refresh again when a late 401 is for an already replaced token", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let n = 0;
    const { client, calls } = await makeClient({
      "/oauth/oauth2/token": () => json({ access_token: "access-2", refresh_token: "r2", expires_in: 3600 }),
      "/developer/v2/user/profile/basic": async (_u, init) => {
        if ((init?.headers as Record<string, string>).authorization === "Bearer access-2") return json({ ok: true });
        if (++n === 2) await held; // the second 401 arrives after the first refresh is done
        return json({}, 401);
      },
    });
    const both = [client.get("/v2/user/profile/basic"), client.get("/v2/user/profile/basic")];
    await Promise.race(both); // whichever got its 401 first
    release();
    await Promise.all(both);
    expect(calls.filter((c) => c.url.pathname.includes("oauth2/token"))).toHaveLength(1);
  });

  it("retries once after a 401 by refreshing", async () => {
    let first = true;
    const { client } = await makeClient({
      "/oauth/oauth2/token": () => json({ access_token: "access-2", refresh_token: "r2", expires_in: 3600 }),
      "/developer/v2/user/profile/basic": (_u, init) => {
        const auth = (init?.headers as Record<string, string>).authorization;
        if (first) {
          first = false;
          return json({}, 401);
        }
        return json({ ok: auth });
      },
    });
    expect(await client.get("/v2/user/profile/basic")).toEqual({ ok: "Bearer access-2" });
  });

  it("tells the user to run strapline auth when there are no tokens", async () => {
    const { client } = await makeClient({}, { tokens: null });
    await expect(client.get("/v2/user/profile/basic")).rejects.toThrow(AuthRequiredError);
    await expect(client.get("/v2/user/profile/basic")).rejects.toThrow(/strapline auth/);
  });

  it("tells the user to run strapline auth when refresh fails", async () => {
    const { client } = await makeClient(
      { "/oauth/oauth2/token": () => json({ error: "invalid_grant" }, 400) },
      { tokens: { expiresAt: 0 } },
    );
    await expect(client.get("/v2/user/profile/basic")).rejects.toThrow(/strapline auth/);
  });

  it("explains missing scopes, from the saved scope list and from a 403", async () => {
    const a = await makeClient({}, { tokens: { scope: "offline read:profile" } });
    await expect(a.client.get("/v2/recovery", { scope: "read:recovery" })).rejects.toThrow(MissingScopeError);
    expect(a.calls).toHaveLength(0); // never even called WHOOP

    const b = await makeClient({ "/developer/v2/recovery": () => json({}, 403) });
    await expect(b.client.get("/v2/recovery", { scope: "read:recovery" })).rejects.toThrow(/read:recovery/);
  });

  it("waits and retries a short rate limit, but reports a long one", async () => {
    let n = 0;
    const short = await makeClient({
      "/developer/v2/user/profile/basic": () => (n++ === 0 ? json({}, 429, { "x-ratelimit-reset": "2" }) : json({ ok: true })),
    });
    expect(await short.client.get("/v2/user/profile/basic")).toEqual({ ok: true });
    expect(short.sleeps[0]).toBeGreaterThanOrEqual(2000);

    const long = await makeClient({ "/developer/v2/user/profile/basic": () => json({}, 429, { "retry-after": "40" }) });
    const err = await long.client.get("/v2/user/profile/basic").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.message).toMatch(/40 seconds/);
  });

  it("returns null for allowed 404s and friendly text for 5xx", async () => {
    const a = await makeClient({ "/developer/v2/cycle/1/recovery": () => json({}, 404) });
    expect(await a.client.get("/v2/cycle/1/recovery", { allowNotFound: true })).toBeNull();
    const b = await makeClient({ "/developer/v2/recovery": () => json({}, 503) });
    await expect(b.client.get("/v2/recovery")).rejects.toThrow(/HTTP 503/);
  });
});
