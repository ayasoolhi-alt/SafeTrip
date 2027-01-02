#!/bin/sh
set -eu

MODE="${1:-master}"

validate_username() {
  var_name="$1"
  val="$2"

  if [ -z "$val" ]; then
    echo "Erreur : variable d'environnement manquante : $var_name" >&2
    exit 1
  fi

  if [ "$val" = "default" ]; then
    echo "Erreur : $var_name ne peut pas valoir 'default'." >&2
    exit 1
  fi

  if ! VAL="$val" LC_ALL=C awk 'BEGIN { v = ENVIRON["VAL"]; exit (v ~ /^[A-Za-z0-9_.-]+$/ ? 0 : 1) }'; then
    echo "Erreur : $var_name contient des caractères non autorisés (autorisés : A-Z, a-z, 0-9, _, ., -)." >&2
    exit 1
  fi
}

validate_secret() {
  var_name="$1"
  val="$2"

  if [ -z "$val" ]; then
    echo "Erreur : variable d'environnement manquante : $var_name" >&2
    exit 1
  fi

  if VAL="$val" LC_ALL=C awk 'BEGIN { v = ENVIRON["VAL"]; exit (v ~ /[ \t\r\n\001-\037\177]/ ? 0 : 1) }'; then
    echo "Erreur : $var_name ne doit pas contenir d'espaces ni de caractères de contrôle." >&2
    exit 1
  fi
}

sha256_secret() {
  printf '%s' "$1" | sha256sum | awk '{ print $1 }'
}

