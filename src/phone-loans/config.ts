export const PHONE_LOAN_GROUP_CHANNEL = "dingtalk-phone-loan-group";

export type PhoneLoanNotificationConfig = { enabled: false } | {
  enabled: true;
  group: { accessToken: string; secret: string };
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
  return {
    enabled: true,
    group: {
      accessToken: required("PHONE_LOAN_DINGTALK_GROUP_ACCESS_TOKEN"),
      secret: required("PHONE_LOAN_DINGTALK_GROUP_SECRET"),
    },
    link: link.href,
    ...(calendarFile ? { calendarFile } : {}),
  };
}
