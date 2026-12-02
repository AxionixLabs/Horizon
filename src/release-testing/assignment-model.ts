import type { NotificationTaskStatus } from "../notifications/types.js";
import type { ProjectBusiness } from "./project-business.js";
import type { TaskNotificationDraft } from "./notification-model.js";

export interface AssignmentContent {
  candidateId: string;
  business: ProjectBusiness;
  project: string;
  title: string;
  taskType: string;
  priority: string;
  platforms: string[];
  pausedPlatforms?: Array<{ platform: string; reasons: string[] }>;
  ownerId: string;
  ownerName: string;
  userId: string;
  previousOwner?: string;
  sender: string;
  actorId?: string;
  taskUrl: string;
  draft?: TaskNotificationDraft;
}
/** A saved assignment is ready; only explicit confirmation queues it. */
export interface AssignmentNotice {
  id: string;
  createdAt: string;
  state: "ready" | "confirmed" | "recorded";
  content: AssignmentContent;
}
export interface AssignmentReceipt {
  id: string;
  intentId: string;
  status: NotificationTaskStatus | "ready" | "disabled";
  createdAt: string;
  updatedAt: string;
  owner: string;
  sender: string;
  destination: string;
  current: boolean;
  canRetry: boolean;
  content: AssignmentContent;
}
export interface AssignmentPreview {
  revision: string;
  enabled: boolean;
  destination: string;
  content: AssignmentContent;
}
export interface AssignmentSendInput { requestId: string; revision: string; draft?: TaskNotificationDraft; }
export interface AssignmentStatus {
  current?: AssignmentReceipt;
  history: AssignmentReceipt[];
}

export function assignmentText(content: AssignmentContent) {
  return { title: content.draft?.title ?? `任务派发｜${content.project}`, body: content.draft?.body ?? [content.title + "\n", `${content.taskType} · ${content.priority}`,
    ...(content.platforms.length ? [`平台：${content.platforms.join(" / ")}`] : []),
    ...(content.pausedPlatforms ?? []).map(item => `${item.platform} · 已暂停：${item.reasons.join("；")}`),
    ...(content.previousOwner ? [`主责调整：${content.previousOwner} → ${content.ownerName}`] : []), `通知人：${content.sender}`].join("\n") };
}
