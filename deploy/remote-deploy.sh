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

generate_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

if [ ! -f .env ]; then
  umask 077
  POSTGRES_PASSWORD="$(generate_secret 24)"
  REDIS_PASSWORD="$(generate_secret 24)"
  ADMIN_API_KEY="$(generate_secret 32)"
  cat > .env <<EOF
APP_ENV=production
APP_PORT=8000
POSTGRES_DB=notifications
POSTGRES_USER=relayhub
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
REDIS_PASSWORD=$REDIS_PASSWORD
ADMIN_API_KEY=$ADMIN_API_KEY
WEBHOOK_MAX_AGE_SECONDS=300
WORKER_CONCURRENCY=5
DELIVERY_TIMEOUT_MS=10000
MAX_ATTEMPTS=5
RETRY_BASE_MS=1000
EOF
  chmod 600 .env
  echo "[INFO] Generated production secrets in $DEPLOY_DIR/.env"
else
  echo "[INFO] Preserving existing $DEPLOY_DIR/.env"
fi

mkdir -p postgres/data redis/data

echo "[INFO] Pulling infrastructure images..."
docker compose pull postgres redis

echo "[INFO] Building RelayHub images..."
docker compose build api worker

echo "[INFO] Removing existing RelayHub containers..."
docker compose down --remove-orphans

echo "[INFO] Starting PostgreSQL, Redis, and API with new containers..."
docker compose up -d postgres redis api

echo "[INFO] Waiting for the API health check..."
attempt=0
until docker compose exec -T api node -e \
  "fetch('http://127.0.0.1:8000/health').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))" \
  >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "[ERROR] API did not become healthy. Container status:" >&2
    docker compose ps
    echo "[ERROR] Recent API logs:" >&2
    docker compose logs --tail=100 api
    exit 1
  fi
  sleep 2
done

echo "[INFO] Starting worker with a new container..."
docker compose up -d worker

docker compose ps
echo "[OK] RelayHub is healthy at http://127.0.0.1:8000/health"
echo "[INFO] Read ADMIN_API_KEY with: grep '^ADMIN_API_KEY=' '$DEPLOY_DIR/.env'"
