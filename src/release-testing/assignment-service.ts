import { createHash } from "node:crypto";
import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import { assignmentContent } from "./assignment-notice.js";
import type { DomainEvent } from "../events/types.js";
import type { NotificationTaskRepository } from "../notifications/repository.js";
import { NotificationRuleEngine } from "../notifications/rule-engine.js";
import type { NotificationTask, NotificationTaskRecord } from "../notifications/types.js";
import { assignmentText, type AssignmentContent, type AssignmentNotice, type AssignmentReceipt, type AssignmentStatus, type AssignmentPreview, type AssignmentSendInput } from "./assignment-model.js";
import { assignmentNotificationRules } from "./assignment-rules.js";
import type { ReleaseTestingRepository } from "./types.js";
import { isTaskAdministrator, TaskAccessDeniedError, type TaskActor } from "./task-permissions.js";
import { parseTaskNotificationDraft, TaskNotificationError } from "./notification-service.js";
import { taskNotificationTextIssue } from "./notification-model.js";

const scope = (id: string) => `task-assignment/${id}`;
const engine = new NotificationRuleEngine(assignmentNotificationRules());
const eventFor = (notice: AssignmentNotice): DomainEvent<AssignmentContent> => ({ id: notice.id, type: "task_assignment", source: "api",
  dedupKey: notice.id, occurredAt: notice.createdAt, repository: scope(notice.content.candidateId), actor: notice.content.actorId, payload: notice.content });

/** Runs again at the final delivery boundary, including retries and recovery. */
export function assignmentDeliveryGuard(repository: ReleaseTestingRepository | undefined, enabled = true) {
  return async (notification: NotificationTask): Promise<string | undefined> => {
    if (notification.event.type !== "task_assignment") return;
    if (!enabled) return "assignment notifications disabled";
    if (!repository) return "assignment storage is unavailable";
    const content = notification.event.payload as AssignmentContent;
    const [task, people, projects] = await Promise.all([repository.findCandidate(content.candidateId), repository.listPersonnel(), repository.listProjects()]);
    if (!task || task.archivedAt || !notification.event.id.startsWith(`assignment:${task.id}:`) || task.assignmentNotice?.id !== notification.event.id || task.assignees?.ownerId !== content.ownerId
      || !["confirmed", "recorded"].includes(task.assignmentNotice.state)) return "assignment superseded";
    if (!/^[A-Za-z0-9_.@-]{1,160}$/.test(content.userId) || !people.some(person => person.enabled && person.id === content.ownerId && person.userId === content.userId)) return "assignment recipient unavailable";
    if (projects.find(project => project.id === task.projectId)?.business !== content.business
      || TASK_NOTIFICATION_DESTINATIONS[content.business]?.channel !== notification.channel) return "assignment destination changed";
  };
}

export class AssignmentNotificationService {
  constructor(private readonly repository: ReleaseTestingRepository, private readonly notifications: NotificationTaskRepository,
    private readonly publish: (event: DomainEvent) => Promise<void>, private readonly enabled: boolean,
    private readonly retryNotification: (id: string) => Promise<unknown>, private readonly publicUrl?: string) {}

  private assertAdministrator(actor: TaskActor): void {
    if (!isTaskAdministrator(actor)) throw new TaskAccessDeniedError("只有管理员可以通知主责");
  }

  async preview(id: string, actor: TaskActor, repository = this.repository): Promise<AssignmentPreview> {
    this.assertAdministrator(actor);
    const task = await repository.findCandidate(id);
    if (!task || task.archivedAt) throw new TaskNotificationError("任务不存在或已归档", 404);
    const content = await assignmentContent(task, repository, this.publicUrl ?? task.assignmentNotice?.content.taskUrl, actor);
    if (!content || !/^[A-Za-z0-9_.@-]{1,160}$/.test(content.userId)) throw new TaskNotificationError("请先指定有效主责并保存分配", 409);
    return { revision: createHash("sha256").update(JSON.stringify([task.assignmentNotice?.id, content])).digest("hex"),
      enabled: this.enabled && !!content.taskUrl, destination: TASK_NOTIFICATION_DESTINATIONS[content.business].label, content };
  }

