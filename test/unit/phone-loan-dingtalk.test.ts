import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { loadPhoneLoanNotificationConfig } from "../../src/phone-loans/config.js";
import { DingTalkPhoneLoanDirectChannel } from "../../src/phone-loans/dingtalk-channel.js";

const direct = { appKey: "example-key", appSecret: "example-secret", robotCode: "example-robot" };
const message = {
  title: "归还提醒",
  markdown: "设备预计归还日期已过",
  data: { userIds: ["user-1", "user-1"] },
  actions: [{ title: "设备台账", url: "https://example.test/#assets" }],
};

test("phone loan notifications default off and require dedicated destinations when enabled", () => {
  assert.deepEqual(loadPhoneLoanNotificationConfig({}), { enabled: false });
  const env = {
    PHONE_LOAN_NOTIFICATIONS_ENABLED: "true",
    PHONE_LOAN_LINK: "https://example.test/#assets",
    PHONE_LOAN_DINGTALK_APP_KEY: direct.appKey,
    PHONE_LOAN_DINGTALK_APP_SECRET: direct.appSecret,
    PHONE_LOAN_DINGTALK_ROBOT_CODE: direct.robotCode,
    PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN: "example-group-token",
    PHONE_LOAN_DINGTALK_GROUP_SECRET: "example-group-secret",
    PHONE_LOAN_CALENDAR_FILE: "example-calendar.json",
  };
  assert.deepEqual(loadPhoneLoanNotificationConfig(env), {
    enabled: true,
    direct,
    group: { accessToken: "example-group-token", secret: "example-group-secret" },
    link: "https://example.test/#assets",
    calendarFile: "example-calendar.json",
  });
  assert.deepEqual(loadPhoneLoanNotificationConfig({ ...env,
    PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN: "", PHONE_LOAN_DINGTALK_GROUP_SECRET: "" }), {
    enabled: true,
    direct,
    link: "https://example.test/#assets",
    calendarFile: "example-calendar.json",
  });
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_DINGTALK_GROUP_SECRET: "" }),
    /PHONE_LOAN_DINGTALK_GROUP_SECRET/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_LINK: "/#assets" }), /PHONE_LOAN_LINK/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_LINK: "https://user:secret@example.test" }),
    /absolute HTTP\(S\) URL without credentials/);
});

test("direct DingTalk channel shares an application token and sends only to the supplied user IDs", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const channel = new DingTalkPhoneLoanDirectChannel(direct, 5000, async (url, init) => {
    calls.push({ url: String(url), init });
    return String(url).endsWith("/accessToken")
      ? Response.json({ accessToken: "example-token", expireIn: 7200 })
      : Response.json({ processQueryKey: "example-query-key", invalidStaffIdList: [], flowControlledStaffIdList: [] });
  });
  const results = await Promise.all([channel.send(message), channel.send(message)]);
  assert.deepEqual(results.map(result => [result.channel, result.status]), [
    ["dingtalk-phone-loan-direct", "sent"], ["dingtalk-phone-loan-direct", "sent"],
  ]);
  assert.deepEqual(calls.map(call => call.url), [
    "https://api.dingtalk.com/v1.0/oauth2/accessToken",
    "https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend",
    "https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend",
  ]);
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { appKey: direct.appKey, appSecret: direct.appSecret });
  const send = calls[1]?.init;
  assert.equal(new Headers(send?.headers).get("x-acs-dingtalk-access-token"), "example-token");
  assert.ok(send?.signal);
  assert.equal(send?.redirect, "error");
  const body = JSON.parse(String(send?.body));
  assert.deepEqual(body, {
    robotCode: direct.robotCode,
    userIds: ["user-1"],
    msgKey: "sampleMarkdown",
    msgParam: JSON.stringify({ title: message.title, text: `${message.markdown}\n\n[设备台账](https://example.test/#assets)` }),
  });
});

test("direct DingTalk channel rejects invalid targets and unconfirmed or partially rejected deliveries", async () => {
  let requests = 0;
  const channel = new DingTalkPhoneLoanDirectChannel(direct, 5000, async (url) => {
    requests++;
    if (String(url).endsWith("/accessToken")) return Response.json({ accessToken: "example-token", expireIn: 7200 });
    if (requests === 2) return Response.json({ processQueryKey: "example-query-key", invalidStaffIdList: ["user-1"] });
    if (requests === 3) return Response.json({ processQueryKey: "example-query-key", flowControlledStaffIdList: ["user-1"] });
    if (requests === 4) return Response.json({ ok: true });
    if (requests === 5) return Response.json({ processQueryKey: "example-query-key", success: false });
    throw new Error("untrusted text with example-token or example-secret");
  });
  await assert.rejects(channel.send({ ...message, data: { userIds: ["user-1", " "] } }), /invalid recipients/);
  assert.equal(requests, 0);
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(channel.send(message), { message: "DingTalk did not confirm acceptance of the phone loan notification" });
  }
});

test("direct DingTalk channel bounds token requests and recovers with a fresh token after unauthorized", async () => {
  let tokenRequests = 0;
  const usedTokens: Array<string | null> = [];
  const channel = new DingTalkPhoneLoanDirectChannel(direct, 20, async (url, init) => {
    if (String(url).endsWith("/accessToken")) {
      tokenRequests++;
      if (tokenRequests === 1) await delay(1000, undefined, { signal: init?.signal ?? undefined });
      return Response.json({ accessToken: `example-token-${tokenRequests}`, expireIn: 7200 });
    }
    usedTokens.push(new Headers(init?.headers).get("x-acs-dingtalk-access-token"));
    return usedTokens.length === 1
      ? new Response("unauthorized", { status: 401 })
      : Response.json({ processQueryKey: "example-query-key" });
  });
  await assert.rejects(channel.send(message), { message: "DingTalk phone loan application authentication failed" });
  await assert.rejects(channel.send(message), { message: "DingTalk did not confirm acceptance of the phone loan notification" });
  assert.equal((await channel.send(message)).status, "sent");
  assert.deepEqual(usedTokens, ["example-token-2", "example-token-3"]);
});
