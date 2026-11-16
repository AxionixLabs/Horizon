import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../../src/config.js";

const ENVIRONMENT_KEYS = [
  "DINGTALK_MCP_SESSION_ENABLED", "DINGTALK_MCP_INSTANCE_ID", "DINGTALK_MCP_OAUTH_CLIENT_ID", "DINGTALK_MCP_SESSION_KEY", "DINGTALK_MCP_SESSION_DIR", "DINGTALK_MCP_BROWSER_PATH",
  "AGENT_ENABLED", "AGENT_CLIENTS_JSON", "AGENT_MAX_ROUNDS", "AGENT_MAX_DURATION_MS", "AGENT_MAX_CONCURRENT_RUNS", "AGENT_MAX_PENDING_RUNS", "AGENT_MAX_OUTPUT_TOKENS",
  "DESKFLOW_GITLAB_BASE_URL", "DESKFLOW_GITLAB_PROJECT", "DESKFLOW_GITLAB_TOKEN", "DESKFLOW_GITLAB_TIMEOUT_MS", "DESKFLOW_PUBLIC_BASE_URL",
  "RELAYHUB_RELEASE_ID", "ADMIN_API_TOKEN", "WEBHOOK_GITLAB_TOKEN", "WEBHOOK_GITHUB_SECRET", "WEBHOOK_RELEASE_TOKEN", "WEBHOOK_TRUSTED_IPS",
  "NOTIFICATION_RECOVERY_INTERVAL_MS", "ZENTAO_STATS_ENABLED", "ZENTAO_STATS_WEBHOOK_URL",
  "ZENTAO_WEBHOOK_ENABLED", "ZENTAO_WEBHOOK_TOKEN", "ZENTAO_WEBHOOK_TRUSTED_IPS", "ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN", "ZENTAO_WEBHOOK_TEST_SECRET",
  "ZENTAO_WEBHOOK_CONNECTOR_URL",
  "ZENTAO_BUGS_URL", "ZENTAO_BUGS_SUBMISSION_DIR", "ZENTAO_BUGS_NOTIFY_WEBHOOK_URL",
  "DINGTALK_CONTACT_MCP_URL",
  "WEEKLY_REPORT_NOTIFY_WEBHOOK_URL",
  "ZENTAO_TASK_WEBHOOK_ENABLED", "ZENTAO_TASK_PROJECTS", "ZENTAO_TASK_OCR_ENABLED", "AI_ZENTAO_TASK_SUMMARY_ENABLED",
  "APP_HOST",
  "APP_PORT",
  "ASTRA_QA_ACCESS_TOKEN",
  "ASTRA_QA_SECRET",
  "ASTRA_QA_APP_ACCESS_TOKEN",
  "ASTRA_QA_APP_SECRET",
  "ASTRA_QA_WEB_ACCESS_TOKEN",
  "ASTRA_QA_WEB_SECRET",
  "QA_REPORT_ENABLED",
  "WEB_QA_REPORT_ENABLED", "ZENTAO_WEB_PRODUCTS", "QA_REPORT_PUBLIC_URL",
  "ZENTAO_TOKEN",
  "ZENTAO_ACCOUNT",
  "ZENTAO_PASSWORD",
  "ZENTAO_PRODUCTS",
  "ZENTAO_BASE_URL",
  "QA_REPORT_CALENDAR_FILE",
  "QA_REPORT_CALENDAR_CACHE_DIR",
  "DELIVERY_TIMEOUT_MS",
  "NOTIFICATION_QUEUE_DRIVER",
  "NOTIFICATION_QUEUE_NAME",
  "NOTIFICATION_QUEUE_ATTEMPTS",
  "NOTIFICATION_QUEUE_BACKOFF_MS",
  "NOTIFICATION_WORKER_CONCURRENCY",
  "REDIS_URL",
  "STORAGE_DRIVER",
  "DATABASE_URL",
  "WEB_TASK_SYNC_ENABLED",
  "DINGTALK_AI_TABLE_MCP_URL",
  "PUBLICATION_REVIEW_AT_USER_ID",
  "PUBLICATION_REVIEW_AI_TOKEN", "PUBLICATION_REVIEW_AI_REPOSITORY",
  "PUBLICATION_REVIEW_APP_DELIVERY_TOKEN", "PUBLICATION_REVIEW_APP_DELIVERY_REPOSITORY", "PUBLICATION_REVIEW_APP_AT_USER_ID",
  "PUBLICATION_REVIEW_AI_DELIVERY_TOKEN", "PUBLICATION_REVIEW_AI_DELIVERY_REPOSITORY", "PUBLICATION_REVIEW_AI_AT_USER_ID",
  "PUBLICATION_REVIEW_APP_ASSESSMENT_TOKEN", "PUBLICATION_REVIEW_AI_ASSESSMENT_TOKEN",
  "AI_ENABLED", "AI_PROVIDER", "AI_API_STYLE", "AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_REASONING_EFFORT",
  "AI_TIMEOUT_MS", "AI_MAX_OUTPUT_TOKENS", "AI_MAX_INPUT_CHARS", "AI_MAX_CONCURRENT_REQUESTS",
  "AI_QA_DIGEST_ENABLED", "AI_WEB_TASKS_ENABLED", "AI_ZENTAO_BUG_REVIEW_ENABLED", "AI_ZENTAO_BUG_SUMMARY_ENABLED", "AI_SUMMARY_TIMEOUT_MS",
  "AI_PIPELINE_FAILURE_ENABLED", "PIPELINE_EVIDENCE_TOKEN", "PIPELINE_EVIDENCE_PROJECTS", "PIPELINE_EVIDENCE_WAIT_MS",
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
  it("enables DeskFlow updates only with a complete GitLab release configuration", () => {
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret" },
      () => assert.equal(loadConfig().deskflowUpdate, undefined));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      DESKFLOW_GITLAB_BASE_URL: "http://gitlab.test", DESKFLOW_GITLAB_PROJECT: "toolbox/deskflow",
      DESKFLOW_GITLAB_TOKEN: "private-token", DESKFLOW_PUBLIC_BASE_URL: "http://relay.test" },
    () => assert.deepEqual(loadConfig().deskflowUpdate, { gitlabBaseUrl: "http://gitlab.test", projectPath: "toolbox/deskflow",
      token: "private-token", publicBaseUrl: "http://relay.test", timeoutMs: 30_000 }));
  });
  it("requires persistent storage, a configured model and bounded output before enabling external agents", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", AGENT_ENABLED: "true",
      AGENT_CLIENTS_JSON: JSON.stringify([{ id: "test", token: "t".repeat(32), channels: ["test"], repositories: ["*"] }]),
      AI_ENABLED: "true", AI_API_KEY: "test-model-key", STORAGE_DRIVER: "postgres" };
    withEnvironment(base, () => assert.equal(loadConfig().agent?.enabled, true));
    withEnvironment({ ...base, STORAGE_DRIVER: "memory" }, () => assert.throws(loadConfig, /Enabled agents require/));
    withEnvironment({ ...base, AI_ENABLED: "false" }, () => assert.throws(loadConfig, /Enabled agents require/));
    withEnvironment({ ...base, AI_MAX_OUTPUT_TOKENS: "128" }, () => assert.throws(loadConfig, /must not exceed/));
    withEnvironment({ ...base, AGENT_ENABLED: "false" }, () => assert.equal(loadConfig().agent, undefined));
  });
  it("configures ZenTao BUG submissions on the main API with durable file storage and AI", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      ZENTAO_BUGS_URL: "http://192.168.2.246/zentao/api.php/v1/products/",
      ZENTAO_BUGS_SUBMISSION_DIR: ".artifacts/test-zentao-bugs",
      AI_ENABLED: "true", AI_API_KEY: "private-ai-key" };
    withEnvironment(base, () => {
      const config = loadConfig();
      assert.equal(config.zentaoBugsEvents?.url, base.ZENTAO_BUGS_URL);
      assert.match(config.zentaoBugsEvents?.submissionDirectory ?? "", /[\\/]\.artifacts[\\/]test-zentao-bugs$/);
    });
    withEnvironment({ ...base, AI_ENABLED: "false", AI_API_KEY: "" },
      () => assert.throws(loadConfig, /BUG submissions require AI_ENABLED/));
    withEnvironment({ ...base, ZENTAO_BUGS_NOTIFY_WEBHOOK_URL:
      "https://connector.dingtalk.com/webhook/flow/test" },
    () => assert.throws(loadConfig, /requires DINGTALK_CONTACT_MCP_URL/));
    withEnvironment({ ...base, ZENTAO_BUGS_URL: "https://zentao.example/wrong" },
      () => assert.throws(loadConfig, /ZenTao BUG URL/));
  });
  it("requires explicit source authentication, durable queues and independent test credentials for ZenTao webhooks", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "main", ASTRA_QA_SECRET: "main-secret", ZENTAO_TOKEN: "zentao",
      ZENTAO_PRODUCTS: "18", ZENTAO_WEB_PRODUCTS: "12", ZENTAO_WEBHOOK_ENABLED: "true",
      ZENTAO_WEBHOOK_TRUSTED_IPS: "192.0.2.10", ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN: "test", ZENTAO_WEBHOOK_TEST_SECRET: "test-secret",
      STORAGE_DRIVER: "postgres", NOTIFICATION_QUEUE_DRIVER: "redis" };
    withEnvironment(base, () => { assert.equal(loadConfig().zentaoWebhook?.groups.length, 2); assert.equal(loadConfig().dingTalkZentaoTest?.accessToken, "test"); });
    withEnvironment({ ...base, ZENTAO_PRODUCTS: "", ZENTAO_WEBHOOK_TOKEN: "x".repeat(32) }, () => assert.equal(loadConfig().zentaoWebhook?.groups[0]?.name, "web"));
    withEnvironment({ ...base, ZENTAO_WEBHOOK_ENABLED: "false" }, () => assert.equal(loadConfig().zentaoWebhook, undefined));
    withEnvironment({ ...base, ZENTAO_TASK_WEBHOOK_ENABLED: "true", ZENTAO_TASK_PROJECTS: "40,29,40", ZENTAO_TASK_OCR_ENABLED: "true" }, () =>
      assert.deepEqual(loadConfig().zentaoWebhook?.tasks, { projects: [40, 29], ocr: true }));
    for (const override of [{ ZENTAO_TASK_WEBHOOK_ENABLED: "true" }, { ZENTAO_TASK_WEBHOOK_ENABLED: "yes" },
      { ZENTAO_TASK_OCR_ENABLED: "yes" }, { ZENTAO_TASK_WEBHOOK_ENABLED: "true", ZENTAO_TASK_PROJECTS: "0" },
      { ZENTAO_TASK_WEBHOOK_ENABLED: "true", ZENTAO_TASK_PROJECTS: "a" }]) {
      withEnvironment({ ...base, ...override }, () => assert.throws(loadConfig, /ZENTAO_TASK/));
    }
    const connector = "https://connector.dingtalk.com/webhook/flow/test";
    withEnvironment({ ...base, ZENTAO_WEBHOOK_CONNECTOR_URL: connector }, () => assert.equal(loadConfig().zentaoWebhook?.connectorUrl, connector));
    for (const url of ["invalid", "http://connector.dingtalk.com/webhook/flow/test", "https://private.test/webhook/flow/test",
      connector + "?key=private", connector + "#secret", "https://user:pass@connector.dingtalk.com/webhook/flow/test",
      "https://connector.dingtalk.com:444/webhook/flow/test", "https://connector.dingtalk.com/wrong"]) {
      withEnvironment({ ...base, ZENTAO_WEBHOOK_CONNECTOR_URL: url }, () => assert.throws(loadConfig, error => {
        assert(error instanceof Error);
        assert.match(error.message, /ZENTAO_WEBHOOK_CONNECTOR_URL/);
        assert.ok(!error.message.includes(url));
        return true;
      }));
    }
    const contact = "https://mcp-gw.dingtalk.com/server/contact?key=private";
    withEnvironment({ ...base, DINGTALK_CONTACT_MCP_URL: contact }, () => assert.equal(loadConfig().zentaoWebhook?.contactMcpUrl, contact));
    for (const url of ["invalid", "http://mcp-gw.dingtalk.com/server/contact?key=private", "https://mcp-gw.dingtalk.com/server/contact"]) {
      withEnvironment({ ...base, DINGTALK_CONTACT_MCP_URL: url }, () => assert.throws(loadConfig, error => {
        assert(error instanceof Error); assert.match(error.message, /DINGTALK_CONTACT_MCP_URL/); assert.ok(!error.message.includes(url)); return true;
      }));
    }
    for (const override of [{ ZENTAO_WEBHOOK_ENABLED: "yes" }, { ZENTAO_TOKEN: "" }, { ZENTAO_WEBHOOK_TRUSTED_IPS: "" },
      { ZENTAO_WEBHOOK_TRUSTED_IPS: "192.0.2.0/24" }, { ZENTAO_WEBHOOK_TOKEN: "short" }, { ZENTAO_WEBHOOK_TOKEN: "x".repeat(32) + "\ninjected" },
      { ZENTAO_WEBHOOK_TEST_SECRET: "" }, { ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN: "", ZENTAO_WEBHOOK_TEST_SECRET: "" },
      { STORAGE_DRIVER: "memory" }, { NOTIFICATION_QUEUE_DRIVER: "inline" }]) {
      withEnvironment({ ...base, ...override }, () => assert.throws(loadConfig, /ZenTao webhook|ZENTAO_WEBHOOK/));
    }
  });
  it("validates daily statistics credentials and durable infrastructure independently of QA notifications", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", ZENTAO_TOKEN: "token",
      ZENTAO_PRODUCTS: "19,20,38", ZENTAO_WEB_PRODUCTS: "12", ZENTAO_STATS_ENABLED: "true",
      ZENTAO_STATS_WEBHOOK_URL: "https://connector.dingtalk.com/webhook/flow/test",
      STORAGE_DRIVER: "postgres", NOTIFICATION_QUEUE_DRIVER: "redis" };
    withEnvironment(base, () => {
      assert.equal(loadConfig().zentaoStatistics?.enabled, true);
      assert.equal(loadConfig().qaReport?.enabled, false);
      assert.equal(loadConfig().zentaoStatistics?.groups[0]?.products.length, 3);
    });
    for (const override of [{ ZENTAO_STATS_ENABLED: "yes" }, { ZENTAO_STATS_WEBHOOK_URL: "" }, { ZENTAO_WEB_PRODUCTS: "" },
      { ZENTAO_STATS_WEBHOOK_URL: "https://other.test/webhook/flow/secret" }, { ZENTAO_STATS_WEBHOOK_URL: "invalid" },
      { STORAGE_DRIVER: "memory" }, { NOTIFICATION_QUEUE_DRIVER: "inline" }]) {
      withEnvironment({ ...base, ...override }, () => assert.throws(loadConfig, /statistics|ZENTAO_STATS/));
    }
    withEnvironment({ ...base, ZENTAO_STATS_ENABLED: "false", ZENTAO_STATS_WEBHOOK_URL: "" },
      () => assert.equal(loadConfig().zentaoStatistics?.enabled, false));
  });
  it("enables project assessment only with a separate token bound to its delivery repository", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      PUBLICATION_REVIEW_APP_DELIVERY_TOKEN: "a".repeat(32), PUBLICATION_REVIEW_APP_DELIVERY_REPOSITORY: "team/docs/app",
      PUBLICATION_REVIEW_AI_DELIVERY_TOKEN: "b".repeat(32), PUBLICATION_REVIEW_AI_DELIVERY_REPOSITORY: "team/docs/ai",
      PUBLICATION_REVIEW_APP_ASSESSMENT_TOKEN: "c".repeat(32), PUBLICATION_REVIEW_AI_ASSESSMENT_TOKEN: "d".repeat(32) };
    withEnvironment(base, () => {
      assert.equal(loadConfig().publicationReview?.groups?.app?.assessmentToken, "c".repeat(32));
      assert.equal(loadConfig().publicationReview?.groups?.ai?.assessmentToken, "d".repeat(32));
    });
    for (const value of [
      { PUBLICATION_REVIEW_APP_ASSESSMENT_TOKEN: "short" }, { PUBLICATION_REVIEW_AI_ASSESSMENT_TOKEN: "x ".repeat(32) },
      { PUBLICATION_REVIEW_APP_ASSESSMENT_TOKEN: "a".repeat(32) }, { PUBLICATION_REVIEW_AI_ASSESSMENT_TOKEN: "c".repeat(32) },
      { PUBLICATION_REVIEW_APP_DELIVERY_TOKEN: "", PUBLICATION_REVIEW_APP_DELIVERY_REPOSITORY: "" },
      { PUBLICATION_REVIEW_AI_TOKEN: "c".repeat(32), PUBLICATION_REVIEW_AI_REPOSITORY: "team/docs" },
    ]) withEnvironment({ ...base, ...value }, () => assert.throws(loadConfig, /ASSESSMENT_TOKEN|scoped delivery|distinct/));
  });
  it("keeps App and AI delivery credentials separate from AI approval and makes mentions optional", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      PUBLICATION_REVIEW_APP_DELIVERY_TOKEN: "a".repeat(32), PUBLICATION_REVIEW_APP_DELIVERY_REPOSITORY: "team/docs/app",
      PUBLICATION_REVIEW_AI_DELIVERY_TOKEN: "b".repeat(32), PUBLICATION_REVIEW_AI_DELIVERY_REPOSITORY: "team/docs/ai" };
    withEnvironment(base, () => {
      const config = loadConfig().publicationReview!;
      assert.equal(config.ai, undefined);
      assert.equal(config.atUserId, "");
      assert.equal(config.groups?.app?.atUserId, undefined);
      assert.equal(config.groups?.ai?.repository, "team/docs/ai");
    });
    withEnvironment({ ...base, PUBLICATION_REVIEW_APP_AT_USER_ID: "app-reviewer" },
      () => assert.equal(loadConfig().publicationReview?.groups?.app?.atUserId, "app-reviewer"));
    for (const value of [
      { PUBLICATION_REVIEW_APP_DELIVERY_TOKEN: "" }, { PUBLICATION_REVIEW_APP_DELIVERY_REPOSITORY: "invalid" },
      { PUBLICATION_REVIEW_AI_DELIVERY_TOKEN: "a".repeat(32) }, { PUBLICATION_REVIEW_APP_AT_USER_ID: "@all" },
      { PUBLICATION_REVIEW_AI_DELIVERY_REPOSITORY: "team/docs/app" },
    ]) withEnvironment({ ...base, ...value }, () => assert.throws(loadConfig, /PUBLICATION_REVIEW|distinct/));
  });
  it("validates independent Web QA scope, credentials, durable snapshots and safe report links", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "main", ASTRA_QA_SECRET: "secret", ZENTAO_TOKEN: "token",
      WEB_QA_REPORT_ENABLED: "true", ZENTAO_WEB_PRODUCTS: "12,14,15,17,32" };
    withEnvironment(base, () => assert.throws(loadConfig, /require ASTRA_QA_WEB/));
    const ready = { ...base, ASTRA_QA_WEB_ACCESS_TOKEN: "web", ASTRA_QA_WEB_SECRET: "web-secret",
      NOTIFICATION_QUEUE_DRIVER: "redis", STORAGE_DRIVER: "postgres", QA_REPORT_PUBLIC_URL: "http://relayhub.test:8000" };
    withEnvironment(ready, () => {
      const config = loadConfig();
      assert.equal(config.qaReport, undefined);
      assert.equal(config.webQaReport?.profile, "web");
      assert.deepEqual(config.webQaReport?.products, ["12", "14", "15", "17", "32"]);
      assert.equal(config.webQaReport?.publicUrl, "http://relayhub.test:8000");
    });
    for (const value of ["garbage", "javascript:alert(1)", "https://user:secret@host", "https://host/?key=secret", "https://host/path"]) {
      withEnvironment({ ...ready, QA_REPORT_PUBLIC_URL: value }, () => assert.throws(loadConfig, /QA_REPORT_PUBLIC_URL/));
    }
    withEnvironment({ ...ready, STORAGE_DRIVER: "memory" }, () => assert.throws(loadConfig, /persistent daily baselines/));
    withEnvironment({ ...ready, QA_REPORT_PUBLIC_URL: "" }, () => assert.throws(loadConfig, /persistent daily baselines/));
    withEnvironment({ ...ready, WEB_QA_REPORT_ENABLED: "yes" }, () => assert.throws(loadConfig, /true or false/));
    withEnvironment({ ...ready, ZENTAO_WEB_PRODUCTS: "" }, () => assert.throws(loadConfig, /ZENTAO_WEB_PRODUCTS/));
  });
  it("requires a scoped independent token for publication assessment", () => {
    const base = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", PUBLICATION_REVIEW_AT_USER_ID: "reviewer" };
    for (const value of [
      { PUBLICATION_REVIEW_AI_TOKEN: "short", PUBLICATION_REVIEW_AI_REPOSITORY: "team/docs" },
      { PUBLICATION_REVIEW_AI_TOKEN: "x".repeat(32) },
      { PUBLICATION_REVIEW_AI_REPOSITORY: "team/docs" },
      { PUBLICATION_REVIEW_AI_TOKEN: "x ".repeat(32), PUBLICATION_REVIEW_AI_REPOSITORY: "team/docs" },
    ]) withEnvironment({ ...base, ...value }, () => assert.throws(loadConfig, /Publication AI review/));
    withEnvironment({ ...base, PUBLICATION_REVIEW_AI_TOKEN: "x".repeat(32), PUBLICATION_REVIEW_AI_REPOSITORY: "team/docs" },
      () => assert.equal(loadConfig().publicationReview?.ai?.repository, "team/docs"));
  });
  it("requires durable storage and Redis for pipeline evidence", () => {
    const values = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      PIPELINE_EVIDENCE_TOKEN: "x".repeat(32), PIPELINE_EVIDENCE_PROJECTS: "team/docs" };
    withEnvironment(values, () => assert.throws(loadConfig, /Configured pipeline evidence requires/));
    withEnvironment({ ...values, STORAGE_DRIVER: "postgres", NOTIFICATION_QUEUE_DRIVER: "redis" },
      () => assert.deepEqual(loadConfig().pipelineEvidence?.projects, ["team/docs"]));
  });
  it("configures one review recipient without hardcoding an employee", () => {
    const credentials = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret" };
    withEnvironment(credentials, () => assert.equal(loadConfig().publicationReview, undefined));
    withEnvironment({ ...credentials, PUBLICATION_REVIEW_AT_USER_ID: " reviewer-123 " },
      () => assert.deepEqual(loadConfig().publicationReview, { atUserId: "reviewer-123" }));
    for (const value of ["one,two", "@everyone", "bad user", "a".repeat(129)]) {
      withEnvironment({ ...credentials, PUBLICATION_REVIEW_AT_USER_ID: value },
        () => assert.throws(loadConfig, /PUBLICATION_REVIEW_AT_USER_ID/));
    }
  });
  it("requires durable storage and Redis before enabling Web task sync", () => {
    const credentials = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret" };
    const source = { DINGTALK_AI_TABLE_MCP_URL: "https://mcp-gw.dingtalk.com/server/test?key=private" };
    withEnvironment({ ...credentials, ...source }, () => {
      assert.equal(loadConfig().webTaskSync?.enabled, false);
      assert.equal(loadConfig().webTaskSync?.intervalMs, 300_000);
    });
    withEnvironment({ ...credentials, ...source, WEB_TASK_SYNC_ENABLED: "true", STORAGE_DRIVER: "postgres",
      NOTIFICATION_QUEUE_DRIVER: "redis", ASTRA_QA_WEB_ACCESS_TOKEN: " web-token ", ASTRA_QA_WEB_SECRET: " web-secret " }, () => {
      assert.equal(loadConfig().webTaskSync?.enabled, true);
      assert.deepEqual(loadConfig().dingTalkWeb, { accessToken: "web-token", secret: "web-secret" });
    });
    for (const [values, expected] of [
      [{ WEB_TASK_SYNC_ENABLED: "yes" }, /true or false/],
      [{ WEB_TASK_SYNC_ENABLED: "true" }, /DINGTALK_AI_TABLE_MCP_URL/],
      [{ ...source, WEB_TASK_SYNC_ENABLED: "true" }, /STORAGE_DRIVER=postgres/],
      [{ ...source, WEB_TASK_SYNC_ENABLED: "true", STORAGE_DRIVER: "postgres", NOTIFICATION_QUEUE_DRIVER: "redis" }, /requires ASTRA_QA_WEB/],
      [{ ASTRA_QA_WEB_ACCESS_TOKEN: "web-token" }, /configured together/],
      [{ ASTRA_QA_WEB_SECRET: "web-secret" }, /configured together/],
      [{ DINGTALK_AI_TABLE_MCP_URL: "invalid" }, /valid HTTPS/],
      [{ DINGTALK_AI_TABLE_MCP_URL: "https://mcp-gw.dingtalk.com/server/test" }, /with a key/],
      [{ DINGTALK_AI_TABLE_MCP_URL: "https://user:pass@mcp-gw.dingtalk.com/server/test?key=private" }, /with a key/],
    ] as const) withEnvironment({ ...credentials, ...values }, () => assert.throws(loadConfig, expected));
  });
  it("supports read-only report previews and validates the enabled schedule dependencies", () => {
    const credentials = { ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret" };
    const reports = { ...credentials, ZENTAO_TOKEN: "zentao-token", ZENTAO_PRODUCTS: "Studio, NCC, Neewer Home, Studio" };
    withEnvironment(reports, () => {
      assert.deepEqual(loadConfig().qaReport, { enabled: false, token: "zentao-token",
        baseUrl: "http://192.168.2.246/zentao/", products: ["Studio", "NCC", "Neewer Home"], calendarFile: undefined, calendarCacheDir: undefined });
    });
    withEnvironment({ ...credentials, ZENTAO_PRODUCTS: "Studio" }, () => assert.equal(loadConfig().qaReport, undefined));
    withEnvironment({ ...credentials, ZENTAO_ACCOUNT: "test", ZENTAO_PASSWORD: "test-password", ZENTAO_PRODUCTS: "Studio" }, () => {
      assert.equal(loadConfig().qaReport?.account, "test");
      assert.equal(loadConfig().qaReport?.token, "");
    });
    withEnvironment({ ...reports, QA_REPORT_ENABLED: "true" }, () => assert.throws(loadConfig, /require ASTRA_QA_APP/));
    withEnvironment({ ...reports, QA_REPORT_ENABLED: "true", NOTIFICATION_QUEUE_DRIVER: "redis",
      ASTRA_QA_APP_ACCESS_TOKEN: "app-token", ASTRA_QA_APP_SECRET: "app-secret", ZENTAO_BASE_URL: "https://zentao.example/zentao",
      QA_REPORT_CALENDAR_FILE: "calendar.json", STORAGE_DRIVER: "postgres", QA_REPORT_PUBLIC_URL: "http://relayhub.test" }, () => {
      const config = loadConfig();
      assert.equal(config.qaReport?.enabled, true);
      assert.equal(config.qaReport?.baseUrl, "https://zentao.example/zentao/");
      assert.equal(config.qaReport?.calendarFile, "calendar.json");
      assert.equal(config.dingTalkApp?.accessToken, "app-token");
    });
    for (const [values, expected] of [
      [{ ASTRA_QA_APP_ACCESS_TOKEN: "app-token" }, /configured together/],
      [{ ZENTAO_ACCOUNT: "account-only" }, /configured together/],
      [{ QA_REPORT_ENABLED: "yes" }, /true or false/],
      [{ QA_REPORT_ENABLED: "true" }, /ZENTAO_TOKEN/],
      [{ QA_REPORT_ENABLED: "true", ZENTAO_TOKEN: "token" }, /ZENTAO_PRODUCTS/],
      [{ ...reports, ZENTAO_BASE_URL: "file:///zentao" }, /HTTP/],
      [{ ...reports, ZENTAO_BASE_URL: "http://user:pass@zentao/" }, /credentials/],
      [{ ...reports, ZENTAO_PRODUCTS: Array.from({ length: 11 }, (_, i) => String(i)).join(",") }, /1 to 10/],
    ] as const) withEnvironment({ ...credentials, ...values }, () => assert.throws(loadConfig, expected));
  });
  it("loads required secrets with operational defaults", () => {
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret" }, () => {
      assert.deepEqual(loadConfig(), {
        releaseId: "development",
        access: { adminToken: undefined, gitlabToken: undefined, githubSecret: undefined, releaseToken: undefined,
          trustedWebhookIps: ["127.0.0.1", "::1"] },
        host: "0.0.0.0",
        port: 8000,
        dingTalkAccessToken: "token",
        dingTalkSecret: "secret",
        timeoutMs: 10000,
        ai: { enabled: false, provider: "openai-compatible", apiStyle: "responses",
          baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", apiKey: "", model: "qwen3.8-max",
          timeoutMs: 60000, maxOutputTokens: 2048, maxInputChars: 32000, maxConcurrentRequests: 2,
          summaries: { qaDigest: false, webTasks: false, pipelineFailure: false, zentaoBugSummary: false, zentaoTask: false, timeoutMs: 8000 } },
        notificationQueue: {
          driver: "inline",
          name: "relayhub-notifications",
          redisUrl: "redis://127.0.0.1:6379",
          attempts: 5,
          backoffMs: 1000,
          workerConcurrency: 5,
          recoveryIntervalMs: 30000,
        },
        storage: {
          driver: "memory",
          databaseUrl: "postgres://relayhub:relayhub@127.0.0.1:5432/relayhub",
        },
      });
    });
  });

  it("loads PostgreSQL storage settings", () => {
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", STORAGE_DRIVER: "postgres",
      DATABASE_URL: "postgresql://relayhub:secret@postgres:5432/relayhub" }, () => {
      assert.deepEqual(loadConfig().storage, {
        driver: "postgres",
        databaseUrl: "postgresql://relayhub:secret@postgres:5432/relayhub",
      });
    });
  });

  it("loads Redis queue and worker settings", () => {
    withEnvironment({
      ASTRA_QA_ACCESS_TOKEN: "token",
      ASTRA_QA_SECRET: "secret",
      NOTIFICATION_QUEUE_DRIVER: "redis",
      NOTIFICATION_QUEUE_NAME: "notifications-prod",
      NOTIFICATION_QUEUE_ATTEMPTS: "7",
      NOTIFICATION_QUEUE_BACKOFF_MS: "2500",
      NOTIFICATION_WORKER_CONCURRENCY: "3",
      REDIS_URL: "rediss://queue.internal:6380",
      STORAGE_DRIVER: "postgres",
    }, () => {
      assert.deepEqual(loadConfig().notificationQueue, {
        driver: "redis",
        name: "notifications-prod",
        redisUrl: "rediss://queue.internal:6380",
        attempts: 7,
        backoffMs: 2500,
        workerConcurrency: 3,
        recoveryIntervalMs: 30000,
      });
    });
  });

  it("rejects missing secrets and invalid numeric settings", () => {
    withEnvironment({}, () => assert.throws(loadConfig, /ASTRA_QA_ACCESS_TOKEN is required/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", APP_PORT: "70000" },
      () => assert.throws(loadConfig, /APP_PORT/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", DELIVERY_TIMEOUT_MS: "0" },
      () => assert.throws(loadConfig, /DELIVERY_TIMEOUT_MS/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      NOTIFICATION_QUEUE_DRIVER: "kafka" }, () => assert.throws(loadConfig, /NOTIFICATION_QUEUE_DRIVER/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", REDIS_URL: "http://redis" },
      () => assert.throws(loadConfig, /REDIS_URL/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      NOTIFICATION_WORKER_CONCURRENCY: "0" }, () => assert.throws(loadConfig, /NOTIFICATION_WORKER_CONCURRENCY/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret",
      NOTIFICATION_QUEUE_ATTEMPTS: "2x" }, () => assert.throws(loadConfig, /NOTIFICATION_QUEUE_ATTEMPTS/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", NOTIFICATION_QUEUE_DRIVER: "redis" },
      () => assert.throws(loadConfig, /requires STORAGE_DRIVER=postgres/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", STORAGE_DRIVER: "sqlite" },
      () => assert.throws(loadConfig, /STORAGE_DRIVER/));
    withEnvironment({ ASTRA_QA_ACCESS_TOKEN: "token", ASTRA_QA_SECRET: "secret", DATABASE_URL: "redis://db" },
      () => assert.throws(loadConfig, /DATABASE_URL/));
  });
});
