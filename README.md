# Strapline

Ask Claude about your own WHOOP data. Strapline is a small local server (using the Model Context Protocol) that lets Claude Desktop read your recovery, sleep, strain and workouts straight from WHOOP's official developer API. Everything runs on your Mac. There is no Strapline cloud.

> Strapline is an independent project and is not affiliated with, endorsed by, or sponsored by WHOOP.

```text
You:     How did I sleep this week, and does it line up with my recovery?
Claude:  [calls get_sleep_range and get_recovery_range] You averaged 7h 02m of sleep...
```

## What you get

- Two ways to run: locally over stdio for Claude Desktop and Claude Code, or as a hosted **remote connector** over HTTPS for apps that can only add a URL.
- 9 read-only tools: profile, body measurements, recovery, sleep, strain, workouts and a one-call daily summary (see [docs/tools.md](docs/tools.md)).
- Sign-in with WHOOP's OAuth 2.0 flow. Tokens refresh themselves and live in `~/.strapline/` with owner-only permissions.
- A `strapline doctor` command that tells you exactly what is wrong when something breaks.
- Ready-made Claude skills for a weekly recovery review, sleep coaching, training load checks and a daily check-in (see [skills/](skills)).
- Plain-English prompts to try in [USER_GUIDE.md](USER_GUIDE.md).

## Which mode do I need?

| Your AI app | Mode | Where it runs | Read |
| --- | --- | --- | --- |
| Claude Desktop (Mac) or Claude Code | **Local (stdio)** | Your computer. Tokens in `~/.strapline/`. | This README, [docs/setup.md](docs/setup.md) |
| An app on a cloud VM that can only add a connector **by URL** (Claude Duet, claude.ai-style custom connectors) | **Remote (HTTP)** | An always-on server you control (Fly.io, Railway, Docker, or a Mac behind a Cloudflare Tunnel). Tokens in its data directory. | [docs/remote.md](docs/remote.md) |

Not sure? If your app can launch a program on your own computer and open a browser there, use local mode. If it says things like "Add custom connector" and only asks for a URL, use remote mode. Both modes use the same tools and the same WHOOP developer app (only the redirect URL differs). Remote mode means a server you run holds your WHOOP tokens; see [docs/privacy.md](docs/privacy.md).

## Requirements

- A Mac (the installer targets macOS; Linux works by following [docs/setup.md](docs/setup.md))
- Node.js 22.12 or newer (`brew install node`)
- A WHOOP membership and the WHOOP app
- Claude Desktop

## Quickstart

