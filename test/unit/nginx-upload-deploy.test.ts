import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { it } from "node:test";

const run = promisify(execFile);
const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/bash";
const shellPath = (path: string) => process.platform === "win32"
  ? path.replace(/\\/g, "/").replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`) : path;

it("synchronizes the loaded proxy while preserving webhook rules and restores failed updates", { timeout: 30_000 }, async () => {
  await access(bash);
  const root = await mkdtemp(resolve(".artifacts/nginx-test-"));
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "nginx"), `#!/bin/sh
if [ "$1" = -T ]; then
  [ "$NGINX_TEST_MODE" = unloaded ] || echo "# configuration file $NGINX_TEST_TARGET:"
fi
if grep -q 'client_max_body_size 220m;' "$NGINX_TEST_TARGET" 2>/dev/null; then
  [ "$NGINX_TEST_MODE:$1" != invalid:-t ] || exit 1
  [ "$NGINX_TEST_MODE:$1" != reload-failure:-s ] || exit 1
fi
exit 0
`, { mode: 0o755 });
  const original = "server {\n    listen 80;\n    client_max_body_size 2m;\n    location = /webhook {\n"
    + "        proxy_set_header Authorization \"Bearer test-only\";\n        proxy_pass http://127.0.0.1:8000;\n    }\n"
    + "    location / {\n        client_max_body_size 2m;\n        proxy_pass http://127.0.0.1:8000;\n    }\n}\n";
  try {
    for (const mode of ["success", "invalid", "reload-failure", "unloaded", "ambiguous", "fresh"]) {
      const directory = join(root, mode), backup = join(root, `${mode}-backup`);
      await mkdir(directory);
      const target = join(directory, mode === "fresh" ? "relayhub.conf" : "notification.conf");
      if (mode !== "fresh") await writeFile(target, original);
      if (mode === "ambiguous") await writeFile(join(directory, "relayhub.conf"), original);
      const execute = (action: "apply" | "restore") => run(bash, ["-c",
        'export PATH="$1:$PATH"; exec sh "$2" "$3" "$4" "$5" "$6"', "nginx-test", shellPath(bin),
        shellPath(resolve("deploy/sync-nginx-upload.sh")), action, shellPath(backup),
        shellPath(resolve("deploy/nginx/relayhub.conf")), shellPath(directory)], {
        env: { ...process.env, NGINX_TEST_MODE: mode, NGINX_TEST_TARGET: shellPath(target) }, timeout: 10_000,
      });
      if (["success", "fresh"].includes(mode)) {
        await execute("apply");
        const configured = await readFile(target, "utf8");
        assert.equal(configured.match(/client_max_body_size/g)?.length, 1);
        assert.match(configured, /client_max_body_size 220m;/);
        if (mode === "success") {
          assert.match(configured, /proxy_set_header Authorization "Bearer test-only";/);
          assert.equal(configured.match(/proxy_pass http:\/\/127\.0\.0\.1:8000;/g)?.length, 2);
        }
        await execute("restore");
        if (mode === "fresh") await assert.rejects(access(target));
        else assert.equal(await readFile(target, "utf8"), original);
      } else {
        await assert.rejects(execute("apply"));
        assert.equal(await readFile(target, "utf8"), original);
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
