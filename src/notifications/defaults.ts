import type { Config } from "../config.js";
import { formatGitPush } from "../git-push-formatter.js";
import { BullMqNotificationQueue } from "./bullmq-queue.js";
import { NotificationCenter } from "./notification-center.js";
import { InlineNotificationQueue, NotificationService } from "./queue.js";
import { NotificationRuleEngine } from "./rule-engine.js";
import { DingTalkChannel } from "./channels/dingtalk.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import type { NotificationRule } from "./types.js";
import type { ReleasePayload } from "../events/release.js";
import { formatRelease, formatPipelineFailure } from "../release-formatter.js";
import type { PipelineFailurePayload } from "../events/pipeline.js";
import { formatQaDigest, type QaDigest } from "../reporting/digest.js";

export function createDefaultNotificationCenter(config: Config): NotificationCenter {
  return new NotificationCenter([
    new DingTalkChannel(config.dingTalkAccessToken, config.dingTalkSecret, config.timeoutMs),
    ...(config.dingTalkApp ? [new DingTalkChannel(config.dingTalkApp.accessToken, config.dingTalkApp.secret,
      config.timeoutMs, "dingtalk-astra-qa-app")] : []),
  ]);
}

export function createDefaultNotificationService(
  config: Config,
  repository: NotificationTaskRepository = new InMemoryNotificationTaskRepository(),
): NotificationService {
  const pushRule: NotificationRule = {
    id: "push-to-dingtalk",
    name: "Push notifications to DingTalk",
    eventTypes: ["push"],
    channels: ["dingtalk"],
    dedupWindowMs: 5 * 60 * 1000,
    render: (event) => formatGitPush(event.payload),
  };

  const queue = config.notificationQueue.driver === "redis"
    ? new BullMqNotificationQueue(config.notificationQueue)
    : new InlineNotificationQueue(createDefaultNotificationCenter(config));
  const releaseRule: NotificationRule = {
    id: "release-to-dingtalk", name: "NEEWER 正式发布成功通知",
    eventTypes: ["release"], channels: ["dingtalk"], dedupWindowMs: 24 * 60 * 60 * 1000,
    render: (event) => formatRelease(event.payload as ReleasePayload),
  };
  const failureRule: NotificationRule = {
    id: "pipeline-failure-to-dingtalk", name: "NEEWER 流水线失败通知",
    eventTypes: ["pipeline"], sources: ["gitlab"], channels: ["dingtalk"], dedupWindowMs: 5 * 60 * 1000,
    render: (event) => formatPipelineFailure(event.payload as PipelineFailurePayload),
  };
  const qaRule: NotificationRule = {
    id: "qa-digest-to-astra-qa-app", name: "App QA 工作日日报", eventTypes: ["qa_digest"], sources: ["zentao"],
    channels: ["dingtalk-astra-qa-app"], dedupWindowMs: 24 * 60 * 60 * 1000,
    render: (event) => formatQaDigest(event.payload as QaDigest),
  };
  return new NotificationService(new NotificationRuleEngine([pushRule, releaseRule, failureRule, qaRule]), queue, repository);
}
