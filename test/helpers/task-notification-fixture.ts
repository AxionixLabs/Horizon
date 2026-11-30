import { prepareTaskStage } from "./release-testing-fixture.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { NotificationService, InlineNotificationQueue } from "../../src/notifications/queue.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { taskNotificationRules } from "../../src/release-testing/notification-rules.js";
import { TASK_NOTIFICATION_DESTINATIONS } from "../../src/release-testing/notification-destinations.js";
import { TaskNotificationService } from "../../src/release-testing/notification-service.js";
import type { RenderedMessage } from "../../src/notifications/types.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";

export async function taskNotificationFixture() {
  const repository = new InMemoryReleaseTestingRepository(), tasks = new ReleaseTestingService(repository);
  const notifications = new InMemoryNotificationTaskRepository(), messages: RenderedMessage[] = [];
  const channels: string[] = [];
  const now = new Date().toISOString();
  await repository.savePersonnel([
    { id: "owner", name: "同名", userId: "dd-owner", enabled: true, department: "测试一组", createdAt: now, updatedAt: now },
    { id: "support", name: "同名", userId: "dd-support", enabled: true, department: "测试二组", createdAt: now, updatedAt: now },
    { id: "related", name: "研发", userId: "dd-related", enabled: true, createdAt: now, updatedAt: now },
    { id: "disabled", name: "停用", userId: "dd-disabled", enabled: false, createdAt: now, updatedAt: now },
  ]);
  await tasks.saveTargets([{ id: "android", name: "Neewer Home", kind: "app", platform: "android", enabled: true }, { id: "ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true }]);
  const project = (await tasks.board()).projects[0]!;
  const task = await tasks.createCandidate({ projectId: project.id, title: "任务通知联调", owner: "同名", assignees: { ownerId: "owner", supportIds: ["support", "owner"], relatedIds: ["related"] }, linkedTargets: ["android", "ios"] });
  await prepareTaskStage(tasks, task.id, { progress: "test-running" });
  await tasks.updateCandidate(task.id, { targetId: "android", progressStatus: "completed" });
  await tasks.updateCandidate(task.id, { targetId: "ios", progressPercent: 80 });
  let failure = false;
  const delivery = new NotificationService(new NotificationRuleEngine(taskNotificationRules()), new InlineNotificationQueue(new NotificationCenter(Object.values(TASK_NOTIFICATION_DESTINATIONS).map(({ channel }) => (
    { name: channel, async send(message) {
      if (failure) throw new Error("upstream-secret-url-must-not-leak");
      channels.push(channel); messages.push(message); return { channel, status: "sent", sentAt: new Date().toISOString() };
    } }
  )))), notifications);
  const config = { enabled: true, publicUrl: "http://relay.test/management" };
  const reports = new InMemoryTestReportRepository();
  const service = new TaskNotificationService(repository, notifications, event => delivery.handle(event).then(() => undefined), config, reports);
  return { repository, reports, tasks, task, notifications, messages, channels, delivery, service, config, setFailure(value: boolean) { failure = value; } };
}
