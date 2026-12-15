#!/usr/bin/env node
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { addToClaudeConfig, claudeConfigPath, removeFromClaudeConfig } from "./claude-config.js";
import { WhoopClient } from "./client.js";
import { DEFAULT_REDIRECT_URI, loadConfig, readStoredConfig, resolveTimezone, writeStoredConfig } from "./config.js";
import { formatChecks, runDoctor } from "./doctor.js";
import { errorMessage, StraplineError } from "./errors.js";
import { buildAuthorizeUrl, exchangeCode, listenForCallback, newState, SCOPES } from "./oauth.js";
import type { RawProfile } from "./normalize.js";
import { configPath, tokensPath } from "./paths.js";
import { ask } from "./prompt.js";
import { serveStdio } from "./server.js";
import { normalizeBaseUrl, redirectUriFor, startHttpServer } from "./http.js";
import { loadServerSecrets } from "./security.js";
import { clearTokens, saveTokens } from "./tokens.js";
import { VERSION } from "./version.js";

const HELP = "Strapline " + VERSION + " - read your own WHOOP data from Claude (not affiliated with WHOOP)\n\n" +
  "Usage: strapline <command>\n\n" +
  "  setup           Save your WHOOP developer app credentials (prompts; flags: --client-id --client-secret --redirect-uri --timezone)\n" +
  "  auth            Sign in to WHOOP in your browser and save tokens (flag: --no-open)\n" +
  "  doctor          Check config, tokens, API reachability and the Claude Desktop entry\n" +
  "  serve           Run the MCP server on stdio (this is what Claude Desktop launches)\n" +
  "  serve --http    Run a hosted MCP server over Streamable HTTP (flags: --port --host --public-base-url)\n" +
  "  remote-info     Show the connector URL, admin secret and redirect URI for a hosted server's data dir\n" +
  "  claude-config   add | remove | show  - manage the Claude Desktop entry safely\n" +
  "  logout          Delete the saved tokens from this computer\n" +
  "  revoke          Tell WHOOP to revoke Strapline's access, then delete local tokens\n" +
  "  version         Print the version\n";

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
}

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    /* the URL is printed anyway */
  }
}

async function setup(args: string[]): Promise<void> {
  const stored = await readStoredConfig();
  console.log("Strapline setup. You need a WHOOP developer app: https://developer-dashboard.whoop.com (see README).\n");
  const clientId = flag(args, "client-id") ?? (await ask("WHOOP Client ID", { defaultValue: stored.clientId }));
  const clientSecret = flag(args, "client-secret") ?? (await ask("WHOOP Client Secret", { hidden: true, defaultValue: stored.clientSecret }));
  const redirectUri = flag(args, "redirect-uri") ?? (await ask("Redirect URI (must match your WHOOP app)", { defaultValue: stored.redirectUri ?? DEFAULT_REDIRECT_URI }));
  const timezone = flag(args, "timezone") ?? (await ask("Time zone (blank = this computer's)", { defaultValue: stored.timezone }));
  if (!clientId || !clientSecret) throw new StraplineError("bad_input", "Client ID and Client Secret are both required.");
  try {
    const u = new URL(redirectUri);
    if (u.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error("not a localhost URL");
  } catch {
    throw new StraplineError("bad_input", "The redirect URI should look like " + DEFAULT_REDIRECT_URI);
  }
  if (timezone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw new StraplineError("bad_input", "\"" + timezone + "\" is not a valid IANA time zone, e.g. America/Los_Angeles.");
    }
  }
  await writeStoredConfig({ clientId, clientSecret, redirectUri, timezone: timezone || undefined });
  console.log("\nSaved to " + configPath() + " (owner-only). Next: strapline auth");
}

async function auth(args: string[]): Promise<void> {
  const config = await loadConfig();
  const state = newState();
  const listener = await listenForCallback(config.redirectUri, state);
  const url = buildAuthorizeUrl(config, state);
  console.log("Opening WHOOP in your browser. If nothing opens, paste this URL into a browser:\n\n" + url + "\n");
  console.log("Waiting for the redirect to " + config.redirectUri + " (5 minute limit)...");
  if (!args.includes("--no-open")) openBrowser(url);
  try {
    const code = await listener.result;
    const tokens = await exchangeCode(config, code);
    await saveTokens(tokens);
    const missing = SCOPES.filter((s) => !(tokens.scope ?? "").split(/\s+/).includes(s));
    if (!tokens.refreshToken) console.log("Warning: WHOOP did not return a refresh token. Make sure the offline scope is allowed, or you will have to sign in again within an hour.");
    if (missing.length) console.log("Warning: these scopes were not granted: " + missing.join(", "));
    const profile = await new WhoopClient({ config }).get<RawProfile>("/v2/user/profile/basic", { scope: "read:profile" }).catch(() => null);
    console.log("\nConnected" + (profile ? " as " + profile.first_name + " " + profile.last_name : "") + ". Tokens saved to " + tokensPath() + ".");
  } finally {
    listener.close();
  }
}

async function doctor(): Promise<number> {
  const checks = await runDoctor();
  console.log(formatChecks(checks));
  const bad = checks.filter((c) => c.status === "fail").length;
  console.log("\n" + (bad ? bad + " problem(s) found." : "All good."));
  return bad ? 1 : 0;
}

