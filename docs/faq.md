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
The installer targets macOS and Claude Desktop's macOS config path. The server itself is plain Node and works anywhere Node 20 runs; use the manual steps in [setup.md](setup.md) and point your MCP client at `node dist/cli.js serve`.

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
No. Each question calls WHOOP's API live.

**What is the rate limit?**
WHOOP's default is 100 requests per minute and 10,000 per day per app. A normal question uses one to five requests.

**Where are my tokens?**
`~/.strapline/tokens.json`, mode 600. See [privacy.md](privacy.md).

**How do I update?**
Replace the folder with the newer version (keep `~/.strapline`, it holds your sign-in), then run `./install.sh` again.

**How do I remove it?**
See "Removing everything" in [privacy.md](privacy.md).
