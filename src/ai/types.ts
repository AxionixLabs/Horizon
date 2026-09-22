export const AI_API_STYLES = ["responses", "chat-completions"] as const;
export type AiApiStyle = (typeof AI_API_STYLES)[number];
export type AiReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface AiTextRequest {
  input: string;
  instructions?: string;
  apiStyle?: AiApiStyle;
  maxOutputTokens?: number;
}

export interface AiGenerationRequest {
  input: string;
  instructions?: string;
  maxOutputTokens: number;
}

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiTextResult {
  id: string;
  model: string;
  apiStyle: AiApiStyle;
  text: string;
  usage?: AiTokenUsage;
}

// Adapters must honor cancellation, validate upstream data and expose only controlled errors.
export interface AiTextAdapter {
  readonly apiStyle: AiApiStyle;
  generate(request: AiGenerationRequest, signal: AbortSignal): Promise<AiTextResult>;
}
