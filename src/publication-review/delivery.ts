import type { CapabilityRegistry } from "../core/capability-registry.js";
import type { NotificationTaskRecord } from "../notifications/types.js";
import { publicationReviewIdentity } from "./event.js";

/** Only pending review reminders in the configured repository can be queried or cancelled. */
export async function reviewDelivery(capabilities: CapabilityRegistry, repository: string, requestId: string, cancel: boolean) {
  const { id: eventId } = publicationReviewIdentity(repository, requestId);
  const records = await capabilities.invoke("notifications.tasks.for-event", { eventId }) as NotificationTaskRecord[];
  let record = records.find(item => item.task.ruleId === "publication-review-mention" && item.task.channel === "dingtalk"
    && item.task.event.repository === repository && item.task.event.type === "publication_review");
  if (!record) return { eventId, status: "not_found" };
  if (cancel && ["pending", "queued", "retrying", "enqueue_failed", "failed"].includes(record.status)) {
    try { record = await capabilities.invoke("notifications.tasks.cancel", { id: record.task.id }) as NotificationTaskRecord; }
    catch {
      // A worker may have claimed the job while cancellation was being requested.
      record = await capabilities.invoke("notifications.tasks.get", { id: record.task.id }) as NotificationTaskRecord;
    }
  }
  return { eventId, status: record.status, ...(record.status === "sent" ? { sentAt: record.completedAt } : {}) };
}
