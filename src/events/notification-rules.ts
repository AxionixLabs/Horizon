import type { NotificationRule } from "../notifications/types.js";
import { formatGitPush } from "../git-push-formatter.js";
import { formatRelease } from "../release-formatter.js";
import type { ReleasePayload } from "./release.js";

export function gitNotificationRules(): NotificationRule[] {
  return [
    { id: "push-to-dingtalk", name: "Push notifications to DingTalk", eventTypes: ["push"], channels: ["dingtalk"],
      dedupWindowMs: 5 * 60 * 1000, render: event => formatGitPush(event.payload) },
    { id: "release-to-dingtalk", name: "NEEWER 正式发布成功通知", eventTypes: ["release"], channels: ["dingtalk"],
      dedupWindowMs: 24 * 60 * 60 * 1000, render: event => formatRelease(event.payload as ReleasePayload) },
  ];
}
