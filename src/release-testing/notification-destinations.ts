/** Assignment and manually confirmed progress notifications share the same business routing. */
export const TASK_NOTIFICATION_DESTINATIONS = {
  app: { channel: "dingtalk-astra-qa-app", label: "AstraQA App" },
  web: { channel: "dingtalk-astra-qa-web", label: "AstraQA Web" },
  productivity: { channel: "dingtalk", label: "AstraQA" },
} as const;
