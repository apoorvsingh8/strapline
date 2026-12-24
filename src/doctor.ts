import { stat } from "node:fs/promises";
import { claudeConfigPath, readServerEntry } from "./claude-config.js";
import { WhoopClient, API_BASE } from "./client.js";
import { readStoredConfig, resolveTimezone, DEFAULT_REDIRECT_URI } from "./config.js";
import { configPath, tokensPath } from "./paths.js";
import { SCOPES, type FetchLike } from "./oauth.js";
import { loadTokens } from "./tokens.js";
import { errorMessage } from "./errors.js";
import type { RawProfile } from "./normalize.js";

export interface Check {
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

export async function runDoctor(env: NodeJS.ProcessEnv = process.env, fetchImpl: FetchLike = fetch): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], detail: string) => checks.push({ name, status, detail });

  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  const nodeOk = major > 22 || (major === 22 && minor >= 12);
  add("Node.js", nodeOk ? "ok" : "fail", "v" + process.versions.node + (nodeOk ? "" : " (need 22.12 or newer)"));

  // Config
  const stored = await readStoredConfig(env).catch(() => ({}) as Awaited<ReturnType<typeof readStoredConfig>>);
  const clientId = env.STRAPLINE_CLIENT_ID || stored.clientId;
  const clientSecret = env.STRAPLINE_CLIENT_SECRET || stored.clientSecret;
  if (clientId && clientSecret) add("Client credentials", "ok", "client id " + clientId.slice(0, 6) + "… and a secret are set");
  else add("Client credentials", "fail", "missing. Run: strapline setup");
  add("Redirect URI", "ok", env.STRAPLINE_REDIRECT_URI || stored.redirectUri || DEFAULT_REDIRECT_URI + " (default). It must match your WHOOP app exactly.");
  add("Time zone", "ok", resolveTimezone(stored, env));
  try {
    const mode = (await stat(configPath(env))).mode & 0o777;
    if (mode & 0o077) add("config.json permissions", "warn", "mode " + mode.toString(8) + ", expected 600. Run: chmod 600 " + configPath(env));
  } catch {
    /* config may come from env vars only */
  }

  // Tokens
  const tokens = await loadTokens(env);
  if (!tokens) {
    add("Sign-in tokens", "fail", "none saved. Run: strapline auth");
  } else {
    const mode = (await stat(tokensPath(env))).mode & 0o777;
    add("Token file permissions", mode & 0o077 ? "warn" : "ok", "mode " + mode.toString(8) + (mode & 0o077 ? ", expected 600. Run: chmod 600 " + tokensPath(env) : ""));
    add("Refresh token", tokens.refreshToken ? "ok" : "fail", tokens.refreshToken ? "present (sign-in renews itself)" : "missing. The offline scope was not granted. Run: strapline auth");
    const missing = tokens.scope ? SCOPES.filter((s) => !tokens.scope!.split(/\s+/).includes(s)) : [];
    add("Scopes", missing.length ? "fail" : "ok", missing.length ? "missing " + missing.join(", ") + ". Tick them on your WHOOP app, then run: strapline auth" : "all granted");
    const mins = Math.round((tokens.expiresAt - Date.now()) / 60_000);
    add("Access token", "ok", mins > 0 ? "valid for about " + mins + " more minutes" : "expired; it will refresh automatically on next use");
  }

  // Reachability (an unauthenticated call is expected to come back 401; that proves the API is reachable)
  try {
    const res = await fetchImpl(API_BASE + "/v2/user/profile/basic", { headers: { accept: "application/json" } });
    add("WHOOP API reachable", res.status === 401 || res.ok ? "ok" : "warn", "HTTP " + res.status + " from api.prod.whoop.com");
  } catch (err) {
    add("WHOOP API reachable", "fail", "cannot connect: " + (err as Error).message);
  }

  // Authenticated call
  if (clientId && clientSecret && tokens) {
    try {
      const client = new WhoopClient({
        config: { clientId, clientSecret, redirectUri: stored.redirectUri || DEFAULT_REDIRECT_URI },
        fetch: fetchImpl,
        env,
      });
      const p = await client.get<RawProfile>("/v2/user/profile/basic", { scope: "read:profile" });
      add("Authenticated request", "ok", "signed in as " + p?.first_name + " " + p?.last_name);
    } catch (err) {
      add("Authenticated request", "fail", errorMessage(err));
    }
  }

  // Claude Desktop
  const entry = await readServerEntry(claudeConfigPath(env));
  if (entry) add("Claude Desktop entry", "ok", entry.command + " " + entry.args.join(" "));
  else add("Claude Desktop entry", "warn", "not found in " + claudeConfigPath(env) + ". Run: strapline claude-config add");
  return checks;
}

export function formatChecks(checks: Check[]): string {
  const icon = { ok: "✓", warn: "!", fail: "✗" } as const;
  return checks.map((c) => icon[c.status] + " " + c.name.padEnd(24) + c.detail).join("\n");
}
