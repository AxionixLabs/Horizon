import type { Config } from "../config.js";
import { BullMqNotificationQueue } from "./bullmq-queue.js";
import { NotificationCenter, type NotificationDeliveryGuard } from "./notification-center.js";
import { InlineNotificationQueue, NotificationService } from "./queue.js";
import { NotificationRuleEngine } from "./rule-engine.js";
import { DingTalkChannel } from "./channels/dingtalk.js";
import { DingTalkConnectorChannel } from "./channels/dingtalk-connector.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import type { NotificationChannel, NotificationRule } from "./types.js";

export function createDefaultNotificationCenter(config: Config, guard?: NotificationDeliveryGuard, channels: NotificationChannel[] = []): NotificationCenter {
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
    ...channels,
  ], guard);
}

export function createNotificationService(config: Config, rules: NotificationRule[],
  repository: NotificationTaskRepository = new InMemoryNotificationTaskRepository(), guard?: NotificationDeliveryGuard,
  channels: NotificationChannel[] = []): NotificationService {
  const queue = config.notificationQueue.driver === "redis" ? new BullMqNotificationQueue(config.notificationQueue)
    : new InlineNotificationQueue(createDefaultNotificationCenter(config, guard, channels));
  return new NotificationService(new NotificationRuleEngine(rules), queue, repository);
}
