export interface PipelineEvidenceConfig {
  token: string;
  projects: string[];
  waitMs: number;
}

export function loadPipelineEvidenceConfig(env: NodeJS.ProcessEnv = process.env): PipelineEvidenceConfig | undefined {
  const token = env.PIPELINE_EVIDENCE_TOKEN?.trim() || "";
  const projects = (env.PIPELINE_EVIDENCE_PROJECTS || "").split(",").map(value => value.trim()).filter(Boolean);
  if (!token && !projects.length) return undefined;
  if (token.length < 32 || /\s/.test(token)) throw new Error("PIPELINE_EVIDENCE_TOKEN must contain at least 32 characters without whitespace");
  if (!projects.length || projects.some(value => !/^[\w.-]+(?:\/[\w.-]+)+$/.test(value))) {
    throw new Error("PIPELINE_EVIDENCE_PROJECTS must contain repository paths separated by commas");
  }
  const raw = env.PIPELINE_EVIDENCE_WAIT_MS || "30000";
  const waitMs = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > 60_000) {
    throw new Error("PIPELINE_EVIDENCE_WAIT_MS must be between 0 and 60000");
  }
  return { token, projects: [...new Set(projects)], waitMs };
}
