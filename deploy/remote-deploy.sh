#!/bin/sh
set -eu
umask 077

DEPLOY_DIR="${1:?Deployment directory is required}"
STAGE_DIR="${2:?Staged archive directory is required}"
RELEASE_ID="${3:?Release ID is required}"
case "$RELEASE_ID" in ''|*[!a-zA-Z0-9._-]*) echo '[ERROR] Invalid release ID.' >&2; exit 1 ;; esac
case "$DEPLOY_DIR" in /*) ;; *) echo '[ERROR] Deployment directory must be absolute.' >&2; exit 1 ;; esac
case "$STAGE_DIR" in /*) ;; *) echo '[ERROR] Stage directory must be absolute.' >&2; exit 1 ;; esac
[ "$DEPLOY_DIR" != / ] && [ "$STAGE_DIR" != / ] && [ "$DEPLOY_DIR" != "$STAGE_DIR" ] || exit 1
for tool in docker flock sha256sum; do command -v "$tool" >/dev/null 2>&1 || { echo "[ERROR] $tool is required." >&2; exit 1; }; done
docker compose version >/dev/null
mkdir -p "$DEPLOY_DIR"
DEPLOY_DIR="$(cd "$DEPLOY_DIR" && pwd -P)"
STAGE_DIR="$(cd "$STAGE_DIR" && pwd -P)"
[ "$DEPLOY_DIR" != "$STAGE_DIR" ] || exit 1
exec 9>"$DEPLOY_DIR/.deploy.lock"
flock -n 9 || { echo '[ERROR] Another deployment is running.' >&2; exit 1; }

cd "$DEPLOY_DIR"
BACKUP_DIR="$DEPLOY_DIR/.deployments/$RELEASE_ID"
[ ! -e "$BACKUP_DIR" ] || { echo '[ERROR] Release already exists.' >&2; exit 1; }
mkdir -p "$BACKUP_DIR"
chmod 700 "$DEPLOY_DIR/.deployments" "$BACKUP_DIR"

# The live environment is untouched until the new image and configuration pass preflight.
[ -f "$STAGE_DIR/.env" ] || { echo '[ERROR] The staged deployment must contain an environment file.' >&2; exit 1; }
chmod 600 "$STAGE_DIR/.env"
previous_image=""
if [ -f docker-compose.yml ]; then previous_image="$(docker compose images -q api | head -n 1)"; fi
if [ -n "$previous_image" ]; then docker tag "$previous_image" "platform-api:before-$RELEASE_ID"; fi
set --
for item in .env docker-compose.yml Dockerfile package.json package-lock.json tsconfig.json .dockerignore src deploy; do
  if [ -e "$item" ]; then set -- "$@" "$item"; fi
done
if [ "$#" -gt 0 ]; then tar -czf "$BACKUP_DIR/previous-runtime.tar.gz" "$@"; fi
switched=false
nginx_switched=false

basic_health() {
  # Run against the restored image too, which may predate authenticated deployment checks.
  docker compose exec -T api node --input-type=module -e "
    const base = 'http://127.0.0.1:8000'; let cookie;
    const request = (path, options = {}) => fetch(base + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(3000) });
    try {
      const username = process.env.AUTH_BOOTSTRAP_USERNAME, password = process.env.AUTH_BOOTSTRAP_PASSWORD;
      if (username && password) {
        const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
        if (!login.ok) throw Error('login');
        cookie = login.headers.get('set-cookie')?.split(';')[0];
        if (!cookie) throw Error('session');
      }
      const read = async path => { const response = await request(path, { headers: cookie ? { cookie } : {} }); if (!response.ok) throw Error('status'); return response.json(); };
      const [health, storage, queue] = await Promise.all([read('/health'), read('/api/v1/storage/status'), read('/api/v1/notifications/queue')]);
      if (health.status !== 'ok' || !storage.ready || !queue.ready || queue.workers < 1 || queue.paused) throw Error('readiness');
    } catch { process.exitCode = 1; }
    finally { if (cookie) { try { const response = await request('/api/v1/auth/logout', { method: 'POST', headers: { cookie } }); if (!response.ok) process.exitCode = 1; } catch { process.exitCode = 1; } } }
  " >/dev/null 2>&1
}
rollback() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    printf '\n  [ERROR] RELEASE FAILED  |  gate %s/07 %s  |  exit %s\n' "${phase_number:-00}" "${phase_name:-preflight}" "$result" >&2
  fi
  if [ "$result" -ne 0 ] && [ "$nginx_switched" = true ]; then
    sh "$STAGE_DIR/deploy/sync-nginx-upload.sh" restore "$BACKUP_DIR/nginx" || echo '[ERROR] Nginx rollback needs attention.' >&2
  fi
  if [ "$result" -ne 0 ] && [ "$switched" = true ]; then
    echo '  [RECOVERY] Restoring the previous image and configuration.' >&2
    if [ -f "$BACKUP_DIR/previous-runtime.tar.gz" ]; then tar -xzf "$BACKUP_DIR/previous-runtime.tar.gz" -C "$DEPLOY_DIR"; fi
    if [ -f "$DEPLOY_DIR/.env" ]; then chmod 600 "$DEPLOY_DIR/.env"; fi
    if [ -n "$previous_image" ]; then
      docker tag "platform-api:before-$RELEASE_ID" platform-api
      previous_service_image="$(awk '/^  api:/{in_api=1; next} in_api && /^[^ ]/{exit} in_api && /image:/{print $2; exit}' docker-compose.yml)"
      [ -z "$previous_service_image" ] || docker tag "platform-api:before-$RELEASE_ID" "$previous_service_image"
      if docker compose config --services | grep -qx 'zentao-bugs-events'; then
        docker compose up -d --no-deps api worker zentao-bugs-events || true
      else
        docker compose up -d --no-deps api worker || true
        compose_project="$(basename "$DEPLOY_DIR")"
        old_bugs_container="$(docker ps -aq --filter "label=com.docker.compose.project=$compose_project" \
          --filter label=com.docker.compose.service=zentao-bugs-events | head -n 1)"
        [ -z "$old_bugs_container" ] || docker rm -f "$old_bugs_container" >/dev/null 2>&1 || true
      fi
      attempt=0
      until basic_health; do
        attempt=$((attempt + 1))
        if [ "$attempt" -ge 15 ]; then echo '[ERROR] Previous version restored but health is not confirmed.' >&2; exit "$result"; fi
        sleep 2
      done
      echo '[OK] Previous image and configuration restored; health confirmed.' >&2
    else
      echo '[ERROR] Initial deployment failed; no previous image is available.' >&2
    fi
  fi
  case "$STAGE_DIR" in
    /tmp/platform-stage-*) rm -rf -- "$STAGE_DIR" ;;
  esac
  exit "$result"
}
trap rollback EXIT

# 展示层只消费真实阶段事件，不拦截 Docker / PostgreSQL 原始输出。
phase_number=0
phase_name=preflight
release_started="$(date +%s)"
phase_started="$release_started"
phase_done() {
  elapsed=$(( $(date +%s) - phase_started ))
  printf '  [OK] %s  (%ss)\n' "$phase_name" "$elapsed"
}
phase_begin() {
  phase_number="$1"
  phase_name="$2"
  phase_started="$(date +%s)"
  printf '\n  [%s/07] %s\n  ----------------------------------------------------------\n' "$phase_number" "$phase_name"
}
retry_wait() {
  printf '  [WAIT] %s · attempt %s/%s\n' "$1" "$2" "$3"
}
printf '\n  H O R I Z O N  /  REMOTE RELEASE\n  Release  %s\n  Gates    07 · verified in sequence\n' "$RELEASE_ID"
phase_begin 01 BUILD
echo "[INFO] Building release $RELEASE_ID..."
docker build --build-arg "RELEASE_ID=$RELEASE_ID" -t "platform-api:$RELEASE_ID" "$STAGE_DIR"
phase_done
phase_begin 02 PREFLIGHT
echo '[INFO] Validating staged configuration...'
# Compose resolves quoting, interpolation and service overrides exactly as it will at activation.
# Pass the resolved environment over stdin so credentials never enter arguments or log output.
docker compose --project-directory "$STAGE_DIR" -f "$STAGE_DIR/docker-compose.yml" config --format json |
  docker run --rm -i --network none "platform-api:$RELEASE_ID" node --input-type=module -e "
    import {loadConfig} from './dist/config.js';
    try {
      let input = ''; for await (const chunk of process.stdin) input += chunk;
      const environment = JSON.parse(input).services.api.environment;
      for (const [key, value] of Object.entries(environment)) {
        if (value === null) delete process.env[key]; else process.env[key] = String(value);
      }
      loadConfig(); console.log('Configuration valid');
    } catch { console.error('Staged Compose configuration is invalid'); process.exitCode = 1; }
  "

phase_done
phase_begin 03 ACTIVATE
switched=true
# Runtime data and prior deployment backups are never included in the uploaded archive.
tar -C "$STAGE_DIR" -cf - . | tar -C "$DEPLOY_DIR" -xf -
chmod 600 "$DEPLOY_DIR/.env"
docker tag "platform-api:$RELEASE_ID" platform-api
mkdir -p redis/data
chown -R 999:1000 redis/data
chmod 750 redis/data

for service in postgres redis; do
  if [ -z "$(docker compose ps --status running --quiet "$service")" ]; then docker compose up -d "$service"; fi
done
phase_done
phase_begin 04 MIGRATE
echo '[INFO] Applying phone loan database migration...'
attempt=0
until docker compose exec -T postgres pg_isready -U platform -d platform >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 20 ]; then echo '[ERROR] PostgreSQL was not ready for the phone loan migration.' >&2; exit 1; fi
  retry_wait PostgreSQL "$attempt" 20
  sleep 2
done
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/phone-loans.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/phone-loans-unified-fields.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/device-assets.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/device-asset-serials-fk.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/device-asset-imeis.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/phone-loan-asset-indexes.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/device-asset-clients.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/device-asset-client-realnames.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/asset-administrators.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/ai-workflows.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/ai-capability-settings.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/ai-capability-prompts.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/ai-capability-presets.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/iris-ai-settings.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/personal-work-facts.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/plants.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/zentao-submissions.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/zentao-submission-stats.sql"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U platform -d platform < "$STAGE_DIR/deploy/sql/zentao-submission-groups.sql"
phase_done
phase_begin 05 READINESS
docker compose up -d --no-deps --remove-orphans api worker

echo '[INFO] Checking API, storage, worker, recovery and configured producers...'
attempt=0
while :; do
  health_result=0
  docker compose exec -T api node --input-type=module -e "
    import {checkDeployment, DeploymentAuthenticationError, deploymentFailureMessage} from './dist/deployment/health.js';
    try { await checkDeployment('http://127.0.0.1:8000', process.argv[1], { username: process.env.AUTH_BOOTSTRAP_USERNAME, password: process.env.AUTH_BOOTSTRAP_PASSWORD }); }
    catch (error) { console.error(deploymentFailureMessage(error)); process.exitCode = error instanceof DeploymentAuthenticationError ? 2 : 1; }
  " "$RELEASE_ID" || health_result=$?
  [ "$health_result" -ne 0 ] || break
  # Invalid credentials and denied permissions cannot recover through polling.
  if [ "$health_result" -eq 2 ]; then echo '[ERROR] Deployment authentication failed.' >&2; exit 1; fi
  attempt=$((attempt + 1))
  if [ "$attempt" -ge "${DEPLOY_HEALTH_ATTEMPTS:-30}" ]; then
    echo '[ERROR] Deployment readiness check failed.' >&2
    docker compose ps --all >&2 || true
    exit 1
  fi
  retry_wait readiness "$attempt" "${DEPLOY_HEALTH_ATTEMPTS:-30}"
  sleep 2
done
docker compose exec -T api node -e "fetch('http://127.0.0.1:8000/api/v1/runtime').then(r=>r.json()).then(v=>{if(!Array.isArray(v.modules)||!v.modules.includes('zentao-bugs-events'))process.exit(1)}).catch(()=>process.exit(1))" \
  >/dev/null 2>&1 || { echo '[ERROR] ZenTao BUG intake is not registered on the main API.' >&2; exit 1; }

phase_done
phase_begin 06 PROXY
config_sha="$(sha256sum .env | cut -d ' ' -f 1)"
echo '[INFO] Synchronizing the active Nginx upload limit...'
nginx_switched=true
sh "$STAGE_DIR/deploy/sync-nginx-upload.sh" apply "$BACKUP_DIR/nginx" "$STAGE_DIR/deploy/nginx/platform.conf" "${DEPLOY_NGINX_CONFIG_DIR:-/etc/nginx/conf.d}"
echo '[INFO] Checking uploads through the public proxy...'
attempt=0
until sh "$STAGE_DIR/deploy/check-upload-proxy.sh"; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 5 ]; then echo '[ERROR] Public BUG upload endpoint failed its proxy check.' >&2; exit 1; fi
  retry_wait proxy "$attempt" 5
  sleep 1
done
phase_done
phase_begin 07 SEAL
printf '{"releaseId":"%s","image":"platform-api:%s","configurationSha256":"%s","deployedAt":"%s"}\n'   "$RELEASE_ID" "$RELEASE_ID" "$config_sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$BACKUP_DIR/release.json"
cp "$BACKUP_DIR/release.json" "$DEPLOY_DIR/.deployments/current.json"
docker compose ps
phase_done
printf '\n  +----------------------------------------------------------+\n  [OK] RELEASE ONLINE  ·  %s\n  Gates  07/07  |  Elapsed %ss\n  +----------------------------------------------------------+\n' "$RELEASE_ID" "$(( $(date +%s) - release_started ))"
echo "[OK] Release $RELEASE_ID is healthy."
