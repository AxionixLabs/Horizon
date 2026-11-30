import { loadConfig } from "./config.js";
import { createApplicationNotificationCenter } from "./notification-assembly.js";
import { PostgresReleaseTestingRepository } from "./release-testing/repository.js";
import { createNotificationWorker } from "./notifications/worker.js";
import { InMemoryNotificationTaskRepository, PostgresNotificationTaskRepository } from "./notifications/repository.js";
import { PostgresDatabase } from "./storage/database.js";

const config = loadConfig();
if (config.notificationQueue.driver !== "redis") {
  throw new Error("notification worker requires NOTIFICATION_QUEUE_DRIVER=redis");
}

const database = config.storage.driver === "postgres" ? new PostgresDatabase(config.storage.databaseUrl) : undefined;
await database?.initialize();
const repository = database
  ? new PostgresNotificationTaskRepository(database)
  : new InMemoryNotificationTaskRepository();
const worker = createNotificationWorker(
  config.notificationQueue,
  createApplicationNotificationCenter(config, database ? new PostgresReleaseTestingRepository(database) : undefined),
  repository,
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
    await database?.close();
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
