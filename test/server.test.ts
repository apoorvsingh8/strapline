import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { AuthRequiredError } from "../src/errors.js";
import { json, makeClient, recoveryRaw } from "./helpers.js";

async function connect(context: Parameters<typeof createServer>[0]) {
  const server = createServer(context);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("MCP server", () => {
  it("lists all nine tools with schemas", async () => {
    const client = await connect({ context: async () => { throw new Error("unused"); } });
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(9);
    const range = tools.find((t) => t.name === "get_sleep_range")!;
    expect(Object.keys(range.inputSchema.properties ?? {})).toEqual(["start_date", "end_date", "max_records"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("returns tool results as JSON text", async () => {
    const made = await makeClient({ "/developer/v2/recovery": () => json({ records: [recoveryRaw()], next_token: null }) });
    const client = await connect({ context: async () => ({ client: made.client, timezone: "America/Los_Angeles", now: Date.now }) });
    const res = await client.callTool({ name: "get_latest_recovery", arguments: {} });
    expect(res.isError).toBeFalsy();
    const text = (res.content as { text: string }[])[0].text;
    expect(JSON.parse(text).recovery_band).toBe("green");
  });

  it("turns errors into readable tool errors instead of crashing", async () => {
    const client = await connect({ context: async () => { throw new AuthRequiredError(); } });
    const res = await client.callTool({ name: "get_profile", arguments: {} });
    expect(res.isError).toBe(true);
    expect((res.content as { text: string }[])[0].text).toMatch(/strapline auth/);
  });
});
