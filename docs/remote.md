# Remote mode: run Strapline as a hosted connector

Use this when your AI app cannot run a program on your computer, for example **Claude Duet** (it runs on a cloud VM that has no browser for sign-in and loses its home folder), or any app whose "Add custom connector" dialog only takes a URL. Strapline then runs somewhere that stays on, and your AI connects to it over HTTPS.

If you use Claude Desktop or Claude Code on a Mac you do not need this; the normal [stdio setup](setup.md) is simpler and keeps everything on your computer.

```text
Claude Duet / claude.ai  --HTTPS-->  https://strapline.example.com/mcp/<secret>  -->  Strapline  -->  WHOOP API
                                                                                       tokens in /data (persistent)
You, once, in a browser:   https://strapline.example.com/auth/start  (admin secret)  -->  WHOOP sign-in
```

## How it works

- `strapline serve --http` starts an MCP server using the official **Streamable HTTP** transport (stateless, JSON responses).
- WHOOP sign-in happens in your browser on the server's own URL: `<PUBLIC_BASE_URL>/auth/start` (protected by an admin secret) sends you to WHOOP, and WHOOP returns to `<PUBLIC_BASE_URL>/auth/callback`. There is no localhost step.
- WHOOP tokens are saved in the **data directory** (`STRAPLINE_DATA_DIR`) and refresh automatically. That directory must be on persistent storage (a Docker volume, or a normal folder on your Mac).
- Your connector is protected by a long random token. See [Access control](#access-control).

## What you need

| Item | Notes |
| --- | --- |
| A public HTTPS URL | Called `PUBLIC_BASE_URL` below, e.g. `https://strapline-yourname.fly.dev`. Port 443, valid certificate. Hosting platforms and Cloudflare Tunnel provide this for free. |
| Your own WHOOP developer app | Same as the [README walkthrough](../README.md#creating-your-whoop-developer-app), but the redirect URL is `<PUBLIC_BASE_URL>/auth/callback` (for example `https://strapline-yourname.fly.dev/auth/callback`). Tick all six read scopes. |
| Two secrets you invent | One for the connector (`STRAPLINE_MCP_TOKEN`), one for the sign-in page (`STRAPLINE_ADMIN_SECRET`). Generate each with: `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='` |
| Your time zone | `STRAPLINE_TIMEZONE`, e.g. `America/Los_Angeles`. A cloud server runs in UTC, so without this "today" and day boundaries are wrong. |

## Settings reference

| Setting | Flag | Environment variable | Default |
| --- | --- | --- | --- |
| Public URL (no path) | `--public-base-url` | `PUBLIC_BASE_URL` | `http://localhost:<port>` (testing only) |
| Port | `--port` | `PORT` or `STRAPLINE_PORT` | `8080` |
| Bind address | `--host` | `STRAPLINE_HOST` | `127.0.0.1` (the Docker image uses `0.0.0.0`) |
| Data directory | n/a | `STRAPLINE_DATA_DIR` | `~/.strapline` (Docker image: `/data`) |
| WHOOP Client ID / Secret | n/a | `STRAPLINE_CLIENT_ID`, `STRAPLINE_CLIENT_SECRET` | none (required) |
| Connector token | n/a | `STRAPLINE_MCP_TOKEN` | generated on first run |
| Admin secret | n/a | `STRAPLINE_ADMIN_SECRET` | generated on first run |
| Time zone | n/a | `STRAPLINE_TIMEZONE` | server's zone (usually UTC) |
| Trust proxy headers for rate limiting | n/a | `STRAPLINE_TRUST_PROXY=1` | off |

Secrets must be at least 24 characters of letters, digits and `. _ ~ -`. If you do not set them, Strapline generates them on first run, **prints them once** and saves them (mode 600) to `server-secrets.json` in the data directory. `strapline remote-info` shows them again from the same machine or container.

Endpoints:

| Path | Purpose |
| --- | --- |
| `/healthz` | Health check. Returns `{"status":"ok"}`. No secrets, no auth. |
| `/mcp/<token>` | The MCP endpoint, token in the path (default way to connect) |
| `/mcp` | The same endpoint, token in an `Authorization: Bearer <token>` header |
| `/auth/start` | Admin-secret-protected page that begins the WHOOP sign-in |
| `/auth/callback` | Where WHOOP sends you back. Only accepts a one-time state issued by `/auth/start`. |

## Access control

Anyone who can reach the MCP endpoint can read your WHOOP data, so it is protected twice over.

**Default: a secret path.** The endpoint is `/mcp/<token>` where the token is 32+ random characters. Most "Add custom connector" dialogs accept a URL and nothing else, so putting the secret in the URL is the approach that works with the widest range of connectors, including a URL-only dialog like Claude Duet's. In the dialog, choose "no authentication / No sign-in" (the secret is the URL).

**Also supported: Bearer header.** If a connector dialog has an API key or "request headers" field, put `https://<host>/mcp` in the URL and `Authorization: Bearer <token>` in the header. This is slightly cleaner because URLs are more likely to appear in logs, browser history and screen shares than headers. Claude's documentation for custom connectors lists static request headers as supported and advises against credentials in URLs for exactly that reason, so **use the header if your dialog offers it.**

**Hardening in the server:**

- Tokens are compared in constant time.
- After 8 wrong tokens from one IP in 10 minutes, every request from that IP gets HTTP 429 until the window ends (the same limit protects the admin sign-in). Behind a proxy set `STRAPLINE_TRUST_PROXY=1` so the real client IP is used (`fly-client-ip`, `cf-connecting-ip`, or the last `X-Forwarded-For` entry).
- The server never logs request URLs, tokens or secrets. The only time it prints a secret is the one-time first-run banner for secrets it just generated.
- The token is not accepted as a query parameter (`?token=`).
- The admin secret and the connector token are different values and one cannot be used as the other.
- The endpoint is read-only: it can fetch WHOOP data, nothing else.

**Trade-off of the URL secret.** Whatever sits in front of the server (your host's edge, Cloudflare) may keep access logs that contain the path, and the URL is visible in the connector settings screen. Treat the full URL like a password: do not paste it in chats or screenshots. If it leaks, rotate it: set a new `STRAPLINE_MCP_TOKEN` (or delete `mcpToken` from `server-secrets.json`), restart, and update the connector.

### Why not OAuth for the connector?

Claude's custom connectors can also authenticate with the MCP OAuth flow. Claude's docs describe what a server must provide: a `401` response with a `WWW-Authenticate` header pointing at protected-resource metadata, authorization-server metadata, client registration (Dynamic Client Registration or a Client ID Metadata Document), an authorize page with PKCE, a token endpoint with refresh, and the callback `https://claude.ai/api/mcp/auth_callback`, all answering within about 10 seconds. That is the right choice for a multi-user service. For a single person's personal server it adds a lot of security-sensitive code (a mini authorization server) to guard one read-only connector, and it only helps if the app supports it (a custom connector dialog that is "URL only" might not). So Strapline ships the secret path plus Bearer header, and OAuth is an optional future addition: if you need it, the pieces to add are the metadata endpoints, `/register`, `/authorize` (gated by the admin secret, auto-approving), and `/token` in `src/http.ts` and a new `src/oauth-server.ts`, with the existing `/mcp` handler accepting the issued access tokens in addition to the static token.

## Path A: Fly.io (low cost, persistent volume)

Fly.io's pricing page (checked while writing) lists a personal-organization **Free plan with $5 of usage covered each month**. The smallest Machine (shared-cpu-1x, 256 MB) is about $2.19 a month and a 1 GB volume is $0.15 a month, so this should stay inside that allowance. Fly may still ask for a payment card, and prices change, so check <https://fly.io/docs/about/pricing/>. The repo includes a ready `fly.toml`.

1. Install the CLI and sign in:
   ```bash
   brew install flyctl
   fly auth signup        # or: fly auth login
   ```
2. Get the code (a fork or a download of this repo) and open a terminal in it. Pick a globally unique app name, for example `strapline-ada`. Edit `fly.toml`: set `app = "strapline-ada"`, `primary_region` (find yours with `fly platform regions`) and `STRAPLINE_TIMEZONE`.
3. Create the app. Your public URL is now `https://strapline-ada.fly.dev`.
   ```bash
   fly apps create strapline-ada
   ```
4. Create your WHOOP developer app (README walkthrough) with redirect URL `https://strapline-ada.fly.dev/auth/callback` and all six read scopes. Keep the Client ID and Secret.
5. Create the persistent volume in the same region as `primary_region`:
   ```bash
   fly volumes create strapline_data --region sjc --size 1
   ```
6. Generate your two secrets and save them in a password manager:
   ```bash
   openssl rand -base64 32 | tr '+/' '-_' | tr -d '='   # connector token
   openssl rand -base64 32 | tr '+/' '-_' | tr -d '='   # admin secret
   ```
7. Store settings as Fly secrets (they are saved for the first deploy):
   ```bash
   fly secrets set \
     PUBLIC_BASE_URL=https://strapline-ada.fly.dev \
     STRAPLINE_CLIENT_ID=your-client-id \
     STRAPLINE_CLIENT_SECRET=your-client-secret \
     STRAPLINE_MCP_TOKEN=the-first-secret \
     STRAPLINE_ADMIN_SECRET=the-second-secret
   ```
8. Deploy one Machine (a volume attaches to exactly one Machine):
   ```bash
   fly deploy --ha=false
   curl https://strapline-ada.fly.dev/healthz
   ```
9. Link WHOOP: open `https://strapline-ada.fly.dev/auth/start` in a browser, enter the admin secret, log in to WHOOP and press **Allow**. The page says "Strapline is connected".
10. Add the connector in your AI app (see [Adding it to Claude Duet](#adding-it-to-claude-duet)) with URL `https://strapline-ada.fly.dev/mcp/<the-first-secret>`.

Useful later: `fly logs`, `fly status`, `fly deploy --ha=false` to update (other hosts: [Updating](../README.md#updating)), `fly secrets set STRAPLINE_MCP_TOKEN=new-value` to rotate the connector token.

Notes: the volume is the only copy of your WHOOP sign-in (Fly keeps daily snapshots, but if it is lost just visit `/auth/start` again; nothing else is stored). Keep a single Machine. The first request after a restart can take a few seconds.

## Path B: Railway

Railway also supports volumes and public HTTPS domains (see its Volumes and Public Networking docs). Its Free plan is described as for small apps that can sleep when idle, with $5 of monthly usage and a 0.5 GB volume limit, and Hobby is a paid plan with always-on services; check <https://docs.railway.com/reference/pricing/plans>. A service that sleeps will be slow on the first request, so for a connector you rely on, prefer Fly or a paid Railway plan. Railway's dashboard labels change, so treat these steps as a guide.

1. Put the repo in your own GitHub account (fork <https://github.com/apoorvsingh8/strapline>).
2. In Railway: **New Project**, **Deploy from GitHub repo**, choose your fork. Railway builds the `Dockerfile`.
3. Open the service's **Settings**, then **Networking**, then **Generate Domain**. You get `https://<something>.up.railway.app`. That is your `PUBLIC_BASE_URL`.
4. Create your WHOOP developer app with redirect URL `<PUBLIC_BASE_URL>/auth/callback`.
5. Open **Variables** and add: `PUBLIC_BASE_URL`, `STRAPLINE_CLIENT_ID`, `STRAPLINE_CLIENT_SECRET`, `STRAPLINE_MCP_TOKEN`, `STRAPLINE_ADMIN_SECRET`, `STRAPLINE_TIMEZONE`, `STRAPLINE_TRUST_PROXY=1`. (Railway sets `PORT` itself; the image already sets `STRAPLINE_DATA_DIR=/data` and listens on all interfaces.)
6. Add a **Volume** to the service and set its mount path to `/data`.
7. Redeploy. Open `<PUBLIC_BASE_URL>/healthz`, then `<PUBLIC_BASE_URL>/auth/start` to link WHOOP, then add the connector.

On Railway, rate limiting may treat all visitors as one client because the client IP header is not the Fly/Cloudflare kind. That only means an attacker's wrong guesses can temporarily lock out everyone (a nuisance, not a security gap).

## Path C: an always-on Mac or PC with a Cloudflare Tunnel

Good if you already have a computer that is always on and a domain on Cloudflare. A **named tunnel** gives a stable URL (a quick tunnel from `cloudflared tunnel --url` changes every time, so do not use it). You need a domain whose nameservers are on Cloudflare (Cloudflare's own prerequisite; a domain costs about $10 a year).

1. Install Strapline on that computer: Node 22.12+, then in the repo run `npm install && npm run build`. You do not need `strapline setup` or `auth`.
2. Choose the hostname, for example `strapline.example.com`, so `PUBLIC_BASE_URL` is `https://strapline.example.com`. Create your WHOOP developer app with redirect URL `https://strapline.example.com/auth/callback`.
3. Create the tunnel (commands from Cloudflare's "Create a locally-managed tunnel" guide):
   ```bash
   brew install cloudflared
   cloudflared tunnel login
   cloudflared tunnel create strapline
   cloudflared tunnel route dns strapline strapline.example.com
   ```
   `create` prints a tunnel UUID and writes a credentials file in `~/.cloudflared/`.
4. Create `~/.cloudflared/config.yml`:
   ```yaml
   tunnel: <TUNNEL-UUID>
   credentials-file: /Users/you/.cloudflared/<TUNNEL-UUID>.json
   ingress:
     - hostname: strapline.example.com
       service: http://localhost:8080
     - service: http_status:404
   ```
5. Run Strapline (try it in a terminal first):
   ```bash
   PUBLIC_BASE_URL=https://strapline.example.com \
   STRAPLINE_CLIENT_ID=your-client-id STRAPLINE_CLIENT_SECRET=your-client-secret \
   STRAPLINE_MCP_TOKEN=the-first-secret STRAPLINE_ADMIN_SECRET=the-second-secret \
   STRAPLINE_TIMEZONE=America/Los_Angeles STRAPLINE_TRUST_PROXY=1 \
   node dist/cli.js serve --http
   ```
   It listens on `127.0.0.1:8080` only; the tunnel is the only way in. Tokens go to `~/.strapline/` (set `STRAPLINE_DATA_DIR` to change it).
6. In a second terminal start the tunnel: `cloudflared tunnel run strapline`. Check `https://strapline.example.com/healthz`.
7. Open `https://strapline.example.com/auth/start`, enter the admin secret, and approve in WHOOP.
8. Make both survive reboots:
   - Tunnel: `cloudflared service install` runs it as a launch agent at login (`sudo cloudflared service install` runs it at boot, reading config from `/etc/cloudflared`). Per Cloudflare's macOS doc, start it with `sudo launchctl start com.cloudflare.cloudflared`.
   - Strapline: create `~/Library/LaunchAgents/com.strapline.server.plist` (then `chmod 600` it, because it holds your secrets):
     ```xml
     <?xml version="1.0" encoding="UTF-8"?>
     <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
     <plist version="1.0"><dict>
       <key>Label</key><string>com.strapline.server</string>
       <key>ProgramArguments</key><array>
         <string>/opt/homebrew/bin/node</string>
         <string>/Users/you/strapline/dist/cli.js</string>
         <string>serve</string><string>--http</string>
       </array>
       <key>EnvironmentVariables</key><dict>
         <key>PUBLIC_BASE_URL</key><string>https://strapline.example.com</string>
         <key>STRAPLINE_CLIENT_ID</key><string>your-client-id</string>
         <key>STRAPLINE_CLIENT_SECRET</key><string>your-client-secret</string>
         <key>STRAPLINE_MCP_TOKEN</key><string>the-first-secret</string>
         <key>STRAPLINE_ADMIN_SECRET</key><string>the-second-secret</string>
         <key>STRAPLINE_TIMEZONE</key><string>America/Los_Angeles</string>
         <key>STRAPLINE_TRUST_PROXY</key><string>1</string>
       </dict>
       <key>RunAtLoad</key><true/>
       <key>KeepAlive</key><true/>
       <key>StandardErrorPath</key><string>/tmp/strapline.err.log</string>
       <key>StandardOutPath</key><string>/tmp/strapline.out.log</string>
     </dict></plist>
     ```
     Load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.strapline.server.plist`.
   - Keep the Mac awake and online (System Settings, Energy / Battery: prevent automatic sleeping when the display is off). If it sleeps, the connector goes offline.
9. Add the connector.

On Windows or Linux the same idea applies: run `node dist/cli.js serve --http` as a service (Task Scheduler, systemd) and install `cloudflared` from Cloudflare's downloads page.

### Docker (any host)

```bash
docker build -t strapline .
docker run -d --name strapline --restart unless-stopped -p 8080:8080 -v strapline-data:/data \
  -e PUBLIC_BASE_URL=https://strapline.example.com \
  -e STRAPLINE_CLIENT_ID=... -e STRAPLINE_CLIENT_SECRET=... \
  -e STRAPLINE_MCP_TOKEN=... -e STRAPLINE_ADMIN_SECRET=... \
  -e STRAPLINE_TIMEZONE=America/Los_Angeles \
  strapline
```

The image runs as the unprivileged `node` user, keeps everything in the `/data` volume, and has a `HEALTHCHECK` on `/healthz`. Put your own HTTPS reverse proxy or tunnel in front; the container speaks plain HTTP.

## Adding it to Claude Duet

The steps below follow how Claude's custom connectors work (Claude connects to your server from the public internet, so it must be reachable on HTTPS port 443). Claude Duet's labels may differ slightly.

1. Finish one of the hosting paths above, including the WHOOP sign-in at `/auth/start`.
2. In Claude Duet open **Settings**, then **Plugins**, then **Add custom connector** (or **Connections**).
3. Name: `Strapline`.
4. URL: `https://<your-host>/mcp/<your connector token>`
5. Authentication: choose **No sign-in / no authentication**. (If the dialog offers an API key or request headers instead, use URL `https://<your-host>/mcp` with header `Authorization` = `Bearer <your connector token>`; see [Access control](#access-control).)
6. Add it, and make sure it is enabled for your chats.
7. Ask: *"Give me my WHOOP daily summary."* For the best answers add the [skills](setup.md#skills) too.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Connector says it cannot connect | Open `<PUBLIC_BASE_URL>/healthz` in a browser. If that fails, the server or tunnel is down or the URL is wrong. The URL must be https with a valid certificate. |
| 401 from the connector | The token in the URL or header does not match `STRAPLINE_MCP_TOKEN` (or the value in `server-secrets.json`). Run `strapline remote-info` where the server runs. |
| 429 | Too many wrong tokens from your IP. Wait about 10 minutes, then fix the token. |
| Tool says "not signed in" | Visit `<PUBLIC_BASE_URL>/auth/start` and sign in again. Check the data directory is on a persistent volume. |
| WHOOP shows a redirect mismatch | The redirect URL on your WHOOP app must be exactly `<PUBLIC_BASE_URL>/auth/callback` (https, no trailing slash). |
| "Server is not configured" on the sign-in page | `STRAPLINE_CLIENT_ID` / `STRAPLINE_CLIENT_SECRET` are not set on the server. |
| Days or "today" look off by hours | Set `STRAPLINE_TIMEZONE`. |
| Sign-in vanishes after a redeploy | The data directory is not on a volume. Mount a volume at `/data` (Docker/Fly/Railway) or set `STRAPLINE_DATA_DIR`. |
| 405 on GET /mcp | Expected. The server only answers POST (stateless). |

## Security checklist

- Only one person's WHOOP account is linked to a server. Do not share the connector URL.
- Use HTTPS only; the server refuses a non-localhost `PUBLIC_BASE_URL` without it.
- Keep `STRAPLINE_CLIENT_SECRET`, the connector token and the admin secret out of git and chats. Host secret stores (`fly secrets`, Railway variables) are the right place.
- To stop everything: `strapline revoke` on the server (or delete the app in WHOOP's developer dashboard), then delete the volume. See [privacy.md](privacy.md).
