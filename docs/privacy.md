# Privacy

## Where your data lives

- **WHOOP to your Mac:** Strapline calls WHOOP's official API directly from your computer using your own sign-in. There is no Strapline server, account, analytics or telemetry, and nothing is sent to the people who wrote this project.
- **Your credentials:** your WHOOP app's Client ID and Secret are in `~/.strapline/config.json` (permissions 600: readable only by you).
- **Your tokens:** the access and refresh tokens WHOOP gave you are in `~/.strapline/tokens.json` (permissions 600). Strapline never logs them and its tools never return them.
- **No data cache:** Strapline does not store your WHOOP records on disk. It fetches them when Claude asks, and hands them to Claude.

## What Claude sees

When you ask a question, Claude calls a tool and the result (for example your sleep numbers) becomes part of that conversation. That means it is handled under your Claude plan's privacy terms, like anything else you type or paste. Read Anthropic's current policy for your plan, and if you want a data point to stay private, do not ask Claude about it. The `get_profile` tool includes your name and email; it is only called when relevant.

Strapline requests read-only scopes. It cannot change anything in your WHOOP account.

## Revoking access

Pick any of these; the first is the most thorough.

1. **From Strapline:** `node dist/cli.js revoke` asks WHOOP to revoke the access it granted and deletes the local tokens.
2. **Delete local tokens only:** `node dist/cli.js logout` (or delete `~/.strapline/tokens.json`). WHOOP still lists the app as authorized until you also revoke it.
3. **From WHOOP:** in the WHOOP app's settings, look for the connected apps / data sharing section and remove your Strapline app. You can also delete the app in the developer dashboard at <https://developer-dashboard.whoop.com>, which invalidates its tokens.
4. **Rotate the secret:** if you think your Client Secret leaked, regenerate it in the developer dashboard and run `strapline setup` again.

## Removing everything

```bash
node dist/cli.js revoke
node dist/cli.js claude-config remove
rm -rf ~/.strapline
```

## Sharing this project

If you pass this folder to someone else, never include your `~/.strapline` folder. The repo's `.gitignore` already excludes `tokens.json` and `config.json`. Each person creates their own WHOOP developer app, and the access it gets is limited to their own account.

## Not medical advice

Strapline passes along what WHOOP measured. It is not a medical device.