async function claudeConfig(args: string[]): Promise<void> {
  const sub = args[0] ?? "show";
  const path = claudeConfigPath();
  if (sub === "add") {
    const here = dirname(fileURLToPath(import.meta.url));
    const entry = { command: process.execPath, args: [join(here, "cli.js"), "serve"] };
    const r = await addToClaudeConfig(entry, path);
    console.log(r.changed ? "Added \"strapline\" to " + path : "\"strapline\" already up to date in " + path);
    if (r.backup) console.log("Backup of the previous file: " + r.backup);
    if (r.otherServers.length) console.log("Left untouched: " + r.otherServers.join(", "));
    console.log("Restart Claude Desktop (quit with Cmd+Q, then reopen) to load it.");
  } else if (sub === "remove") {
    const r = await removeFromClaudeConfig(path);
    console.log(r.changed ? "Removed \"strapline\" from " + path + " (backup: " + r.backup + ")" : "No \"strapline\" entry found.");
  } else if (sub === "show") {
    console.log(path);
    console.log(JSON.stringify((await import("./claude-config.js").then((m) => m.readServerEntry(path))) ?? "not configured", null, 2));
  } else throw new StraplineError("bad_input", "Usage: strapline claude-config add|remove|show");
}

function intFlag(v: string | undefined, name: string): number | undefined {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new StraplineError("bad_input", name + " must be a port number between 0 and 65535, got \"" + v + "\".");
  return n;
}

function remoteSettings(args: string[]) {
  const port = intFlag(flag(args, "port") ?? process.env.STRAPLINE_PORT ?? process.env.PORT, "port") ?? 8080;
  const host = flag(args, "host") ?? process.env.STRAPLINE_HOST ?? "127.0.0.1";
  const publicBaseUrl = normalizeBaseUrl(flag(args, "public-base-url") ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:" + port);
  const trustProxy = ["1", "true", "yes"].includes((process.env.STRAPLINE_TRUST_PROXY ?? "").toLowerCase());
  return { port, host, publicBaseUrl, trustProxy };
}

async function serveHttp(args: string[]): Promise<void> {
  const { port, host, publicBaseUrl, trustProxy } = remoteSettings(args);
  const secrets = await loadServerSecrets();
  const running = await startHttpServer({ host, port, publicBaseUrl, secrets, trustProxy });
  const redirect = redirectUriFor(publicBaseUrl);
  console.log("Strapline " + VERSION + " listening on http://" + host + ":" + running.port + " (public URL " + publicBaseUrl + ")");
  console.log("WHOOP redirect URI to register on your WHOOP app: " + redirect);
  console.log("Sign in to WHOOP at: " + publicBaseUrl + "/auth/start");
  if (secrets.generated.mcpToken || secrets.generated.adminSecret) {
    console.log("\nFirst run: these secrets were just generated and are shown only this once.");
    if (secrets.generated.mcpToken) console.log("  Connector URL:  " + publicBaseUrl + "/mcp/" + secrets.mcpToken);
    if (secrets.generated.adminSecret) console.log("  Admin secret:   " + secrets.adminSecret);
    console.log("They are saved (mode 600) in " + configDirHint() + "/server-secrets.json. Show them again with: strapline remote-info");
  } else {
    console.log("Connector secrets: " + secrets.source.mcpToken + " (token), " + secrets.source.adminSecret + " (admin). Not printed. Use: strapline remote-info");
  }
  if (!process.env.STRAPLINE_TIMEZONE && resolveTimezone() === "UTC") {
    console.log("\nWarning: STRAPLINE_TIMEZONE is not set and this server runs in UTC, so \"today\" and day boundaries will be UTC. Set STRAPLINE_TIMEZONE, e.g. America/Los_Angeles.");
  }
  if (!process.env.STRAPLINE_CLIENT_ID && !(await readStoredConfig()).clientId) {
    console.log("\nWarning: no WHOOP credentials. Set STRAPLINE_CLIENT_ID and STRAPLINE_CLIENT_SECRET.");
  }
  const stop = () => {
    void running.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

function configDirHint(): string {
  return process.env.STRAPLINE_DATA_DIR || process.env.STRAPLINE_HOME || "~/.strapline";
}

async function remoteInfo(args: string[]): Promise<void> {
  const { publicBaseUrl } = remoteSettings(args);
  const secrets = await loadServerSecrets();
  console.log("Connector URL (no custom headers):  " + publicBaseUrl + "/mcp/" + secrets.mcpToken);
  console.log("Connector URL (with header):        " + publicBaseUrl + "/mcp   plus   Authorization: Bearer " + secrets.mcpToken);
  console.log("WHOOP sign-in page:                 " + publicBaseUrl + "/auth/start");
  console.log("Admin secret:                       " + secrets.adminSecret);
  console.log("WHOOP redirect URI:                 " + redirectUriFor(publicBaseUrl));
  if (secrets.generated.mcpToken || secrets.generated.adminSecret) console.log("\n(These were generated just now because the server has not run in this data directory yet.)");
}

async function main(): Promise<number> {
  const [cmd = "help", ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "serve":
      if (rest.includes("--http")) await serveHttp(rest);
      else await serveStdio();
      return -1; // keep running
    case "remote-info":
      await remoteInfo(rest);
      return 0;
    case "setup":
      await setup(rest);
      return 0;
    case "auth":
      await auth(rest);
      return 0;
    case "doctor":
      return doctor();
    case "claude-config":
      await claudeConfig(rest);
      return 0;
    case "logout":
      console.log((await clearTokens()) ? "Deleted " + tokensPath() : "No tokens were saved.");
      return 0;
    case "revoke": {
      const config = await loadConfig();
      await new WhoopClient({ config }).revokeAccess();
      await clearTokens();
      console.log("WHOOP access revoked and local tokens deleted. Run strapline auth to connect again.");
      return 0;
    }
    case "version":
    case "--version":
    case "-v":
      console.log(VERSION);
      return 0;
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return 0;
    default:
      console.error("Unknown command: " + cmd + "\n\n" + HELP);
      return 2;
  }
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (err) => {
    console.error(errorMessage(err));
    process.exit(1);
  },
);
