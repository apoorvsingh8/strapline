#!/usr/bin/env bash
# Zips each skill in skills/ so it can be uploaded in Claude Desktop or claude.ai
# (Settings > Capabilities > Skills > Upload). Output: dist/skills/<name>.zip
set -euo pipefail
cd "$(dirname "$0")/.."
command -v zip >/dev/null 2>&1 || { echo "zip is required" >&2; exit 1; }
mkdir -p dist/skills
for dir in skills/*/; do
  name="$(basename "$dir")"
  [ -f "$dir/SKILL.md" ] || continue
  rm -f "dist/skills/$name.zip"
  (cd skills && zip -qr "../dist/skills/$name.zip" "$name" -x '*.DS_Store')
  echo "dist/skills/$name.zip"
done
