import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../../src/config.js";

const ENVIRONMENT_KEYS = [
  "APP_HOST",
  "APP_PORT",
  "DINGTALK_ACCESS_TOKEN",
  "DINGTALK_SECRET",
  "DELIVERY_TIMEOUT_MS",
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
      });
    });
  });

  it("rejects missing secrets and invalid numeric settings", () => {
    withEnvironment({}, () => assert.throws(loadConfig, /DINGTALK_ACCESS_TOKEN is required/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", APP_PORT: "70000" },
      () => assert.throws(loadConfig, /APP_PORT/));
    withEnvironment({ DINGTALK_ACCESS_TOKEN: "token", DINGTALK_SECRET: "secret", DELIVERY_TIMEOUT_MS: "0" },
      () => assert.throws(loadConfig, /DELIVERY_TIMEOUT_MS/));
  });
});
