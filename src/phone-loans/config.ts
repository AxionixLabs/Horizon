export const PHONE_LOAN_DIRECT_CHANNEL = "dingtalk-phone-loan-direct";
export const PHONE_LOAN_GROUP_CHANNEL = "dingtalk-phone-loan-group";

export interface PhoneLoanDingTalkDirectConfig {
  appKey: string;
  appSecret: string;
  robotCode: string;
}

export type PhoneLoanNotificationConfig = { enabled: false } | {
  enabled: true;
  direct: PhoneLoanDingTalkDirectConfig;
  group?: { accessToken: string; secret: string };
  link: string;
  calendarFile?: string;
};

export function loadPhoneLoanNotificationConfig(env: NodeJS.ProcessEnv): PhoneLoanNotificationConfig {
  const enabled = env.PHONE_LOAN_NOTIFICATIONS_ENABLED?.trim();
  if (!enabled || enabled === "false") return { enabled: false };
  if (enabled !== "true") throw new Error("PHONE_LOAN_NOTIFICATIONS_ENABLED must be true or false");

  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required when phone loan notifications are enabled`);
    return value;
  };
  const rawLink = required("PHONE_LOAN_LINK");
  let link: URL;
  try {
    link = new URL(rawLink);
    if (!/^https?:\/\//i.test(rawLink) || link.username || link.password) throw new Error();
  } catch {
    throw new Error("PHONE_LOAN_LINK must be an absolute HTTP(S) URL without credentials");
  }
  const calendarFile = env.PHONE_LOAN_CALENDAR_FILE?.trim();
  const groupAccessToken = env.PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN?.trim();
  const groupSecret = env.PHONE_LOAN_DINGTALK_GROUP_SECRET?.trim();
  if (Boolean(groupAccessToken) !== Boolean(groupSecret)) {
    throw new Error("PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN and PHONE_LOAN_DINGTALK_GROUP_SECRET must be configured together");
  }
  return {
    enabled: true,
    direct: {
      appKey: required("PHONE_LOAN_DINGTALK_APP_KEY"),
      appSecret: required("PHONE_LOAN_DINGTALK_APP_SECRET"),
      robotCode: required("PHONE_LOAN_DINGTALK_ROBOT_CODE"),
    },
    ...(groupAccessToken && groupSecret ? { group: { accessToken: groupAccessToken, secret: groupSecret } } : {}),
    link: link.href,
    ...(calendarFile ? { calendarFile } : {}),
  };
}
