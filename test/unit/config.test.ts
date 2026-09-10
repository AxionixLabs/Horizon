import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../../src/config.js";

const ENVIRONMENT_KEYS = [
  "APP_HOST",
  "APP_PORT",
  "DINGTALK_ACCESS_TOKEN",
  "DINGTALK_SECRET",
  "DELIVERY_TIMEOUT_MS",
  "NOTIFICATION_QUEUE_DRIVER",
  "NOTIFICATION_QUEUE_NAME",
  "NOTIFICATION_QUEUE_ATTEMPTS",
  "NOTIFICATION_QUEUE_BACKOFF_MS",
  "NOTIFICATION_WORKER_CONCURRENCY",
  "REDIS_URL",
  "STORAGE_DRIVER",
  "DATABASE_URL",
] as const;

function withEnvironment(values: Partial<Record<(typeof ENVIRONMENT_KEYS)[number], string>>, action: () => void): void {
  const previous = new Map(ENVIRONMENT_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of ENVIRONMENT_KEYS) delete process.env[key];
    for (const [key, value] of Object.entries(values)) process.env[key] = value;
    action();
  } finally {
    for (const key of ENVIRONMENT_KEYS) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("configuration", () => {
  it("loads required secrets with operational defaults", () => {
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret" }, () => {
      assert.deepEqual(loadConfig(), {
        host: "0.0.0.0",
        port: 8000,
        dingTalkAccessToken: "token",
        dingTalkSecret: "secret",
        timeoutMs: 10000,
        notificationQueue: {
          driver: "inline",
          name: "relayhub-notifications",
          redisUrl: "redis://127.0.0.1:6379",
          attempts: 5,
          backoffMs: 1000,
          workerConcurrency: 5,
        },
        storage: {
          driver: "memory",
          databaseUrl: "postgres://relayhub:relayhub@127.0.0.1:5432/relayhub",
        },
      });
    });
  });

  it("loads PostgreSQL storage settings", () => {
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", STORAGE_DRIVER: "postgres",
      DATABASE_URL: "postgresql://relayhub:secret@postgres:5432/relayhub" }, () => {
      assert.deepEqual(loadConfig().storage, {
        driver: "postgres",
        databaseUrl: "postgresql://relayhub:secret@postgres:5432/relayhub",
      });
    });
  });

  it("loads Redis queue and worker settings", () => {
    withEnvironment({
      DINGTALK_ACCESS_TOKEN: "token",
      DINGTALK_SECRET: "secret",
      NOTIFICATION_QUEUE_DRIVER: "redis",
      NOTIFICATION_QUEUE_NAME: "notifications-prod",
      NOTIFICATION_QUEUE_ATTEMPTS: "7",
      NOTIFICATION_QUEUE_BACKOFF_MS: "2500",
      NOTIFICATION_WORKER_CONCURRENCY: "3",
      REDIS_URL: "rediss://queue.internal:6380",
    }, () => {
      assert.deepEqual(loadConfig().notificationQueue, {
        driver: "redis",
        name: "notifications-prod",
        redisUrl: "rediss://queue.internal:6380",
        attempts: 7,
        backoffMs: 2500,
        workerConcurrency: 3,
      });
    });
  });

  it("rejects missing secrets and invalid numeric settings", () => {
    withEnvironment({}, () => assert.throws(loadConfig, /DINGTALK_ACCESS_TOKEN is required/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", APP_PORT: "70000" },
      () => assert.throws(loadConfig, /APP_PORT/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", DELIVERY_TIMEOUT_MS: "0" },
      () => assert.throws(loadConfig, /DELIVERY_TIMEOUT_MS/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret",
      NOTIFICATION_QUEUE_DRIVER: "kafka" }, () => assert.throws(loadConfig, /NOTIFICATION_QUEUE_DRIVER/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", REDIS_URL: "http://redis" },
      () => assert.throws(loadConfig, /REDIS_URL/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret",
      NOTIFICATION_WORKER_CONCURRENCY: "0" }, () => assert.throws(loadConfig, /NOTIFICATION_WORKER_CONCURRENCY/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret",
      NOTIFICATION_QUEUE_ATTEMPTS: "2x" }, () => assert.throws(loadConfig, /NOTIFICATION_QUEUE_ATTEMPTS/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", STORAGE_DRIVER: "sqlite" },
      () => assert.throws(loadConfig, /STORAGE_DRIVER/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", DATABASE_URL: "redis://db" },
      () => assert.throws(loadConfig, /DATABASE_URL/));
  });
});
