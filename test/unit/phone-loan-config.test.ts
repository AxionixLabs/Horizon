import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPhoneLoanNotificationConfig } from "../../src/phone-loans/config.js";

test("phone loan notifications only require the group robot and a linked asset page", () => {
  assert.deepEqual(loadPhoneLoanNotificationConfig({}), { enabled: false });
  const env = {
    PHONE_LOAN_NOTIFICATIONS_ENABLED: "true",
    PHONE_LOAN_LINK: "https://example.test/management/#assets",
    PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN: "group-token",
    PHONE_LOAN_DINGTALK_GROUP_SECRET: "group-secret",
    PHONE_LOAN_CALENDAR_FILE: "example-calendar.json",
  };
  assert.deepEqual(loadPhoneLoanNotificationConfig(env), {
    enabled: true,
    group: { accessToken: "group-token", secret: "group-secret" },
    link: "https://example.test/management/#assets",
    calendarFile: "example-calendar.json",
  });
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN: "" }),
    /PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_DINGTALK_GROUP_SECRET: "" }),
    /PHONE_LOAN_DINGTALK_GROUP_SECRET/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_LINK: "/#assets" }),
    /PHONE_LOAN_LINK/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_LINK: "https://user:secret@example.test" }),
    /absolute HTTP\(S\) URL without credentials/);
  assert.throws(() => loadPhoneLoanNotificationConfig({ ...env, PHONE_LOAN_NOTIFICATIONS_ENABLED: "yes" }),
    /PHONE_LOAN_NOTIFICATIONS_ENABLED/);
});
