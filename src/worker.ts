import { processJob } from "./delivery.js";
import { createRuntime } from "./runtime.js";

const { config, repository, queue } = await createRuntime();
let stopping = false;
await queue.recover();

async function run(): Promise<void> {
  while (!stopping) {
    const job = await queue.reserve(2);
    if (job) await processJob(job, repository, queue, {
      maxAttempts: config.maxAttempts,
      retryBaseMs: config.retryBaseMs,
      timeoutMs: config.deliveryTimeoutMs,
    });
  }
}

console.log(`notification worker started with concurrency=${config.workerConcurrency}`);
const workers = Array.from({ length: config.workerConcurrency }, () => run());

async function shutdown(): Promise<void> {
  stopping = true;
  await Promise.all(workers);
  await Promise.all([repository.close(), queue.close()]);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
await Promise.all(workers);
