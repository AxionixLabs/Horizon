export interface AppConfig {
  env: string;
  host: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  adminApiKey: string;
  webhookMaxAgeSeconds: number;
  workerConcurrency: number;
  deliveryTimeoutMs: number;
  maxAttempts: number;
  retryBaseMs: number;
}

function integer(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

export function loadConfig(): AppConfig {
  const config: AppConfig = {
    env: process.env.APP_ENV ?? "development",
    host: process.env.APP_HOST ?? "0.0.0.0",
    port: integer("APP_PORT", 8000),
    databaseUrl: process.env.DATABASE_URL ?? "",
    redisUrl: process.env.REDIS_URL ?? "",
    adminApiKey: process.env.ADMIN_API_KEY ?? "",
    webhookMaxAgeSeconds: integer("WEBHOOK_MAX_AGE_SECONDS", 300),
    workerConcurrency: integer("WORKER_CONCURRENCY", 5),
    deliveryTimeoutMs: integer("DELIVERY_TIMEOUT_MS", 10_000),
    maxAttempts: integer("MAX_ATTEMPTS", 5),
    retryBaseMs: integer("RETRY_BASE_MS", 1_000),
  };
  if (!config.databaseUrl) throw new Error("DATABASE_URL is required");
  if (!config.redisUrl) throw new Error("REDIS_URL is required");
  if (!config.adminApiKey) throw new Error("ADMIN_API_KEY is required");
  return config;
}