  async send(id: string, input: AssignmentSendInput, actor: TaskActor): Promise<AssignmentReceipt> {
    this.assertAdministrator(actor);
    if (!this.enabled) throw new TaskNotificationError("派发通知未启用", 409);
    if (!/^[a-f0-9-]{36}$/i.test(input.requestId) || !/^[a-f0-9]{64}$/i.test(input.revision)) throw new TaskNotificationError("通知确认信息无效");
    const draft = parseTaskNotificationDraft(input.draft);
    const intentId = `assignment:${id}:${input.requestId}`;
    const confirmed = await this.repository.withCandidateLock(id, async repository => {
      const task = await repository.findCandidate(id);
      if (!task) throw new TaskNotificationError("任务不存在", 404);
      const [existing] = await this.notifications.query({ eventRepository: scope(id), eventId: intentId, limit: 1 });
      if (existing) {
        if (existing.task.event.actor !== actor.id) throw new TaskAccessDeniedError("通知请求不属于当前用户");
        return this.receipt(existing, task.assignmentNotice?.id);
      }
      if (task.assignmentNotice?.id === intentId) {
        if (task.assignmentNotice.content.actorId !== actor.id) throw new TaskAccessDeniedError("通知请求不属于当前用户");
        return;
      }
      const preview = await this.preview(id, actor, repository);
      if (preview.revision !== input.revision) throw new TaskNotificationError("主责或通知内容已变化，请重新读取预览", 409);
      if (!preview.enabled) throw new TaskNotificationError("派发通知未启用", 409);
      if (task.assignmentNotice) {
        const activeId = engine.evaluate(eventFor(task.assignmentNotice))[0]!.id;
        const active = await this.notifications.findById(activeId);
        if ((!active && task.assignmentNotice.state === "confirmed") || (active && ["pending", "queued", "processing", "retrying"].includes(active.status))) throw new TaskNotificationError("通知正在发送，请等待投递结果", 409);
      }
      const content: AssignmentContent = { ...preview.content, draft };
      const message = assignmentText(content);
      const issue = taskNotificationTextIssue("title", message.title) ?? taskNotificationTextIssue("body", message.body);
      if (issue) throw new TaskNotificationError(issue);
      // Freeze both fields so history and retries retain exactly the confirmed message.
      content.draft = message;
      task.assignmentNotice = { id: intentId, createdAt: new Date().toISOString(), state: "confirmed", content };
      await repository.saveCandidate(task);
    });
    if (confirmed) return confirmed;
    await this.dispatch(id);
    const [record] = await this.notifications.query({ eventRepository: scope(id), eventId: intentId, limit: 1 });
    const status = await this.status(id);
    if (record) return this.receipt(record, (await this.repository.findCandidate(id))?.assignmentNotice?.id);
    if (status.current?.id === intentId) return status.current;
    throw new TaskNotificationError("分配已变化，请重新读取预览", 409);
  }

  async flush(): Promise<void> {
    if (!this.enabled) return;
    for (const task of await this.repository.pendingAssignments(100)) await this.dispatch(task.id);
  }

  private async dispatch(id: string): Promise<void> {
    const task = await this.repository.findCandidate(id), notice = task?.assignmentNotice;
    if (!notice || notice.state !== "confirmed") return;
    const event = eventFor(notice), notificationId = engine.evaluate(event)[0]!.id;
    // A crash after publication reuses the durable notification identity and frozen message.
    if (!await this.notifications.findById(notificationId)) await this.publish(event).catch(() => undefined);
    if (!await this.notifications.findById(notificationId)) return;
    await this.repository.withCandidateLock(id, async repository => {
      const current = await repository.findCandidate(id);
      if (current?.assignmentNotice?.id !== notice.id || current.assignmentNotice.state !== "confirmed") return;
      current.assignmentNotice.state = "recorded";
      await repository.saveCandidate(current);
    });
  }

  private receipt(record: NotificationTaskRecord, currentId: string | undefined): AssignmentReceipt {
    const content = record.task.event.payload as AssignmentContent;
    const current = record.task.event.id === currentId;
    return { id: record.task.id, intentId: record.task.event.id, status: !current && !["sent", "skipped", "cancelled"].includes(record.status) ? "cancelled" : record.status,
      createdAt: record.task.event.occurredAt, updatedAt: record.completedAt ?? record.updatedAt, owner: content.ownerName,
      sender: content.sender, destination: TASK_NOTIFICATION_DESTINATIONS[content.business].label, current,
      canRetry: this.enabled && current && record.task.event.id.startsWith(`assignment:${content.candidateId}:`) && ["failed", "enqueue_failed"].includes(record.status), content };
  }

  async status(id: string): Promise<AssignmentStatus> {
    const task = await this.repository.findCandidate(id);
    if (!task) throw new TaskNotificationError("任务不存在", 404);
    const notice = task.assignmentNotice;
    const records = await this.notifications.query({ eventRepository: scope(id), limit: 20 });
    const history = records.map(record => this.receipt(record, notice?.id));
    const current = history.find(record => record.current);
    if (current || !notice) return { current, history };
    return { current: { id: notice.id, intentId: notice.id, status: notice.state === "confirmed" ? "pending" : this.enabled ? "ready" : "disabled",
      createdAt: notice.createdAt, updatedAt: notice.createdAt, owner: notice.content.ownerName, sender: notice.content.sender,
      destination: TASK_NOTIFICATION_DESTINATIONS[notice.content.business].label, current: true, canRetry: false, content: notice.content }, history };
  }

  async retry(id: string, notificationId: string, actor: TaskActor): Promise<AssignmentStatus> {
    if (!isTaskAdministrator(actor)) throw new TaskAccessDeniedError("只有管理员可以重试派发通知");
    if (!this.enabled) throw new TaskNotificationError("派发通知未启用", 409);
    await this.repository.withCandidateLock(id, async repository => {
      const task = await repository.findCandidate(id), record = await this.notifications.findById(notificationId);
      if (!task || !record || record.task.event.type !== "task_assignment" || record.task.event.repository !== scope(id)) throw new TaskNotificationError("派发记录不存在", 404);
      if (await assignmentDeliveryGuard(repository)(record.task)) throw new TaskNotificationError("任务主责或投递范围已变化，无法重试旧通知", 409);
      if (!["failed", "enqueue_failed"].includes(record.status)) throw new TaskNotificationError("仅失败通知可重试", 409);
      await this.retryNotification(notificationId);
    });
    return this.status(id);
  }
}
