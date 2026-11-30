import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";

it("keeps the header host independent of task data access and standalone preview files", async () => {
  for (const entry of await readdir("frontend/features/task-header", { recursive: true })) {
    if (!/\.tsx?$/.test(entry)) continue;
    const source = await readFile(join("frontend/features/task-header", entry), "utf8");
    assert.doesNotMatch(source, /from ["'][^"']*(?:features\/testing|\.\.\/testing\/|data\/|api\/|\.artifacts\/)/, entry);
    assert.doesNotMatch(source, /\bfetch\s*\(|\b(?:WebSocket|EventSource)\s*\(/, entry);
  }
  for (const entry of await readdir("frontend", { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(entry)) continue;
    const source = await readFile(join("frontend", entry), "utf8");
    assert.doesNotMatch(source, /(?:from\s*|import\s*\()["'][^"']*\.artifacts\//, entry);
  }
});

it("keeps notification infrastructure independent from business rules and business reports independent from DingTalk", async () => {
  for (const entry of await readdir("src/notifications", { recursive: true })) {
    if (!entry.endsWith(".ts")) continue;
    const text = await readFile(join("src/notifications", entry), "utf8");
    assert.doesNotMatch(text, /from ["'][^"']*(?:reporting|task-sync|zentao-webhook|publication-review|pipeline\/|git-push-formatter|release-formatter|notification-assembly)/, entry);
  }
  for (const directory of ["reporting", "task-sync", "pipeline", "zentao-webhook", "publication-review", "core"]) {
    for (const entry of await readdir(`src/${directory}`, { recursive: true })) {
      if (!entry.endsWith(".ts")) continue;
      const text = await readFile(join("src", directory, entry), "utf8");
      assert.doesNotMatch(text, /from ["'][^"']*(?:dingtalk\.js|channels\/dingtalk)/, `${directory}/${entry}`);
    }
  }
  for (const entry of await readdir("src/weekly-report", { recursive: true })) {
    if (!entry.endsWith(".ts")) continue;
    const text = await readFile(join("src/weekly-report", entry), "utf8");
    assert.doesNotMatch(text, /from ["'][^"']*(?:task-sync|reporting\/calendar)/, `weekly-report/${entry}`);
  }
});
