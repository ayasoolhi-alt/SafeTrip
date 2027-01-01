#!/bin/sh
set -eu

TEMPLATE="/usr/local/etc/redis/users.acl.template"
ACL_FILE="/tmp/users.acl"

if [ ! -r "$TEMPLATE" ]; then
  echo "Erreur : modèle ACL introuvable ou illisible : $TEMPLATE" >&2
  exit 1
fi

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

validate_and_hash_password() {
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

  printf '%s' "$val" | sha256sum | awk '{ print $1 }'
}

validate_username "REDIS_USER" "${REDIS_USER:-}"
validate_username "REDIS_MONITOR_USER" "${REDIS_MONITOR_USER:-}"
validate_username "REDIS_REPL_USER" "${REDIS_REPL_USER:-}"

if [ "$REDIS_USER" = "$REDIS_MONITOR_USER" ] || [ "$REDIS_USER" = "$REDIS_REPL_USER" ] || [ "$REDIS_MONITOR_USER" = "$REDIS_REPL_USER" ]; then
  echo "Erreur : REDIS_USER, REDIS_MONITOR_USER et REDIS_REPL_USER doivent être distincts." >&2
  exit 1
fi

REDIS_PASSWORD_SHA256=$(validate_and_hash_password "REDIS_PASSWORD" "${REDIS_PASSWORD:-}")
REDIS_MONITOR_PASSWORD_SHA256=$(validate_and_hash_password "REDIS_MONITOR_PASSWORD" "${REDIS_MONITOR_PASSWORD:-}")
REDIS_REPL_PASSWORD_SHA256=$(validate_and_hash_password "REDIS_REPL_PASSWORD" "${REDIS_REPL_PASSWORD:-}")

export REDIS_PASSWORD_SHA256 REDIS_MONITOR_PASSWORD_SHA256 REDIS_REPL_PASSWORD_SHA256

(
  umask 077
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
      line = replace_all(line, "__REDIS_USER__", ENVIRON["REDIS_USER"])
      line = replace_all(line, "__REDIS_PASSWORD_SHA256__", ENVIRON["REDIS_PASSWORD_SHA256"])
      line = replace_all(line, "__REDIS_MONITOR_USER__", ENVIRON["REDIS_MONITOR_USER"])
      line = replace_all(line, "__REDIS_MONITOR_PASSWORD_SHA256__", ENVIRON["REDIS_MONITOR_PASSWORD_SHA256"])
      line = replace_all(line, "__REDIS_REPL_USER__", ENVIRON["REDIS_REPL_USER"])
      line = replace_all(line, "__REDIS_REPL_PASSWORD_SHA256__", ENVIRON["REDIS_REPL_PASSWORD_SHA256"])
      print line
    }
  ' "$TEMPLATE" > "$ACL_FILE"
)

chown redis:redis "$ACL_FILE"
chmod 600 "$ACL_FILE"

exec docker-entrypoint.sh redis-server --appendonly yes --aclfile "$ACL_FILE" "$@"
