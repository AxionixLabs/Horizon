import type { NotificationRule } from "../notifications/types.js";
import type { QaDigest } from "./digest.js";
import { formatQaDigest } from "./formatter.js";

export function qaNotificationRules(): NotificationRule[] {
  return (["app", "web"] as const).map(profile => ({ id: `qa-digest-to-astra-qa-${profile}`, name: `${profile} QA 工作日日报`,
    eventTypes: [profile === "app" ? "qa_digest" : "qa_web_digest"], sources: ["zentao"],
    channels: [`dingtalk-astra-qa-${profile}`], dedupWindowMs: 24 * 60 * 60 * 1000,
    render: event => formatQaDigest({ ...event.payload as QaDigest, profile }) }));
}
