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

it("previews an unmatched local template using the resolved Home project for both sources", async () => {
  const { lab, service, history, calls } = setup();
  const saved = await service.update({ ...await service.read(), ai_project_prompt_templates: {
    home: [{ id: "home", name: "NeewerHome", prompt: "检查家庭设备连接" }],
  } });
  for (const submissionSource of ["ai_one_click", "manual_review"] as const) {
    await history.save({ submissionId: submissionSource, status: "analyzed", receivedAt: new Date().toISOString(),
      attachments: [], sha256: "", source: { submissionSource, templateName: "Neewer Home", severity: 3, pri: 3 },
      prompt: { content: "无法配对", targetApplication: "NEEWER Home", openedBuild: ["trunk"], sha256: "" } });
    const result = await lab.run({ action: "preview", revision: saved.revision, id: submissionSource });
    assert.match(JSON.stringify(result), /检查家庭设备连接/);
  }
  assert.equal(calls.length, 0);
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

it("groups usage before pagination and excludes retry attempts and anonymous identities from the relevant counts", async () => {
  const { lab, history } = setup();
  const receivedAt = "2026-12-23T16:00:00.000Z";
  const record: LogSubmissionRecord = { submissionId: "one", receivedAt, sha256: "", attachments: [],
    source: { submissionSource: "ai_one_click", productName: "Studio", severity: 3, pri: 3 },
    submitter: { account: "a", name: "张三" }, status: "analyzed", echo: true,
    outcome: { action: "create_bug", bugId: 42, title: "test", bugUrl: "", attachments: [] },
    attempts: ["manual1", "retry", "manual2"].map((requestHash, number) => ({
      id: String(number), number, operation: "reanalyze", status: "succeeded", requestHash,
      queuedAt: receivedAt, queueDeadlineAt: receivedAt, payload: "private" })) };
  await history.save(record);
  const other = { ...record, attempts: undefined, echo: false };
  await history.save({ ...other, submissionId: "two", submitter: { account: "b", name: "张三" } });
  await history.save({ ...other, submissionId: "three", submitter: { name: "张三" } });
  for (let i = 0; i < 15; i++) await history.save({ ...other, submissionId: "old" + i, submitter: undefined,
    outcome: undefined, decisionStatus: "awaiting_confirmation" });
  await history.save({ ...other, submissionId: "late", receivedAt: "2026-12-24T16:00:00.000Z" });
  await history.save({ ...other, submissionId: "early", receivedAt: "2026-12-23T15:59:59.999Z" });
  const range = "from=2026-12-24&to=2026-12-24&mode=ai_one_click";
  const page = await lab.history(new URLSearchParams(range + "&page=2"));
  assert.deepEqual([page.total, page.userCount, page.users.length, page.items.length], [18, 3, 4, 3]);
  assert.deepEqual([page.confirmed, page.automatic, page.pending, page.reanalysisCount], [1, 2, 15, 2]);
  assert.equal(page.conversionRate, 3 / 18);
  assert.equal(page.users.find(user => user.key === "account:a")?.reanalysisCount, 2);
  assert.equal(page.users.find(user => user.key === "unknown")?.pending, 15);
  const match = await lab.history(new URLSearchParams(range + "&submitter=account:a&creationMode=confirmed&project=Studio"));
  assert.deepEqual(match.items.map(row => row.bugId), [42]);
  assert.doesNotMatch(JSON.stringify(match), /private|manual1/);
  await assert.rejects(lab.history(new URLSearchParams("from=2026-02-29")));
});

it("counts a failed, expired and successful series as one converted submission without changing task counts", async () => {
  const { history, lab } = setup();
  const time = (hour: number) => new Date(Date.UTC(2026, 11, 24, hour)).toISOString();
  const sample = (hour: number): LogSubmissionRecord => ({
    submissionId: "task-" + hour, status: "analyzed", receivedAt: time(hour), completedAt: time(hour),
    submitter: { account: "alice" }, sha256: "a".repeat(64), attachments: [],
    source: { productID: 18, productName: "Home", severity: 3, pri: 3, submissionSource: "ai_one_click" },
  });
  await history.save({ ...sample(0), status: "failed" });
  await history.save({ ...sample(1), decisionStatus: "awaiting_confirmation", analysisExpiresAt: time(2) });
  const outcome = { action: "create_bug" as const, bugId: 42, title: "demo", bugUrl: "", attachments: [] };
  await history.save({ ...sample(3), outcome });
  const page = await lab.history(new URLSearchParams("days=0"));
  assert.deepEqual([page.total, page.independent, page.converted, page.conversionRate], [3, 1, 1, 1]);
  assert.deepEqual([page.restartedAfterFailure, page.restartedAfterExpiry, page.failed, page.expired], [1, 1, 1, 1]);
  assert.equal(page.users[0]?.conversionRate, 1);
  await history.save({ ...sample(4), status: "failed" });
  await history.save({ ...sample(5), submitter: { account: "bob" } });
  await history.save({ ...sample(6), submitter: undefined });
  await history.save({ ...sample(7), source: { ...sample(7).source, productID: 20 } });
  await history.save({ ...sample(8), sha256: "b".repeat(64) });
  await history.save({ ...sample(9), previousSubmissionId: "task-1", sha256: "c".repeat(64), outcome });
  await history.save(sample(30));
  const all = await lab.history(new URLSearchParams("days=0"));
  assert.deepEqual([all.total, all.independent, all.created, all.converted], [10, 7, 2, 1]);
  const group = await lab.history(new URLSearchParams("days=0&groupId=task-0"));
  assert.deepEqual(group.items.map(item => item.id), ["task-9", "task-3", "task-1", "task-0"]);
  assert.equal(group.conversionRate, 1);
  assert.equal((await lab.history(new URLSearchParams("from=2026-12-25&to=2026-12-25"))).independent, 1);
});
