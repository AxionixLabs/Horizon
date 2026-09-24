import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import { publicationGroup, type PublicationGroup } from "../events/publication-project.js";

export interface PublicationReviewPayload {
  status: "pending" | "approved" | "rejected";
  group?: PublicationGroup;
  repository: string;
  requestId: string;
  snapshotId: string;
  url: string;
  counts: { modified: number; removed: number; added: number };
  examples: string[];
  occurredAt: string;
  actor?: string;
  reason?: string;
  aiSummary?: string;
  aiUnavailable?: boolean;
  reviewMode?: "ai" | "human";
  update?: { previousRequestId: string; counts: { added: number; modified: number; removed: number }; examples: string[] };
}

export class InvalidPublicationReviewError extends Error {}

export function normalizePublicationReview(input: unknown): DomainEvent<PublicationReviewPayload> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new InvalidPublicationReviewError("审核通知必须为对象。");
  }
  const value = input as Record<string, unknown>;
  const string = (key: string, maximum = 500): string => {
    const item = value[key];
    if (typeof item !== "string" || !item.trim() || item.length > maximum) {
      throw new InvalidPublicationReviewError(`审核字段无效：${key}`);
    }
    return item.trim();
  };
  const requestId = string("requestId", 32);
  const snapshotId = string("snapshotId", 27);
  const occurredAt = string("occurredAt", 40);
  if (!["pending", "approved", "rejected"].includes(String(value.status)) || !/^[a-f0-9]{32}$/.test(requestId)
    || !/^source-[a-f0-9]{20}$/.test(snapshotId) || !Number.isFinite(Date.parse(occurredAt))) {
    throw new InvalidPublicationReviewError("审核状态、批次、快照或时间格式无效。");
  }
  let url: URL;
  try { url = new URL(string("url", 2000)); }
  catch { throw new InvalidPublicationReviewError("审核链接无效。"); }
  let group: PublicationGroup | undefined;
  try { group = publicationGroup(value.group, url.pathname, "/admin/"); }
  catch { throw new InvalidPublicationReviewError("审核项目与管理链接不匹配。"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash
    || (!group && url.pathname !== "/admin/") || url.searchParams.size !== 1 || url.searchParams.get("review") !== requestId) {
    throw new InvalidPublicationReviewError("审核链接必须指向对应批次的管理页面。");
  }
  if (!value.counts || typeof value.counts !== "object" || Array.isArray(value.counts)) {
    throw new InvalidPublicationReviewError("审核变更数量无效。");
  }
  const counts = value.counts as Record<string, unknown>;
  for (const key of ["modified", "removed", "added"]) {
    if (!Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0 || Number(counts[key]) > 1_000_000) {
      throw new InvalidPublicationReviewError("审核变更数量无效。");
    }
  }
  if (Number(counts.modified) + Number(counts.removed) + Number(counts.added) < 1) {
    throw new InvalidPublicationReviewError("审核通知必须包含变更。");
  }
  if (!Array.isArray(value.examples) || value.examples.length > 5
    || value.examples.some(item => typeof item !== "string" || !item.trim() || item.length > 160)) {
    throw new InvalidPublicationReviewError("审核摘要最多包含五项，每项不超过 160 个字符。");
  }
  const payload: PublicationReviewPayload = {
    status: value.status as PublicationReviewPayload["status"], repository: string("repository"), requestId, snapshotId, occurredAt, url: url.href,
    counts: { modified: Number(counts.modified), removed: Number(counts.removed), added: Number(counts.added) },
    examples: value.examples.map(item => (item as string).trim()),
    ...(group ? { group } : {}),
  };
  if (payload.status !== "pending") payload.actor = string("actor", 64);
  if (payload.status === "rejected") payload.reason = string("reason", 1000);
  if (value.aiSummary !== undefined) payload.aiSummary = string("aiSummary", 2000);
  if (value.aiUnavailable !== undefined) {
    if (typeof value.aiUnavailable !== "boolean" || payload.status !== "pending") throw new InvalidPublicationReviewError("AI 审核状态无效。");
    payload.aiUnavailable = value.aiUnavailable;
  }
  if (value.reviewMode !== undefined) {
    if (value.reviewMode !== "ai" && value.reviewMode !== "human") throw new InvalidPublicationReviewError("审核方式无效。");
    if (value.reviewMode === "ai" && (payload.counts.removed > 0 || payload.status !== "approved")) {
      throw new InvalidPublicationReviewError("AI 不能批准移除操作。");
    }
    payload.reviewMode = value.reviewMode;
  }
  if (value.update !== undefined) {
    const update = value.update as Partial<NonNullable<PublicationReviewPayload["update"]>> | null;
    if (payload.status !== "pending" || !update || typeof update !== "object" || Array.isArray(update)
      || typeof update.previousRequestId !== "string" || !/^[a-f0-9]{32}$/.test(update.previousRequestId)
      || update.previousRequestId === requestId || !update.counts
      || ["added", "modified", "removed"].some(key => !Number.isSafeInteger(update.counts![key as keyof typeof update.counts])
        || Number(update.counts![key as keyof typeof update.counts]) < 0 || Number(update.counts![key as keyof typeof update.counts]) > 1_000_000)
      || !Array.isArray(update.examples) || update.examples.length > 2
      || update.examples.some(item => typeof item !== "string" || !item.trim() || item.length > 160)
      || update.counts.added + update.counts.modified + update.counts.removed < 1) {
      throw new InvalidPublicationReviewError("审核更新摘要无效。");
    }
    payload.update = { previousRequestId: update.previousRequestId,
      counts: { added: update.counts.added, modified: update.counts.modified, removed: update.counts.removed }, examples: update.examples };
  }
  return { ...publicationReviewIdentity(payload.repository, requestId, payload.status), type: "publication_review", source: "api",
    occurredAt, repository: payload.repository, payload };
}

export function publicationReviewIdentity(repository: string, requestId: string, status = "pending") {
  const dedupKey = `api:publication_review:${repository}:${requestId}${status === "pending" ? "" : ":" + status}`;
  const hash = createHash("sha256").update(dedupKey).digest("hex");
  return { dedupKey, id: `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}` };
}
