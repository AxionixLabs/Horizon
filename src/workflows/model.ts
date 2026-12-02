import type { CapabilityRegistry } from "../core/capability-registry.js";
import type { AiTextResult } from "../ai/types.js";
import type { WorkModel } from "./types.js";
import { WorkflowError } from "./types.js";
import { AiError } from "../ai/errors.js";

/** Reuse central provider configuration, request budgets and cancellation. No retry or protocol fallback. */
export function workflowModel(capabilities: CapabilityRegistry): WorkModel {
  return async (request, signal) => {
    try { return await capabilities.invoke("ai.text.generate", request, { signal }) as AiTextResult; }
    catch (error) {
      if (error instanceof AiError && ["disabled", "invalid_input", "busy", "stopped"].includes(error.code)) throw new WorkflowError(`model_${error.code}`, 503);
      throw error;
    }
  };
}
