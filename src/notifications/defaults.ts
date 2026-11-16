import type { Config } from "../config.js";
import { BullMqNotificationQueue } from "./bullmq-queue.js";
import { NotificationCenter } from "./notification-center.js";
import { InlineNotificationQueue, NotificationService } from "./queue.js";
import { NotificationRuleEngine } from "./rule-engine.js";
import { DingTalkChannel } from "./channels/dingtalk.js";
import { DingTalkConnectorChannel } from "./channels/dingtalk-connector.js";
import { DINGTALK_WEEKLY_REPORT_CHANNEL, DingTalkUserConnectorChannel } from "./channels/dingtalk-user-connector.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import type { NotificationRule } from "./types.js";

export function createDefaultNotificationCenter(config: Config): NotificationCenter {
  return new NotificationCenter([
    new DingTalkChannel(config.dingTalkAccessToken, config.dingTalkSecret, config.timeoutMs),
    ...(config.dingTalkApp ? [new DingTalkChannel(config.dingTalkApp.accessToken, config.dingTalkApp.secret,
      config.timeoutMs, "dingtalk-astra-qa-app")] : []),
    ...(config.dingTalkWeb ? [new DingTalkChannel(config.dingTalkWeb.accessToken, config.dingTalkWeb.secret,
      config.timeoutMs, "dingtalk-astra-qa-web")] : []),
    ...(config.dingTalkZentaoTest ? [new DingTalkChannel(config.dingTalkZentaoTest.accessToken, config.dingTalkZentaoTest.secret,
      config.timeoutMs, "dingtalk-zentao-test")] : []),
    ...(config.zentaoWebhook?.connectorUrl ? [new DingTalkConnectorChannel(config.zentaoWebhook.connectorUrl,
      config.timeoutMs, "dingtalk-zentao-connector")] : []),
    ...(config.weeklyReport?.notificationWebhookUrl && config.weeklyReport.contactMcpUrl
      ? [new DingTalkUserConnectorChannel(config.weeklyReport.notificationWebhookUrl, config.weeklyReport.contactMcpUrl,
        config.timeoutMs, DINGTALK_WEEKLY_REPORT_CHANNEL)] : []),
  ]);
}

export function createNotificationService(config: Config, rules: NotificationRule[],
  repository: NotificationTaskRepository = new InMemoryNotificationTaskRepository()): NotificationService {
  const queue = config.notificationQueue.driver === "redis" ? new BullMqNotificationQueue(config.notificationQueue)
    : new InlineNotificationQueue(createDefaultNotificationCenter(config));
  return new NotificationService(new NotificationRuleEngine(rules), queue, repository);
}
