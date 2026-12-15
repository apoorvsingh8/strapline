import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { WhoopClient } from "./client.js";
import { loadConfig, resolveTimezone } from "./config.js";
import { errorMessage } from "./errors.js";
import { tools, type ToolContext } from "./tools.js";
import { VERSION } from "./version.js";

export interface ServerDeps {
  /** Lazily builds the context so the server can start (and list tools) before setup is finished. */
  context?: () => Promise<ToolContext>;
}

async function defaultContext(): Promise<ToolContext> {
  const config = await loadConfig();
  return { client: new WhoopClient({ config }), timezone: resolveTimezone(config), now: Date.now };
}

export function createServer(deps: ServerDeps = {}): McpServer {
  const server = new McpServer(
    { name: "strapline", version: VERSION },
    {
      instructions:
        "Strapline gives read-only access to the user's own WHOOP data. Start with daily_summary for a single day, or the *_range tools for trends. " +
        "Dates are the user's local calendar days (YYYY-MM-DD). Report numbers faithfully, avoid medical claims, and see the strapline docs for interpretation guidance.",
    },
  );
  const getContext = deps.context ?? defaultContext;
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: { readOnlyHint: true, openWorldHint: true } },
      async (args: unknown) => {
        try {
          const result = await tool.handler(args ?? {}, await getContext());
          return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          return { isError: true, content: [{ type: "text" as const, text: errorMessage(err) }] };
        }
      },
    );
  }
  return server;
}

export async function serveStdio(): Promise<void> {
  const server = createServer();
  const transport: Transport = new StdioServerTransport();
  await server.connect(transport);
}
