import { stat } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { clearTokens, hasScope, isExpired, loadTokens, saveTokens } from "../src/tokens.js";
import { tokensPath } from "../src/paths.js";
import { tempEnv } from "./helpers.js";

describe("token store", () => {
  it("writes tokens with 0600 permissions and reads them back", async () => {
    const env = await tempEnv(null);
    expect(await loadTokens(env)).toBeNull();
    await saveTokens({ accessToken: "a", refreshToken: "r", expiresAt: 123, scope: "offline" }, env);
    const mode = (await stat(tokensPath(env))).mode & 0o777;
    expect(mode).toBe(0o600);
    expect(await loadTokens(env)).toEqual({ accessToken: "a", refreshToken: "r", expiresAt: 123, scope: "offline" });
    expect(await clearTokens(env)).toBe(true);
    expect(await loadTokens(env)).toBeNull();
  });

  it("detects expiry with a safety margin and checks scopes", () => {
    expect(isExpired({ accessToken: "a", expiresAt: 100_000 }, 60_000, 50_000)).toBe(true);
    expect(isExpired({ accessToken: "a", expiresAt: 200_000 }, 60_000, 50_000)).toBe(false);
    expect(hasScope({ accessToken: "a", expiresAt: 0, scope: "offline read:sleep" }, "read:sleep")).toBe(true);
    expect(hasScope({ accessToken: "a", expiresAt: 0, scope: "offline read:sleep" }, "read:recovery")).toBe(false);
  });
});