1. Install Node 22.12+ if you do not have it: `brew install node`
2. Create your own WHOOP developer app (about 3 minutes, walkthrough below). Keep the **Client ID** and **Client Secret** handy.
3. Get this folder onto your Mac and open Terminal in it: `cd strapline`
4. Run the installer: `./install.sh`
5. When prompted, paste your Client ID and Client Secret and press Enter for the default redirect URI.
6. Your browser opens WHOOP. Log in and press **Allow**. The terminal says "Connected as <your name>".
7. Fully quit Claude Desktop (**Cmd+Q**) and reopen it.
8. Ask Claude: *"Give me my WHOOP daily summary."*
9. Optional: add the skills (see [Skills](#skills)).

If anything goes wrong, run `node dist/cli.js doctor` and see [docs/setup.md](docs/setup.md#troubleshooting).

## Creating your WHOOP developer app

Every person uses their own app. Your credentials never leave your computer, and nobody else's keys will work for your data.

1. Go to <https://developer-dashboard.whoop.com> and sign in with your normal WHOOP account.
2. If it asks you to create a team, give it any name (for example your own name) and continue.
3. Choose **Create App** (or **Create new app**).
4. Fill in the form:
   - **App name:** anything you like, for example "Strapline (me)".
   - **Logo / description / contacts:** optional or anything sensible; use your own email.
   - **Privacy policy URL:** if the form requires one, any URL you control works for a personal app.
5. **Redirect URLs:** add exactly `http://localhost:8787/callback`. It must match character for character: no trailing slash, `http` not `https`. (If port 8787 is busy on your Mac, use another port here and enter the same URL during `strapline setup`.)
6. **Scopes:** tick all of these:

   | Scope | Why Strapline needs it |
   | --- | --- |
   | `read:recovery` | recovery scores, HRV, resting heart rate |
   | `read:sleep` | sleep stages, performance, consistency |
   | `read:cycles` | daily strain |
   | `read:workout` | workouts |
   | `read:profile` | your name |
   | `read:body_measurement` | height, weight, max heart rate |

   The `offline` scope (so sign-in can renew itself) is requested automatically by Strapline during sign-in. If your form shows an **offline** checkbox, tick it too.
7. Save the app. Copy the **Client ID** and **Client Secret** from the app page. Treat the secret like a password.

WHOOP changes its dashboard now and then, so labels may differ slightly. The two things that matter are the exact redirect URL and the scopes. Official reference: <https://developer.whoop.com/docs/developing/oauth>.

## Updating

Check the [releases page](https://github.com/apoorvsingh8/strapline/releases) for what changed, and `node dist/cli.js version` for what you have. To hear about new releases, choose **Watch**, **Custom**, **Releases** on GitHub.

0.3.0 and later need Node.js 22.12 or newer. Check with `node -v` before updating.

**Local install, cloned with Git.** In the Strapline folder:

```bash
git pull
```

```bash
./install.sh
```

**Local install, downloaded as a zip.** Download the source from the latest release, replace your Strapline folder with it, then run `./install.sh` in the new folder.

The installer rebuilds, points Claude Desktop at the folder you run it in and runs a health check. It keeps your settings and sign-in, which live in `~/.strapline/`. Then quit Claude Desktop (**Cmd+Q**) and reopen it. In Claude Code, start a new session. Without the macOS installer, run `npm install` and `npm run build` instead.

**Skills** are copied into Claude, so update them too: see [Skills](#skills) and upload or copy them again.

**Hosted server.** Get the new code first (`git pull`, or sync your fork), then:

| Host | Then |
| --- | --- |
| Fly.io | `fly deploy --ha=false`. If `git pull` stops because you edited `fly.toml`, run `git stash`, pull, then `git stash pop`. |
| Railway | Railway redeploys when your fork changes. If it does not, choose **Redeploy**. |
| Docker | `docker build -t strapline .`, then `docker rm -f strapline` and run your `docker run` command again with the same `/data` volume. |
| Mac or PC with a tunnel | `npm install && npm run build`, then restart the Strapline service (on a Mac: `launchctl kickstart -k gui/$(id -u)/com.strapline.server`). |

Your sign-in stays in the data directory, so you do not need to sign in again.

## Skills

Skills teach Claude *how* to use the tools well (what a good weekly review looks like, how to talk about HRV without overclaiming). The folders in [skills/](skills) are standard Claude Agent Skills.

- **Claude Desktop / claude.ai:** run `npm run skills:zip`, then open Settings, Capabilities, Skills, and upload each zip from `dist/skills/`.
- **Claude Code:** `mkdir -p ~/.claude/skills && cp -R skills/* ~/.claude/skills/`

Details in [docs/setup.md](docs/setup.md#skills).

## Commands

| Command | What it does |
| --- | --- |
| `strapline setup` | Save your WHOOP app's Client ID, Secret, redirect URI and time zone |
| `strapline auth` | Sign in to WHOOP in the browser and save tokens |
| `strapline doctor` | Check config, tokens, scopes, API reachability and the Claude Desktop entry |
| `strapline serve` | Run the MCP server on stdio (Claude Desktop does this for you) |
| `strapline serve --http` | Run the hosted remote server (see [docs/remote.md](docs/remote.md)) |
| `strapline remote-info` | Show the connector URL, admin secret and redirect URI of a hosted server |
| `strapline claude-config add/remove/show` | Manage the Claude Desktop entry (always backs up first) |
| `strapline logout` | Delete saved tokens from this computer |
| `strapline revoke` | Ask WHOOP to revoke access, then delete saved tokens |

The installer does not put `strapline` on your PATH; run commands as `node dist/cli.js <command>` from this folder, or run `npm link` once to get a global `strapline` command.

## Docs

- [docs/setup.md](docs/setup.md): detailed local setup, manual steps, troubleshooting
- [docs/remote.md](docs/remote.md): hosted/remote mode for URL-only connectors (Fly.io, Railway, Docker, Cloudflare Tunnel)
- [docs/tools.md](docs/tools.md): every tool, its parameters and example output
- [docs/privacy.md](docs/privacy.md): where your data goes and how to revoke access
- [docs/faq.md](docs/faq.md): common questions
- [docs/agent-instructions.md](docs/agent-instructions.md): how an AI should use the tools well
- [USER_GUIDE.md](USER_GUIDE.md): things to ask Claude
- [AGENTS.md](AGENTS.md): for coding agents working on this repo

## Development

```bash
npm install
npm run build    # compile TypeScript to dist/
npm test         # vitest, with mocked WHOOP responses
npm run smoke    # start the built server over stdio and list its tools
```

## Health data disclaimer

Strapline reports what WHOOP measured. It is not a medical device and nothing it returns is medical advice. Talk to a clinician about health concerns.

## License

MIT. Copyright (c) 2026 Apoorv Singh. See [LICENSE](LICENSE).