render_template() {
  TEMPLATE_FILE="$1"
  OUT_FILE="$2"
  awk '
    function replace_all(str, pat, rep,   pos, out) {
      out = ""
      while ((pos = index(str, pat)) > 0) {
        out = out substr(str, 1, pos - 1) rep
        str = substr(str, pos + length(pat))
      }
      return out str
    }
    {
      line = $0
      sub(/\r$/, "", line)
      if (line ~ /^[ \t]*(#|$)/) {
        next
      }
      if (ENVIRON["REP_PAIRS"] != "") {
        n = split(ENVIRON["REP_PAIRS"], pairs, "\n")
        for (i = 1; i <= n; i++) {
          eq = index(pairs[i], "=")
          if (eq > 0) {
            k = substr(pairs[i], 1, eq - 1)
            v = substr(pairs[i], eq + 1)
            line = replace_all(line, k, v)
          }
        }
      }
      print line
    }
  ' "$TEMPLATE_FILE" > "$OUT_FILE"
}

if [ "$MODE" = "sentinel" ]; then
  TEMPLATE="/usr/local/etc/redis/sentinel.conf.template"
  CONF_FILE="/tmp/sentinel.conf"
  if [ ! -r "$TEMPLATE" ]; then
    echo "Erreur : modèle Sentinel introuvable : $TEMPLATE" >&2
    exit 1
  fi

  MASTER_NAME="${REDIS_MASTER_NAME:-safetrip-master}"
  MASTER_HOST="${REDIS_MASTER_HOST:-172.25.0.10}"
  SENTINEL_DATA_USER="${REDIS_SENTINEL_DATA_USER:-sentinel_ctrl}"
  validate_username "REDIS_MASTER_NAME" "$MASTER_NAME"
  validate_username "REDIS_SENTINEL_DATA_USER" "$SENTINEL_DATA_USER"
  validate_secret "REDIS_SENTINEL_PASSWORD" "${REDIS_SENTINEL_PASSWORD:-}"
  validate_secret "REDIS_SENTINEL_DATA_PASSWORD" "${REDIS_SENTINEL_DATA_PASSWORD:-}"

  REP_PAIRS="__REDIS_MASTER_NAME__=$MASTER_NAME
__REDIS_MASTER_HOST__=$MASTER_HOST
__REDIS_SENTINEL_PASSWORD__=$REDIS_SENTINEL_PASSWORD
__REDIS_SENTINEL_DATA_USER__=$SENTINEL_DATA_USER
__REDIS_SENTINEL_DATA_PASSWORD__=$REDIS_SENTINEL_DATA_PASSWORD"
  export REP_PAIRS

  (
    umask 077
    render_template "$TEMPLATE" "$CONF_FILE"
    if [ -n "${REDIS_SENTINEL_USER:-}" ]; then
      validate_username "REDIS_SENTINEL_USER" "$REDIS_SENTINEL_USER"
      SENTINEL_PASS_HASH=$(sha256_secret "$REDIS_SENTINEL_PASSWORD")
      printf 'sentinel sentinel-user %s\n' "$REDIS_SENTINEL_USER" >> "$CONF_FILE"
      printf 'user default off\n' >> "$CONF_FILE"
      printf 'user %s on #%s allcommands\n' "$REDIS_SENTINEL_USER" "$SENTINEL_PASS_HASH" >> "$CONF_FILE"
    fi
  )

  chown redis:redis "$CONF_FILE"
  chmod 600 "$CONF_FILE"
  exec docker-entrypoint.sh redis-sentinel "$CONF_FILE"
fi

# Mode master ou replica (nœuds de données Redis HA)
TEMPLATE="/usr/local/etc/redis/users.acl.template"
ACL_FILE="/tmp/users.acl"
CONF_FILE="/tmp/redis.conf"
if [ ! -r "$TEMPLATE" ]; then
  echo "Erreur : modèle ACL introuvable : $TEMPLATE" >&2
  exit 1
fi

validate_username "REDIS_USER" "${REDIS_USER:-}"
validate_username "REDIS_MONITOR_USER" "${REDIS_MONITOR_USER:-}"
validate_username "REDIS_REPL_USER" "${REDIS_REPL_USER:-}"
SENTINEL_DATA_USER="${REDIS_SENTINEL_DATA_USER:-sentinel_ctrl}"
validate_username "REDIS_SENTINEL_DATA_USER" "$SENTINEL_DATA_USER"

if [ "$REDIS_USER" = "$REDIS_MONITOR_USER" ] || [ "$REDIS_USER" = "$REDIS_REPL_USER" ] || [ "$REDIS_MONITOR_USER" = "$REDIS_REPL_USER" ] || [ "$SENTINEL_DATA_USER" = "$REDIS_USER" ] || [ "$SENTINEL_DATA_USER" = "$REDIS_MONITOR_USER" ] || [ "$SENTINEL_DATA_USER" = "$REDIS_REPL_USER" ]; then
  echo "Erreur : les noms d'utilisateurs ACL Redis HA doivent être distincts." >&2
  exit 1
fi

validate_secret "REDIS_PASSWORD" "${REDIS_PASSWORD:-}"
validate_secret "REDIS_MONITOR_PASSWORD" "${REDIS_MONITOR_PASSWORD:-}"
validate_secret "REDIS_REPL_PASSWORD" "${REDIS_REPL_PASSWORD:-}"
validate_secret "REDIS_SENTINEL_DATA_PASSWORD" "${REDIS_SENTINEL_DATA_PASSWORD:-}"

REDIS_PASSWORD_SHA256=$(sha256_secret "$REDIS_PASSWORD")
REDIS_MONITOR_PASSWORD_SHA256=$(sha256_secret "$REDIS_MONITOR_PASSWORD")
REDIS_REPL_PASSWORD_SHA256=$(sha256_secret "$REDIS_REPL_PASSWORD")
SENTINEL_DATA_PASSWORD_SHA256=$(sha256_secret "$REDIS_SENTINEL_DATA_PASSWORD")

REP_PAIRS="__REDIS_USER__=$REDIS_USER
__REDIS_PASSWORD_SHA256__=$REDIS_PASSWORD_SHA256
__REDIS_MONITOR_USER__=$REDIS_MONITOR_USER
__REDIS_MONITOR_PASSWORD_SHA256__=$REDIS_MONITOR_PASSWORD_SHA256
__REDIS_REPL_USER__=$REDIS_REPL_USER
__REDIS_REPL_PASSWORD_SHA256__=$REDIS_REPL_PASSWORD_SHA256"
export REP_PAIRS

(
  umask 077
  render_template "$TEMPLATE" "$ACL_FILE"
  printf 'user %s on #%s resetkeys resetchannels &__sentinel__:hello -@all +ping +info +role +auth +hello +quit +client +multi +exec +publish +subscribe +unsubscribe +psubscribe +punsubscribe +replicaof +slaveof +config|get +config|set +config|rewrite\n' "$SENTINEL_DATA_USER" "$SENTINEL_DATA_PASSWORD_SHA256" >> "$ACL_FILE"

  cat <<EOF > "$CONF_FILE"
bind 0.0.0.0
port 6379
protected-mode no
dir /data
appendonly yes
aclfile $ACL_FILE
masteruser $REDIS_REPL_USER
masterauth $REDIS_REPL_PASSWORD
replica-announce-port 6379
EOF

  if [ "$MODE" = "replica" ]; then
    REPLICA_IP="${REDIS_ANNOUNCE_IP:-172.25.0.11}"
    MASTER_HOST="${REDIS_MASTER_HOST:-172.25.0.10}"
    printf 'replica-announce-ip %s\n' "$REPLICA_IP" >> "$CONF_FILE"
    printf 'replicaof %s 6379\n' "$MASTER_HOST" >> "$CONF_FILE"
  else
    MASTER_IP="${REDIS_ANNOUNCE_IP:-172.25.0.10}"
    printf 'replica-announce-ip %s\n' "$MASTER_IP" >> "$CONF_FILE"
  fi
)

chown redis:redis "$ACL_FILE" "$CONF_FILE"
chmod 600 "$ACL_FILE" "$CONF_FILE"

exec docker-entrypoint.sh redis-server "$CONF_FILE"
