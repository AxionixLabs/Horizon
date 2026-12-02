import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createWorkflowFrameworkModule } from "../../src/workflows/module.js";

it("keeps the framework independent of real business modules, channels and agent internals", async () => {
  for (const name of await readdir("src/workflows")) {
    const source = await readFile(`src/workflows/${name}`, "utf8");
    assert.doesNotMatch(source, /from ["'][^"']*(?:release-testing|overtime|reporting|task-sync|zentao|notifications|channels|agent\/)/, name);
    assert.doesNotMatch(source, /\bfetch\s*\(|process\.env|setInterval\s*\(/, name);
    assert.doesNotMatch(source, /CREATE TABLE|ALTER TABLE|INSERT INTO (?:release_candidates|overtime_records)/, name);
  }
  for (const name of await readdir("src/core")) {
    assert.doesNotMatch(await readFile(`src/core/${name}`, "utf8"), /from ["'][^"']*workflows/, name);
  }
});

it("registers only an admin status route and cleans up without model, storage or business calls", async () => {
  const runtime = new RelayRuntime().register(createWorkflowFrameworkModule());
  let calls = 0;
  const remove = runtime.capabilities.register({ name: "ai.text.generate", description: "trap", access: "action", inputSchema: {}, execute: () => { calls++; throw new Error("unexpected model call"); } });
  await runtime.initialize();
  assert.deepEqual(await runtime.capabilities.invoke("workflows.status", {}), {
    version: 1, state: "unconfigured", executionEnabled: false, registeredWorkflows: 0, registeredActions: 0, modes: ["draft", "proposal"],
  });
  const route = runtime.http.resolve("GET", "/api/v1/workflows/status")!;
  assert.equal(route.access, "admin");
  assert.deepEqual(route.requiredPermissions, ["settings:read"]);
  assert.equal(runtime.http.resolve("POST", "/api/v1/workflows/runs"), undefined);
  assert.equal(calls, 0);
  await runtime.dispose(); remove();
  assert.equal(runtime.http.resolve("GET", "/api/v1/workflows/status"), undefined);
  await assert.rejects(runtime.capabilities.invoke("workflows.status", {}));
});
