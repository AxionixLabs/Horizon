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
    const managed = await readFile(resolve("deploy/nginx/platform.conf"), "utf8");
    const previous = managed.replace("|tools|ios-pack", "").replace("proxy_buffering off;", "proxy_buffering off; # local");
    for (const mode of ["upgrade", "unchanged", "success", "invalid", "reload-failure", "unloaded", "ambiguous", "fresh"]) {
      const directory = join(root, mode), backup = join(root, `${mode}-backup`);
      await mkdir(directory);
      const target = join(directory, mode === "fresh" ? "platform.conf" : "notification.conf");
      const before = mode === "upgrade" ? previous : mode === "unchanged" ? managed : original;
      if (mode !== "fresh") await writeFile(target, before);
      if (mode === "ambiguous") await writeFile(join(directory, "platform.conf"), original);
      const execute = (action: "apply" | "restore") => run(bash, ["-c",
        'export PATH="$1:$PATH"; exec sh "$2" "$3" "$4" "$5" "$6"', "nginx-test", shellPath(bin),
        shellPath(resolve("deploy/sync-nginx-upload.sh")), action, shellPath(backup),
        shellPath(resolve("deploy/nginx/platform.conf")), shellPath(directory)], {
        env: { ...process.env, NGINX_TEST_MODE: mode, NGINX_TEST_TARGET: shellPath(target) }, timeout: 10_000,
      });
      if (["success", "fresh", "upgrade", "unchanged"].includes(mode)) {
        await execute("apply");
        const configured = await readFile(target, "utf8");
        assert.equal(configured.match(/client_max_body_size/g)?.length, 1);
        assert.match(configured, /client_max_body_size 220m;/);
        assert.equal(configured.split("location ^~ /iris/ {").length, 2);
        assert.ok(configured.includes("if ($request_method !~ ^(GET|HEAD)$) { return 405; }"));
        assert.ok(configured.includes("if ($uri !~ ^/iris/(releases|themes|assets|configs|tools|ios-pack)/) { return 404; }"));
        assert.ok(configured.includes("proxy_pass_request_headers off;"));
        assert.ok(configured.includes("proxy_set_header Range $http_range;"));
        if (mode === "upgrade") assert.ok(configured.includes("proxy_buffering off; # local"));
        if (mode === "success") {
          assert.match(configured, /proxy_set_header Authorization "Bearer test-only";/);
          assert.equal(configured.match(/proxy_pass http:\/\/127\.0\.0\.1:8000;/g)?.length, 2);
        }
        await execute("restore");
        if (mode === "fresh") await assert.rejects(access(target));
        else assert.equal(await readFile(target, "utf8"), before);
      } else {
        await assert.rejects(execute("apply"));
        assert.equal(await readFile(target, "utf8"), original);
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
