import { createHash, randomUUID } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, NotificationTask } from "./types.js";

function matches(rule: NotificationRule, event: DomainEvent): boolean {
  if (rule.eventTypes && !rule.eventTypes.includes(event.type)) return false;
  if (rule.sources && !rule.sources.includes(event.source)) return false;
  if (rule.repositories && (!event.repository || !rule.repositories.includes(event.repository))) return false;
  if (rule.branches && (!event.branch || !rule.branches.includes(event.branch))) return false;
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
        tasks.push({
          // A persisted pipeline event reuses its queue job after an enqueue/ack crash.
          id: ["pipeline", "qa_digest", "qa_web_digest"].includes(event.type)
            ? createHash("sha256").update(`${rule.id}:${channel}:${event.id}`).digest("hex") : randomUUID(),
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
