import { it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { IrisKey } from "../../src/ai-settings/iris-key.js";
import { IrisLab } from "../../src/ai-settings/iris-lab.js";
import { IrisSettingsService } from "../../src/ai-settings/iris-service.js";
import { MemoryIrisRepository } from "../../src/ai-settings/iris-repository.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { productKeys } from "../../src/zentao-bugs-events/client.js";
import type { AiTextRequest } from "../../src/ai/types.js";
import type { LogSubmissionRecord } from "../../src/zentao-bugs-events/types.js";
import { aiConfig } from "../helpers/ai-fixture.js";

function setup() {
  const repository = new MemoryIrisRepository();
  const service = new IrisSettingsService(repository, aiConfig, async () => [{ id: "home", name: "Home", status: "active" }],
    new IrisKey(randomBytes(32)));
  const history = new InMemoryLogSubmissionRepository();
  const calls: AiTextRequest[] = [];
  const lab = new IrisLab(service, { async generate(input) {
    calls.push(input as AiTextRequest);
    return { model: "demo", apiStyle: "responses", id: "response", text: JSON.stringify({
      title: "亮度未同步", steps: ["调整亮度"], actualResult: "页面未变化", expectedResult: "亮度同步",
      suspectedCause: "待确认", summary: "显示异常", assignedTo: "", pri: 3, severity: 3,
      confidence: 0.6, applicationProbability: 0.5, applicationAttributionReason: "缺少证据",
      evidenceLineNumbers: [], attributionEvidenceLineNumbers: [], competingCauses: [], warnings: [],
    }) };
  } }, aiConfig, history);
  return { repository, service, lab, history, calls };
}

it("preserves independent templates on legacy saves and previews the selected draft without generating", async () => {
  const { service, lab, calls } = setup();
  const template = { id: "light", name: "灯光", productID: 88, productName: "全新产品", platform: "iOS",
    titlePrefix: "【灯光】", pri: 2, assignedTo: "owner", enabled: true, prompt: "检查灯光状态" };
  const saved = await service.update({ ...await service.read(), ticketTemplates: [template] });
  for (const invalid of [[template, template], [{ ...template, productID: 0 }], [{ ...template, pri: 5 }]]) {
    await assert.rejects(service.update({ ...saved, ticketTemplates: invalid }), /独立模板/);
  }
  const legacy = await service.update({ ...saved, ticketTemplates: undefined });
  assert.deepEqual(legacy.ticketTemplates, [template]);
  const body = { action: "preview", revision: legacy.revision, mode: "manual_review", templateId: "light", prompt: "控制失败" };
  const result = await lab.run({ ...body, draft: { ...legacy, ticketTemplates: [{ ...template, prompt: "检查连接状态" }] } });
  assert.match(JSON.stringify(result), /检查连接状态/);
  assert.doesNotMatch(JSON.stringify(result), /检查灯光状态/);
  assert.equal(calls.length, 0);
  await service.update({ ...legacy, ticketTemplates: [] });
  assert.deepEqual((await service.read()).ticketTemplates, []);
});

it("keeps the key encrypted and write-only, preserving both it and custom instructions on older saves", async () => {
  const { repository, service } = setup();
  const key = randomBytes(24).toString("hex");
  const initial = await service.read();
  const saved = await service.update({ ...initial, apiKey: key, ai_system_prompts: { ...initial.ai_system_prompts, manual_review: "自定义" } });
  assert.equal(saved.keySource, "custom");
  assert.ok(!JSON.stringify([saved, await repository.read(), await service.read()]).includes(key));
  assert.ok(!JSON.stringify(await service.read()).includes("encryptedKey"));
  const legacy = { revision: saved.revision, ai_service: saved.ai_service, ai_project_prompt_templates: {} };
  const updated = await service.update(legacy);
  assert.equal(updated.ai_system_prompts.manual_review, "自定义");
  assert.equal((await service.resolve("Home", productKeys))?.profile.apiKey, key);
  await assert.rejects(service.update({ ...updated, apiKey: "bad\nkey" }), /密钥格式/);
  await service.update({ ...updated, apiKey: null });
  assert.equal((await service.resolve("Home", productKeys))?.profile.apiKey, undefined);
});

it("previews masked inputs without generation, runs an isolated comparison, and checks connectivity", async () => {
  const { service, calls, lab, history } = setup();
  const saved = await service.update({ ...await service.read(),
    ai_project_prompt_templates: { home: [{ name: "Home", id: "one", prompt: "原始项目配置" }] } });
  const sample = { revision: saved.revision, mode: "ai_one_click", project: "Home",
    prompt: "安卓开发：张三\n电话 13800000000\nAuthorization: Bearer hidden-value", log: "password=do-not-copy",
    images: [{ mediaType: "image/png", contentBase64: "iVBORw0KGgo=" }],
    draft: { ...saved, ai_system_prompts: { ...saved.ai_system_prompts, ai_one_click: "草稿指令" } } };
  const view = await lab.run({ ...sample, action: "preview" });
  assert.equal(calls.length, 0);
  assert.doesNotMatch(JSON.stringify(view), /张三|13800000000|hidden-value|do-not-copy|iVBOR/);
  assert.match(JSON.stringify(view), /草稿指令/);
  await assert.rejects(lab.run({ ...sample, revision: 0, action: "run" }), /配置已更新/);
  await assert.rejects(lab.run({ ...sample, images: [{ mediaType: "image/png", contentBase64: "abcd" }], action: "run" }), /截图/);
  const result = await lab.run({ ...sample, action: "compare" });
  assert.equal(calls.length, 2);
  assert.ok(calls[0]?.instructions?.startsWith(saved.ai_system_prompts.ai_one_click));
  assert.ok(calls[1]?.instructions?.startsWith("草稿指令"));
  for (const call of calls) assert.match(call.instructions ?? "", /assignedTo 输出约束/);
  assert.equal(calls[0]?.input, calls[1]?.input);
  assert.match(calls[0]!.input, /原始项目配置/);
  assert.equal(calls[0]?.images?.length, 1);
  assert.match(JSON.stringify(result), /亮度未同步/);
  await lab.run({ action: "test", revision: saved.revision });
  assert.equal(calls.length, 3);
  assert.equal(await history.count(), 0);
  assert.equal((await service.read()).revision, saved.revision);
});

it("separates pending reviews and analysis failures from creation success, and never mutates prior submissions", async () => {
  const { lab, history, calls } = setup();
  const record: LogSubmissionRecord = { submissionId: "old", receivedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:02.000Z", source: { severity: 3, pri: 3, productName: "Home", submissionSource: "manual_review" },
    sha256: "", attachments: [], prompt: { targetApplication: "Home", content: "调整亮度", sha256: "", openedBuild: ["trunk"] },
    status: "analyzed", decisionStatus: "awaiting_confirmation" };
  await history.save(record);
  await history.save({ ...record, submissionId: "ok", outcome: { action: "create_bug", bugId: 8, title: "test", bugUrl: "", attachments: [] },
    attempts: [{ id: "a", number: 1, status: "failed", operation: "analyze", queuedAt: record.receivedAt,
      queueDeadlineAt: record.receivedAt, failure: { stage: "analysis", code: "ai_upstream_failed", message: "private",
        retryable: true, diagnostics: { httpStatus: 503, requestId: "req_abcdef0123456789" } } }] });
  const matched = await lab.history(new URLSearchParams("days=0&q=req_abcdef0123456789"));
  assert.equal(matched.items[0]?.diagnostics?.[0]?.httpStatus, 503);
  assert.equal(matched.failed, 0);
  for (const stage of ["analysis", "creation"] as const) await history.save({ ...record, submissionId: stage, status: "failed",
    failure: { stage, code: stage === "analysis" ? "ai_timeout" : "zentao_bug_creation_failed", retryable: true, message: "private" } });
  const page = await lab.history(new URLSearchParams("days=0"));
  assert.deepEqual([page.total, page.created, page.creationFailed, page.failed, page.averageMs], [4, 1, 1, 2, 2000]);
  assert.doesNotMatch(JSON.stringify(page), /private|调整亮度/);
  assert.equal((await lab.history(new URLSearchParams("days=0&q=ai_timeout"))).total, 1);
  await lab.run({ id: "old", action: "run", revision: 0 });
  assert.match(calls[0]!.input, /调整亮度/);
  assert.deepEqual(await history.read("old"), record);
});
