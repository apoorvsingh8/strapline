# Setup guide

This is the detailed version of the README quickstart, including manual steps and troubleshooting.

> This guide is for **local mode** (Claude Desktop, Claude Code). If your AI app can only add a connector by URL, such as Claude Duet, use [remote mode](remote.md) instead.

## 1. Prerequisites

- macOS (Linux works with the manual steps below), Node.js 22.12+, npm
- A WHOOP account
- Claude Desktop (or any MCP client that can launch a stdio server)

Check Node: `node -v` should print v20 or higher.

## 2. Create a WHOOP developer app

Follow "Creating your WHOOP developer app" in the [README](../README.md#creating-your-whoop-developer-app). In short: exact redirect URL `http://localhost:8787/callback` and all six read scopes ticked.

## 3. Automatic install

```bash
./install.sh
```

Options: `--skip-auth` (do not sign in yet), `--skip-claude` (do not touch Claude Desktop's config). The script is safe to re-run: it keeps an existing `~/.strapline/config.json` and tokens, and only changes the `strapline` entry in Claude Desktop's config. Before changing that file it saves a timestamped backup next to it (`claude_desktop_config.json.bak-YYYYMMDD-HHMMSS`).

## 4. Manual install

```bash
npm install
npm run build
node dist/cli.js setup           # asks for Client ID, Client Secret, redirect URI, time zone
node dist/cli.js auth            # opens the browser; approve access
node dist/cli.js claude-config add
node dist/cli.js doctor
```

To edit Claude Desktop's config by hand instead, open `~/Library/Application Support/Claude/claude_desktop_config.json` and add this inside `mcpServers` (use the absolute paths from `which node` and from this folder):

```json
{
  "mcpServers": {
    "strapline": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/you/strapline/dist/cli.js", "serve"]
    }
  }
}
```

Then quit Claude Desktop with Cmd+Q and reopen it. Claude Desktop only reads this file at launch.

## Configuration

Settings live in `~/.strapline/config.json` (created by `strapline setup`, mode 600). Environment variables override the file:

| Setting | File key | Environment variable | Default |
| --- | --- | --- | --- |
| Client ID | `clientId` | `STRAPLINE_CLIENT_ID` | none (required) |
| Client Secret | `clientSecret` | `STRAPLINE_CLIENT_SECRET` | none (required) |
| Redirect URI | `redirectUri` | `STRAPLINE_REDIRECT_URI` | `http://localhost:8787/callback` |
| Time zone | `timezone` | `STRAPLINE_TIMEZONE` | this computer's zone |
| Data folder | n/a | `STRAPLINE_DATA_DIR` (or `STRAPLINE_HOME`) | `~/.strapline` |

Tokens are saved to `~/.strapline/tokens.json` (mode 600) and refreshed automatically. If you change the redirect URI, change it on your WHOOP app as well.

### Time zones

Dates you pass to tools (`YYYY-MM-DD`) and days in the output are in your local time. Each sleep, cycle, workout and recovery (which takes its sleep's) is shown in the UTC offset WHOOP recorded for it, so a record from a trip reads in the zone you were in. Records that have no offset use the configured time zone.

## Skills

The `skills/` folder holds Claude Agent Skills: `weekly-recovery-review`, `sleep-coach`, `training-load-check` and `daily-checkin`. Each is a folder containing a `SKILL.md` with YAML frontmatter (`name`, `description`).

**Claude Desktop or claude.ai**

1. `npm run skills:zip` creates one zip per skill in `dist/skills/`.
2. Open Settings, then Capabilities, then Skills, and choose Upload (the exact wording depends on your Claude version and plan; skills may need to be enabled by your organization on Team and Enterprise plans).
3. Upload each zip. Toggle the skills on.

**Claude Code**

```bash
mkdir -p ~/.claude/skills
cp -R skills/* ~/.claude/skills/
```

Use `.claude/skills/` inside a project instead to scope them to that project.

You do not have to name a skill. Asking "do a weekly recovery review" is enough for Claude to pick it.

## Troubleshooting

Start with `node dist/cli.js doctor`. It prints a ✓ or ✗ for each part.

| Symptom | Likely cause and fix |
| --- | --- |
| Browser shows "redirect_uri mismatch" or an OAuth error page from WHOOP | The redirect URL on your WHOOP app does not exactly match the one in `strapline setup`. Compare them character by character, including the port, then run `strapline auth` again. |
| `Port 8787 is already in use` | Another program is using it. Pick another port (say 8788) in `strapline setup` and add that exact URL to your WHOOP app's redirect URLs. |
| `invalid_client` during auth | Client ID or Secret is wrong. Run `strapline setup` again and paste them fresh. |
| Claude says Strapline needs to sign in again | The refresh token stopped working (you revoked access, changed your WHOOP password, or the app secret changed). Run `strapline auth`. |
| "missing the read:xyz permission" | You did not tick that scope on the WHOOP app, or signed in before adding it. Tick it, then run `strapline auth` again (sign-in requests every scope each time). |
| Rate limited | WHOOP allows 100 requests per minute and 10,000 per day per app. Wait a minute. Ask for shorter date ranges. |
| Claude Desktop does not show Strapline | Quit with Cmd+Q (closing the window is not enough) and reopen. Run `strapline claude-config show` to confirm the entry. Check the Claude Desktop MCP logs: `~/Library/Logs/Claude/mcp-server-strapline.log`. |
| `command not found: node` in the Claude log | The entry uses the absolute path to node found when you ran the installer. If you later moved or upgraded Node (nvm, Homebrew), run `node dist/cli.js claude-config add` again to refresh it. |
| Empty results for today | WHOOP scores last night's sleep and recovery some time after you wake up. Try again after opening the WHOOP app, or ask for yesterday. |
| `EACCES` on `~/.strapline` | Fix ownership: `sudo chown -R $USER ~/.strapline && chmod 700 ~/.strapline` |

If something is still stuck, run `doctor` and share its output (it hides your secret and tokens), not your `config.json` or `tokens.json`.

## Uninstall

```bash
node dist/cli.js revoke              # tell WHOOP to cut access and delete tokens
node dist/cli.js claude-config remove
rm -rf ~/.strapline                  # optional: also delete config
```
