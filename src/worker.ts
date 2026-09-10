import { loadConfig } from "./config.js";
import { createDefaultNotificationCenter } from "./notifications/defaults.js";
import { createNotificationWorker } from "./notifications/worker.js";

const config = loadConfig();
if (config.notificationQueue.driver !== "redis") {
  throw new Error("notification worker requires NOTIFICATION_QUEUE_DRIVER=redis");
}

const worker = createNotificationWorker(
  config.notificationQueue,
  createDefaultNotificationCenter(config),
);
await worker.waitUntilReady();
console.log(JSON.stringify({
  event: "notification.worker.ready",
  queue: config.notificationQueue.name,
  concurrency: config.notificationQueue.workerConcurrency,
}));

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(JSON.stringify({ event: "notification.worker.stopping", signal }));
  try {
    await worker.close();
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
