#!/bin/sh
# Volumes are often mounted root-owned. Fix ownership of the data dir, then drop to the unprivileged "node" user.
set -e
DIR="${STRAPLINE_DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DIR"
  chown -R node:node "$DIR"
  chmod 700 "$DIR"
  exec su-exec node "$@"
fi
exec "$@"
