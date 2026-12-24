# FAQ

**Is this official? Does WHOOP know about it?**
No. Strapline is an independent hobby project that uses WHOOP's public developer API. It is not affiliated with or endorsed by WHOOP.

**Does it cost anything?**
Strapline is free (MIT license). You need a WHOOP membership and a Claude plan that supports Claude Desktop with local MCP servers.

**Do I need to be a developer?**
You only need to be able to paste commands into Terminal and fill in one web form. The installer does the rest.

**Why do I need to create my own WHOOP developer app?**
WHOOP issues API credentials per app. Using your own means your data goes only to you, there is no shared key to leak or rate-limit, and you can delete it any time.

**Can my friend or partner use my app's keys to read their own data?**
Please don't. The secret is a credential tied to the app's owner, so sharing it means sharing access you can't easily take back. It takes a few minutes for each person to make their own app.

**Does it work with Windows or Linux?**
The installer targets macOS and Claude Desktop's macOS config path. The server itself is plain Node and works anywhere Node 22.12 or newer runs; use the manual steps in [setup.md](setup.md) and point your MCP client at `node dist/cli.js serve`.

**My AI app runs on a cloud VM (for example Claude Duet) and can only add a connector by URL. Can I use Strapline?**
Yes, with remote mode: run `strapline serve --http` on an always-on server (Fly.io, Railway, Docker, or a Mac behind a Cloudflare Tunnel) and add `https://your-host/mcp/<token>` as a custom connector. See [remote.md](remote.md).

**Which mode should I pick?**
Local (stdio) if your app can run programs on your own computer, like Claude Desktop or Claude Code. Remote if it can only take a URL. Both are in the README's "Which mode do I need?" table.

**Why is the secret in the connector URL?**
Many connector dialogs only take a URL. A long random path is the simplest protection that works with all of them. If your dialog has an API key / request headers field, use `Authorization: Bearer <token>` on `/mcp` instead, which keeps the secret out of URLs. Details and the OAuth alternative are in [remote.md](remote.md#access-control).

**Is remote mode free?**
The software is. Hosting is cheap rather than free: on Fly.io the smallest Machine plus a 1 GB volume is roughly $2.35 a month (checked at writing), which Fly's personal free allowance is meant to cover. A Mac you already own plus a Cloudflare Tunnel costs only the domain name.

**Can several people share one remote server?**
No. A server holds one WHOOP account's tokens. Each person runs their own.

**Does it work with other AI apps?**
Any app that can launch a stdio MCP server works. The command is `node /path/to/strapline/dist/cli.js serve`.

**Can it change my WHOOP data or log workouts?**
No. It only requests read scopes.

**Why is today's recovery or strain empty or partial?**
WHOOP scores your sleep and recovery some time after you wake. Strain for today keeps growing until you go to sleep, so it is marked `in_progress`.

**Why do sleep dates look "off" by one?**
Sleeps and cycles are dated by the day you woke up, which is how WHOOP presents them. A sleep from 11 PM Tuesday to 7 AM Wednesday is Wednesday.

**How far back can it go?**
As far as WHOOP stores your data. Each call is limited to 120 days; ask for several windows for longer history.

**Do I have to sign in again regularly?**
No. The `offline` scope gives Strapline a refresh token, and it renews its own access automatically. You only re-run `strapline auth` if access is revoked, you change the app's secret, or WHOOP invalidates the refresh token.

**Does it work if my laptop is offline?**
No. Each question calls WHOOP's API live. In remote mode your server must be online instead, not your laptop.

**What is the rate limit?**
WHOOP's default is 100 requests per minute and 10,000 per day per app. A normal question uses one to five requests.

**Where are my tokens?**
Local mode: `~/.strapline/tokens.json`, mode 600. Remote mode: `tokens.json` in the server's data directory (`STRAPLINE_DATA_DIR`, `/data` in Docker). See [privacy.md](privacy.md).

**How do I update?**
For a Git clone, `git pull` then `./install.sh`. Your settings and sign-in are kept. Zip downloads and hosted servers are covered in [Updating](../README.md#updating).

**How do I remove it?**
See "Removing everything" in [privacy.md](privacy.md).
