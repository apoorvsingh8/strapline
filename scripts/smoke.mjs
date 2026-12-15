// Starts the built server over stdio exactly as Claude Desktop would, and checks that it lists its tools.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "strapline-smoke-"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(root, "dist", "cli.js"), "serve"],
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("STRAPLINE_"))), STRAPLINE_HOME: home },
});
const client = new Client({ name: "strapline-smoke", version: "1.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("Server: " + JSON.stringify(client.getServerVersion()));
console.log("Tools (" + tools.length + "):");
for (const t of tools) console.log("  - " + t.name);

const expected = ["daily_summary", "get_body_measurements", "get_latest_recovery", "get_latest_sleep", "get_profile", "get_recovery_range", "get_sleep_range", "get_strain_range", "get_workouts_range"];
const missing = expected.filter((n) => !tools.some((t) => t.name === n));
if (missing.length) throw new Error("Missing tools: " + missing.join(", "));

// With no credentials configured a call should fail politely, not crash the server.
const res = await client.callTool({ name: "get_profile", arguments: {} });
console.log("Unconfigured call -> isError=" + res.isError + ": " + res.content[0].text);
if (!res.isError) throw new Error("expected an error result when unconfigured");

await client.close();
console.log("smoke test passed");
