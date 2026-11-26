import type { NotificationTaskStatus } from "../notifications/types.js";
import type { TargetPlatformId } from "./catalog.js";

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
}
export interface TaskNotificationPreview {
  /** Current user's task-specific permission, supplied by the authenticated HTTP endpoint. */
  canSend?: boolean;
  taskId: string;
  revision: string;
  enabled: boolean;
  destination: string;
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
  status: NotificationTaskStatus;
  createdAt: string;
  content: TaskNotificationContent;
}

export function taskNotificationAudience(content: TaskNotificationContent): string {
  return content.atAll ? "所有人" : content.recipients.length ? content.recipients.map(person => `${person.name}（${person.roles.join("、") || "补充通知"}）`).join("、") : "不 @ 任何人";
}

/** Editable text is shared by preview and delivery. */
export function taskNotificationText(content: TaskNotificationContent): { title: string; body: string } {
  const body = [`${content.project} · ${content.priority}`,
    ...content.platforms.map(platform => [
      `${platform.label} · ${platform.summary ?? `${platform.stage}${platform.status ? ` · ${platform.status}` : ""}`}${platform.percent === undefined ? "" : ` · ${platform.percent}%`}`,
      ...(platform.guidance ? [platform.guidance] : []),
      ...(platform.blockers.length ? [`阻塞说明：${platform.blockers.join("；")}`] : []),
    ].join("\n")),
    ...(content.note.trim() ? [content.note.trim()] : [])].join("\n\n");
  return { title: content.draft?.title ?? content.title, body: content.draft?.body ?? body };
}

export function taskNotificationLines(content: TaskNotificationContent): string[] {
  const text = taskNotificationText(content);
  return [text.title, text.body];
}
