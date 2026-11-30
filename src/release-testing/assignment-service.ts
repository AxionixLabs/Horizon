import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import type { DomainEvent } from "../events/types.js";
import type { NotificationTaskRepository } from "../notifications/repository.js";
import { NotificationRuleEngine } from "../notifications/rule-engine.js";
import type { NotificationTask, NotificationTaskRecord } from "../notifications/types.js";
import type { AssignmentContent, AssignmentNotice, AssignmentReceipt, AssignmentStatus } from "./assignment-model.js";
import { assignmentNotificationRules } from "./assignment-rules.js";
import type { ReleaseTestingRepository } from "./types.js";
import { isTaskAdministrator, TaskAccessDeniedError, type TaskActor } from "./task-permissions.js";
import { TaskNotificationError } from "./notification-service.js";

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
    if (!task || task.archivedAt || task.assignmentNotice?.id !== notification.event.id || task.assignees?.ownerId !== content.ownerId
      || !["pending", "recorded"].includes(task.assignmentNotice.state)) return "assignment superseded";
    if (!/^[A-Za-z0-9_.@-]{1,160}$/.test(content.userId) || !people.some(person => person.enabled && person.id === content.ownerId && person.userId === content.userId)) return "assignment recipient unavailable";
    if (projects.find(project => project.id === task.projectId)?.business !== content.business
      || TASK_NOTIFICATION_DESTINATIONS[content.business]?.channel !== notification.channel) return "assignment destination changed";
  };
}

export class AssignmentNotificationService {
  constructor(private readonly repository: ReleaseTestingRepository, private readonly notifications: NotificationTaskRepository,
    private readonly publish: (event: DomainEvent) => Promise<void>, private readonly enabled: boolean,
    private readonly retryNotification: (id: string) => Promise<unknown>) {}

  async flush(): Promise<void> {
    if (!this.enabled) return;
    for (const task of await this.repository.pendingAssignments(100)) await this.dispatch(task.id);
  }

  private async dispatch(id: string): Promise<void> {
    const task = await this.repository.findCandidate(id), notice = task?.assignmentNotice;
    if (!notice || notice.state !== "pending") return;
    const event = eventFor(notice), notificationId = engine.evaluate(event)[0]!.id;
    // A crash after publication reuses the durable notification identity and frozen message.
    if (!await this.notifications.findById(notificationId)) await this.publish(event).catch(() => undefined);
    if (!await this.notifications.findById(notificationId)) return;
    await this.repository.withCandidateLock(id, async repository => {
      const current = await repository.findCandidate(id);
      if (current?.assignmentNotice?.id !== notice.id || current.assignmentNotice.state !== "pending") return;
      current.assignmentNotice.state = "recorded";
      await repository.saveCandidate(current);
    });
  }

  private receipt(record: NotificationTaskRecord, currentId: string | undefined): AssignmentReceipt {
    const content = record.task.event.payload as AssignmentContent;
    const current = record.task.event.id === currentId;
    return { id: record.task.id, status: !current && !["sent", "skipped", "cancelled"].includes(record.status) ? "cancelled" : record.status,
      createdAt: record.task.event.occurredAt, updatedAt: record.completedAt ?? record.updatedAt, owner: content.ownerName,
      sender: content.sender, destination: TASK_NOTIFICATION_DESTINATIONS[content.business].label, current,
      canRetry: this.enabled && current && ["failed", "enqueue_failed"].includes(record.status) };
  }

  async status(id: string): Promise<AssignmentStatus> {
    const task = await this.repository.findCandidate(id);
    if (!task) throw new TaskNotificationError("任务不存在", 404);
    const notice = task.assignmentNotice;
    const records = await this.notifications.query({ eventRepository: scope(id), limit: 20 });
    const history = records.map(record => this.receipt(record, notice?.id));
    const current = history.find(record => record.current);
    if (current || !notice) return { current, history };
    return { current: { id: notice.id, status: notice.state === "muted" || notice.state === "disabled" ? notice.state : "pending",
      createdAt: notice.createdAt, updatedAt: notice.createdAt, owner: notice.content.ownerName, sender: notice.content.sender,
      destination: TASK_NOTIFICATION_DESTINATIONS[notice.content.business].label, current: true, canRetry: false }, history };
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
