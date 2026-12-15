import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addToClaudeConfig, removeFromClaudeConfig } from "../src/claude-config.js";

const entry = { command: "/usr/local/bin/node", args: ["/opt/strapline/dist/cli.js", "serve"] };

async function dir() {
  return mkdtemp(join(tmpdir(), "strapline-claude-"));
}

describe("Claude Desktop config merge", () => {
  it("creates the file when missing", async () => {
    const d = await dir();
    const p = join(d, "Claude", "claude_desktop_config.json");
    const r = await addToClaudeConfig(entry, p);
    expect(r.changed).toBe(true);
    expect(r.backup).toBeNull();
    expect(JSON.parse(await readFile(p, "utf8")).mcpServers.strapline).toEqual(entry);
  });

  it("keeps other servers and unrelated keys, and backs up first", async () => {
    const d = await dir();
    const p = join(d, "c.json");
    const original = { theme: "dark", mcpServers: { files: { command: "npx", args: ["x"] }, other: { command: "y" } } };
    await writeFile(p, JSON.stringify(original, null, 2));
    const r = await addToClaudeConfig(entry, p);
    const after = JSON.parse(await readFile(p, "utf8"));
    expect(after.theme).toBe("dark");
    expect(after.mcpServers.files).toEqual(original.mcpServers.files);
    expect(after.mcpServers.other).toEqual(original.mcpServers.other);
    expect(after.mcpServers.strapline).toEqual(entry);
    expect(r.backup).toBeTruthy();
    expect(JSON.parse(await readFile(r.backup!, "utf8"))).toEqual(original);
    expect(r.otherServers.sort()).toEqual(["files", "other"]);
  });

  it("is idempotent and does not make a backup when nothing changes", async () => {
    const d = await dir();
    const p = join(d, "c.json");
    await addToClaudeConfig(entry, p);
    const again = await addToClaudeConfig(entry, p);
    expect(again.changed).toBe(false);
    expect((await readdir(d)).filter((f) => f.includes(".bak-"))).toHaveLength(0);
  });

  it("refuses to overwrite a file that is not valid JSON", async () => {
    const d = await dir();
    const p = join(d, "c.json");
    await writeFile(p, "{ not json");
    await expect(addToClaudeConfig(entry, p)).rejects.toThrow(/Nothing was changed/);
    expect(await readFile(p, "utf8")).toBe("{ not json");
  });

  it("removes only its own entry", async () => {
    const d = await dir();
    const p = join(d, "c.json");
    await writeFile(p, JSON.stringify({ mcpServers: { keep: { command: "k" } } }));
    await addToClaudeConfig(entry, p);
    const r = await removeFromClaudeConfig(p);
    expect(r.changed).toBe(true);
    expect(JSON.parse(await readFile(p, "utf8")).mcpServers).toEqual({ keep: { command: "k" } });
  });
});
