import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Directory holding config.json, tokens.json and (in hosted mode) server-secrets.json.
 * STRAPLINE_DATA_DIR (for Docker volumes) or STRAPLINE_HOME (used by tests) override ~/.strapline.
 */
export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.STRAPLINE_DATA_DIR) return env.STRAPLINE_DATA_DIR;
  if (env.STRAPLINE_HOME) return env.STRAPLINE_HOME;
  return join(homedir(), ".strapline");
}
export const configPath = (env: NodeJS.ProcessEnv = process.env) => join(homeDir(env), "config.json");
export const tokensPath = (env: NodeJS.ProcessEnv = process.env) => join(homeDir(env), "tokens.json");
export const serverSecretsPath = (env: NodeJS.ProcessEnv = process.env) => join(homeDir(env), "server-secrets.json");
