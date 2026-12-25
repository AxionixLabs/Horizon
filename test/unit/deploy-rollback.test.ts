import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { promisify } from "node:util";
import { it } from "node:test";

const run = promisify(execFile);
const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/bash";
const shellPath = (path: string) => process.platform === "win32" ? path.replace(/\\/g, "/").replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`) : path;

const modes = ["success", "build-failure", "configuration-failure", "migration-failure", "workflow-migration-failure", "ai-settings-migration-failure", "ai-prompts-migration-failure", "ai-presets-migration-failure", "facts-migration-failure", "plants-migration-failure", "stats-migration-failure", "health-failure", "authentication-failure", "proxy-failure"] as const;
const failureOutput = {
  "build-failure": /Building release/,
  "configuration-failure": /Validating staged configuration/,
  "migration-failure": /Phone loan migration rejected by the test database/,
  "workflow-migration-failure": /Workflow migration rejected by the test database/,
  "ai-settings-migration-failure": /AI settings migration rejected by the test database/,
  "ai-prompts-migration-failure": /AI prompts migration rejected by the test database/,
  "ai-presets-migration-failure": /AI presets migration rejected by the test database/,
  "facts-migration-failure": /Personal facts migration rejected by the test database/,
  "stats-migration-failure": /Iris statistics migration rejected/,
  "plants-migration-failure": /Plant migration rejected by the test database/,
  "health-failure": /Deployment readiness check failed/,
  "authentication-failure": /Deployment authentication failed/,
  "proxy-failure": /Public BUG upload endpoint failed/,
};

async function checkDeployment(mode: typeof modes[number]): Promise<void> {
  await access(bash);
  await mkdir(resolve(".artifacts"), { recursive: true });
  const root = await mkdtemp(resolve(".artifacts/deploy-test-"));
  const bin = join(root, "bin"), state = join(root, "state");
  await mkdir(bin); await mkdir(state);
  const executable = async (name: string, content: string) => writeFile(join(bin, name), content, { mode: 0o755 });
  try {
    await executable("docker", `#!/bin/sh
case "$1 $2" in
  "compose version") exit 0 ;;
  "compose --project-directory") echo '{"services":{"api":{"environment":{"QA_REPORT_ENABLED":"true"}}}}'; exit 0 ;;
  "compose images") echo image-old; exit 0 ;;
  "compose ps") echo container-id; exit 0 ;;
  "compose exec")
    case "$*" in *'postgres psql'*)
      migration="$(cat)"
      case "$migration" in
        *'CREATE TABLE IF NOT EXISTS phone_loan_assets'*)
          echo phone-loans >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = migration-failure ]; then echo 'Phone loan migration rejected by the test database.' >&2; exit 1; fi ;;
        *'unified-asset-fields-migration'*)
          echo asset-fields >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS device_asset_serials'*)
          echo device-assets >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'ALTER TABLE device_asset_serials'*)
          echo device-asset-serials-fk >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS device_asset_imeis'*)
          echo device-asset-imeis >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE INDEX IF NOT EXISTS phone_loan_assets_category_idx'*)
          echo phone-loan-asset-indexes >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS device_asset_client_settings'*)
          echo device-asset-clients >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'ALTER TABLE device_asset_client_settings'*)
          echo device-asset-client-realnames >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS auth_group_seeds'*)
          echo asset-administrators >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS workflow_runs'*)
          echo workflows >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = workflow-migration-failure ]; then echo 'Workflow migration rejected by the test database.' >&2; exit 1; fi ;;
        *'CREATE TABLE IF NOT EXISTS ai_capability_settings'*)
          echo ai-settings >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = ai-settings-migration-failure ]; then echo 'AI settings migration rejected by the test database.' >&2; exit 1; fi ;;
        *'ALTER TABLE ai_capability_settings'*)
          echo ai-prompts >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = ai-prompts-migration-failure ]; then echo 'AI prompts migration rejected by the test database.' >&2; exit 1; fi ;;
        *'INSERT INTO ai_capability_settings'*)
          echo ai-presets >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = ai-presets-migration-failure ]; then echo 'AI presets migration rejected by the test database.' >&2; exit 1; fi ;;
        *'CREATE TABLE IF NOT EXISTS iris_ai_settings'*)
          echo iris-ai-settings >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE INDEX IF NOT EXISTS release_testing_evidence_personal_activity'*)
          echo personal-facts >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = facts-migration-failure ]; then echo 'Personal facts migration rejected by the test database.' >&2; exit 1; fi ;;
        *'CREATE TABLE IF NOT EXISTS zentao_log_submissions'*)
          echo submissions >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE OR REPLACE FUNCTION zentao_assign_group'*)
          echo submission-groups >> "$DEPLOY_TEST_STATE/migrations" ;;
        *'CREATE TABLE IF NOT EXISTS zentao_submission_stats'*)
          echo submission-stats >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = stats-migration-failure ]; then echo "Iris statistics migration rejected" >&2; exit 1; fi ;;
        *'CREATE TABLE IF NOT EXISTS plants'*)
          echo plants >> "$DEPLOY_TEST_STATE/migrations"
          if [ "$DEPLOY_TEST_MODE" = plants-migration-failure ]; then echo 'Plant migration rejected by the test database.' >&2; exit 1; fi ;;
        *) exit 1 ;;
      esac
      exit 0 ;;
    *checkDeployment*)
      if [ "$DEPLOY_TEST_MODE" = authentication-failure ]; then exit 2; fi
      [ "$DEPLOY_TEST_MODE" != health-failure ]; exit $? ;;
    esac
    exit 0 ;;
  "compose up") exit 0 ;;
