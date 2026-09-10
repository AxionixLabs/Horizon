import type { Config } from "../config.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { formatGitPush } from "../git-push-formatter.js";
import { createDefaultNotificationService } from "./defaults.js";

function payloadFrom(input: unknown): unknown {
  if (input === null || typeof input !== "object" || !("payload" in input)) {
    throw new Error("notifications.preview-push requires a payload");
  }
  return input.payload;
}

export function createNotificationModule(config: Config): RelayModule {
  const notificationService = createDefaultNotificationService(config);
  return {
    name: "notifications",
    register({ events, capabilities, http }) {
      const unsubscribe = events.subscribe("push", (event) => notificationService.handle(event).then(() => undefined));
      const unregisterPreview = capabilities.register({
        name: "notifications.preview-push",
        description: "Render a push event as a notification without sending it.",
        access: "read",
        inputSchema: {
          type: "object",
          properties: { payload: { type: "object" } },
          required: ["payload"],
          additionalProperties: false,
        },
        execute: (input) => formatGitPush(payloadFrom(input)),
      });
      const unregisterChannels = capabilities.register({
        name: "notifications.channels.list",
        description: "List notification channels configured in this RelayHub instance.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => [{ name: "dingtalk" }],
      });
      const unregisterQueueStatus = capabilities.register({
        name: "notifications.queue.status",
        description: "Read notification queue readiness and job counts.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => notificationService.status(),
      });
      const unregisterQueueRoute = http.register({
        id: "notifications.queue.status",
        method: "GET",
        match: exactPath("/api/v1/notifications/queue"),
        async handle() {
          return { status: 200, body: await notificationService.status() };
        },
      });

      return async () => {
        unsubscribe();
        unregisterPreview();
        unregisterChannels();
        unregisterQueueStatus();
        unregisterQueueRoute();
        await notificationService.close();
      };
    },
  };
}
