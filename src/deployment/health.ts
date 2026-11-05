function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid deployment health response");
  return value as Record<string, unknown>;
}

/** Validate configured producers as well as the API, durable store and notification worker. */
export async function checkDeployment(baseUrl: string, expectedRelease?: string): Promise<void> {
  const read = async (path: string) => {
    const response = await fetch(new URL(path, baseUrl), { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`Deployment health failed: ${path}`);
    return object(await response.json());
  };
  const [health, storage, queue, qa, web, pipeline, statistics, zentaoWebhook] = await Promise.all([
    read("/health"), read("/api/v1/storage/status"), read("/api/v1/notifications/queue"),
    read("/api/v1/reports/qa/status"), read("/api/v1/sync/web-tasks/status"), read("/api/v1/pipelines/status"),
    read("/api/v1/zentao-statistics/status"),
    read("/api/v1/zentao-webhook/status"),
  ]);
  if (health.status !== "ok" || storage.ready !== true || queue.ready !== true || queue.paused === true
    || typeof queue.workers !== "number" || queue.workers < 1) throw new Error("API, storage or notification worker is not ready");
  if (queue.recovery && object(queue.recovery).running !== true) throw new Error("Notification recovery is not running");
  if (!Array.isArray(qa.profiles) || qa.profiles.some(value => { const profile = object(value); return profile.enabled && !profile.running; })) {
    throw new Error("Configured QA schedules are not running");
  }
  if (web.enabled && !web.running) throw new Error("Web task polling is not running");
  if (pipeline.configured && !pipeline.running) throw new Error("Pipeline evidence processing is not running");
  if (statistics.enabled && !statistics.running) throw new Error("ZenTao statistics schedule is not running");
  if (zentaoWebhook.enabled && !zentaoWebhook.running) throw new Error("ZenTao webhook processing is not running");
  const runtime = await read("/api/v1/runtime");
  if (expectedRelease && runtime.releaseId !== expectedRelease) throw new Error("Deployed release does not match the requested version");
  if (Array.isArray(runtime.modules) && runtime.modules.includes("deskflow-update")) {
    const update = await read("/deskflow/Version?currentVersion=0.0.0");
    if (typeof update.updateAvailable !== "boolean" || typeof update.latestVersion !== "string") {
      throw new Error("DeskFlow update endpoint is not ready");
    }
  }
}
