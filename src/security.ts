import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homeDir, serverSecretsPath } from "./paths.js";
import { StraplineError } from "./errors.js";

/** Constant-time string comparison (hashes first so lengths never leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export const MIN_SECRET_LENGTH = 24;

export function randomSecret(bytes = 32): string {
  return randomBytes(bytes).toString("base64url"); // 43 chars for 32 bytes
}

export interface ServerSecrets {
  /** Token for the connector URL path /mcp/<token> and for Authorization: Bearer. */
  mcpToken: string;
  /** Password for the /auth/start sign-in page. */
  adminSecret: string;
  /** Which values were created on this run (and should be shown to the owner once). */
  generated: { mcpToken: boolean; adminSecret: boolean };
  source: { mcpToken: "env" | "file" | "generated"; adminSecret: "env" | "file" | "generated" };
}

interface StoredSecrets {
  mcpToken?: string;
  adminSecret?: string;
}

async function readStored(env: NodeJS.ProcessEnv): Promise<StoredSecrets> {
  try {
    return JSON.parse(await readFile(serverSecretsPath(env), "utf8")) as StoredSecrets;
  } catch {
    return {};
  }
}

function check(name: string, value: string): string {
  if (value.length < MIN_SECRET_LENGTH) {
    throw new StraplineError("bad_secret", name + " must be at least " + MIN_SECRET_LENGTH + " characters. Generate one with: openssl rand -base64 32 | tr '+/' '-_' | tr -d '='");
  }
  if (!/^[A-Za-z0-9._~-]+$/.test(value)) {
    throw new StraplineError("bad_secret", name + " may only contain letters, digits and . _ ~ - (it is used inside a URL path).");
  }
  return value;
}

/**
 * Values from the environment win. Otherwise they are read from server-secrets.json in the data dir,
 * and generated (and saved, mode 0600) on first run.
 */
export async function loadServerSecrets(env: NodeJS.ProcessEnv = process.env): Promise<ServerSecrets> {
  const stored = await readStored(env);
  const next: StoredSecrets = { ...stored };
  let dirty = false;

  const pick = (name: string, envValue: string | undefined, fileValue: string | undefined, key: keyof StoredSecrets) => {
    if (envValue) return { value: check(name, envValue), source: "env" as const, generated: false };
    if (fileValue) return { value: check(name + " (from server-secrets.json)", fileValue), source: "file" as const, generated: false };
    const v = randomSecret();
    next[key] = v;
    dirty = true;
    return { value: v, source: "generated" as const, generated: true };
  };

  const mcp = pick("STRAPLINE_MCP_TOKEN", env.STRAPLINE_MCP_TOKEN, stored.mcpToken, "mcpToken");
  const admin = pick("STRAPLINE_ADMIN_SECRET", env.STRAPLINE_ADMIN_SECRET, stored.adminSecret, "adminSecret");
  if (safeEqual(mcp.value, admin.value)) {
    throw new StraplineError("bad_secret", "STRAPLINE_MCP_TOKEN and STRAPLINE_ADMIN_SECRET must be different values.");
  }

  if (dirty) {
    await mkdir(homeDir(env), { recursive: true, mode: 0o700 });
    const target = serverSecretsPath(env);
    const tmp = target + "." + process.pid + ".tmp";
    await writeFile(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, target);
  }
  return {
    mcpToken: mcp.value,
    adminSecret: admin.value,
    generated: { mcpToken: mcp.generated, adminSecret: admin.generated },
    source: { mcpToken: mcp.source, adminSecret: admin.source },
  };
}

/** Counts failed attempts per key; once the limit is hit every request from that key is refused until the window ends. */
export class FailureLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly maxFailures = 8,
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** Seconds until the key may try again, or 0 when it is not blocked. */
  blockedFor(key: string): number {
    const list = this.recent(key);
    if (list.length < this.maxFailures) return 0;
    return Math.max(1, Math.ceil((list[0] + this.windowMs - this.now()) / 1000));
  }

  fail(key: string): void {
    const list = this.recent(key);
    list.push(this.now());
    this.hits.set(key, list);
    if (this.hits.size > 5000) {
      for (const k of this.hits.keys()) this.recent(k);
    }
  }
}
