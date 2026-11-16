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
import { zentaoTaskNotificationRules } from "./zentao-webhook/task-notifications.js";
import { weeklyReportNotificationRules } from "./weekly-report/notification-rules.js";

export function applicationNotificationRules(config: Config) {
  return [...gitNotificationRules(), ...pipelineNotificationRules(), ...qaNotificationRules(),
    ...webTaskNotificationRules(), ...publicationNotificationRules(config.publicationReview),
    ...weeklyReportNotificationRules(config),
    ...zentaoWebhookNotificationRules(Boolean(config.zentaoWebhook), Boolean(config.zentaoWebhook?.connectorUrl)),
    ...zentaoTaskNotificationRules(Boolean(config.zentaoWebhook?.tasks), Boolean(config.zentaoWebhook?.connectorUrl))];
}

export function createDefaultNotificationService(config: Config, repository?: NotificationTaskRepository) {
  return createNotificationService(config, applicationNotificationRules(config), repository);
}

export function createApplicationNotificationModule(config: Config, repository?: NotificationTaskRepository): RelayModule {
  const module = createNotificationModule(config, repository, applicationNotificationRules(config));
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
