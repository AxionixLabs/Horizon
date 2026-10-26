import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, NotificationTask } from "./types.js";

function matches(rule: NotificationRule, event: DomainEvent): boolean {
  if (rule.eventTypes && !rule.eventTypes.includes(event.type)) return false;
  if (rule.sources && !rule.sources.includes(event.source)) return false;
  if (rule.repositories && (!event.repository || !rule.repositories.includes(event.repository))) return false;
  if (rule.branches && (!event.branch || !rule.branches.includes(event.branch))) return false;
  if (rule.matches && !rule.matches(event)) return false;
  return true;
}

export class NotificationRuleEngine {
  private readonly rules: NotificationRule[];

  constructor(rules: Iterable<NotificationRule>) {
    this.rules = [...rules];
  }

  evaluate(event: DomainEvent): NotificationTask[] {
    const tasks: NotificationTask[] = [];
    for (const rule of this.rules) {
      if (!matches(rule, event)) continue;
      const message = rule.render(event);
      for (const channel of rule.channels) {
        // The event id is an ingress identifier and may be regenerated when a
        // provider retries the same delivery. The dedup key is the durable
        // business identity, so derive the queue/task id from it as well.
        const identity = `${rule.id}:${channel}:${event.dedupKey}`;
        tasks.push({
          id: createHash("sha256").update(identity).digest("hex"),
          ruleId: rule.id,
          channel,
          message,
          event,
          dedupKey: `${rule.id}:${channel}:${event.dedupKey}`,
          dedupWindowMs: Math.max(0, rule.dedupWindowMs ?? 0),
          createdAt: new Date().toISOString(),
        });
      }
    }
    return tasks;
  }
}
