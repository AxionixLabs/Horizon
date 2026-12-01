import { taskWorkflow } from "./workflow-profiles.js";
import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { NotificationTaskRepository } from "../notifications/repository.js";
import type { NotificationTaskRecord } from "../notifications/types.js";
import type { TestReportRepository } from "../test-reports/types.js";
import { supportsProgressStatus, type ReleaseTestingRepository } from "./types.js";
import { aggregatePlatformProgress, platformAdvanceState } from "./workflow.js";
import { notificationStageText } from "./notification-workflow.js";
import { progressBlockersLabel, workflowStatusLabels } from "./workflow-labels.js";
import { orderedTargetIds, platformLabel } from "./catalog.js";
import { taskNotificationText, taskNotificationTextIssue, type TaskNotificationContent, type TaskNotificationDraft, type TaskNotificationInput, type TaskNotificationPreview, type TaskNotificationReceipt } from "./notification-model.js";
import { taskNotificationRuleId } from "./notification-rules.js";
import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import type { ProjectBusiness } from "./project-business.js";

export class TaskNotificationError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
export function parseTaskNotificationDraft(value: unknown): TaskNotificationDraft | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TaskNotificationError("通知编辑内容格式无效");
  const draft: TaskNotificationDraft = {};
  for (const [key, text] of Object.entries(value)) {
    if ((key !== "title" && key !== "body") || typeof text !== "string") throw new TaskNotificationError("通知编辑内容格式无效");
    const issue = taskNotificationTextIssue(key, text);
    if (issue) throw new TaskNotificationError(issue);
    draft[key] = text.trim();
  }
  return draft;
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const taskScope = (id: string) => `test-management/${id}`;
interface Payload { business: ProjectBusiness; content: TaskNotificationContent; confirmation: string; revision: string; }
export class TaskNotificationService {
  private readonly inFlight = new Map<string, { confirmation: string; operation: Promise<TaskNotificationReceipt> }>();
  constructor(private readonly repository: ReleaseTestingRepository, private readonly notifications: NotificationTaskRepository,
    private readonly publish: (event: DomainEvent) => Promise<void>, private readonly config: { enabled: boolean; publicUrl?: string },
    private readonly reports: Pick<TestReportRepository, "findReport">) {}

