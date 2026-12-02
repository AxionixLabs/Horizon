import type { AiConfig } from "../ai/config.js";
import type { AiSettingsService } from "../ai-settings/service.js";
import type { AiCapabilityDefinition } from "../ai-settings/types.js";
import type { ApiPrincipal, ApiRequest, ApiResponse } from "../core/http-routes.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModuleContext } from "../core/module.js";
import type { PersonalTaskFacts } from "../work-facts/task-activity.js";
import type { WorkflowRepository } from "../workflows/repository.js";
import { workflowModel } from "../workflows/model.js";
import { WorkflowError } from "../workflows/types.js";
import { exact, object } from "../workflows/validation.js";
import { draftMessage, OvertimeDraftService } from "./draft-service.js";
import { OVERTIME_WORKFLOW } from "./draft-workflow.js";
import { matchesOvertimeActor } from "./http-identity.js";

export const overtimeDraftCapability = (available: () => boolean): AiCapabilityDefinition => ({
  id: OVERTIME_WORKFLOW, name: "加班单起草", category: "内容起草", supportsPrompt: true,
  description: "根据本人当天的任务进度起草内容与产物，确认后填入。", available,
});

export interface OvertimeDraftOptions {
  ai: AiConfig;
  settings: AiSettingsService;
  repository: WorkflowRepository;
  facts: PersonalTaskFacts;
  resolvePrincipal(id: string): Promise<ApiPrincipal | undefined>;
}
export function registerOvertimeDrafts(context: RelayModuleContext, options?: OvertimeDraftOptions) {
  const enabled = async () => Boolean(options?.ai.enabled && await options.settings.isEnabled(OVERTIME_WORKFLOW));
  const service = options ? new OvertimeDraftService(options.facts, options.repository, options.resolvePrincipal, workflowModel(context.capabilities),
    { timeoutMs: options.ai.timeoutMs, maxModelChars: Math.min(options.ai.maxInputChars, 60_000), maxOutputTokens: Math.min(options.ai.maxOutputTokens, 4096) }, enabled,
    () => options.settings.writingPrompt(OVERTIME_WORKFLOW)) : undefined;
  const base = "/api/v1/overtime/ai", access = { access: "authenticated" as const, requiredPermissions: ["overtime:read", "management:read"] };
  const path = (suffix = "") => (pathname: string) => {
    const match = new RegExp(`^${base}/drafts/([a-f0-9-]{36})${suffix}$`, "i").exec(pathname);
    return match ? { id: match[1]! } : undefined;
  };
  const handle = (action: (request: ApiRequest, params: Record<string, string>, service: OvertimeDraftService) => Promise<unknown>, status = 200) => async (request: ApiRequest, params: Record<string, string>): Promise<ApiResponse> => {
    try {
      if (!service) throw new WorkflowError("disabled", 503);
      if (!request.principal || request.principal.kind !== "user") throw new WorkflowError("access_denied", 403);
      if (!matchesOvertimeActor(request)) throw new WorkflowError("account_changed", 409);
      return { status, body: await action(request, params, service), headers: { "cache-control": "no-store" } };
    } catch (error) {
      return { status: error instanceof WorkflowError ? error.status : 503,
        body: { error: error instanceof WorkflowError ? draftMessage(error.code) : "AI 草稿暂时无法读取，请稍后查看结果", code: error instanceof WorkflowError ? error.code : "draft_unavailable" }, headers: { "cache-control": "no-store" } };
    }
  };
  const disposers = [
    context.http.register({ ...access, id: "overtime.ai.status", method: "GET", match: exactPath(`${base}/status`), handle: async () => {
      try { return { status: 200, body: { enabled: await enabled() }, headers: { "cache-control": "no-store" } }; }
      catch { return { status: 503, body: { error: "AI 配置暂时无法读取" }, headers: { "cache-control": "no-store" } }; }
    } }),
    context.http.register({ ...access, id: "overtime.ai.submit", method: "POST", match: exactPath(`${base}/drafts`), handle: handle((request, _, service) => service.submit(request.principal!, request.body), 202) }),
    context.http.register({ ...access, id: "overtime.ai.get", method: "GET", match: path(), handle: handle((request, params, service) => service.get(request.principal!, params.id!)) }),
    context.http.register({ ...access, id: "overtime.ai.cancel", method: "POST", match: path("/cancel"), handle: handle((request, params, service) => {
      const input = object(request.body); exact(input, ["revision"]);
      if (!Number.isSafeInteger(input.revision) || Number(input.revision) < 1) throw new WorkflowError("invalid_input");
      return service.cancel(request.principal!, params.id!, Number(input.revision));
    }) }),
  ];
  const timer = service ? setInterval(() => service.kick(), 5000) : undefined;
  timer?.unref();
  return async () => { if (timer) clearInterval(timer); disposers.reverse().forEach(dispose => dispose()); await service?.close(); };
}
