#!/bin/sh
set -eu

KEYFILE="/data/configdb/mongo-keyfile"

mkdir -p /data/configdb
if [ ! -s "$KEYFILE" ]; then
  (
    umask 077
    head -c 512 /dev/urandom | base64 | tr -d '\n' > "$KEYFILE.tmp"
    printf '\n' >> "$KEYFILE.tmp"
    mv "$KEYFILE.tmp" "$KEYFILE"
  )
fi

chown mongodb:mongodb "$KEYFILE"
chmod 400 "$KEYFILE"

exec docker-entrypoint.sh "$@"
