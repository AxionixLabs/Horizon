import { randomUUID } from "node:crypto";
import type { DomainEvent } from "./types.js";
import { publicationGroup, type PublicationGroup } from "./publication-project.js";

/** NEEWER 正式发布成功事件，供 CI 与通知中心交换结果。 */
export interface ReleasePayload {
  status: "success";
  repository: string;
  branch: string;
  version: string;
  commit: string;
  summary: string;
  actor: string;
  url: string;
  pipelineUrl: string;
  documents: number;
  occurredAt: string;
  group?: PublicationGroup;
  reportTitles?: string[];
}

export class InvalidReleaseEventError extends Error {}

export function normalizeReleaseEvent(payload: unknown): DomainEvent<ReleasePayload> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new InvalidReleaseEventError("NEEWER 发布事件应为对象。");
  }
  const value = payload as Record<string, unknown>;
  const required = (key: string, maximum = 500): string => {
    const item = value[key];
    if (typeof item !== "string" || !item.trim() || item.length > maximum) {
      throw new InvalidReleaseEventError(`NEEWER 发布事件字段无效：${key}`);
    }
    return item.trim();
  };
  const httpUrl = (key: string): string => {
    const input = required(key, 2000);
    let url: URL;
    try { url = new URL(input); }
    catch { throw new InvalidReleaseEventError(`NEEWER 发布链接无效：${key}`); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new InvalidReleaseEventError(`NEEWER 发布链接协议无效：${key}`);
    }
    return url.href;
  };
  const url = httpUrl("url");
  let group: PublicationGroup | undefined;
  try { group = publicationGroup(value.group, new URL(url).pathname, "/"); }
  catch { throw new InvalidReleaseEventError("NEEWER 发布项目与链接不匹配。"); }
  if (value.status !== "success" || !Number.isSafeInteger(value.documents) || Number(value.documents) < (group ? 0 : 1)) {
    throw new InvalidReleaseEventError("NEEWER 通知需要已成功发布的手册数量。");
  }
  const data: ReleasePayload = {
    status: "success", repository: required("repository"), branch: required("branch"),
    version: required("version", 100), commit: required("commit", 64),
    summary: required("summary", 1000), actor: required("actor", 100),
    url, pipelineUrl: httpUrl("pipelineUrl"), ...(group ? { group } : {}),
    documents: Number(value.documents), occurredAt: required("occurredAt", 40),
  };
  if (value.reportTitles !== undefined) {
    if ((group !== "app" && group !== "ai") || !Array.isArray(value.reportTitles) || value.reportTitles.length > 3
      || value.reportTitles.length > data.documents || value.reportTitles.some(title => typeof title !== "string"
        || !title.trim() || Array.from(title).length > 160)) {
      throw new InvalidReleaseEventError("NEEWER 测试报告标题无效。");
    }
    data.reportTitles = [...new Set(value.reportTitles.map(title => (title as string).trim()))];
  }
  if (!/^[a-f0-9]{40,64}$/.test(data.commit) || !/^release-[a-f0-9]{20}$/.test(data.version)
    || !Number.isFinite(Date.parse(data.occurredAt))) {
    throw new InvalidReleaseEventError("NEEWER 发布版本、提交或时间格式无效。");
  }
  return {
    id: randomUUID(), type: "release", source: "gitlab", occurredAt: data.occurredAt,
    repository: data.repository, branch: data.branch, actor: data.actor, commit: data.commit,
    dedupKey: `gitlab:release:${data.repository}:${group ? group + ":" : ""}${data.version}:${data.commit}`, payload: data,
  };
}
