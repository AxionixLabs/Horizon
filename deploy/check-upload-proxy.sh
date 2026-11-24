#!/bin/sh
set -eu
umask 077

# A deliberately invalid JSON body reaches the parser, never AI, persistence or ZenTao.
response="$(mktemp)"
trap 'rm -f -- "$response"' EXIT
status="$(head -c 3145728 /dev/zero | tr '\000' ' ' | curl --max-time 30 -sS \
  -X POST -H 'Content-Type: application/json' --data-binary @- \
  -o "$response" -w '%{http_code}' http://127.0.0.1/submissions)"
[ "$status" = 400 ] && grep -Fq 'Invalid log submission field: body' "$response" || {
  echo "[ERROR] The 3 MiB proxy probe did not reach the submission parser (HTTP $status)." >&2
  exit 1
}
echo '[OK] The 3 MiB BUG upload probe reached application validation without creating a submission.'
