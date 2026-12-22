export const AI_API_STYLES = ["responses", "chat-completions"] as const;
export const AI_IMAGE_MEDIA_TYPES = ["image/jpeg", "image/png"] as const;
export const MAX_AI_IMAGES = 4;
export const MAX_AI_IMAGE_BYTES = 6 * 1024 * 1024;
export type AiApiStyle = (typeof AI_API_STYLES)[number];
export type AiImageMediaType = (typeof AI_IMAGE_MEDIA_TYPES)[number];
export type AiReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface AiImageInput {
  mediaType: AiImageMediaType;
  contentBase64: string;
}

export interface AiTextRequest {
  input: string;
  instructions?: string;
  apiStyle?: AiApiStyle;
  maxOutputTokens?: number;
  images?: readonly AiImageInput[];
}

export interface AiProfile {
  apiKey?: string;
  baseUrl: string;
  model: string;
  apiStyle: AiApiStyle;
  reasoningEffort?: AiReasoningEffort;
}

export interface AiGenerationRequest {
  profile?: AiProfile;
  input: string;
  instructions?: string;
  maxOutputTokens: number;
  images?: readonly AiImageInput[];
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
