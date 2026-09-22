export interface DeploymentEvidence {
  activation: "succeeded" | "failed" | "unknown";
  rollback: "succeeded" | "failed" | "not_needed" | "not_available" | "unknown";
  releaseId: string;
  observedRelease?: string;
  observedAt: string;
  activationExitCode?: number;
  rollbackExitCode?: number;
}

export interface FailureEvidence {
  schemaVersion: 1;
  repository: string;
  pipelineId: number;
  jobId: number;
  jobName: string;
  stage: string;
  commit: string;
  step: string;
  exitCode: number | null;
  occurredAt: string;
  excerpt: string;
  truncated: boolean;
  script?: string;
  line?: number;
  elapsedMs?: number;
  deployment?: DeploymentEvidence;
}

export class InvalidEvidenceError extends Error {
  constructor() { super("Invalid pipeline failure evidence"); }
}

export function redactEvidence(value: string): string {
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, "[REDACTED PRIVATE KEY]")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, "[URL REDACTED]")
    .replace(/\b[\w-]*(?:authorization|password|passwd|token|api[_-]?key|secret|cookie)[\w-]*["']?\s*[:=]\s*[^\n]+/gi, "[CREDENTIAL REDACTED]")
    .replace(/--(?:password|token|secret|api-key)\s+\S+/gi, "[CREDENTIAL REDACTED]")
    .replace(/\b(?:sk-[\w.-]{8,}|glpat-[\w-]+)\b/g, "[TOKEN REDACTED]");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidEvidenceError();
  return value as Record<string, unknown>;
}
function field(value: unknown, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new InvalidEvidenceError();
  return redactEvidence(value.trim());
}
function id(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new InvalidEvidenceError();
  return Number(value);
}
function date(value: unknown): string {
  const result = field(value, 40);
  if (!Number.isFinite(Date.parse(result))) throw new InvalidEvidenceError();
  return new Date(result).toISOString();
}

export function parseFailureEvidence(input: unknown, projects: string[]): FailureEvidence {
  const data = object(input);
  const repository = field(data.repository);
  const commit = field(data.commit, 64);
  if (data.schemaVersion !== 1 || !projects.includes(repository) || !/^[a-f0-9]{40,64}$/.test(commit)
    || (data.exitCode !== null && (!Number.isSafeInteger(data.exitCode) || Number(data.exitCode) < 1 || Number(data.exitCode) > 255))
    || typeof data.excerpt !== "string" || Buffer.byteLength(data.excerpt) > 16_384
    || data.excerpt.split("\n").length > 200 || typeof data.truncated !== "boolean") throw new InvalidEvidenceError();
  let deployment: DeploymentEvidence | undefined;
  if (data.deployment !== undefined) {
    const dep = object(data.deployment);
    if (!["succeeded", "failed", "unknown"].includes(String(dep.activation))
      || !["succeeded", "failed", "not_needed", "not_available", "unknown"].includes(String(dep.rollback))) throw new InvalidEvidenceError();
    deployment = { activation: dep.activation as DeploymentEvidence["activation"], rollback: dep.rollback as DeploymentEvidence["rollback"],
      releaseId: field(dep.releaseId), observedAt: date(dep.observedAt),
      ...(dep.observedRelease ? { observedRelease: field(dep.observedRelease) } : {}) };
    if ((deployment.activation === "succeeded" || deployment.rollback === "succeeded") && !deployment.observedRelease) throw new InvalidEvidenceError();
    if (deployment.activation === "succeeded" && (deployment.rollback !== "not_needed" || deployment.observedRelease !== deployment.releaseId)
      || deployment.rollback === "succeeded" && deployment.activation !== "failed") throw new InvalidEvidenceError();
    for (const key of ["activationExitCode", "rollbackExitCode"] as const) {
      if (dep[key] === undefined) continue;
      if (!Number.isSafeInteger(dep[key]) || Number(dep[key]) < 0 || Number(dep[key]) > 255) throw new InvalidEvidenceError();
      deployment[key] = Number(dep[key]);
    }
  }
  const location: { script?: string; line?: number; elapsedMs?: number } = {};
  if (data.script !== undefined) {
    const script = field(data.script);
    if (!/^[\w-]+(?:\/[\w.-]+)*$/.test(script) || script.split("/").some(part => part === "..")) throw new InvalidEvidenceError();
    location.script = script;
  }
  for (const key of ["line", "elapsedMs"] as const) {
    if (data[key] === undefined) continue;
    if (!Number.isSafeInteger(data[key]) || Number(data[key]) < (key === "line" ? 1 : 0)) throw new InvalidEvidenceError();
    location[key] = Number(data[key]);
  }
  return { schemaVersion: 1, repository, commit, pipelineId: id(data.pipelineId), jobId: id(data.jobId),
    jobName: field(data.jobName), stage: field(data.stage), step: field(data.step), exitCode: data.exitCode === null ? null : Number(data.exitCode),
    occurredAt: date(data.occurredAt), excerpt: redactEvidence(data.excerpt), truncated: data.truncated,
    ...location, ...(deployment ? { deployment } : {}) };
}

export function deploymentDescription(deployment?: DeploymentEvidence): string {
  if (!deployment) return "部署结果未知，请核查线上版本";
  if (deployment.activation === "succeeded") return `本次已确认启用 ${deployment.observedRelease}；后续步骤失败`;
  if (deployment.rollback === "succeeded") return `新版本启用失败，本次已确认恢复 ${deployment.observedRelease}`;
  if (deployment.rollback === "failed") return "新版本启用失败，回滚也未成功，请核查线上服务";
  if (deployment.rollback === "not_available") return "新版本启用失败，没有可恢复的此前版本";
  return "部署结果未知，请核查线上版本";
}
