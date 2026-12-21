import { loadPlantClimateConfig,type PlantClimateConfig } from "./plants/climate.js";
import { loadQaReportConfig, type QaReportConfig } from "./reporting/config.js";
import { loadWebTaskSyncConfig, type WebTaskSyncConfig } from "./task-sync/config.js";
import { loadAiConfig, type AiConfig } from "./ai/config.js";
import { loadAgentConfig, type AgentConfig } from "./agent/config.js";
import { loadPipelineEvidenceConfig, type PipelineEvidenceConfig } from "./pipeline/config.js";

import { loadPublicationReviewConfig, type PublicationReviewConfig } from "./publication-review/config.js";
import { loadAccessConfig, type AccessConfig } from "./security/config.js";
import { loadAuthConfig, type AuthConfig } from "./security/auth-config.js";
import { loadZentaoStatisticsConfig, type ZentaoStatisticsConfig } from "./zentao-statistics/config.js";
import { loadZentaoWebhookConfig, type ZentaoWebhookConfig } from "./zentao-webhook/config.js";
import { loadZentaoBugsEventsConfig,
  type ZentaoBugsEventsRuntimeConfig } from "./zentao-bugs-events/config.js";
import { loadDeskflowUpdateConfig, type DeskflowUpdateConfig } from "./deskflow-update/config.js";
import { loadDingTalkMcpSessionConfig, type DingTalkMcpSessionConfig } from "./dingtalk-mcp/config.js";
import { loadReleaseTestingConfig, type ReleaseTestingConfig } from "./release-testing/config.js";
import { loadPhoneLoanNotificationConfig, type PhoneLoanNotificationConfig } from "./phone-loans/config.js";
import { loadDeviceAssetClientConfig, type DeviceAssetClientConfig } from "./device-assets/config.js";
import { PLATFORM_NAMESPACE } from "./branding.js";
import { loadTestReportSigningConfig, type TestReportSigningConfig } from "./test-reports/signing.js";

export type NotificationQueueDriver = "inline" | "redis";

export interface NotificationQueueConfig {
  driver: NotificationQueueDriver;
  name: string;
  redisUrl: string;
  attempts: number;
  backoffMs: number;
  workerConcurrency: number;
  recoveryIntervalMs?: number;
}

export type StorageDriver = "memory" | "postgres";

export interface StorageConfig {
  driver: StorageDriver;
  databaseUrl: string;
}

export interface Config {
  releaseId?: string;
  host: string;
  port: number;
  dingTalkAccessToken: string;
  dingTalkSecret: string;
  dingTalkApp?: { accessToken: string; secret: string };
  dingTalkWeb?: { accessToken: string; secret: string };
  dingTalkZentaoTest?: { accessToken: string; secret: string };
  zentaoWebhook?: ZentaoWebhookConfig;
  qaReport?: QaReportConfig;
  webQaReport?: QaReportConfig;
  webTaskSync?: WebTaskSyncConfig;
  publicationReview?: PublicationReviewConfig;
  ai?: AiConfig;
  plantClimate?: PlantClimateConfig;
  agent?: AgentConfig;
  pipelineEvidence?: PipelineEvidenceConfig;
  zentaoStatistics?: ZentaoStatisticsConfig;
  zentaoBugsEvents?: ZentaoBugsEventsRuntimeConfig;
  deskflowUpdate?: DeskflowUpdateConfig;
  dingTalkMcpSession?: DingTalkMcpSessionConfig;
  releaseTesting?: ReleaseTestingConfig;
  phoneLoanNotifications?: PhoneLoanNotificationConfig;
  deviceAssets?: DeviceAssetClientConfig;
  testReportSigning?: TestReportSigningConfig;
  timeoutMs: number;
  notificationQueue: NotificationQueueConfig;
  storage: StorageConfig;
  access?: AccessConfig;
  auth?: AuthConfig;
}

