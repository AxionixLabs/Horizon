import { loadConfig } from "./config.js";
import { PostgresRepository } from "./postgres-repository.js";
import { RedisJobQueue } from "./redis-queue.js";

export async function createRuntime() {
  const config = loadConfig();
  const repository = new PostgresRepository(config.databaseUrl);
  const queue = new RedisJobQueue(config.redisUrl);
  await Promise.all([repository.initialize(), queue.connect()]);
  return { config, repository, queue };
}
