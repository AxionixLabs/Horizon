import { randomUUID } from "node:crypto";
import type { DomainEvent } from "./types.js";
import { publicationGroup, type PublicationGroup } from "./publication-project.js";

export interface PublicationChange {
  group: PublicationGroup;
  version: string;
  url: string;
  documents: number;
  changeType: "code" | "documents" | "mixed" | "deployment";
  codeSummary?: string;
  documentSummary?: string;
  reportTitles?: string[];
}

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
  pipelineId?: string;
  publications?: PublicationChange[];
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
  if (value.publications !== undefined || value.pipelineId !== undefined) {
    const pipelineId = required("pipelineId", 20);
    if (!/^[1-9][0-9]*$/.test(pipelineId) || !new URL(data.pipelineUrl).pathname.endsWith(`/pipelines/${pipelineId}`)
      || !Array.isArray(value.publications) || value.publications.length < 1 || value.publications.length > 3) {
      throw new InvalidReleaseEventError("NEEWER 流水线发布汇总无效。");
    }
    const groups = new Set<PublicationGroup>();
    const publications: PublicationChange[] = value.publications.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new InvalidReleaseEventError("发布项目无效。");
      const change = item as Record<string, unknown>;
      const normalized = normalizeReleaseEvent({ status: "success", repository: data.repository, branch: data.branch,
        commit: data.commit, actor: data.actor, pipelineUrl: data.pipelineUrl, occurredAt: data.occurredAt,
        summary: "publication", group: change.group, url: change.url, version: change.version, documents: change.documents,
        ...(change.reportTitles !== undefined ? { reportTitles: change.reportTitles } : {}),
      }).payload;
      if (!normalized.group || groups.has(normalized.group) || new URL(normalized.url).origin !== new URL(data.url).origin) {
        throw new InvalidReleaseEventError("发布项目重复或链接不属于同一平台。");
      }
      groups.add(normalized.group);
      const changeType = change.changeType;
      if (changeType !== "code" && changeType !== "documents" && changeType !== "mixed" && changeType !== "deployment") {
        throw new InvalidReleaseEventError("发布变更类型无效。");
      }
      const text = (key: "codeSummary" | "documentSummary", expected: boolean): string | undefined => {
        const input = change[key];
        if (expected ? typeof input !== "string" || !input.trim() || input.length > 1000 : input !== undefined) {
          throw new InvalidReleaseEventError("发布摘要与变更类型不一致。");
        }
        return typeof input === "string" ? input.trim() : undefined;
      };
      const codeSummary = text("codeSummary", changeType === "code" || changeType === "mixed");
      const documentSummary = text("documentSummary", changeType === "documents" || changeType === "mixed");
      if (normalized.reportTitles?.length && !documentSummary) throw new InvalidReleaseEventError("代码发布不能携带旧报告标题。");
      return { group: normalized.group, version: normalized.version, url: normalized.url, documents: normalized.documents,
        changeType, ...(codeSummary ? { codeSummary } : {}), ...(documentSummary ? { documentSummary } : {}),
        ...(normalized.reportTitles ? { reportTitles: normalized.reportTitles } : {}) };
    });
    const first = publications[0]!;
    if (first.group !== data.group || first.version !== data.version || first.url !== data.url
      || publications.reduce((sum, item) => sum + item.documents, 0) !== data.documents) {
      throw new InvalidReleaseEventError("发布汇总与各项目结果不一致。");
    }
    data.pipelineId = pipelineId;
    data.publications = publications;
  }
  return {
    id: randomUUID(), type: "release", source: "gitlab", occurredAt: data.occurredAt,
    repository: data.repository, branch: data.branch, actor: data.actor, commit: data.commit,
    dedupKey: data.pipelineId ? `gitlab:release:${data.repository}:pipeline:${data.pipelineId}`
      : `gitlab:release:${data.repository}:${group ? group + ":" : ""}${data.version}:${data.commit}`, payload: data,
  };
}
