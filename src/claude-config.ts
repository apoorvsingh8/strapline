import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { StraplineError } from "./errors.js";

export const SERVER_KEY = "strapline";

/** Claude Desktop's config location on macOS (override with CLAUDE_DESKTOP_CONFIG for tests or other OSes). */
export function claudeConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CLAUDE_DESKTOP_CONFIG) return env.CLAUDE_DESKTOP_CONFIG;
  return join(homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
}

export interface ServerEntry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface MergeResult {
  path: string;
  backup: string | null;
  changed: boolean;
  otherServers: string[];
}

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  if (raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("top level is not an object");
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new StraplineError(
      "bad_claude_config",
      "Refusing to touch " + path + " because it is not valid JSON (" + (err as Error).message + "). Fix or move it, then run this again. Nothing was changed.",
    );
  }
}

async function writeAtomic(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + ".strapline-tmp";
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
  await rename(tmp, path);
}

/** Adds or updates only the "strapline" server. Every other key and server is preserved. Backs up first. */
export async function addToClaudeConfig(entry: ServerEntry, path = claudeConfigPath()): Promise<MergeResult> {
  const current = await readJson(path);
  const next: Record<string, unknown> = { ...(current ?? {}) };
  const servers = { ...((next.mcpServers as Record<string, unknown> | undefined) ?? {}) };
  const same = JSON.stringify(servers[SERVER_KEY]) === JSON.stringify(entry);
  servers[SERVER_KEY] = entry;
  next.mcpServers = servers;

  let backup: string | null = null;
  if (current !== null) {
    if (same) return { path, backup: null, changed: false, otherServers: Object.keys(servers).filter((k) => k !== SERVER_KEY) };
    backup = path + ".bak-" + stamp();
    await copyFile(path, backup);
  }
  await writeAtomic(path, next);
  return { path, backup, changed: true, otherServers: Object.keys(servers).filter((k) => k !== SERVER_KEY) };
}

export async function removeFromClaudeConfig(path = claudeConfigPath()): Promise<MergeResult> {
  const current = await readJson(path);
  if (!current || !current.mcpServers || !(SERVER_KEY in (current.mcpServers as object))) {
    return { path, backup: null, changed: false, otherServers: [] };
  }
  const servers = { ...(current.mcpServers as Record<string, unknown>) };
  delete servers[SERVER_KEY];
  const backup = path + ".bak-" + stamp();
  await copyFile(path, backup);
  await writeAtomic(path, { ...current, mcpServers: servers });
  return { path, backup, changed: true, otherServers: Object.keys(servers) };
}

export async function readServerEntry(path = claudeConfigPath()): Promise<ServerEntry | null> {
  try {
    const cfg = await readJson(path);
    const entry = (cfg?.mcpServers as Record<string, ServerEntry> | undefined)?.[SERVER_KEY];
    return entry ?? null;
  } catch {
    return null;
  }
}
