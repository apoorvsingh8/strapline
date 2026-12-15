import { homedir } from "node:os";
import { join } from "node:path";

/** Directory holding config.json and tokens.json. Override with STRAPLINE_HOME (used by tests). */
export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.STRAPLINE_HOME && env.STRAPLINE_HOME.length > 0 ? env.STRAPLINE_HOME : join(homedir(), ".strapline");
}
export const configPath = (env: NodeJS.ProcessEnv = process.env) => join(homeDir(env), "config.json");
export const tokensPath = (env: NodeJS.ProcessEnv = process.env) => join(homeDir(env), "tokens.json");
