import { checkDeskflowUpdate, InvalidDeskflowManifest, parseDeskflowManifest } from "../deskflow-update/manifest.js";

/** Only these locally defined messages are safe to print in deployment logs. */
export class DeploymentHealthError extends Error {}
export class DeploymentAuthenticationError extends DeploymentHealthError {}

export function deploymentFailureMessage(error: unknown): string {
  return error instanceof DeploymentHealthError ? error.message : "Deployment readiness check has not passed";
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DeploymentHealthError("Invalid deployment health response");
  return value as Record<string, unknown>;
}

export interface DeploymentCredentials { username?: string; password?: string; }

/** Use a normal, short-lived login session; never relax the status routes' permissions. */
export async function checkDeployment(baseUrl: string, expectedRelease?: string, credentials?: DeploymentCredentials): Promise<void> {
  let cookie: string | undefined;
  if (credentials) {
    if (!credentials.username || !credentials.password) throw new DeploymentAuthenticationError("Deployment login credentials are missing");
    const response = await fetch(new URL("/api/v1/auth/login", baseUrl), {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
      body: JSON.stringify(credentials), signal: AbortSignal.timeout(3000),
    });
    if ([400, 401, 403, 429].includes(response.status)) throw new DeploymentAuthenticationError("Deployment login rejected; check the configured administrator credentials");
    if (!response.ok) throw new DeploymentHealthError("Deployment login service is not ready");
    cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
    if (!cookie) throw new DeploymentAuthenticationError("Deployment login did not return a session");
  }
  try {
    await checkReadiness(baseUrl, expectedRelease, cookie);
  } finally {
    if (cookie) {
      const response = await fetch(new URL("/api/v1/auth/logout", baseUrl), {
        method: "POST", headers: { cookie }, redirect: "error", signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new DeploymentHealthError("Deployment session cleanup failed");
    }
  }
}

function validateUpdateProbe(update: Record<string, unknown>): void {
  const { updateAvailable, ...manifest } = update;
  if (updateAvailable === false && manifest.latestVersion === "0.0.0" && Object.keys(manifest).length === 1) return;
  if (updateAvailable === true) {
    try {
      if (checkDeskflowUpdate("0.0.0", parseDeskflowManifest(manifest)).updateAvailable) return;
    } catch (error) {
      if (!(error instanceof InvalidDeskflowManifest)) throw error;
    }
  }
  throw new DeploymentHealthError("DeskFlow update endpoint is not ready");
}

/** Validate configured producers as well as the API, durable store and notification worker. */
async function checkReadiness(baseUrl: string, expectedRelease?: string, cookie?: string): Promise<void> {
  const read = async (path: string, { anonymous = false, timeoutMs = 3000 } = {}) => {
    const response = await fetch(new URL(path, baseUrl), {
      ...(cookie && !anonymous ? { headers: { cookie } } : {}), redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!anonymous && [401, 403].includes(response.status)) throw new DeploymentAuthenticationError(`Deployment status access denied: ${path}`);
    if (!response.ok) throw new DeploymentHealthError(`Deployment health failed: ${path} (HTTP ${response.status})`);
    return object(await response.json());
  };
  const [health, storage, queue, qa, web, pipeline, statistics, zentaoWebhook] = await Promise.all([
    read("/health"), read("/api/v1/storage/status"), read("/api/v1/notifications/queue"),
    read("/api/v1/reports/qa/status"), read("/api/v1/sync/web-tasks/status"), read("/api/v1/pipelines/status"),
    read("/api/v1/zentao-statistics/status"),
    read("/api/v1/zentao-webhook/status"),
  ]);
  if (health.status !== "ok" || storage.ready !== true || queue.ready !== true || queue.paused === true
    || typeof queue.workers !== "number" || queue.workers < 1) throw new DeploymentHealthError("API, storage or notification worker is not ready");
  if (queue.recovery && object(queue.recovery).running !== true) throw new DeploymentHealthError("Notification recovery is not running");
  if (!Array.isArray(qa.profiles) || qa.profiles.some(value => { const profile = object(value); return profile.enabled && !profile.running; })) {
    throw new DeploymentHealthError("Configured QA schedules are not running");
  }
  if (web.enabled && !web.running) throw new DeploymentHealthError("Web task polling is not running");
  if (pipeline.configured && !pipeline.running) throw new DeploymentHealthError("Pipeline evidence processing is not running");
  if (statistics.enabled && !statistics.running) throw new DeploymentHealthError("ZenTao statistics schedule is not running");
  if (zentaoWebhook.enabled && !zentaoWebhook.running) throw new DeploymentHealthError("ZenTao webhook processing is not running");
  const runtime = await read("/api/v1/runtime");
  if (expectedRelease && runtime.releaseId !== expectedRelease) throw new DeploymentHealthError("Deployed release does not match the requested version");
  if (Array.isArray(runtime.modules) && runtime.modules.includes("phone-loans")) {
    const phoneLoans = await read("/api/v1/management/phone-loans/status");
    if (phoneLoans.ready !== true || (phoneLoans.notificationsEnabled && phoneLoans.running !== true)) {
      throw new DeploymentHealthError("Phone loan storage or notification producer is not ready");
    }
  }
  if (Array.isArray(runtime.modules) && runtime.modules.includes("deskflow-update")) {
    // Desktop clients have no Horizon login. A cold lookup may require both discovery and metadata requests.
    const update = await read("/deskflow/Version?currentVersion=0.0.0", { anonymous: true, timeoutMs: 30_000 });
    validateUpdateProbe(update);
  }
}