  async preview(id: string): Promise<TaskNotificationPreview> {
    const task = structuredClone(await this.repository.findCandidate(id));
    if (!task) throw new TaskNotificationError("任务不存在", 404);
    const [projects, targets, personnel] = await Promise.all([this.repository.listProjects(), this.repository.listTargets(), this.repository.listPersonnel()]);
    const project = projects.find(item => item.id === task.projectId);
    if (!project) throw new TaskNotificationError("项目不存在", 404);
    const profile = taskWorkflow(task, projects);
    aggregatePlatformProgress(task, profile);
    const assignments = task.assignees;
    const available = personnel.filter(person => person.enabled && /^[A-Za-z0-9_.@-]{1,160}$/.test(person.userId));
    const roles = new Map<string, Set<string>>(), unresolved = new Set<string>();
    const assign = (role: string, references: string[]) => {
      for (const reference of references.filter(Boolean)) {
        const matches = personnel.filter(person => assignments ? person.id === reference : person.name.trim() === reference.trim());
        const person = matches.length === 1 ? matches[0] : undefined;
        if (!person || !available.some(item => item.id === person.id)) {
          unresolved.add(person?.name ?? (assignments ? "未关联人员" : reference));
          continue;
        }
        if (!roles.has(person.id)) roles.set(person.id, new Set());
        roles.get(person.id)!.add(role);
      }
    };
    assign("主责", assignments ? [assignments.ownerId] : [task.owner]);
    assign("支撑", assignments ? assignments.supportIds : task.testSupports);
    assign("相关人员", assignments ? assignments.relatedIds : task.developers);
    const people = available.map(person => ({
      id: person.id, name: person.name, userId: person.userId, roles: [...(roles.get(person.id) ?? [])],
      description: [person.department, person.jobNumber].filter(Boolean).join(" · "),
    }));
    const selectedPersonIds = [...roles.keys()];
    const unresolvedPeople = [...unresolved];
    const publicUrl = this.config.publicUrl ?? "http://localhost/management";
    const reportIds = [...new Set(task.linkedTargets.flatMap(targetId => {
      const progress = task.targetProgress?.[targetId];
      return profile.reports && progress?.currentProgress === "release-flow" && ["pending-release", "launched"].includes(progress.releaseState ?? "") && progress.releaseReportId ? [progress.releaseReportId] : [];
    }))];
    const reports = new Map(await Promise.all(reportIds.map(async reportId => [reportId, await this.reports.findReport(reportId)] as const)));
    const platforms = (task.linkedTargets.length ? orderedTargetIds(task.linkedTargets, targets) : [""]).map(targetId => {
      const target = targets.find(item => item.id === targetId), progress = task.targetProgress?.[targetId];
      const statusApplies = progress && supportsProgressStatus(progress.currentProgress);
      const report = progress?.currentProgress === "release-flow" && ["pending-release", "launched"].includes(progress.releaseState ?? "") ? reports.get(progress.releaseReportId ?? "") : undefined;
      const signedReport = report?.approvalState === "signed" && report.candidateId === id && report.signedTargetIds?.includes(targetId);
      return { id: targetId, platform: target?.platform, label: target ? platformLabel(target.platform) : "任务整体",
        ...notificationStageText(progress, { reason: platformAdvanceState(task, targetId, profile).reason }, profile),
        ...(statusApplies ? { status: workflowStatusLabels(progress.currentProgress)[progress.progressStatus], blockersLabel: progressBlockersLabel(progress.progressStatus), percent: progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0) } : {}),
        blockers: statusApplies ? progress.blockers : [],
        ...(signedReport ? { report: { id: report.id, url: new URL(`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`, publicUrl).href } } : {}) };
    });
    const selectedPlatformIds = platforms.map(platform => platform.id);
    const url = new URL(publicUrl);
    url.searchParams.set("task", id); url.hash = "tasks";
    const defaultNote = task.plannedCompletionDate ? `预计完成：${task.plannedCompletionDate}` : "";
    const destination = TASK_NOTIFICATION_DESTINATIONS[project.business].label;
    const facts = { business: project.business, destination, project: project.name, title: task.title, priority: task.priority, platforms, selectedPlatformIds, people, selectedPersonIds, unresolvedPeople, defaultNote, taskUrl: url.href };
    return { taskId: id, revision: digest(facts), enabled: this.config.enabled, ...facts,
      taskUrl: url.href, defaultNote };
  }

  private receipt(record: NotificationTaskRecord): TaskNotificationReceipt {
    const destination = Object.values(TASK_NOTIFICATION_DESTINATIONS).find(item => item.channel === record.task.channel)?.label ?? record.task.channel;
    return { id: record.task.id, destination, status: record.status, createdAt: record.task.createdAt, content: (record.task.event.payload as Payload).content };
  }
  async history(id: string): Promise<TaskNotificationReceipt[]> {
    return (await this.notifications.query({ eventRepository: taskScope(id), limit: 20 })).filter(record => record.task.event.type === "task_notification").map(record => this.receipt(record));
  }
  async retry(id: string, notificationId: string, run: (id: string) => Promise<unknown>): Promise<TaskNotificationReceipt> {
    if (!this.config.enabled) throw new TaskNotificationError("任务通知机器人尚未启用", 409);
    const record = await this.notifications.findById(notificationId);
    if (!record || record.task.event.repository !== taskScope(id) || record.task.event.type !== "task_notification"
      || record.task.ruleId !== taskNotificationRuleId((record.task.event.payload as Payload).business)) throw new TaskNotificationError("通知记录不存在", 404);
    if (!["failed", "enqueue_failed"].includes(record.status)) throw new TaskNotificationError("只有失败的通知可以重试", 409);
    if ((await this.preview(id)).revision !== (record.task.event.payload as Payload).revision) throw new TaskNotificationError("任务或人员已变化，请重新预览通知", 409);
    try { await run(notificationId); } catch { throw new TaskNotificationError("暂未完成重试，请重新读取发送记录", 503); }
    return this.receipt((await this.notifications.findById(notificationId))!);
  }
  send(id: string, input: TaskNotificationInput, actor: { id: string; name: string }): Promise<TaskNotificationReceipt> {
    const key = `${id}:${actor.id}:${input.requestId}`;
    const previous = this.inFlight.get(key);
    if (previous) return previous.confirmation === digest(input) ? previous.operation : Promise.reject(new TaskNotificationError("本次通知正在提交，请勿修改后重复提交", 409));
    const operation = this.sendOnce(id, input, actor).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, { confirmation: digest(input), operation });
    return operation;
  }
  private async sendOnce(id: string, input: TaskNotificationInput, actor: { id: string; name: string }): Promise<TaskNotificationReceipt> {
    if (!this.config.enabled) throw new TaskNotificationError("任务通知机器人尚未启用", 409);
    const draft = parseTaskNotificationDraft(input.draft);
    if (input.atAll !== undefined && typeof input.atAll !== "boolean") throw new TaskNotificationError("提醒所有人的选项必须为布尔值");
    if (input.atAll && input.personIds.length) throw new TaskNotificationError("提醒所有人时不能同时选择个人");
    if (!/^[a-f0-9-]{36}$/i.test(input.requestId) || !/^[a-f0-9]{64}$/.test(input.revision)
      || input.note.length > 1500 || input.personIds.length > 50 || !input.platformIds.length || input.platformIds.length > 20) {
      throw new TaskNotificationError("请选择通知平台，通知人员最多 50 位，补充说明最多 1500 字");
    }
    const eventId = digest([id, actor.id, input.requestId]);
    const confirmation = digest(input);
    const existing = (await this.notifications.query({ eventId, eventRepository: taskScope(id), limit: 1 }))[0];
    if (existing) {
      if ((existing.task.event.payload as Payload).confirmation !== confirmation) throw new TaskNotificationError("本次通知已确认，请勿修改后重复提交", 409);
      return this.receipt(existing);
    }
    const preview = await this.preview(id);
    if (preview.revision !== input.revision) throw new TaskNotificationError("任务或人员已变化，请重新读取预览并确认", 409);
    const taskId = createHash("sha256").update(`${taskNotificationRuleId(preview.business)}:${TASK_NOTIFICATION_DESTINATIONS[preview.business].channel}:${eventId}`).digest("hex");
    const people = input.personIds.map(personId => preview.people.find(person => person.id === personId));
    const platforms = orderedTargetIds(input.platformIds, preview.platforms).map(targetId => preview.platforms.find(platform => platform.id === targetId));
    if (people.some(person => !person) || platforms.some(platform => !platform)) throw new TaskNotificationError("通知人员或平台已失效，请重新选择");
    const recipients = [...new Map(people.map(person => [person!.userId, person!])).values()];
    const content: TaskNotificationContent = { project: preview.project, title: preview.title, priority: preview.priority, taskUrl: preview.taskUrl,
      platforms: [...new Map(platforms.map(platform => [platform!.id, platform!])).values()], recipients, atAll: input.atAll === true, note: input.note.trim(), sender: actor.name, ...(draft ? { draft } : {}) };
    const message = taskNotificationText(content);
    const textIssue = taskNotificationTextIssue("title", message.title) ?? taskNotificationTextIssue("body", message.body);
    if (textIssue) throw new TaskNotificationError(textIssue);
    // Store the exact approved text so later template changes cannot rewrite history.
    content.draft = message;
    const event: DomainEvent<Payload> = { id: eventId, type: "task_notification", source: "api", occurredAt: new Date().toISOString(),
      repository: taskScope(id), actor: actor.id, dedupKey: eventId, payload: { business: preview.business, content, confirmation, revision: preview.revision } };
    try { await this.publish(event); }
    catch {
      const recorded = await this.notifications.findById(taskId);
      if (recorded) return this.receipt(recorded);
      throw new TaskNotificationError("通知暂未入队，预览内容已保留，请重试", 503);
    }
    const recorded = await this.notifications.findById(taskId);
    if (!recorded) throw new TaskNotificationError("通知结果暂不可用，请保留预览后重试", 503);
    return this.receipt(recorded);
  }
}
