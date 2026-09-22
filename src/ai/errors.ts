const messages = {
  disabled: "AI generation is disabled or not configured",
  invalid_input: "Invalid AI text request",
  busy: "AI concurrency limit reached",
  stopped: "AI service is stopped",
  cancelled: "AI request was cancelled",
  timeout: "AI request timed out",
  upstream_error: "AI provider request failed",
  invalid_response: "Invalid AI provider response",
  incomplete_response: "AI provider did not complete the response",
  unsupported_output: "AI provider returned unsupported non-text output",
  refused: "AI provider declined the request",
} as const;

export type AiErrorCode = keyof typeof messages;

// Never attach upstream bodies, URLs, prompts, credentials or raw error causes.
export class AiError extends Error {
  constructor(readonly code: AiErrorCode, readonly httpStatus?: number) {
    super(messages[code]);
    this.name = "AiError";
  }
}
