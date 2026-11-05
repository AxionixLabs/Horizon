import { AI_API_STYLES, type AiApiStyle, type AiReasoningEffort } from "./types.js";

export interface AiConfig {
  enabled: boolean;
  provider: "openai-compatible";
  apiStyle: AiApiStyle;
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort?: AiReasoningEffort;
  timeoutMs: number;
  maxOutputTokens: number;
  maxInputChars: number;
  maxConcurrentRequests: number;
  summaries: { qaDigest: boolean; webTasks: boolean; pipelineFailure?: boolean; zentaoBugSummary?: boolean; zentaoTask?: boolean; timeoutMs: number };
}

function booleanFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  const raw = env[name]?.trim() || "false";
  if (raw !== "true" && raw !== "false") throw new Error(`${name} must be true or false`);
  return raw === "true";
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function loadAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const flag = env.AI_ENABLED?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error("AI_ENABLED must be true or false");
  const provider = env.AI_PROVIDER?.trim() || "openai-compatible";
  if (provider !== "openai-compatible") throw new Error("AI_PROVIDER must be openai-compatible");
  const apiStyle = env.AI_API_STYLE?.trim() || "responses";
  if (!AI_API_STYLES.includes(apiStyle as AiApiStyle)) {
    throw new Error("AI_API_STYLE must be responses or chat-completions");
  }
  const rawUrl = env.AI_BASE_URL?.trim() || "https://dashscope.aliyuncs.com/compatible-mode/v1";
  let url: URL;
  try { url = new URL(rawUrl); }
  catch { throw new Error("AI_BASE_URL must be a valid HTTPS URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("AI_BASE_URL must use HTTPS without credentials, query or fragment");
  }
  const baseUrl = url.href.replace(/\/+$/, "");
  if (/\/(responses|chat\/completions)$/.test(baseUrl)) {
    throw new Error("AI_BASE_URL must be the API base, without a generation endpoint");
  }
  const apiKey = env.AI_API_KEY?.trim() || "";
  if (flag === "true" && !apiKey) throw new Error("AI_API_KEY is required when AI_ENABLED=true");
  if (/[\r\n]/.test(apiKey)) throw new Error("AI_API_KEY must be a single line");
  const model = env.AI_MODEL?.trim() || "qwen3.8-max";
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)) throw new Error("AI_MODEL must be a valid model identifier");
  const reasoningEffort = env.AI_REASONING_EFFORT?.trim();
  if (reasoningEffort && !["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(reasoningEffort)) {
    throw new Error("AI_REASONING_EFFORT is not supported; leave blank for the model default");
  }
  return {
    enabled: flag === "true", provider, apiStyle: apiStyle as AiApiStyle, baseUrl, apiKey, model,
    ...(reasoningEffort ? { reasoningEffort: reasoningEffort as AiReasoningEffort } : {}),
    timeoutMs: integer(env, "AI_TIMEOUT_MS", 60_000, 1, 300_000),
    maxOutputTokens: integer(env, "AI_MAX_OUTPUT_TOKENS", 2048, 16, 32_768),
    maxInputChars: integer(env, "AI_MAX_INPUT_CHARS", 32_000, 1, 1_000_000),
    maxConcurrentRequests: integer(env, "AI_MAX_CONCURRENT_REQUESTS", 2, 1, 32),
    summaries: { qaDigest: booleanFlag(env, "AI_QA_DIGEST_ENABLED"), webTasks: booleanFlag(env, "AI_WEB_TASKS_ENABLED"),
      pipelineFailure: booleanFlag(env, "AI_PIPELINE_FAILURE_ENABLED"),
      // Preserve existing deployments while the former review switch is renamed.
      zentaoBugSummary: booleanFlag(env, env.AI_ZENTAO_BUG_SUMMARY_ENABLED === undefined
        ? "AI_ZENTAO_BUG_REVIEW_ENABLED" : "AI_ZENTAO_BUG_SUMMARY_ENABLED"),
      zentaoTask: booleanFlag(env, "AI_ZENTAO_TASK_SUMMARY_ENABLED"),
      timeoutMs: integer(env, "AI_SUMMARY_TIMEOUT_MS", 8000, 1, 30_000) },
  };
}
