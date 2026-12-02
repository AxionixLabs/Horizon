import type { NotificationTaskStatus } from "../notifications/types.js";
import type { TargetPlatformId } from "./catalog.js";
import type { ProjectBusiness } from "./project-business.js";

export interface TaskNotificationPerson {
  id: string;
  name: string;
  userId: string;
  roles: string[];
  description: string;
}
export interface TaskNotificationPlatform {
  id: string;
  platform?: TargetPlatformId;
  label: string;
  stage: string;
  summary?: string;
  guidance?: string;
  status?: string;
  percent?: number;
  blockers: string[];
  /** Frozen with new notifications; older snapshots retain their original wording. */
  blockersLabel?: string;
  report?: { id: string; url: string };
}
export interface TaskNotificationPreview {
  /** Current user's task-specific permission, supplied by the authenticated HTTP endpoint. */
  canSend?: boolean;
  taskId: string;
  revision: string;
  enabled: boolean;
  destination: string;
  business: ProjectBusiness;
  project: string;
  title: string;
  priority: string;
  taskUrl: string;
  platforms: TaskNotificationPlatform[];
  /** Platforms in the current workflow range; selected when the preview opens. */
  selectedPlatformIds: string[];
  people: TaskNotificationPerson[];
  selectedPersonIds: string[];
  unresolvedPeople: string[];
  defaultNote: string;
}
export interface TaskNotificationInput {
  requestId: string;
  revision: string;
  platformIds: string[];
  personIds: string[];
  atAll?: boolean;
  note: string;
  draft?: TaskNotificationDraft;
}
export interface TaskNotificationDraft { title?: string; body?: string; }
export const TASK_NOTIFICATION_TEXT_LIMITS = { title: 180, body: 4000 } as const;

/** Keep preview counters and delivery validation on the same string-length limits. */
export function taskNotificationTextIssue(field: keyof TaskNotificationDraft, value: string): string | undefined {
  const label = field === "title" ? "标题" : "正文";
  if (!value.trim()) return `请填写通知${label}`;
  const excess = value.length - TASK_NOTIFICATION_TEXT_LIMITS[field];
  if (excess > 0) return `${label}超出 ${excess} 个字符，请精简后发送`;
  return undefined;
}

export interface TaskNotificationContent {
  project: string;
  title: string;
  priority: string;
  taskUrl: string;
  platforms: TaskNotificationPlatform[];
  recipients: TaskNotificationPerson[];
  atAll?: boolean;
  note: string;
  sender: string;
  draft?: TaskNotificationDraft;
}
export interface TaskNotificationReceipt {
  id: string;
  destination: string;
  status: NotificationTaskStatus;
  createdAt: string;
  content: TaskNotificationContent;
}

export function taskNotificationAudience(content: TaskNotificationContent): string {
  return content.atAll ? "所有人" : content.recipients.length ? content.recipients.map(person => `${person.name}（${person.roles.join("、") || "补充通知"}）`).join("、") : "不 @ 任何人";
}

/** The preview and delivered card use the same selected-platform report links. */
export function taskNotificationActions(content: TaskNotificationContent) {
  const reports = new Map<string, { url: string; labels: string[] }>();
  for (const platform of content.platforms) {
    if (!platform.report) continue;
    const report = reports.get(platform.report.id) ?? { url: platform.report.url, labels: [] };
    if (!report.labels.includes(platform.label)) report.labels.push(platform.label);
    reports.set(platform.report.id, report);
  }
  return [{ title: "查看任务", url: content.taskUrl, openIn: "browser" as const },
    ...[...reports.values()].map(report => ({ title: reports.size === 1 ? "查看测试报告" : `查看 ${report.labels.join(" / ")} 报告`, url: report.url, openIn: "browser" as const }))];
}

/** Editable text is shared by preview and delivery. */
export function taskNotificationText(content: TaskNotificationContent): { title: string; body: string } {
  const platformLines = content.platforms.map(platform => [
    `${platform.label} · ${platform.summary ?? `${platform.stage}${platform.status ? ` · ${platform.status}` : ""}`}${platform.percent === undefined ? "" : ` ${platform.percent}%`}${platform.guidance ? ` → ${platform.guidance}` : ""}`,
    ...(platform.blockers.length ? [`${platform.blockersLabel ?? "阻塞说明"}：${platform.blockers.join("；")}`] : []),
  ].join("\n")).join("\n");
  const body = [`${content.project} · ${content.priority}`, ...(platformLines ? [platformLines] : []),
    ...(content.note.trim() ? [content.note.trim()] : [])].join("\n\n");
  return { title: content.draft?.title ?? content.title, body: content.draft?.body ?? body };
}

export function taskNotificationLines(content: TaskNotificationContent): string[] {
  const text = taskNotificationText(content);
  return [text.title, text.body];
}
