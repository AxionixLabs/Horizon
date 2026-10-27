import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { BugCreatedPayload } from "./payload.js";
import { bugStepsText } from "./steps.js";
import { bugSummaryText } from "./insights.js";

/** One creation event per request; stable BUG identity supports an upsert in the receiving flow. */
export function bugConnectorPayload(event: DomainEvent<BugCreatedPayload>): Record<string, unknown> {
  const { bug, productName, projectId, projectName, group, creatorName, assigneeName, assigneeUserId, assigneeUserIdStatus,
    steps, aiSummary, action, priorityChanged, comment, operationContent, url } = event.payload;
  const instance = createHash("sha256").update(new URL(".", url).href).digest("hex");
  return { schemaVersion: 1, source: "zentao", eventType: event.type === "zentao_bug_updated" ? "bug.updated" : "bug.created",
    eventId: event.id, occurredAt: event.occurredAt,
    recordKey: `zentao:${instance}:bug:${bug.id}`, bugId: bug.id, productId: bug.product, productName, group,
    projectId: projectId ?? null, projectName: projectName ?? "", title: bug.title,
    status: bug.status, statusText: bug.status === "active" ? "未解决" : bug.status === "closed" ? "已关闭"
      : bug.resolution === "fixed" ? "待回归" : bug.resolution === "postponed" ? "延期" : "其他已解决",
    resolution: bug.resolution, priority: bug.priority ? `P${bug.priority}` : "", severity: bug.severity || null,
    action: action ?? "opened", priorityChanged: priorityChanged ?? null, comment: comment ?? "", operationContent: operationContent ?? "",
    creatorName: creatorName || "姓名未获取", assigneeName: assigneeName || (bug.ownerAccount || bug.owner ? "姓名未获取" : "未指派"),
    assigneeUserId: assigneeUserId ?? "", assigneeUserIdStatus: assigneeUserIdStatus ?? "not_requested",
    stepsText: bugStepsText(steps), aiStatus: aiSummary?.status ?? "not_requested", aiSummaryText: bugSummaryText(aiSummary),
    aiSuggestionsText: "", // Retain the legacy field for existing connector mappings; checks are no longer generated.
    aiFailureReason: aiSummary?.status === "unavailable" ? aiSummary.reason : "", bugUrl: url };
}