esac
if [ "$1" = build ]; then [ "$DEPLOY_TEST_MODE" != build-failure ]; exit $?; fi
if [ "$1" = run ]; then
  input="$(cat)"
  [ "$DEPLOY_TEST_MODE" != configuration-failure ] && [ "$input" = '{"services":{"api":{"environment":{"QA_REPORT_ENABLED":"true"}}}}' ]
  exit $?
fi
if [ "$1" = tag ] && [ "$3" = platform-api ]; then echo "$2" > "$DEPLOY_TEST_STATE/image"; fi
exit 0
`);
    for (const name of ["flock", "chown", "sleep"]) await executable(name, "#!/bin/sh\nexit 0\n");
    await executable("nginx", `#!/bin/sh
if [ "$1" = -T ]; then echo "# configuration file $DEPLOY_NGINX_CONFIG_DIR/notification.conf:"; fi
exit 0
`);
    await executable("curl", `#!/bin/sh
if [ "$DEPLOY_TEST_MODE" = proxy-failure ]; then
  echo 413 >> "$DEPLOY_TEST_STATE/proxy-status"
  printf 413
  exit 0
fi
cat >/dev/null
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = -o ]; then shift; output="$1"; fi
  shift
done
printf '%s' '{"error":"Invalid log submission field: body"}' > "$output"
printf 400
`);
    const live = join(root, "live"), stage = join(root, "stage"), nginxDirectory = join(root, "nginx");
    await mkdir(live); await mkdir(stage); await mkdir(nginxDirectory);
    const oldProxy = "server {\n    client_max_body_size 2m;\n    location / {\n        proxy_pass http://127.0.0.1:8000;\n    }\n}\n";
    await writeFile(join(nginxDirectory, "notification.conf"), oldProxy);
    await cp(resolve("deploy"), join(stage, "deploy"), { recursive: true });
    await writeFile(join(live, ".env"), "SETTING=old\n");
    await writeFile(join(live, "docker-compose.yml"), "old-compose\n");
    await writeFile(join(stage, ".env"), "SETTING=new\n");
    await writeFile(join(stage, "docker-compose.yml"), "new-compose\n");
    const execution = run(bash, ["-c", 'export PATH="$1:/usr/bin:/bin"; exec sh "$2" "$3" "$4" "$5"', "deploy-test", shellPath(bin),
      shellPath(resolve("deploy/remote-deploy.sh")), shellPath(live), shellPath(stage), `test-${mode}`], {
      // The five proxy probes and rollback start extra MSYS processes on Windows.
      timeout: process.platform === "win32" && mode === "proxy-failure" ? 60_000 : 30_000,
      env: { ...process.env, DEPLOY_TEST_MODE: mode, DEPLOY_TEST_STATE: shellPath(state),
        DEPLOY_HEALTH_ATTEMPTS: "2", DEPLOY_NGINX_CONFIG_DIR: shellPath(nginxDirectory) },
    });
    if (mode === "success") {
      const { stdout } = await execution;
      assert.deepEqual([...stdout.matchAll(/\[(\d{2})\/07\] (\w+)/g)].map(match => match[2]), ["BUILD", "PREFLIGHT", "ACTIVATE", "MIGRATE", "READINESS", "PROXY", "SEAL"]);
      assert.match(stdout, /RELEASE ONLINE/);
      assert.match(stdout, /Gates  07\/07/);
      assert.doesNotMatch(stdout, /\x1b/);
      assert.equal(await readFile(join(live, ".env"), "utf8"), "SETTING=new\n");
      const manifest = JSON.parse(await readFile(join(live, ".deployments/current.json"), "utf8"));
      assert.equal(manifest.releaseId, "test-success");
      assert.equal(await readFile(join(state, "migrations"), "utf8"), "phone-loans\nasset-fields\ndevice-assets\ndevice-asset-serials-fk\ndevice-asset-imeis\nphone-loan-asset-indexes\ndevice-asset-clients\ndevice-asset-client-realnames\nasset-administrators\nworkflows\nai-settings\nai-prompts\nai-presets\niris-ai-settings\npersonal-facts\nplants\nsubmissions\nsubmission-stats\nsubmission-groups\n");
      assert.match(manifest.configurationSha256, /^[a-f0-9]{64}$/);
      assert.match(await readFile(join(nginxDirectory, "notification.conf"), "utf8"), /client_max_body_size 220m;/);
    } else {
      await assert.rejects(execution, (error: Error & { code?: number; signal?: string | null; stdout?: string; stderr?: string }) => {
        assert.equal(error.code, 1, error.message);
        assert.equal(error.signal, null);
        assert.match(`${error.stdout}\n${error.stderr}`, failureOutput[mode]);
        assert.match(error.stderr ?? "", /RELEASE FAILED.*gate/);
        assert.doesNotMatch(error.stdout ?? "", /RELEASE ONLINE/);
        return true;
      });
      assert.equal(await readFile(join(live, ".env"), "utf8"), "SETTING=old\n");
      assert.equal(await readFile(join(live, "docker-compose.yml"), "utf8"), "old-compose\n");
      assert.equal(await readFile(join(nginxDirectory, "notification.conf"), "utf8"), oldProxy);
      if (mode !== "build-failure" && mode !== "configuration-failure") {
        assert.match(await readFile(join(state, "image"), "utf8"), new RegExp(`before-test-${mode}`));
      }
      if (mode === "proxy-failure") assert.equal(await readFile(join(state, "proxy-status"), "utf8"), "413\n".repeat(5));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}

for (const mode of modes) {
  it(`stages or rolls back a release for ${mode}`, () => checkDeployment(mode));
}
