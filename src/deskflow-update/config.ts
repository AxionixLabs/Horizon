export interface DeskflowUpdateConfig {
  gitlabBaseUrl: string;
  projectPath: string;
  token: string;
  publicBaseUrl: string;
  timeoutMs: number;
}

const CONFIG_KEYS = ["DESKFLOW_GITLAB_BASE_URL", "DESKFLOW_GITLAB_PROJECT",
  "DESKFLOW_GITLAB_TOKEN", "DESKFLOW_PUBLIC_BASE_URL"] as const;

function baseUrl(name: string, value: string): string {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error(`${name} must be an absolute HTTP URL`); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password
    || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error(`${name} must be an HTTP origin without credentials, path, query or fragment`);
  }
  return url.origin;
}

function timeout(value: string | undefined): number {
  const raw = value?.trim() || "30000";
  if (!/^\d+$/.test(raw)) throw new Error("DESKFLOW_GITLAB_TIMEOUT_MS must be an integer");
  const result = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(result) || result < 1_000 || result > 120_000) {
    throw new Error("DESKFLOW_GITLAB_TIMEOUT_MS must be between 1000 and 120000");
  }
  return result;
}

export function loadDeskflowUpdateConfig(env: NodeJS.ProcessEnv = process.env): DeskflowUpdateConfig | undefined {
  const values = Object.fromEntries(CONFIG_KEYS.map(key => [key, env[key]?.trim() ?? ""])) as Record<(typeof CONFIG_KEYS)[number], string>;
  if (CONFIG_KEYS.every(key => !values[key])) return undefined;
  const missing = CONFIG_KEYS.filter(key => !values[key]);
  if (missing.length > 0) throw new Error(`DeskFlow updates require ${missing.join(", ")}`);
  if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(values.DESKFLOW_GITLAB_PROJECT)) {
    throw new Error("DESKFLOW_GITLAB_PROJECT must be a namespaced GitLab project path");
  }
  if (/\s/.test(values.DESKFLOW_GITLAB_TOKEN) || values.DESKFLOW_GITLAB_TOKEN.length > 1_024) {
    throw new Error("DESKFLOW_GITLAB_TOKEN is invalid");
  }
  return {
    gitlabBaseUrl: baseUrl("DESKFLOW_GITLAB_BASE_URL", values.DESKFLOW_GITLAB_BASE_URL),
    projectPath: values.DESKFLOW_GITLAB_PROJECT,
    token: values.DESKFLOW_GITLAB_TOKEN,
    publicBaseUrl: baseUrl("DESKFLOW_PUBLIC_BASE_URL", values.DESKFLOW_PUBLIC_BASE_URL),
    timeoutMs: timeout(env.DESKFLOW_GITLAB_TIMEOUT_MS),
  };
}
