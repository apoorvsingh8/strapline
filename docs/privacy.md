# Privacy

## Where your data lives

- **WHOOP to your Mac:** Strapline calls WHOOP's official API directly from your computer using your own sign-in. There is no Strapline server, account, analytics or telemetry, and nothing is sent to the people who wrote this project.
- **Your credentials:** your WHOOP app's Client ID and Secret are in `~/.strapline/config.json` (permissions 600: readable only by you).
- **Your tokens:** the access and refresh tokens WHOOP gave you are in `~/.strapline/tokens.json` (permissions 600). Strapline never logs them and its tools never return them.
- **No data cache:** Strapline does not store your WHOOP records on disk. It fetches them when Claude asks, and hands them to Claude.

## Hosted (remote) mode: a server holds your tokens

In remote mode (`strapline serve --http`, see [remote.md](remote.md)) the same data flows apply, but **the machine you deploy to holds your credentials and tokens**:

- Your WHOOP Client ID and Secret are in the host's secret store or environment (for example `fly secrets`, Railway variables, or a launchd plist).
- Your WHOOP access and refresh tokens are in `tokens.json` (mode 600) in the data directory, `/data` in Docker. The connector token and admin secret are in env vars, or in `server-secrets.json` (mode 600) if Strapline generated them.
- The hosting company can technically access its own disks and edge logs. Pick a host you trust, keep the volume private, and remember that the connector URL (when the token is in the path) may appear in edge or proxy access logs. Strapline itself never logs request URLs, tokens or secrets.
- WHOOP data passes from WHOOP to your server to your AI app over HTTPS. Strapline does not keep copies of it.
- Anyone holding the connector URL (or Bearer token) can read your WHOOP data through it, so treat it like a password and rotate it if it leaks (see [remote.md](remote.md#access-control)).
- Nobody else, including the author of Strapline, receives anything.

## What Claude sees

When you ask a question, Claude calls a tool and the result (for example your sleep numbers) becomes part of that conversation. That means it is handled under your Claude plan's privacy terms, like anything else you type or paste. Read Anthropic's current policy for your plan, and if you want a data point to stay private, do not ask Claude about it. The `get_profile` tool includes your name and email; it is only called when relevant.

Strapline requests read-only scopes. It cannot change anything in your WHOOP account.

## Revoking access

Pick any of these; the first is the most thorough.

1. **From Strapline:** `node dist/cli.js revoke` asks WHOOP to revoke the access it granted and deletes the local tokens. On a hosted server run it inside the container or on the machine that hosts it, or simply delete your WHOOP developer app, which invalidates the tokens.
2. **Delete local tokens only:** `node dist/cli.js logout` (or delete `~/.strapline/tokens.json`). WHOOP still lists the app as authorized until you also revoke it.
3. **From WHOOP:** in the WHOOP app's settings, look for the connected apps / data sharing section and remove your Strapline app. You can also delete the app in the developer dashboard at <https://developer-dashboard.whoop.com>, which invalidates its tokens.
4. **Rotate the secret:** if you think your Client Secret leaked, regenerate it in the developer dashboard and run `strapline setup` again.

## Removing everything

Hosted mode: delete the app and its volume at your host (`fly apps destroy <name>` also removes its volumes), stop and remove the tunnel (`cloudflared tunnel delete strapline`) and the launchd job, and delete the WHOOP developer app.

Local mode:

```bash
node dist/cli.js revoke
node dist/cli.js claude-config remove
rm -rf ~/.strapline
```

## Sharing this project

If you pass this folder to someone else, never include your `~/.strapline` folder. The repo's `.gitignore` already excludes `tokens.json` and `config.json`. Each person creates their own WHOOP developer app, and the access it gets is limited to their own account.

## Not medical advice

Strapline passes along what WHOOP measured. It is not a medical device.
