import { randomUUID } from "node:crypto";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import type { EvidenceRecord, ReleaseTestingRepository } from "../../src/release-testing/types.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { AiTextRequest } from "../../src/ai/types.js";
import type { WorkFact } from "../../src/workflows/types.js";

export const draftUser: ApiPrincipal = { kind: "user", id: "account-a", displayName: "同名人员", roles: ["member"], groups: [], permissions: ["overtime:read", "management:read"] };
export async function seedPersonalActivity(repository: ReleaseTestingRepository, actorId = draftUser.id) {
  const service = new ReleaseTestingService(repository), project = await service.createProject({ name: `测试项目-${randomUUID()}`, owner: "测试人员" });
  const task = await service.createCandidate({ projectId: project.id, title: "登录流程验证", owner: "同名人员" });
  const evidence: EvidenceRecord = { id: randomUUID(), candidateId: task.id, kind: "task-change", title: "测试进度更新", stage: "test-running", createdAt: "2026-12-01T11:00:00.000Z",
    activity: { type: "progress", actor: { id: actorId, name: "同名人员" }, platform: "android", platformLabel: "Android",
      before: { stage: "test-running", stageLabel: "测试环境", status: "in-progress", percent: 20, blockers: [] },
      after: { stage: "test-running", stageLabel: "测试环境", status: "in-progress", percent: 80, blockers: [] } } };
  await repository.appendEvidence(evidence); return { task, evidence };
}
export function draftModelResult(request: AiTextRequest) {
  const data = JSON.parse(request.input) as { snapshot: { facts: WorkFact[] } };
  return { id: "fixture", model: "fixture", apiStyle: "responses" as const, text: JSON.stringify({
    content: { content: "整理 Android 登录流程测试进展，记录进度由 20% 更新至 80%。", outcome: "具体产物待本人补充" },
    evidenceIds: data.snapshot.facts.map(fact => fact.id), actions: [],
  }) };
}
