import type { Config } from "../config.js";
import { exactPath, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { ZentaoClient } from "../reporting/zentao.js";
import type { ReleaseTestingRepository } from "../release-testing/types.js";
import { observeReleaseRepository } from "../release-testing/observable-repository.js";
import { defaultRuleSets } from "./rules.js";
import { InMemoryTestReportRepository } from "./repository.js";
import { renderEmptyReportWorkspace, renderTestReportPage, TEST_REPORT_CSP } from "./page.js";
import { TestReportConflictError, TestReportForbiddenError, TestReportNotFoundError, TestReportService, TestReportSourceError, TestReportValidationError, type TestReportZentaoSource } from "./service.js";
import type { ReportRuleSet, TestReportRepository } from "./types.js";
import { hasPermission } from "../security/types.js";
import { reportDocumentContent, ReportContentValidationError } from "./content.js";
import { isStoredTaskOwner, TaskAccessDeniedError } from "../release-testing/task-permissions.js";
import { createTestReportExporter, ReportExportError, reportExportFormat, type TestReportExporter } from "./export.js";
import { renderReportVerificationPage, REPORT_VERIFICATION_CSP, reportIdFromVerificationFile, verifyReportDownloadPackage, verifyReportFile, verifyStoredReport } from "./verification.js";
import type { TestReportSigningConfig } from "./signing.js";
import { TestReportSigningError } from "./signing.js";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TestReportValidationError("请求体必须是对象");
  return value as Json;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new TestReportValidationError(`${name}不能为空`);
  return value.trim();
}

function jsonParser(maxBytes = 1024 * 1024) {
  return { maxBytes, async parse(body: Buffer): Promise<unknown> {
    if (!body.length) return {};
    try { return JSON.parse(body.toString("utf8")); }
    catch { throw new TestReportValidationError("请求体不是有效 JSON"); }
  } };
}

function matchId(prefix: string, pathname: string): Record<string, string> | undefined {
  if (!pathname.startsWith(prefix)) return undefined;
  const id = pathname.slice(prefix.length);
  return /^[A-Za-z0-9_-]{8,128}$/.test(id) ? { id } : undefined;
}

function matchDownload(pathname: string): Record<string, string> | undefined {
  const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/download$/.exec(pathname);
  return match?.[1] ? { id: match[1] } : undefined;
}

function reportTargets(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.some(id => typeof id !== "string" || !id.trim()) || new Set(value).size !== value.length) throw new TestReportValidationError("请选择报告覆盖的平台，平台不能为空或重复");
  return value as string[];
}

function matchSign(pathname: string): Record<string, string> | undefined {
  const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/sign$/.exec(pathname);
  return match?.[1] ? { id: match[1] } : undefined;
}

function bytes(value: Buffer): AsyncIterable<Uint8Array> {
  return (async function* () { yield value; })();
}

const verificationFileParser = { maxBytes: 50 * 1024 * 1024, parse(body: Buffer): Buffer { return body; } };

function errorResponse(error: unknown): ApiResponse {
  if (error instanceof TaskAccessDeniedError) return { status: 403, body: { error: error.message } };
  if (error instanceof TestReportForbiddenError) return { status: 403, body: { error: error.message } };
  if (error instanceof TestReportConflictError) return { status: 409, body: { error: error.message } };
  if (error instanceof TestReportNotFoundError) return { status: 404, body: { error: error.message } };
  if (error instanceof TestReportValidationError || error instanceof ReportContentValidationError) return { status: 400, body: { error: error.message } };
  if (error instanceof TestReportSourceError) return { status: 503, body: { error: error.message } };
  if (error instanceof ReportExportError) return { status: 503, body: { error: error.message } };
  if (error instanceof TestReportSigningError) return { status: 503, body: { error: error.message } };
  return { status: 500, body: { error: "报告操作未完成，请刷新确认后重试" } };
}

export interface TestReportsModuleOptions {
  repository?: TestReportRepository;
  releaseRepository: ReleaseTestingRepository;
  zentao?: TestReportZentaoSource;
  exporter?: TestReportExporter;
  signing?: TestReportSigningConfig;
}

