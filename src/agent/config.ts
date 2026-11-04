import { AgentError, exactKeys, object, type AgentClient } from "./types.js";

export interface AgentConfig {
  enabled: boolean;
  clients: AgentClient[];
  maxRounds: number;
  maxDurationMs: number;
  maxConcurrentRuns: number;
  maxPendingRuns: number;
  maxOutputTokens: number;
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim() || String(fallback), value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function loadAgentConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const flag = env.AGENT_ENABLED?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error("AGENT_ENABLED must be true or false");
  let clients: AgentClient[];
  try {
    const raw: unknown = JSON.parse(env.AGENT_CLIENTS_JSON?.trim() || "[]");
    if (!Array.isArray(raw) || raw.length > 32) throw new AgentError("invalid_input");
    const ids = new Set<string>(), tokens = new Set<string>();
    clients = raw.map(value => {
      const client = object(value);
      exactKeys(client, ["id", "token", "channels", "repositories"]);
      if (typeof client.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(client.id) || ids.has(client.id)
        || typeof client.token !== "string" || !/^[\x21-\x7e]{32,256}$/.test(client.token) || tokens.has(client.token)) {
        throw new AgentError("invalid_input");
      }
      const strings = (value: unknown, pattern: RegExp): string[] => {
        if (!Array.isArray(value) || value.length === 0 || value.length > 32
          || value.some(item => typeof item !== "string" || !pattern.test(item))) throw new AgentError("invalid_input");
        return [...new Set(value as string[])];
      };
      ids.add(client.id); tokens.add(client.token);
      return { id: client.id, token: client.token,
        channels: strings(client.channels, /^[a-zA-Z0-9_-]{1,80}$/),
        repositories: strings(client.repositories, /^(?:\*|[a-zA-Z0-9_.\/-]{1,200})$/) };
    });
    if (flag === "true" && clients.length === 0) throw new AgentError("invalid_input");
  } catch { throw new Error("AGENT_CLIENTS_JSON must contain unique clients with a token, channels and repositories"); }
  return { enabled: flag === "true", clients,
    maxRounds: integer(env, "AGENT_MAX_ROUNDS", 6, 1, 16),
    maxDurationMs: integer(env, "AGENT_MAX_DURATION_MS", 120_000, 1000, 300_000),
    maxConcurrentRuns: integer(env, "AGENT_MAX_CONCURRENT_RUNS", 2, 1, 8),
    maxPendingRuns: integer(env, "AGENT_MAX_PENDING_RUNS", 20, 1, 100),
    maxOutputTokens: integer(env, "AGENT_MAX_OUTPUT_TOKENS", 1024, 128, 4096) };
}
