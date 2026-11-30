import { randomUUID } from "node:crypto";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { NotificationService, InlineNotificationQueue } from "../../src/notifications/queue.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { assignmentNotificationRules } from "../../src/release-testing/assignment-rules.js";
import { AssignmentNotificationService, assignmentDeliveryGuard } from "../../src/release-testing/assignment-service.js";
import { TASK_NOTIFICATION_DESTINATIONS } from "../../src/release-testing/notification-destinations.js";
import type { RenderedMessage } from "../../src/notifications/types.js";

export const assignmentActor = { id: "admin", roles: ["admin"], displayName: "派发管理员" };
export const assignmentPeople = (ownerId: string) => ({ ownerId, supportIds: ["support"], relatedIds: [] });

export async function assignmentFixture() {
  const repository = new InMemoryReleaseTestingRepository();
  const config = { enabled: true, publicUrl: "http://relay.test/management" };
  const tasks = new ReleaseTestingService(repository, { assignmentNotifications: config });
  const notifications = new InMemoryNotificationTaskRepository(), messages: Array<{ channel: string; message: RenderedMessage }> = [];
  const now = new Date().toISOString();
  await repository.savePersonnel(["owner", "next", "support"].map((id, index) => ({ id, userId: `dd-${id}`, name: ["肖强", "张三", "支撑人员"][index]!, enabled: true, createdAt: now, updatedAt: now })));
  await tasks.saveTargets([{ id: "android", name: "Neewer Home", kind: "app", platform: "android", enabled: true }, { id: "ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true }]);
  const appProject = (await repository.listProjects())[0]!;
  const webProject = await tasks.createProject({ name: "Web 项目", owner: "管理员", business: "web" });
  const productivityProject = await tasks.createProject({ name: "效能平台", owner: "管理员", business: "productivity" });
  let fail = false;
  const center = new NotificationCenter(Object.values(TASK_NOTIFICATION_DESTINATIONS).map(({ channel }) => ({ name: channel, async send(message: RenderedMessage) {
    if (fail) throw new Error("private-upstream-error");
    messages.push({ channel, message }); return { channel, status: "sent" as const, sentAt: new Date().toISOString() };
  } })), assignmentDeliveryGuard(repository));
  const delivery = new NotificationService(new NotificationRuleEngine(assignmentNotificationRules()), new InlineNotificationQueue(center), notifications);
  const assignments = new AssignmentNotificationService(repository, notifications, event => delivery.handle(event).then(() => undefined), true, id => delivery.retry(id), config.publicUrl);
  return { repository, config, tasks, notifications, messages, center, delivery, assignments, appProject, webProject, productivityProject,
    notify: async (id: string, service = assignments) => {
      const preview = await service.preview(id, assignmentActor);
      return service.send(id, { requestId: randomUUID(), revision: preview.revision }, assignmentActor);
    },
    setFailure(value: boolean) { fail = value; },
    create: (projectId = appProject.id, ownerId = "owner") => tasks.createCandidate({ projectId, title: "FX100 固件适配", assignees: assignmentPeople(ownerId) }, assignmentActor),
    updateOwner: (id: string, ownerId: string) => tasks.updateCandidate(id, { assignees: assignmentPeople(ownerId) }, assignmentActor),
  };
}
