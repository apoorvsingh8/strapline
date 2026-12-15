import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homeDir, tokensPath } from "./paths.js";

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds when the access token stops working. */
  expiresAt: number;
  /** Space separated scopes WHOOP granted. */
  scope?: string;
}

export async function loadTokens(env: NodeJS.ProcessEnv = process.env): Promise<TokenSet | null> {
  try {
    const parsed = JSON.parse(await readFile(tokensPath(env), "utf8")) as TokenSet;
    if (!parsed.accessToken) return null;
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    return null;
  }
}

/** Writes atomically with owner-only permissions (0600). */
export async function saveTokens(tokens: TokenSet, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await mkdir(homeDir(env), { recursive: true, mode: 0o700 });
  const target = tokensPath(env);
  const tmp = target + "." + process.pid + ".tmp";
  await writeFile(tmp, JSON.stringify(tokens, null, 2) + "\n", { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, target);
}

export async function clearTokens(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const { rm } = await import("node:fs/promises");
  try {
    await rm(tokensPath(env));
    return true;
  } catch {
    return false;
  }
}

export function isExpired(tokens: TokenSet, skewMs = 60_000, now = Date.now()): boolean {
  return tokens.expiresAt - skewMs <= now;
}

export function hasScope(tokens: TokenSet, scope: string): boolean {
  if (!tokens.scope) return true; // unknown: let WHOOP decide
  return tokens.scope.split(/\s+/).includes(scope);
}