export function createTestReportsModule(options: TestReportsModuleOptions): RelayModule {
  options = { ...options, releaseRepository: observeReleaseRepository(options.releaseRepository) };
  const repository: TestReportRepository = options.repository ?? new InMemoryTestReportRepository();
  const service = new TestReportService(repository, options.releaseRepository, options.zentao, options.signing);
  const exporter = options.exporter ?? createTestReportExporter(options.signing);
  return {
    name: "test-reports",
    async initialize() {
      if (!(await service.listRuleSets()).length) {
        for (const ruleSet of defaultRuleSets()) await repository.saveRuleSet(ruleSet);
      }
    },
    register({ http, capabilities }) {
      const cleanup = [
        capabilities.register({ name: "reports.test.list-rules", description: "List configurable test report rule sets.", access: "read",
          inputSchema: { type: "object", additionalProperties: false }, execute: () => service.listRuleSets() }),
        http.register({ id: "reports.test.rules", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/rules"), handle: async () => ({ status: 200, body: await service.listRuleSets() }) }),
        http.register({ id: "reports.test.inbox", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/inbox"),
          handle: async request => {
            try { return { status: 200, body: await service.getInbox(request.principal!) }; }
            catch { return { status: 500, body: { error: "签发夹暂时无法同步，请重试" } }; }
          } }),
        http.register({ id: "reports.test.list", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/list"),
          handle: async request => {
            try { const params = request.url.searchParams; return { status: 200, body: await service.listReports({ query: params.get("q"), projectId: params.get("project"), approval: params.get("approval"), versions: params.get("versions"), page: params.get("page"), pageSize: params.get("pageSize") }) }; }
            catch (error) { return error instanceof TestReportValidationError ? errorResponse(error) : { status: 500, body: { error: "报告列表暂时无法读取，请重试" } }; }
          } }),
        http.register({ id: "reports.test.latest", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports"),
          handle: async request => { try { return { status: 200, body: await service.getLatestReport(text(request.url.searchParams.get("candidateId"), "candidateId"), request.url.searchParams.get("targetId") || undefined) ?? null }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.workspace-data", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/workspace/data"),
          handle: async request => { try { return { status: 200, body: await service.getWorkspace(text(request.url.searchParams.get("candidateId"), "candidateId"), request.principal!) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.workspace-history", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/workspace/history"),
          handle: async request => { try { return { status: 200, body: await service.getTaskVersions(text(request.url.searchParams.get("candidateId"), "candidateId")) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.workspace", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/test-reports/workspace"),
          handle: async request => {
            try {
              const workspace = await service.getWorkspace(text(request.url.searchParams.get("candidateId"), "candidateId"), request.principal!);
              const selectedId = request.url.searchParams.get("report") || workspace.reports.find(item => !item.deletedAt)?.id;
              if (selectedId && !workspace.reports.some(item => item.id === selectedId && !item.deletedAt)) throw new TestReportNotFoundError(selectedId);
              const report = selectedId ? await service.getReport(selectedId, request.principal!) : undefined;
              const unsaved = request.url.searchParams.get("unsaved") === "1";
              return { status: 200, contentType: "text/html" as const, contentSecurityPolicy: TEST_REPORT_CSP,
                body: report ? renderTestReportPage(report, { workspace, workspaceUnsaved: unsaved, canGenerate: workspace.canGenerate,
                  canSign: hasPermission(request.principal, "report:sign"), signer: request.principal!, projectLogoDataUrl: workspace.projectLogoDataUrl, verificationBaseUrl: options.signing?.verificationBaseUrl })
                  : renderEmptyReportWorkspace(workspace, unsaved) };
            } catch (error) { return errorResponse(error); }
          } }),
        http.register({ id: "reports.test.generate", method: "POST", access: "authenticated", requiredPermissions: ["management:read"], bodyParser: jsonParser(), match: exactPath("/api/v1/test-reports"),
          handle: async request => { try { const value = object(request.body); const report = await service.generate(text(value.candidateId, "candidateId"), typeof value.ruleSetId === "string" ? value.ruleSetId : undefined, value.release !== undefined && value.targetIds === undefined ? undefined : reportTargets(value.targetIds), request.principal!, value.scopes, value.release); return { status: 201, body: report }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.sign", method: "POST", access: "authenticated", requiredPermissions: ["report:sign"], bodyParser: jsonParser(4096), match: matchSign,
          handle: async (request, params) => { try { const value = object(request.body); if (!Number.isSafeInteger(value.expectedReviewRevision)) throw new TestReportValidationError("请提供当前报告内容版本"); return { status: 200, body: await service.sign(params.id!, request.principal!, value.expectedReviewRevision as number) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.edit-content", method: "PATCH", access: "authenticated", requiredPermissions: ["report:read", "management:read"], bodyParser: jsonParser(),
          match: pathname => { const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/content$/.exec(pathname); return match ? { id: match[1]! } : undefined; },
          handle: async (request, params) => { try { return { status: 200, body: await service.updateContent(params.id!, request.body, request.principal!) }; } catch (error) { return errorResponse(error); } } }),
        ...(["submit", "withdraw", "revise"] as const).map(action => http.register({
          id: `reports.test.${action}`, method: "POST", access: "authenticated", requiredPermissions: ["report:read", "management:read"], bodyParser: jsonParser(4096),
          match: pathname => { const match = new RegExp(`^/api/v1/test-reports/([A-Za-z0-9_-]{8,128})/${action}$`).exec(pathname); return match ? { id: match[1]! } : undefined; },
          handle: async (request, params) => {
            try {
              const value = object(request.body);
              if (!Number.isSafeInteger(value.expectedRevision)) throw new TestReportValidationError("请提供当前报告版本");
              const report = action === "revise"
                ? await service.revise(params.id!, value.expectedRevision as number, request.principal!)
                : await service.changeApplication(params.id!, action, value.expectedRevision as number, request.principal!);
              return { status: 200, body: report };
            } catch (error) { return errorResponse(error); }
          }
        })),
        http.register({ id: "reports.test.return", method: "POST", access: "authenticated", requiredPermissions: ["report:sign"], bodyParser: jsonParser(16384),
          match: pathname => { const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/return$/.exec(pathname); return match ? { id: match[1]! } : undefined; },
          handle: async (request, params) => { try { const value = object(request.body); return { status: 200, body: await service.returnForRevision(params.id!, value.reason, value.expectedReviewRevision as number, request.principal!) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.versions", method: "GET", access: "authenticated", requiredPermissions: ["report:read"],
          match: pathname => { const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/versions$/.exec(pathname); return match ? { id: match[1]! } : undefined; },
          handle: async (_request, params) => { try { return { status: 200, body: await service.getVersions(params.id!) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.get", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: (pathname) => matchId("/api/v1/test-reports/", pathname),
          handle: async (request, params) => { try { return { status: 200, body: await service.getReport(params.id!, request.principal!) }; } catch (error) { return errorResponse(error); } } }),
        http.register({ id: "reports.test.delete", method: "DELETE", access: "authenticated", requiredPermissions: ["report:delete"], bodyParser: jsonParser(4096), match: pathname => matchId("/api/v1/test-reports/", pathname),
          handle: async (request, params) => {
            try { await service.deleteReport(params.id!, object(request.body).expectedVersion, request.principal!); return { status: 204, body: null }; }
            catch (error) { return error instanceof TestReportNotFoundError || error instanceof TestReportValidationError || error instanceof TestReportConflictError || error instanceof TestReportForbiddenError ? errorResponse(error) : { status: 500, body: { error: "报告删除失败，请刷新确认后重试" } }; }
          } }),
        http.register({ id: "reports.test.page", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: pathname => { const match = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})\/page$/.exec(pathname); return match?.[1] ? { id: match[1] } : undefined; },
          handle: async (request, params) => {
            try {
              const report = await service.getReport(params.id!, request.principal!);
              const project = (await options.releaseRepository.listProjects()).find(item => item.id === report.projectId);
              return { status: 200, contentType: "text/html" as const, contentSecurityPolicy: TEST_REPORT_CSP, body: renderTestReportPage(report, {
                canSign: hasPermission(request.principal, "report:sign"), canGenerate: await isStoredTaskOwner(options.releaseRepository, report.candidateId, request.principal!),
                ...(project ? { projectLogoDataUrl: project.logoDataUrl } : {}), ...(request.principal ? { signer: request.principal } : {}), verificationBaseUrl: options.signing?.verificationBaseUrl,
              }) };
            } catch (error) { return errorResponse(error); }
          } }),
        http.register({ id: "reports.test.verify.page", method: "GET", match: exactPath("/test-report-verification"),
          handle: request => ({ status: 200, contentType: "text/html" as const, contentSecurityPolicy: REPORT_VERIFICATION_CSP,
            body: renderReportVerificationPage(request.url.searchParams.get("report") || undefined) }) }),
        http.register({ id: "reports.test.verify.file", method: "POST", bodyParser: verificationFileParser, match: exactPath("/api/v1/test-report-verification"),
          handle: async request => {
            const buffer = request.body as Buffer;
            const source = reportIdFromVerificationFile(buffer);
            if (!source) return { status: 200, body: { ok: false, status: "invalid", message: "无法从文件中识别报告编号，请上传系统生成的 DOCX、Markdown 或合规归档包" } };
            if (source.format === "bundle") return { status: 200, body: verifyReportDownloadPackage(buffer, options.signing) };
            try {
              const report = await service.getReport(source.id);
              return { status: 200, body: await verifyReportFile(buffer, report, options.signing) };
            } catch (error) { return { status: 200, body: { ok: false, status: "invalid", message: error instanceof Error ? error.message : "报告记录不存在，无法完成验真" } }; }
          } }),
        http.register({ id: "reports.test.verify.record", method: "GET", match: exactPath("/api/v1/test-report-verification"),
          handle: async request => {
            try {
              const id = text(request.url.searchParams.get("report"), "report");
              const report = await service.getReport(id);
              return { status: 200, body: verifyStoredReport(report, options.signing) };
            } catch (error) { return errorResponse(error); }
          } }),
        http.register({ id: "reports.test.download", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: matchDownload,
          handle: async (request, params) => {
            try {
              const format = reportExportFormat(request.url.searchParams.get("format"));
              if (!format) throw new TestReportValidationError("支持下载 DOCX、Markdown 和合规归档包；Pages 请使用 DOCX");
              const report = await service.getReport(params.id!, request.principal!);
              const result = await exporter.export(report, format, request.signal);
              const types = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", md: "text/markdown; charset=utf-8", bundle: "application/zip" };
              const extension = format === "bundle" ? "zip" : format;
              const filename = `${reportDocumentContent(report).title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 100)}-${report.id.slice(0, 8)}.${extension}`;
              return { status: 200, contentType: "application/octet-stream", headers: {
                "content-type": types[format], "content-disposition": `attachment; filename="test-report-${report.id}.${extension}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
                "content-length": String(result.length), "cache-control": "no-store", "x-content-type-options": "nosniff",
              }, body: bytes(result) };
            } catch (error) { return errorResponse(error); }
          } }),
        http.register({ id: "reports.test.update-rules", method: "PUT", access: "authenticated", requiredPermissions: ["report:rules:write"], bodyParser: jsonParser(), match: pathname => matchId("/api/v1/test-reports/rules/", pathname),
          handle: async request => { try { const value = object(request.body) as unknown as ReportRuleSet; return { status: 200, body: await service.saveRuleSet(value) }; } catch (error) { return errorResponse(error); } } }),
      ];
      return () => { for (const unregister of cleanup) unregister(); };
    },
  };
}

export function createConfiguredTestReportsModule(config: Pick<Config, "qaReport"> & Partial<Pick<Config, "testReportSigning">>, options: Omit<TestReportsModuleOptions, "zentao" | "signing">): RelayModule {
  const connection = config.qaReport;
  return createTestReportsModule({ ...options, signing: config.testReportSigning, ...(connection ? { zentao: {
    baseUrl: connection.baseUrl,
    async bugs(productId) {
      const source = new ZentaoClient(connection);
      await source.authenticate();
      const bugs = await source.bugs(productId);
      await source.resolveOwners(bugs);
      return bugs;
    },
  } } : {}) });
}
