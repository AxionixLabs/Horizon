import { validateDingTalkContactMcpUrl } from "../integrations/dingtalk-contact-mcp.js";
import { applicationUrl } from "./application-settings.js";

export interface ReleaseTestingConfig {
  contactMcpUrl?: string;
  assignmentNotifications?: { enabled: boolean; publicUrl?: string };
  notifications?: { enabled: boolean; publicUrl?: string };
  initialGalaxyProjectUrls?: Readonly<Record<string, string>>;
}

export function loadReleaseTestingConfig(env: NodeJS.ProcessEnv = process.env): ReleaseTestingConfig {
  let initialGalaxyProjectUrls: Record<string, string> | undefined;
  const initialUrls = env.GALAXY_PROJECT_LINKS_JSON?.trim();
  if (initialUrls) {
    try {
      const value: unknown = JSON.parse(initialUrls);
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 100) throw new Error();
      initialGalaxyProjectUrls = Object.fromEntries(Object.entries(value).map(([name, url]) => {
        if (!name.trim() || name.length > 150) throw new Error();
        return [name.trim().toLowerCase(), applicationUrl(url)];
      }));
    } catch { throw new Error("GALAXY_PROJECT_LINKS_JSON must map project names to valid HTTP(S) URLs"); }
  }
  const raw = env.DINGTALK_CONTACT_MCP_URL?.trim();
  const enabled = env.TASK_NOTIFICATION_ENABLED === "true";
  if (env.TASK_NOTIFICATION_ENABLED && !["true", "false"].includes(env.TASK_NOTIFICATION_ENABLED)) throw new Error("TASK_NOTIFICATION_ENABLED must be true or false");
  const assignmentEnabled = env.TASK_ASSIGNMENT_NOTIFICATION_ENABLED === "true";
  if (env.TASK_ASSIGNMENT_NOTIFICATION_ENABLED && !["true", "false"].includes(env.TASK_ASSIGNMENT_NOTIFICATION_ENABLED)) throw new Error("TASK_ASSIGNMENT_NOTIFICATION_ENABLED must be true or false");
  const publicUrl = env.TASK_NOTIFICATION_PUBLIC_URL?.trim();
  if (assignmentEnabled && !publicUrl) throw new Error("Task assignment notifications require TASK_NOTIFICATION_PUBLIC_URL");
  if (publicUrl) {
    const url = new URL(publicUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("TASK_NOTIFICATION_PUBLIC_URL must be an HTTP(S) page URL without credentials, query or fragment");
  }
  if (enabled && !publicUrl) throw new Error("Task notifications require TASK_NOTIFICATION_PUBLIC_URL");
  return { ...(env.TASK_ASSIGNMENT_NOTIFICATION_ENABLED || publicUrl ? { assignmentNotifications: { enabled: assignmentEnabled, publicUrl } } : {}), ...(raw ? { contactMcpUrl: validateDingTalkContactMcpUrl(raw) } : {}),
    ...(env.TASK_NOTIFICATION_ENABLED || publicUrl ? { notifications: { enabled, publicUrl } } : {}), ...(initialGalaxyProjectUrls ? { initialGalaxyProjectUrls } : {}) };
}
