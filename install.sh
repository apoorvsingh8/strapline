#!/usr/bin/env bash
# Strapline installer for macOS.
# Checks Node, installs and builds, saves your WHOOP app credentials, signs in to WHOOP,
# and adds a "strapline" entry to Claude Desktop's config without touching your other servers.
#
# Usage: ./install.sh [--skip-auth] [--skip-claude]
set -euo pipefail

cd "$(dirname "$0")"

SKIP_AUTH=0
SKIP_CLAUDE=0
for arg in "$@"; do
  case "$arg" in
    --skip-auth) SKIP_AUTH=1 ;;
    --skip-claude) SKIP_CLAUDE=1 ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m==> %s\033[0m\n' "$1"; }
fail() { printf '\n\033[31mError:\033[0m %s\n' "$1" >&2; exit 1; }

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Note: this installer targets macOS. On other systems, follow docs/setup.md (manual steps)."
fi

say "Checking Node.js"
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install Node 22.12 or newer (for example: brew install node) and re-run."
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' \
  || fail "Node $(node -v) is too old. Strapline needs Node 22.12 or newer (brew install node)."
command -v npm >/dev/null 2>&1 || fail "npm was not found next to node."
echo "Node $(node -v), npm $(npm -v)"

say "Installing dependencies"
npm install --no-audit --no-fund

say "Building"
npm run build

CLI="node $(pwd)/dist/cli.js"

say "WHOOP developer app credentials"
if [ -f "$HOME/.strapline/config.json" ]; then
  echo "Found ~/.strapline/config.json, keeping it. Run '$CLI setup' later to change it."
else
  echo "You need a WHOOP developer app first. See README.md, step 2 (about 3 minutes)."
  $CLI setup
fi

if [ "$SKIP_AUTH" -eq 0 ]; then
  if [ -f "$HOME/.strapline/tokens.json" ]; then
    echo "Already signed in (~/.strapline/tokens.json exists). Run '$CLI auth' to sign in again."
  else
    say "Signing in to WHOOP (your browser will open)"
    $CLI auth
  fi
fi

if [ "$SKIP_CLAUDE" -eq 0 ]; then
  say "Adding Strapline to Claude Desktop"
  $CLI claude-config add
fi

say "Health check"
$CLI doctor || true

cat <<EOF

Done. Next steps:
  1. Quit Claude Desktop completely (Cmd+Q) and reopen it.
  2. Ask: "Give me my WHOOP daily summary."
  3. Optional: add the skills in skills/ to Claude (see docs/setup.md, "Skills").

Handy commands:
  $CLI doctor      check everything
  $CLI auth        sign in to WHOOP again
EOF