function storageConfig(): StorageConfig {
  const driver = process.env.STORAGE_DRIVER?.trim() || "memory";
  if (driver !== "memory" && driver !== "postgres") {
    throw new Error("STORAGE_DRIVER must be 'memory' or 'postgres'");
  }
  const databaseUrl = process.env.DATABASE_URL?.trim()
    || `postgres://${PLATFORM_NAMESPACE}:${PLATFORM_NAMESPACE}@127.0.0.1:5432/${PLATFORM_NAMESPACE}`;
  let parsedDatabaseUrl: URL;
  try { parsedDatabaseUrl = new URL(databaseUrl); }
  catch { throw new Error("DATABASE_URL must be a valid URL"); }
  if (parsedDatabaseUrl.protocol !== "postgres:" && parsedDatabaseUrl.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres or postgresql protocol");
  }
  return { driver, databaseUrl };
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function positiveInteger(name: string, fallback: string): number {
  const raw = process.env[name] ?? fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a positive integer`);
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function notificationQueueConfig(): NotificationQueueConfig {
  const driver = process.env.NOTIFICATION_QUEUE_DRIVER?.trim() || "inline";
  if (driver !== "inline" && driver !== "redis") {
    throw new Error("NOTIFICATION_QUEUE_DRIVER must be 'inline' or 'redis'");
  }
  const name = process.env.NOTIFICATION_QUEUE_NAME?.trim() || `${PLATFORM_NAMESPACE}-notifications`;
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error("NOTIFICATION_QUEUE_NAME may only contain letters, numbers, underscores, and hyphens");
  }
  const redisUrl = process.env.REDIS_URL?.trim() || "redis://127.0.0.1:6379";
  let parsedRedisUrl: URL;
  try { parsedRedisUrl = new URL(redisUrl); }
  catch { throw new Error("REDIS_URL must be a valid URL"); }
  if (parsedRedisUrl.protocol !== "redis:" && parsedRedisUrl.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use the redis or rediss protocol");
  }
  return {
    driver,
    name,
    redisUrl,
    attempts: positiveInteger("NOTIFICATION_QUEUE_ATTEMPTS", "5"),
    backoffMs: positiveInteger("NOTIFICATION_QUEUE_BACKOFF_MS", "1000"),
    workerConcurrency: positiveInteger("NOTIFICATION_WORKER_CONCURRENCY", "5"),
    recoveryIntervalMs: positiveInteger("NOTIFICATION_RECOVERY_INTERVAL_MS", "30000"),
  };
}

export function loadConfig(): Config {
  const port = Number.parseInt(process.env.APP_PORT ?? "8000", 10);
  const timeoutMs = Number.parseInt(process.env.DELIVERY_TIMEOUT_MS ?? "10000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("APP_PORT must be a valid port");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error("DELIVERY_TIMEOUT_MS must be positive");
  const appToken = process.env.ASTRA_QA_APP_ACCESS_TOKEN?.trim();
  const appSecret = process.env.ASTRA_QA_APP_SECRET?.trim();
  if (Boolean(appToken) !== Boolean(appSecret)) throw new Error("ASTRA_QA_APP_ACCESS_TOKEN and ASTRA_QA_APP_SECRET must be configured together");
  const webToken = process.env.ASTRA_QA_WEB_ACCESS_TOKEN?.trim();
  const webSecret = process.env.ASTRA_QA_WEB_SECRET?.trim();
  if (Boolean(webToken) !== Boolean(webSecret)) throw new Error("ASTRA_QA_WEB_ACCESS_TOKEN and ASTRA_QA_WEB_SECRET must be configured together");
  const qaReport = loadQaReportConfig();
  const webQaReport = loadQaReportConfig("web");
  const notificationQueue = notificationQueueConfig();
  const storage = storageConfig();
  const auth = loadAuthConfig();
  const ai = loadAiConfig();
  const agent = loadAgentConfig();
  if (agent.enabled && (storage.driver !== "postgres" || !ai.enabled || !ai.apiKey)) {
    throw new Error("Enabled agents require STORAGE_DRIVER=postgres, AI_ENABLED=true and AI_API_KEY");
  }
  if (agent.enabled && agent.maxOutputTokens > ai.maxOutputTokens) {
    throw new Error("AGENT_MAX_OUTPUT_TOKENS must not exceed AI_MAX_OUTPUT_TOKENS");
  }
  const webTaskSync = loadWebTaskSyncConfig();
  const publicationReview = loadPublicationReviewConfig();
  const pipelineEvidence = loadPipelineEvidenceConfig();
  const zentaoStatistics = loadZentaoStatisticsConfig(qaReport, webQaReport);
  const zentaoBugsEvents = loadZentaoBugsEventsConfig();
  const deskflowUpdate = loadDeskflowUpdateConfig();
  const dingTalkMcpSession = loadDingTalkMcpSessionConfig();
  const releaseTesting = loadReleaseTestingConfig();
  const phoneLoanNotifications = loadPhoneLoanNotificationConfig(process.env);
  const deviceAssets = loadDeviceAssetClientConfig();
  const testReportSigning = loadTestReportSigningConfig();
  if (phoneLoanNotifications.enabled && (storage.driver !== "postgres" || notificationQueue.driver !== "redis")) {
    throw new Error("Enabled phone loan notifications require STORAGE_DRIVER=postgres and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  const testToken = process.env.ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN?.trim();
  const testSecret = process.env.ZENTAO_WEBHOOK_TEST_SECRET?.trim();
  if (Boolean(testToken) !== Boolean(testSecret)) throw new Error("ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN and ZENTAO_WEBHOOK_TEST_SECRET must be configured together");
  const zentaoWebhook = loadZentaoWebhookConfig(qaReport, webQaReport);
  if (zentaoWebhook && (storage.driver !== "postgres" || notificationQueue.driver !== "redis" || !testToken || !testSecret)) {
    throw new Error("Enabled ZenTao webhook requires PostgreSQL, Redis and the dedicated test robot credentials");
  }
  if (zentaoStatistics?.enabled && (storage.driver !== "postgres" || notificationQueue.driver !== "redis")) {
    throw new Error("Enabled ZenTao statistics require STORAGE_DRIVER=postgres and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  if (zentaoBugsEvents && (!ai.enabled || !ai.apiKey)) {
    throw new Error("Enabled ZenTao BUG submissions require AI_ENABLED=true and AI_API_KEY");
  }
  if (zentaoBugsEvents && storage.driver === "postgres" && !zentaoBugsEvents.submissionKey) {
    throw new Error("ZENTAO_BUGS_SUBMISSION_KEY is required for persistent submission tasks");
  }
  if (pipelineEvidence && (storage.driver !== "postgres" || notificationQueue.driver !== "redis")) {
    throw new Error("Configured pipeline evidence requires STORAGE_DRIVER=postgres and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  if (webTaskSync?.enabled && (storage.driver !== "postgres" || notificationQueue.driver !== "redis")) {
    throw new Error("Enabled Web task sync requires STORAGE_DRIVER=postgres and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  if (webTaskSync?.enabled && (!webToken || !webSecret)) {
    throw new Error("Enabled Web task sync requires ASTRA_QA_WEB credentials");
  }
  if (qaReport?.enabled && (!appToken || !appSecret || notificationQueue.driver !== "redis")) {
    throw new Error("Enabled QA reports require ASTRA_QA_APP credentials and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  if (webQaReport?.enabled && (!webToken || !webSecret || notificationQueue.driver !== "redis")) {
    throw new Error("Enabled Web QA reports require ASTRA_QA_WEB credentials and NOTIFICATION_QUEUE_DRIVER=redis");
  }
  if ((qaReport?.enabled || webQaReport?.enabled) && (storage.driver !== "postgres" || !(qaReport ?? webQaReport)?.publicUrl)) {
    throw new Error("Enabled QA reports require STORAGE_DRIVER=postgres and QA_REPORT_PUBLIC_URL for persistent daily baselines");
  }
  if (notificationQueue.driver === "redis" && storage.driver !== "postgres") {
    throw new Error("NOTIFICATION_QUEUE_DRIVER=redis requires STORAGE_DRIVER=postgres");
  }
  return {
    host: process.env.APP_HOST ?? "0.0.0.0",
    releaseId: process.env.RELEASE_ID?.trim() || "development",
    port,
    dingTalkAccessToken: required("ASTRA_QA_ACCESS_TOKEN"),
    dingTalkSecret: required("ASTRA_QA_SECRET"),
    ...(appToken && appSecret ? { dingTalkApp: { accessToken: appToken, secret: appSecret } } : {}),
    ...(webToken && webSecret ? { dingTalkWeb: { accessToken: webToken, secret: webSecret } } : {}),
    ...(testToken && testSecret ? { dingTalkZentaoTest: { accessToken: testToken, secret: testSecret } } : {}),
    ...(zentaoWebhook ? { zentaoWebhook } : {}),
    ...(qaReport ? { qaReport } : {}),
    ...(webQaReport ? { webQaReport } : {}),
    ...(webTaskSync ? { webTaskSync } : {}),
    ...(publicationReview ? { publicationReview } : {}),
    ai,
    plantClimate: loadPlantClimateConfig(),
    ...(agent.enabled ? { agent } : {}),
    ...(pipelineEvidence ? { pipelineEvidence } : {}),
    ...(zentaoStatistics ? { zentaoStatistics } : {}),
    ...(zentaoBugsEvents ? { zentaoBugsEvents } : {}),
    ...(deskflowUpdate ? { deskflowUpdate } : {}),
    ...(dingTalkMcpSession ? { dingTalkMcpSession } : {}),
    ...(releaseTesting.contactMcpUrl || releaseTesting.initialGalaxyProjectUrls ? { releaseTesting } : {}),
    ...(phoneLoanNotifications.enabled ? { phoneLoanNotifications } : {}),
    ...(deviceAssets ? { deviceAssets } : {}),
    ...(testReportSigning ? { testReportSigning } : {}),
    timeoutMs,
    notificationQueue,
    storage,
    access: loadAccessConfig(),
    auth,
  };
}
