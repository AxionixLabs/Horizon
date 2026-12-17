import { it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseEnv } from "node:util";
import { rolePermissions } from "../../src/security/types.js";
import { moduleDestination, visibleModules } from "../../frontend/app/module-navigation.js";
import { resolvePage } from "../../frontend/app/modules.js";
import { aiEnvironment } from "../../frontend/features/iris/ai-settings.js";
import { exportSettings, importSettings, initial, pointer, readScene, restoreSettings, validate, verifyRelease } from "../../frontend/features/iris/model.js";

it("imports only managed fields and keeps a valid template selection", () => {
  const template = { id: "app", name: "App", prompt: "复现步骤" };
  const next = importSettings(initial, { ai_prompt_templates: [{ ...template, extra: true }], extra: true });
  assert.deepEqual(next, { ...initial, ai_prompt_templates: [template], ai_last_prompt_template_id: "app" });
  assert.throws(() => importSettings(initial, { ai_prompt_templates: [template, template] }));
  assert.throws(() => importSettings(initial, { startup_enabled: "false" }));
});

it("restricts Iris routes and sidebar to settings editors", () => {
  assert.equal(resolvePage({ hash: "#iris", search: "" }), "iris");
  for (const permissions of [[], rolePermissions(["member"]), rolePermissions(["admin"])]) {
    assert.equal(moduleDestination("iris", permissions), undefined);
    assert.equal(visibleModules(permissions).some(m => m.id === "iris"), false);
  }
  assert.equal(moduleDestination("iris", rolePermissions(["super_admin"])), "#iris");
});

it("keeps project prompt templates separate and excludes API keys from saved and exported settings", () => {
  const prompt = { id: "bug", name: "缺陷", prompt: "记录复现步骤" };
  const legacy = { ...initial, startup_enabled: true };
  Reflect.deleteProperty(legacy, "ai_service");
  Reflect.deleteProperty(legacy, "ai_project_prompt_templates");
  const restored = restoreSettings(legacy);
  assert.equal(restored.startup_enabled, true);
  const next = importSettings(restored, {
    ai_service: { AI_MODEL: "example-model", AI_API_KEY: "test-key-only" },
    ai_project_prompt_templates: { mobile: [prompt], web: [{ ...prompt, prompt: "记录浏览器" }] },
  });
  const output = exportSettings(next);
  assert.equal(JSON.stringify(next).includes("test-key-only"), false);
  assert.equal(JSON.stringify(output).includes("test-key-only"), false);
  assert.deepEqual(next.ai_project_prompt_templates.mobile, [prompt]);
  assert.equal(next.ai_project_prompt_templates.web?.[0]?.prompt, "记录浏览器");
  assert.throws(() => importSettings(next, { ai_project_prompt_templates: { mobile: [prompt, prompt] } }));
  assert.throws(() => importSettings(next, { ai_service: { AI_BASE_URL: "https://example.org/?key=test" } }));
  assert.equal(Object.hasOwn(parseEnv(aiEnvironment(next.ai_service, "")), "AI_API_KEY"), false);
  assert.equal(parseEnv(aiEnvironment(next.ai_service, "test-key#value")).AI_API_KEY, "test-key#value");
});

it("checks client settings and only extracts theme metadata", () => {
  validate(initial);
  for (const patch of [{ ai_prompt_templates: [] }, { clipboard_history_limit: 501 }, { scene_theme: "missing" },
    { submission_recording_radius_seconds: 8 }, { ai_submission_hotkey: "ctrl+ctrl+b" }]) {
    assert.throws(() => validate({ ...initial, ...patch }));
  }
  const scene = { id: "coast", name: "海岛", version: "4.0.0" };
  assert.throws(() => readScene(scene));
  assert.deepEqual(readScene({ ...scene, format: "iris-theme", schemaVersion: 5, assets: {} }), { ...scene, enabled: true });
});

it("checks original bytes for both files and exports a reversible recommendation", async () => {
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const meta = { updateAvailable: true, latestVersion: "1.2.3", downloadUrl: "Iris.zip",
    size: 3, sha256: digest("abc"), mandatory: false, releaseNotes: ["改进"] };
  const raw = JSON.stringify(meta, null, 2);
  const file = new File([raw], "Version.json");
  const zip = new File(["abc"], "Iris.zip");
  assert.deepEqual(pointer(await verifyRelease(file, zip)), { enabled: true, version: "1.2.3",
    manifest: "1.2.3/Version.json", metadataSha256: digest(raw) });
  assert.deepEqual(pointer(), { enabled: false });
  await assert.rejects(verifyRelease(file, new File(["abd"], zip.name)), /SHA-256/);
  await assert.rejects(verifyRelease(file, new File(["abc"], "wrong.zip")), /文件名/);
  await assert.rejects(verifyRelease(new File([raw.replace("1.2.3", "1.2.3-beta")], file.name), zip));
});
