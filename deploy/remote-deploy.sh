#!/bin/sh
set -eu

DEPLOY_DIR="${1:-/service/relayhub}"
cd "$DEPLOY_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker is not installed on the server." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "[ERROR] Docker Compose v2 is not installed on the server." >&2
  exit 1
fi

if [ ! -f .env ]; then
  echo "[ERROR] $DEPLOY_DIR/.env does not exist." >&2
  echo "[ERROR] Configure the local .env and deploy again." >&2
  exit 1
else
  echo "[INFO] Using uploaded $DEPLOY_DIR/.env"
fi

for key in DINGTALK_ACCESS_TOKEN DINGTALK_SECRET; do
  if ! grep -q "^${key}=..*" .env; then
    echo "[ERROR] $key is missing or empty in $DEPLOY_DIR/.env" >&2
    exit 1
  fi
done

mkdir -p redis/data
chown -R 999:1000 redis/data
chmod 750 redis/data

echo "[INFO] Building RelayHub images..."
docker compose build api

echo "[INFO] Starting PostgreSQL, Redis, webhook relay, and notification worker..."
if ! docker compose up -d postgres redis api worker; then
  echo "[ERROR] RelayHub services failed during startup. Container status:" >&2
  docker compose ps --all >&2 || true
  echo "[ERROR] Recent service logs:" >&2
  docker compose logs --tail=100 postgres redis api worker >&2 || true
  exit 1
fi

echo "[INFO] Waiting for the API health check..."
attempt=0
until docker compose exec -T api node -e \
  "Promise.all([fetch('http://127.0.0.1:8000/health').then(r => { if (!r.ok) throw new Error('health') }), fetch('http://127.0.0.1:8000/api/v1/storage/status').then(async r => { const storage = await r.json(); if (!r.ok || !storage.ready) throw new Error('storage') }), fetch('http://127.0.0.1:8000/api/v1/notifications/queue').then(async r => { const queue = await r.json(); if (!r.ok || !queue.ready || queue.workers < 1) throw new Error('queue') })]).catch(() => process.exit(1))" \
  >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "[ERROR] API did not become healthy. Container status:" >&2
    docker compose ps
    echo "[ERROR] Recent service logs:" >&2
    docker compose logs --tail=100 postgres redis api worker
    exit 1
  fi
  sleep 2
done

if [ -z "$(docker compose ps --status running --quiet worker)" ]; then
  echo "[ERROR] Notification worker is not running." >&2
  docker compose logs --tail=100 worker >&2 || true
  exit 1
fi

docker compose ps
echo "[OK] RelayHub is healthy at http://127.0.0.1:8000/health"
echo "[OK] Webhook URL: http://127.0.0.1:8000/webhook"
