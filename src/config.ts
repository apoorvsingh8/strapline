import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { configPath, homeDir } from "./paths.js";
import { NotConfiguredError } from "./errors.js";

export const DEFAULT_REDIRECT_URI = "http://localhost:8787/callback";

export interface StraplineConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Optional IANA time zone, e.g. "America/Los_Angeles". Defaults to the system zone. */
  timezone?: string;
}

interface StoredConfig {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  timezone?: string;
}

export async function readStoredConfig(env: NodeJS.ProcessEnv = process.env): Promise<StoredConfig> {
  try {
    return JSON.parse(await readFile(configPath(env), "utf8")) as StoredConfig;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Could not read " + configPath(env) + ": " + (err as Error).message);
  }
}

export async function writeStoredConfig(cfg: StoredConfig, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await mkdir(homeDir(env), { recursive: true, mode: 0o700 });
  await writeFile(configPath(env), JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  await chmod(configPath(env), 0o600);
}

/** Environment variables win over the config file. */
export async function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { redirectUri?: string } = {},
): Promise<StraplineConfig> {
  const stored = await readStoredConfig(env);
  const clientId = env.STRAPLINE_CLIENT_ID || stored.clientId;
  const clientSecret = env.STRAPLINE_CLIENT_SECRET || stored.clientSecret;
  if (!clientId || !clientSecret) throw new NotConfiguredError();
  return {
    clientId,
    clientSecret,
    redirectUri: overrides.redirectUri || env.STRAPLINE_REDIRECT_URI || stored.redirectUri || DEFAULT_REDIRECT_URI,
    timezone: env.STRAPLINE_TIMEZONE || stored.timezone || undefined,
  };
}

/** The effective time zone: explicit setting, otherwise the system zone. */
export function resolveTimezone(cfg?: { timezone?: string }, env: NodeJS.ProcessEnv = process.env): string {
  const tz = cfg?.timezone || env.STRAPLINE_TIMEZONE;
  if (tz) return tz;
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
