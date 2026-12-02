import assert from "node:assert/strict";
import { it } from "node:test";
import { AiSettingsService } from "../../src/ai-settings/service.js";
import { InMemoryAiSettingsRepository } from "../../src/ai-settings/repository.js";
import type { AiCapabilityDefinition } from "../../src/ai-settings/types.js";

const capability = (id: string, available = true): AiCapabilityDefinition => ({ id, name: id, description: "Test capability", category: "内容起草", available: () => available });
it("keeps registered AI capabilities independently opt-in and retains persisted switches across hosts", async () => {
  const repository = new InMemoryAiSettingsRepository(), definitions = [capability("overtime.draft"), capability("weekly.summary")];
  const service = new AiSettingsService(repository, definitions);
  assert.equal((await service.list()).length, 2); assert.equal(await service.isEnabled("overtime.draft"), false);
  await service.update("overtime.draft", { enabled: true, revision: 0 });
  assert.equal(await service.isEnabled("weekly.summary"), false);
  const restarted = new AiSettingsService(repository, definitions); assert.equal(await restarted.isEnabled("overtime.draft"), true);
  assert.equal(await new AiSettingsService(repository, [capability("overtime.draft", false)]).isEnabled("overtime.draft"), false);
  const list = await restarted.list(); assert.equal(list[0]!.enabled, true); assert.equal(list[0]!.revision, 1);
});
it("rejects unknown capabilities, malformed writes and stale changes without overwriting settings", async () => {
  const service = new AiSettingsService(new InMemoryAiSettingsRepository(), [capability("overtime.draft")]);
  for (const input of [null, [], {}, { enabled: "true", revision: 0 }, { enabled: true, revision: -1 }, { enabled: true, revision: .5 }, { enabled: true, revision: 0, apiKey: "forbidden" }]) {
    await assert.rejects(service.update("overtime.draft", input), /配置格式无效/);
  }
  await assert.rejects(service.update("unknown", { enabled: true, revision: 0 }), /尚未接入/);
  await assert.rejects(service.isEnabled("unknown"), /尚未接入/);
  const writes = await Promise.allSettled([service.update("overtime.draft", { enabled: true, revision: 0 }), service.update("overtime.draft", { enabled: false, revision: 0 })]);
  assert.equal(writes.filter(result => result.status === "fulfilled").length, 1); assert.equal(await service.isEnabled("overtime.draft"), true);
  await assert.rejects(service.update("overtime.draft", { enabled: false, revision: 0 }), /其他窗口/);
  await service.update("overtime.draft", { enabled: false, revision: 1 }); assert.equal(await service.isEnabled("overtime.draft"), false);
});
it("validates registrations and fails closed on unavailable storage", async () => {
  const repository = new InMemoryAiSettingsRepository();
  assert.throws(() => new AiSettingsService(repository, [capability("duplicate"), capability("duplicate")]));
  assert.throws(() => new AiSettingsService(repository, [capability("../secret")]));
  const service = new AiSettingsService({ get: async () => { throw new Error("storage unavailable"); }, save: async () => undefined }, [capability("overtime.draft")]);
  await assert.rejects(service.isEnabled("overtime.draft"), /storage unavailable/);
});
it("persists editable prompts, preserves them on toggle, and rejects missing or oversized prompts", async () => {
  const service = new AiSettingsService(new InMemoryAiSettingsRepository(), [{ ...capability("overtime.draft"), supportsPrompt: true }]);
  await assert.rejects(service.update("overtime.draft", { enabled: true, revision: 0 }), /先填写/);
  await assert.rejects(service.update("overtime.draft", { enabled: true, revision: 0, prompt: "x".repeat(8001) }), /8000/);
  await service.update("overtime.draft", { enabled: true, revision: 0, prompt: " 简短自然，优先写具体动作。 " });
  assert.equal(await service.writingPrompt("overtime.draft"), "简短自然，优先写具体动作。");
  await service.update("overtime.draft", { enabled: false, revision: 1 });
  assert.equal(await service.writingPrompt("overtime.draft"), "简短自然，优先写具体动作。");
  await service.update("overtime.draft", { enabled: false, revision: 2, prompt: "多项工作合并为短句。" });
  assert.equal(await service.isEnabled("overtime.draft"), false);
});
