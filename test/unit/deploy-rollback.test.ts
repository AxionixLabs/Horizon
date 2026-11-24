import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve, join, delimiter } from "node:path";
import { promisify } from "node:util";
import { it } from "node:test";

const run = promisify(execFile);
const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/bash";
const shellPath = (path: string) => process.platform === "win32" ? path.replace(/\\/g, "/").replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`) : path;

it("stages configuration before activation and restores both image and configuration when readiness fails", { timeout: 30_000 }, async () => {
  await access(bash);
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
    case "$*" in *checkDeployment*)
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
if [ "$1" = tag ] && [ "$3" = relayhub-api ]; then echo "$2" > "$DEPLOY_TEST_STATE/image"; fi
exit 0
`);
    for (const name of ["flock", "chown", "sleep"]) await executable(name, "#!/bin/sh\nexit 0\n");
    await executable("nginx", `#!/bin/sh
if [ "$1" = -T ]; then echo "# configuration file $DEPLOY_NGINX_CONFIG_DIR/notification.conf:"; fi
exit 0
`);
    await executable("curl", `#!/bin/sh
cat >/dev/null
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = -o ]; then shift; output="$1"; fi
  shift
done
printf '%s' '{"error":"Invalid log submission field: body"}' > "$output"
if [ "$DEPLOY_TEST_MODE" = proxy-failure ]; then printf 413; else printf 400; fi
`);
    for (const mode of ["success", "build-failure", "configuration-failure", "health-failure", "authentication-failure", "proxy-failure"]) {
      const live = join(root, `${mode}-live`), stage = join(root, `${mode}-stage`);
      await mkdir(live); await mkdir(stage);
      const nginxDirectory = join(root, `${mode}-nginx`);
      await mkdir(nginxDirectory);
      const oldProxy = "server {\n    client_max_body_size 2m;\n    location / {\n        proxy_pass http://127.0.0.1:8000;\n    }\n}\n";
      await writeFile(join(nginxDirectory, "notification.conf"), oldProxy);
      await cp(resolve("deploy"), join(stage, "deploy"), { recursive: true });
      await writeFile(join(live, ".env"), "SETTING=old\n");
      await writeFile(join(live, "docker-compose.yml"), "old-compose\n");
      await writeFile(join(stage, ".env"), "SETTING=new\n");
      await writeFile(join(stage, "docker-compose.yml"), "new-compose\n");
      const execution = run(bash, ["-c", 'export PATH="$1:$PATH"; exec sh "$2" "$3" "$4" "$5"', "deploy-test", shellPath(bin),
        shellPath(resolve("deploy/remote-deploy.sh")), shellPath(live), shellPath(stage), `test-${mode}`], {
        timeout: 15_000,
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`, DEPLOY_TEST_MODE: mode,
          DEPLOY_TEST_STATE: shellPath(state), DEPLOY_HEALTH_ATTEMPTS: "2", DEPLOY_NGINX_CONFIG_DIR: shellPath(nginxDirectory) },
      });
      if (mode === "success") {
        await execution;
        assert.equal(await readFile(join(live, ".env"), "utf8"), "SETTING=new\n");
        const manifest = JSON.parse(await readFile(join(live, ".deployments/current.json"), "utf8"));
        assert.equal(manifest.releaseId, "test-success");
        assert.match(manifest.configurationSha256, /^[a-f0-9]{64}$/);
        assert.match(await readFile(join(nginxDirectory, "notification.conf"), "utf8"), /client_max_body_size 220m;/);
      } else {
        await assert.rejects(execution);
        assert.equal(await readFile(join(live, ".env"), "utf8"), "SETTING=old\n");
        assert.equal(await readFile(join(live, "docker-compose.yml"), "utf8"), "old-compose\n");
        assert.equal(await readFile(join(nginxDirectory, "notification.conf"), "utf8"), oldProxy);
        if (["health-failure", "authentication-failure", "proxy-failure"].includes(mode)) {
          assert.match(await readFile(join(state, "image"), "utf8"), new RegExp(`before-test-${mode}`));
        }
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
