#!/bin/sh
set -eu

SHARED_KEYFILE="/shared-key/mongo-keyfile"
LOCAL_KEYFILE="/data/configdb/mongo-keyfile"

if [ ! -s "$SHARED_KEYFILE" ]; then
  echo "ERROR: Shared HA keyfile not found at $SHARED_KEYFILE" >&2
  exit 1
fi

mkdir -p /data/configdb
cp "$SHARED_KEYFILE" "$LOCAL_KEYFILE"
chown mongodb:mongodb "$LOCAL_KEYFILE"
chmod 400 "$LOCAL_KEYFILE"

exec docker-entrypoint.sh "$@"
