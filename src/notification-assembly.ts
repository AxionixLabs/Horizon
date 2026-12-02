import type { Config } from "./config.js";
import type { NotificationTaskRepository } from "./notifications/repository.js";
import { createNotificationModule } from "./notifications/module.js";
import { createNotificationService } from "./notifications/defaults.js";
import { gitNotificationRules } from "./events/notification-rules.js";
import { pipelineNotificationRules } from "./pipeline/notification-rules.js";
import { qaNotificationRules } from "./reporting/notification-rules.js";
import { webTaskNotificationRules } from "./task-sync/notification-rules.js";
import { publicationNotificationRules } from "./publication-review/notification-rules.js";
import { formatGitPush } from "./git-push-formatter.js";
import type { RelayModule } from "./core/module.js";
import { zentaoWebhookNotificationRules } from "./zentao-webhook/notification-rules.js";
import { assignmentNotificationRules } from "./release-testing/assignment-rules.js";
import { assignmentDeliveryGuard } from "./release-testing/assignment-service.js";
import type { ReleaseTestingRepository } from "./release-testing/types.js";
import { createDefaultNotificationCenter } from "./notifications/defaults.js";
import { taskNotificationRules } from "./release-testing/notification-rules.js";
import { DingTalkChannel } from "./notifications/channels/dingtalk.js";
import { PHONE_LOAN_GROUP_CHANNEL } from "./phone-loans/config.js";
import { DingTalkPhoneLoanDirectChannel } from "./phone-loans/dingtalk-channel.js";
import { phoneLoanNotificationRules } from "./phone-loans/notification-rules.js";
import { overtimeNotificationRules } from "./overtime/notification-rules.js";

function phoneLoanChannels(config: Config) {
  const phoneLoans = config.phoneLoanNotifications;
  if (!phoneLoans?.enabled) return [];
  return [new DingTalkPhoneLoanDirectChannel(phoneLoans.direct, config.timeoutMs),
    ...(phoneLoans.group
      ? [new DingTalkChannel(phoneLoans.group.accessToken, phoneLoans.group.secret, config.timeoutMs, PHONE_LOAN_GROUP_CHANNEL)]
      : [])];
}

export function applicationNotificationRules(config: Config) {
  return [...gitNotificationRules(), ...pipelineNotificationRules(), ...qaNotificationRules(),
    ...webTaskNotificationRules(), ...publicationNotificationRules(config.publicationReview),
    ...taskNotificationRules(), ...assignmentNotificationRules(), ...phoneLoanNotificationRules(config.phoneLoanNotifications), ...overtimeNotificationRules(),
    ...zentaoWebhookNotificationRules(Boolean(config.zentaoWebhook), Boolean(config.zentaoWebhook?.connectorUrl))];
}

export function createApplicationNotificationCenter(config: Config, releaseRepository?: ReleaseTestingRepository) {
  return createDefaultNotificationCenter(config, assignmentDeliveryGuard(releaseRepository, config.releaseTesting?.assignmentNotifications?.enabled ?? false), phoneLoanChannels(config));
}

export function createDefaultNotificationService(config: Config, repository?: NotificationTaskRepository, releaseRepository?: ReleaseTestingRepository) {
  return createNotificationService(config, applicationNotificationRules(config), repository,
    assignmentDeliveryGuard(releaseRepository, config.releaseTesting?.assignmentNotifications?.enabled ?? false), phoneLoanChannels(config));
}

export function createApplicationNotificationModule(config: Config, repository?: NotificationTaskRepository, releaseRepository?: ReleaseTestingRepository): RelayModule {
  const module = createNotificationModule(config, repository, applicationNotificationRules(config),
    assignmentDeliveryGuard(releaseRepository, config.releaseTesting?.assignmentNotifications?.enabled ?? false), phoneLoanChannels(config));
  return { ...module, register(context) {
    const cleanup = module.register(context);
    const removePreview = context.capabilities.register({ name: "notifications.preview-push", access: "read",
      description: "Preview a Git push notification without sending.",
      inputSchema: { type: "object", properties: { payload: { type: "object" } }, required: ["payload"], additionalProperties: false },
      execute(input) {
        if (!input || typeof input !== "object" || !("payload" in input)) throw new Error("notifications.preview-push requires a payload");
        return formatGitPush(input.payload);
      } });
    return async () => { removePreview(); await cleanup?.(); };
  } };
}
