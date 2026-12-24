import type { IrisTicketTemplate } from "../ai-settings/iris-config.js";
import { AiError } from "../ai/errors.js";
import { setTimeout as delay } from "node:timers/promises";
import type { AiTextResult } from "../ai/types.js";
import { ApiRequestBodyError, exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { AiLogAnalyzer, InvalidAiLogAnalysis, type AnalysisSettings } from "./ai-log-analysis.js";
import { HttpZentaoBugsClient, ZentaoProductResolutionError } from "./client.js";
import { matchProjects, type SubmissionProject } from "./projects.js";
import { DingTalkLogSubmissionNotifier, DingTalkLogSubmissionUserDirectory } from "./dingtalk-webhook.js";
import { InvalidZentaoBugInput } from "./payload.js";
import { ZentaoBugsEventsService } from "./service.js";
import { classifySubmissionFailure, failureHttpStatus } from "./submission-failure.js";
import { InvalidLogSubmission, MAX_EDITED_ACTUAL_RESULT_CHARACTERS, MAX_EDITED_EXPECTED_RESULT_CHARACTERS,
  MAX_EDITED_STEP_CHARACTERS, MAX_EDITED_STEPS } from "./submission-payload.js";
import { MAX_SUBMISSION_BODY_BYTES, parseLogSubmissionHttpBody,
  UnsupportedLogSubmissionMediaType } from "./http-payload.js";
import { FileLogSubmissionRepository, InMemoryLogSubmissionRepository, InvalidLogSubmissionRecord, PostgresLogSubmissionRepository,
  type LogSubmissionRepository } from "./submission-repository.js";
import { LogSubmissionConflict, LogSubmissionDecisionConflict, LogSubmissionExpiredError, LogSubmissionPrerequisiteError,
  ZentaoBugSubmissionService } from "./submission-service.js";
import { ZENTAO_OS, ZENTAO_ATTACHMENT_CATEGORIES, ZENTAO_ATTACHMENT_ROLES, type ZentaoBugsClient,
  type ZentaoBugsEventsConfig } from "./types.js";
import { SubmissionRequestConflict, taskFailure } from "./submission-tasks.js";
import { unknownOutcomeFailure } from "./submission-failure.js";

function submissionPath(pathname: string): Record<string, string> | undefined {
  const match = /^\/submissions\/([A-Za-z0-9._:-]{1,128})$/.exec(pathname);
  return match?.[1] ? { submissionId: match[1] } : undefined;
}

function submissionAnalyzePath(pathname: string): Record<string, string> | undefined {
  const match = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/analyze$/.exec(pathname);
  return match?.[1] ? { submissionId: match[1] } : undefined;
}

function submissionConfirmPath(pathname: string): Record<string, string> | undefined {
  const match = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/confirm$/.exec(pathname);
  return match?.[1] ? { submissionId: match[1] } : undefined;
}

function submissionRetryPath(pathname: string): Record<string, string> | undefined {
  const match = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/retry$/.exec(pathname);
  return match?.[1] ? { submissionId: match[1] } : undefined;
}

export function createZentaoBugsEventsModule(config: ZentaoBugsEventsConfig,
  client: ZentaoBugsClient = new HttpZentaoBugsClient(config),
  submissionRepository: LogSubmissionRepository = new InMemoryLogSubmissionRepository(),
  aiLimits?: { maxInputChars: number; maxOutputTokens: number }, analysisSettings?: AnalysisSettings,
  listProjects?: () => Promise<readonly SubmissionProject[]>,
  listTemplates: () => Promise<readonly IrisTicketTemplate[]> = async () => []): RelayModule {
  const productsFor = async (token: string, signal?: AbortSignal) => {
    if (!client.listProducts) throw new ZentaoProductResolutionError("unavailable");
    return client.listProducts(token, signal);
  };
  const templatesFor = async (token: string, signal?: AbortSignal) => {
    const products = await productsFor(token, signal);
    const names = new Map(products.map(item => [item.id, item.name]));
    const templates = (await listTemplates()).flatMap(template => {
      const productName = names.get(template.productID);
      return template.enabled && productName ? [{ ...template, productName }] : [];
    });
    return { products, templates };
  };
  const directory = async (token: string, signal?: AbortSignal) => {
    if (!listProjects || !client.listProducts) throw new ZentaoProductResolutionError("unavailable");
    const products = await client.listProducts(token, signal);
    return matchProjects(await listProjects(), products);
  };
  const service = new ZentaoBugsEventsService(client);
  const abort = new AbortController();
  const active = new Set<Promise<unknown>>();
  const track = <T>(operation: Promise<T>): Promise<T> => {
    active.add(operation);
    return operation.finally(() => { active.delete(operation); });
  };
  const create = (input: unknown, signal?: AbortSignal) => {
    const combined = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
    return track(service.create(input, combined));
  };

  return {
    name: "zentao-bugs-events",
    register({ capabilities, http }) {
      const analyzer = new AiLogAnalyzer((input, signal) => capabilities.invoke("ai.text.generate", input, { signal }) as Promise<AiTextResult>,
        aiLimits?.maxInputChars, aiLimits ? Math.min(aiLimits.maxOutputTokens, 2_048) : undefined,
        diagnostic => console.error(JSON.stringify(diagnostic)), analysisSettings);
      if (config.notificationWebhookUrl && !config.contactMcpUrl) {
        throw new Error("ZENTAO_BUGS_NOTIFY_WEBHOOK_URL requires DINGTALK_CONTACT_MCP_URL");
      }
      const notifier = config.notificationWebhookUrl
        ? new DingTalkLogSubmissionNotifier(config.notificationWebhookUrl, config.timeoutMs) : undefined;
      const userDirectory = config.contactMcpUrl ? new DingTalkLogSubmissionUserDirectory(config.contactMcpUrl) : undefined;
      const submissions = new ZentaoBugSubmissionService(submissionRepository, analyzer, client, notifier, userDirectory,
        { key: config.submissionKey, queueTimeoutMs: config.submissionQueueTimeoutMs,
          executionTimeoutMs: config.submissionExecutionTimeoutMs, autoStart: false }, directory, templatesFor);
      submissions.tasks.start();
      // Import historical snapshots without replaying uncertain work or requiring users to resubmit evidence.
      const migration = (async () => {
        while (!abort.signal.aborted) {
          try {
            if (submissionRepository instanceof PostgresLogSubmissionRepository && config.submissionDirectory) {
              for (const stored of await new FileLogSubmissionRepository(config.submissionDirectory).records()) {
                if (abort.signal.aborted) return;
                const status = stored.outcome?.action === "create_bug" ? "analyzed" : stored.status ?? (stored.analysis ? "analyzed" : "queued");
                stored.status = status;
                const active = ["queued", "analyzing", "creating_bug"].includes(status);
                const failure = status === "creating_bug" ? unknownOutcomeFailure("creation") : taskFailure("WORKER_LOST");
                await submissionRepository.save(active ? { ...stored, status: "failed", failure, error: failure.message,
                  completedAt: new Date().toISOString() } : stored);
              }
            }
            return;
          } catch {
            console.error(JSON.stringify({ event: "zentao.submission.migration.failed" }));
            await delay(30_000, undefined, { signal: abort.signal }).catch(() => undefined);
          }
        }
      })();
      void migration.then(() => { if (!abort.signal.aborted) submissions.tasks.start(); }).catch(() => {
        console.error(JSON.stringify({ event: "zentao.submission.migration.failed" }));
      });
      const submit = (input: unknown, signal?: AbortSignal) => track(submissions.submit(input,
        signal ? AbortSignal.any([signal, abort.signal]) : abort.signal));
      const reanalyze = (submissionId: string, signal?: AbortSignal) => track(submissions.reanalyze(submissionId,
        signal ? AbortSignal.any([signal, abort.signal]) : abort.signal));
      const confirm = (submissionId: string, input: unknown, signal?: AbortSignal) => track(submissions.confirm(submissionId, input,
        signal ? AbortSignal.any([signal, abort.signal]) : abort.signal));
      const cleanups = [
        capabilities.register({ name: "zentao-bugs-events.submissions.retry", access: "action",
          description: "Retry a failed submission once per request ID, retaining each execution attempt.",
          inputSchema: { type: "object", required: ["submissionId", "requestId", "token"], additionalProperties: false,
            properties: { submissionId: { type: "string" }, requestId: { type: "string" }, token: { type: "string" },
              assignedTo: { type: "string", minLength: 1, maxLength: 100 } } },
          async execute(input) {
            if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidLogSubmission("body");
            const { submissionId, ...request } = input as Record<string, unknown>;
            if (typeof submissionId !== "string") throw new InvalidLogSubmission("submissionId");
            return submissions.retry(submissionId, request);
          } }),
        capabilities.register({
          name: "zentao-bugs-events.create",
          access: "action",
          description: "Create one BUG through the configured ZenTao v2 API.",
          inputSchema: {
            type: "object",
            properties: {
              productID: { type: "integer", minimum: 1 },
              token: { type: "string", minLength: 1, maxLength: 8192 },
              title: { type: "string", minLength: 1, maxLength: 255 },
              openedBuild: { type: "array", minItems: 1, items: { anyOf: [{ type: "string" }, { type: "integer" }] } },
              project: { type: "integer", minimum: 0 },
              execution: { type: "integer", minimum: 0 },
              severity: { type: "integer", minimum: 1, maximum: 4, default: 3 },
              pri: { type: "integer", minimum: 1, maximum: 4, default: 3 },
              os: { type: "string", enum: Object.keys(ZENTAO_OS) },
              type: { type: "string", enum: ["codeerror", "config", "install", "security", "performance", "standard",
                "automation", "designdefect", "others"] },
              steps: { type: "string" },
              story: { type: "integer", minimum: 0 },
              assignedTo: { type: "string", minLength: 1, maxLength: 100 },
            },
            required: ["token", "productID", "title", "openedBuild"],
            additionalProperties: false,
          },
          execute(input, context) { return create(input, context?.signal); },
        }),
        capabilities.register({
          name: "zentao-bugs-events.submissions.confirm",
          access: "action",
          description: "Confirm a validated analysis or request a remark-based reanalysis before BUG creation.",
          inputSchema: { type: "object", properties: {
            submissionId: { type: "string", pattern: "^[A-Za-z0-9._:-]+$", maxLength: 128 },
            action: { type: "string", enum: ["create_bug", "reanalyze"] },
            requestId: { type: "string", pattern: "^[A-Za-z0-9._:-]+$", maxLength: 128 },
            analysisRevision: { type: "integer", minimum: 1 }, token: { type: "string", minLength: 1, maxLength: 8192 },
            remark: { type: "string", minLength: 1, maxLength: 16000 },
            assignedTo: { type: "string", minLength: 1, maxLength: 100 },
            editedPrecondition: { type: "object", additionalProperties: false, properties: {
              testVersion: { type: "string" }, osVersion: { type: "string" },
            } },
            editedSteps: { type: "array", maxItems: MAX_EDITED_STEPS,
              items: { type: "string", minLength: 1, maxLength: MAX_EDITED_STEP_CHARACTERS } },
            editedActualResult: { type: "string", minLength: 1, maxLength: MAX_EDITED_ACTUAL_RESULT_CHARACTERS },
            editedExpectedResult: { type: "string", minLength: 1, maxLength: MAX_EDITED_EXPECTED_RESULT_CHARACTERS },
          }, required: ["submissionId", "action", "requestId", "analysisRevision"], additionalProperties: false },
          async execute(input, context) {
            if (!input || typeof input !== "object" || Array.isArray(input)
              || typeof (input as { submissionId?: unknown }).submissionId !== "string") {
              throw new InvalidLogSubmission("submissionId");
            }
            const value = input as { submissionId: string } & Record<string, unknown>;
            const { submissionId, ...decision } = value;
            return confirm(submissionId, decision, context?.signal);
          },
        }),
        capabilities.register({
          name: "zentao-bugs-events.submissions.accept",
          access: "action",
          description: "Analyze an optional prompt and optional categorized attachments into a validated structured BUG draft.",
          inputSchema: {
            type: "object",
            properties: {
              submissionId: { type: "string", pattern: "^[A-Za-z0-9._:-]+$", maxLength: 128 },
              previousSubmissionId: { type: "string", pattern: "^[A-Za-z0-9._:-]+$", maxLength: 128 },
              os: { type: "string", enum: Object.keys(ZENTAO_OS) },
              submitterName: { type: "string" }, submitterAccount: { type: "string" },
              submissionSource: { type: "string", enum: ["manual_review", "ai_one_click"] },
              templateName: { type: "string", minLength: 1, maxLength: 80, pattern: "^[^\\r\\n\\u0000]+$" },
              templateId: { type: "string", minLength: 1, maxLength: 64 },
              remark: { type: "string", minLength: 1, maxLength: 16000 },
              testVersion: { type: "string" }, osVersion: { type: "string" },
              projectName: { type: "string", minLength: 1, maxLength: 128 },
              echo: { type: "boolean", default: true, description: "true: return analysis for client confirmation; false: use the normal automatic outcome flow" },
              prompt: { type: "string", minLength: 1, maxLength: 16000 },
              productID: { type: "integer", minimum: 1 },
              assignedTo: { type: "string", minLength: 1, maxLength: 100 },
              severity: { type: "integer", minimum: 1, maximum: 4, default: 3 },
              pri: { type: "integer", minimum: 1, maximum: 4, default: 3 },
              token: { type: "string", minLength: 1, maxLength: 8192 },
              attachments: {
                type: "array", maxItems: 10,
                items: {
                  type: "object",
                  properties: {
                    category: { type: "string", enum: [...ZENTAO_ATTACHMENT_CATEGORIES] },
                    role: { type: "string", enum: [...ZENTAO_ATTACHMENT_ROLES] },
                    fileName: { type: "string", minLength: 1, maxLength: 255 },
                    mediaType: { type: "string", minLength: 1, maxLength: 127 },
                    content: { type: "string", minLength: 1 },
                    contentBase64: { type: "string", minLength: 1 },
                  },
                  required: ["category", "fileName"],
                  additionalProperties: false,
                },
              },
              fileName: { type: "string", minLength: 1, maxLength: 255 },
              content: { type: "string", minLength: 1 },
            },
            required: ["submissionSource", "token"],
            additionalProperties: false,
          },
          execute(input, context) { return submit(input, context?.signal); },
        }),
        capabilities.register({
          name: "zentao-bugs-events.submissions.analyze",
          access: "action",
          description: "Reanalyze one stored, redacted log submission through the shared AI service.",
          inputSchema: { type: "object", properties: { submissionId: { type: "string", pattern: "^[A-Za-z0-9._:-]+$",
            maxLength: 128 } }, required: ["submissionId"], additionalProperties: false },
          async execute(input, context) {
            if (!input || typeof input !== "object" || Array.isArray(input)
              || typeof (input as { submissionId?: unknown }).submissionId !== "string") throw new InvalidLogSubmission("submissionId");
            return reanalyze((input as { submissionId: string }).submissionId, context?.signal);
          },
        }),
        http.register({ id: "zentao-bugs-events.create", method: "POST", access: "admin",
          match: exactPath("/create-bugs"),
          async handle(request) {
            try { return { status: 201, body: await create(request.body) }; }
            catch (error) {
              return { status: error instanceof InvalidZentaoBugInput ? 400 : 502,
                body: { error: error instanceof InvalidZentaoBugInput
                  ? `Invalid ZenTao BUG request field: ${error.field}` : "ZenTao BUG creation unavailable" } };
            }
          } }),
        ...(["products", "templates"] as const).map(kind => http.register({
          id: "iris.submission." + kind, method: "GET", match: exactPath("/api/v1/iris/" + kind),
          async handle(request) {
            const headers = { "cache-control": "no-store" };
            const token = request.headers["x-zentao-token"];
            if (typeof token !== "string" || !token.trim() || token.length > 8192)
              return { status: 401, headers, body: { error: "ZenTao token required" } };
            try {
              const items = kind === "products" ? await track(productsFor(token, abort.signal))
                : (await track(templatesFor(token, abort.signal))).templates.map(({ id, name, productID, productName, platform, titlePrefix, pri }) =>
                  ({ id, name, productID, productName, platform, titlePrefix, pri }));
              return { status: 200, headers, body: { items } };
            } catch (error) {
              const denied = error instanceof ZentaoProductResolutionError && error.code === "unauthorized";
              return { status: denied ? 401 : 502, headers,
                body: { error: denied ? "ZenTao request token rejected" : "Iris directory unavailable" } };
            }
          },
        })),
        http.register({ id: "iris.submission.projects", method: "GET", match: exactPath("/api/v1/iris/projects"),
          async handle(request) {
            const headers = { "cache-control": "no-store" };
            const token = request.headers["x-zentao-token"];
            if (typeof token !== "string" || !token.trim() || token.length > 8192) {
              return { status: 401, headers, body: { error: "ZenTao token required" } };
            }
            try {
              const projects = await track(directory(token, abort.signal));
              return { status: 200, headers, body: { items: projects.map(({ name }) => name) } };
            } catch (error) {
              const denied = error instanceof ZentaoProductResolutionError && error.code === "unauthorized";
              return { status: denied ? 401 : 502, headers,
                body: { error: denied ? "ZenTao request token rejected" : "Project lookup unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.submissions.accept", method: "POST",
          match: exactPath("/submissions"),
          bodyParser: { maxBytes: MAX_SUBMISSION_BODY_BYTES, async parse(body, headers) {
            try { return await parseLogSubmissionHttpBody(body, headers["content-type"]); }
            catch (error) {
              if (error instanceof InvalidLogSubmission) {
                throw new ApiRequestBodyError(400, `Invalid log submission field: ${error.field}`);
              }
              if (error instanceof UnsupportedLogSubmissionMediaType) {
                throw new ApiRequestBodyError(415, "use application/json or multipart/form-data");
              }
              throw error;
            }
          } },
          async handle(request) {
            try {
              const result = await submit(request.body);
              return { status: result.status === "queued" || result.status === "analyzing"
                || result.status === "creating_bug" ? 202 : 200, body: result };
            }
            catch (error) {
              if (error instanceof InvalidLogSubmission) {
                return { status: 400, body: { error: `Invalid log submission field: ${error.field}` } };
              }
              if (error instanceof LogSubmissionConflict) {
                return { status: 409, body: { error: "submissionId already exists with different input" } };
              }
              if (error instanceof LogSubmissionPrerequisiteError) {
                return { status: error.code === "not_found" ? 404 : 409,
                  body: { error: error.code === "not_found" ? "previous AI submission not found"
                    : error.code === "not_ready" ? "previous AI submission is not ready"
                      : "previous submission is not available for manual review" } };
              }
              if (error instanceof ZentaoProductResolutionError) {
                return { status: error.code === "unmatched" ? 422 : error.code === "unauthorized" ? 401 : 502,
                  body: { error: error.code === "unmatched" ? "prompt does not uniquely match a ZenTao product"
                    : error.code === "unauthorized" ? "ZenTao request token rejected"
                      : "ZenTao product lookup unavailable" } };
              }
              if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
                const failure = classifySubmissionFailure(error, "analysis");
                return { status: failureHttpStatus(failure), body: { error: failure.message, failure } };
              }
              return { status: 500, body: { error: error instanceof InvalidLogSubmissionRecord
                ? "Log submission record unavailable" : "Log submission unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.submissions.analyze", method: "POST", access: "admin",
          match: submissionAnalyzePath,
          async handle(_request, params) {
            try {
              const result = await reanalyze(params.submissionId!);
              return result ? { status: 200, body: result } : { status: 404, body: { error: "submission not found" } };
            } catch (error) {
              if (error instanceof LogSubmissionDecisionConflict) {
                return { status: 409, body: { error: error.message, code: error.code } };
              }
              if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
                const failure = classifySubmissionFailure(error, "analysis");
                return { status: failureHttpStatus(failure), body: { error: failure.message, failure } };
              }
              return { status: 500, body: { error: error instanceof InvalidLogSubmissionRecord
                ? "Log submission record unavailable" : "Log submission unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.submissions.confirm", method: "POST",
          match: submissionConfirmPath,
          async handle(request, params) {
            try {
              const result = await confirm(params.submissionId!, request.body);
              return result ? { status: result.status === "queued" || result.status === "analyzing" || result.status === "creating_bug" ? 202 : 200,
                body: result } : { status: 404, body: { error: "submission not found" } };
            } catch (error) {
              if (error instanceof InvalidLogSubmission) {
                return { status: 400, body: { error: `Invalid log submission field: ${error.field}` } };
              }
              if (error instanceof LogSubmissionExpiredError) {
                return { status: 410, body: { error: "禅道分析数据已过期，需要重新发起", code: "analysis_expired" } };
              }
              if (error instanceof LogSubmissionDecisionConflict) {
                return { status: 409, body: { error: error.message, code: error.code } };
              }
              if (error instanceof SubmissionRequestConflict) return { status: 409, body: { error: error.message } };
              if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
                const failure = classifySubmissionFailure(error, "analysis");
                return { status: failureHttpStatus(failure), body: { error: failure.message, failure } };
              }
              if (error instanceof InvalidLogSubmissionRecord) {
                return { status: 500, body: { error: "Log submission record unavailable" } };
              }
              return { status: 502, body: { error: "ZenTao BUG creation unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.submissions.retry", method: "POST", match: submissionRetryPath,
          async handle(request, params) {
            try {
              const result = await submissions.retry(params.submissionId!, request.body);
              return result ? { status: ["queued", "analyzing", "creating_bug"].includes(result.status) ? 202 : 200, body: result }
                : { status: 404, body: { error: "submission not found" } };
            } catch (error) {
              if (error instanceof InvalidLogSubmission) return { status: 400, body: { error: error.message } };
              if (error instanceof SubmissionRequestConflict || error instanceof LogSubmissionDecisionConflict) {
                return { status: 409, body: { error: error.message } };
              }
              return { status: 503, body: { error: "Log submission unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.submissions.read", method: "GET",
          match: submissionPath,
          async handle(_request, params) {
            try {
              const record = await submissions.read(params.submissionId!);
              return record ? { status: 200, body: record } : { status: 404, body: { error: "submission not found" } };
            } catch (error) {
              return { status: 500, body: { error: error instanceof InvalidLogSubmissionRecord
                ? "Log submission record unavailable" : "Log submission unavailable" } };
            }
          } }),
        http.register({ id: "zentao-bugs-events.status", method: "GET", access: "admin",
          match: exactPath("/zentao-bugs-events/status"),
          async handle() { return { status: 200, body: { enabled: true, pending: active.size + submissions.pendingCount(),
            submissions: await submissions.count() } }; } }),
      ];
      return async () => {
        abort.abort();
        await migration.catch(() => undefined);
        await submissions.close();
        await Promise.allSettled(active);
        cleanups.forEach(remove => remove());
      };
    },
  };
}
