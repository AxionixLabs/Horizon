import { AiError } from "../ai/errors.js";
import { InvalidAiLogAnalysis } from "./ai-log-analysis.js";
import { InvalidLogSubmission } from "./submission-payload.js";
import type { LogSubmissionFailure, LogSubmissionFailureStage } from "./types.js";

const aiFailures: Record<AiError["code"], Omit<LogSubmissionFailure, "stage">> = {
  disabled: { code: "ai_disabled", message: "AI model analysis is disabled or not configured", retryable: false },
  invalid_input: { code: "ai_invalid_input", message: "AI model analysis input is invalid", retryable: false },
  busy: { code: "ai_busy", message: "AI model analysis is busy; retry later", retryable: true },
  stopped: { code: "ai_stopped", message: "AI model service is stopped", retryable: true },
  cancelled: { code: "ai_cancelled", message: "AI model analysis was cancelled", retryable: true },
  timeout: { code: "ai_timeout", message: "AI model analysis timed out before completion", retryable: true },
  authentication_error: { code: "ai_authentication_failed", message: "AI model authentication failed", retryable: false },
  billing_error: { code: "ai_billing_unavailable", message: "AI model billing is unavailable; check the account balance", retryable: false },
  rate_limited: { code: "ai_rate_limited", message: "AI model rate limit reached; retry later", retryable: true },
  quota_exceeded: { code: "ai_quota_exceeded", message: "AI model quota is exhausted", retryable: false },
  access_denied: { code: "ai_access_denied", message: "AI model access was denied", retryable: false },
  upstream_error: { code: "ai_upstream_failed", message: "AI model provider request failed", retryable: true },
  invalid_response: { code: "ai_provider_response_invalid", message: "AI model provider returned an invalid response", retryable: true },
  incomplete_response: { code: "ai_provider_response_incomplete", message: "AI model response was incomplete", retryable: true },
  unsupported_output: { code: "ai_provider_output_unsupported", message: "AI model returned unsupported non-text output", retryable: true },
  refused: { code: "ai_provider_refused", message: "AI model refused the analysis request", retryable: false },
};

export function classifySubmissionFailure(error: unknown, stage: LogSubmissionFailureStage): LogSubmissionFailure {
  if (stage === "analysis" && error instanceof AiError) {
    const diagnostics = { ...error.diagnostics, ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}) };
    return { stage, ...aiFailures[error.code], ...(Object.keys(diagnostics).length ? { diagnostics } : {}) };
  }
  if (stage === "analysis" && error instanceof InvalidAiLogAnalysis) {
    if (error.field === "template") return { stage, code: "ai_invalid_input", field: "template",
      message: "Template and request exceed the AI input limit", retryable: false };
    return error.reason === "invalid_json"
      ? { stage, code: "ai_output_json_invalid", message: "AI model output is not valid JSON", retryable: true }
      : { stage, code: "ai_output_schema_invalid",
        message: `AI analysis JSON validation failed at field: ${error.field}`, retryable: true, field: error.field };
  }
  if (stage === "notification") {
    return error instanceof Error && error.message === "Notification identity unavailable"
      ? { stage, code: "notification_identity_unavailable", message: "DingTalk notification identity is unavailable", retryable: false }
      : { stage, code: "dingtalk_notification_failed", message: "DingTalk notification failed", retryable: true };
  }
  if (stage === "creation" && error instanceof InvalidLogSubmission) {
    return { stage, code: "invalid_submission_field", message: error.message,
      retryable: error.field === "assignedTo", field: error.field };
  }
  return stage === "creation"
    ? { stage, code: "zentao_bug_creation_failed", message: "ZenTao BUG creation failed", retryable: true }
    : { stage, code: "ai_analysis_failed", message: "AI log analysis failed", retryable: true };
}

export function unknownOutcomeFailure(stage: Exclude<LogSubmissionFailureStage, "analysis">): LogSubmissionFailure {
  return { stage, code: "outcome_unknown",
    message: stage === "notification" ? "DingTalk notification outcome is unknown" : "ZenTao BUG creation outcome is unknown",
    retryable: false };
}

export function failureHttpStatus(failure: LogSubmissionFailure): number {
  if (failure.code === "ai_timeout") return 504;
  if (["ai_busy", "ai_stopped", "ai_rate_limited"].includes(failure.code)) return 503;
  if (["ai_invalid_input", "ai_output_json_invalid", "ai_output_schema_invalid"].includes(failure.code)) return 422;
  return 502;
}
