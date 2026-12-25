#!/bin/sh
set -eu
umask 077

ACTION="${1:?apply or restore is required}"
BACKUP_DIR="${2:?Backup directory is required}"

restore() {
  [ -f "$BACKUP_DIR/target" ] || return 0
  target="$(cat "$BACKUP_DIR/target")"
  if [ -f "$BACKUP_DIR/previous.conf" ]; then
    cp -p "$BACKUP_DIR/previous.conf" "$target"
  elif [ -f "$BACKUP_DIR/created" ]; then
    rm -f -- "$target"
  fi
  nginx -t && nginx -s reload
}

if [ "$ACTION" = restore ]; then restore; exit; fi
[ "$ACTION" = apply ] || { echo '[ERROR] Unknown Nginx operation.' >&2; exit 1; }
SOURCE_CONFIG="${3:?Repository Nginx configuration is required}"
CONFIG_DIR="${4:-/etc/nginx/conf.d}"
command -v nginx >/dev/null 2>&1 || { echo '[ERROR] Nginx is required for the public upload endpoint.' >&2; exit 1; }
limit="$(awk '$1 == "client_max_body_size" { gsub(/;/, "", $2); print $2 }' "$SOURCE_CONFIG")"
printf '%s\n' "$limit" | grep -Eq '^[1-9][0-9]*[mM]$' || { echo '[ERROR] Invalid repository upload limit.' >&2; exit 1; }
[ "$(printf '%s\n' "$limit" | wc -l)" -eq 1 ] || exit 1
nginx -t

# Preserve live authentication directives and update only known Iris download rules.
target=""
for candidate in "$CONFIG_DIR/platform.conf" "$CONFIG_DIR/notification.conf"; do
  [ -f "$candidate" ] || continue
  [ -z "$target" ] || { echo '[ERROR] Multiple platform proxy configurations exist; refusing an ambiguous update.' >&2; exit 1; }
  target="$candidate"
done
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
[ ! -e "$BACKUP_DIR/target" ] || { echo '[ERROR] Nginx backup already exists.' >&2; exit 1; }
if [ -n "$target" ]; then
  nginx -T 2>/dev/null | grep -Fxq "# configuration file $target:" || { echo '[ERROR] Platform proxy configuration is not loaded by Nginx.' >&2; exit 1; }
  grep -Eq '^[[:space:]]*proxy_pass[[:space:]]+http://(127\.0\.0\.1:8000|[A-Za-z0-9_]+);' "$target" || { echo '[ERROR] Unexpected platform proxy upstream.' >&2; exit 1; }
  [ "$(grep -Ec '^[[:space:]]*server[[:space:]]*\{' "$target")" -eq 1 ] || { echo '[ERROR] Expected one platform virtual host.' >&2; exit 1; }
  cp -p "$target" "$BACKUP_DIR/previous.conf"
else
  target="$CONFIG_DIR/platform.conf"
  touch "$BACKUP_DIR/created"
fi
printf '%s\n' "$target" > "$BACKUP_DIR/target"
temporary="$(mktemp "$CONFIG_DIR/.platform-upload.XXXXXX")"
changed=false
cleanup() {
  result=$?
  trap - EXIT
  rm -f -- "$temporary"
  if [ "$result" -ne 0 ] && [ "$changed" = true ]; then
    echo '[INFO] Restoring the previous Nginx configuration.' >&2
    restore || echo '[ERROR] Nginx rollback needs attention.' >&2
  fi
  exit "$result"
}
trap cleanup EXIT
if [ -f "$BACKUP_DIR/previous.conf" ]; then
  cp -p "$BACKUP_DIR/previous.conf" "$temporary"
  awk -v limit="$limit" '
    NR == FNR {
      if ($1 == "location" && $2 == "^~" && $3 == "/iris/") capture = 1
      if (capture) {
        block = block $0 ORS
        if (index($0, "if ($uri !~ ^/iris/(")) rule = $0
        if ($1 == "}") capture = 0
      }
      next
    }
    { lines[++n] = $0 }
    $1 == "location" && index($0, "/iris/") { has_iris = 1 }
    $1 == "location" && $2 == "^~" && $3 == "/iris/" { iris = 1 }
    iris && $1 == "}" { iris = 0 }
    iris && index($0, "if ($uri !~ ^/iris/(releases|themes|assets|configs)/) { return 404; }") {
      lines[n] = rule
    }
    END {
      if (!rule || capture) exit 1
      for (i = 1; i <= n; i++) {
        if (lines[i] ~ /^[[:space:]]*client_max_body_size[[:space:]]/) continue
        print lines[i]
        if (lines[i] ~ /^[[:space:]]*server[[:space:]]*\{/) {
          print "    client_max_body_size " limit ";"
          if (!has_iris) printf "%s", block
        }
      }
    }
  ' "$SOURCE_CONFIG" "$BACKUP_DIR/previous.conf" > "$temporary"
else
  cp "$SOURCE_CONFIG" "$temporary"
fi
# Keep live auth rules while using a neutral internal variable prefix. The
# protocol remains unchanged.
sed -Ei 's/[[:alnum:]_]+_zentao_authorization/platform_zentao_authorization/g' "$temporary"
changed=true
mv -f -- "$temporary" "$target"
nginx -t
nginx -T 2>/dev/null | grep -Fxq "# configuration file $target:" || { echo '[ERROR] Updated Platform proxy configuration is not loaded.' >&2; exit 1; }
nginx -s reload
echo "[OK] Active platform proxy upload limit: $limit."
