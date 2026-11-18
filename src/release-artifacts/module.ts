import type { ApiRequest, ApiResponse } from "../core/http-routes.js";
import { ApiRequestBodyError, exactPath } from "../core/http-routes.js";
import type { Config } from "../config.js";
import type { RelayModule } from "../core/module.js";
import { matchesSecret } from "../security/http.js";
import { parseReleaseUpload, MAX_RELEASE_BODY_BYTES, ReleaseUploadInputError, type ParsedReleaseUpload } from "./http-payload.js";
import { InMemoryReleaseArtifactRepository, PostgresReleaseArtifactRepository } from "./repository.js";
import { ReleaseArtifactNotFoundError, ReleaseArtifactService, ReleaseArtifactValidationError } from "./service.js";
import { ReleaseArtifactStore } from "./store.js";
import type { ReleaseArtifactRepository } from "./types.js";
import type { PostgresDatabase } from "../storage/database.js";

function decodeId(pathname: string, suffix: string): string | undefined {
  const match = new RegExp(`^/api/v1/releases/([^/]+)${suffix}$`).exec(pathname);
  if (!match?.[1]) return undefined;
  try { return decodeURIComponent(match[1]); } catch { return undefined; }
}

function errorResponse(error: unknown): ApiResponse {
  if (error instanceof ReleaseArtifactNotFoundError) return { status: 404, body: { error: error.message } };
  if (error instanceof ReleaseArtifactValidationError) return { status: 400, body: { error: error.message } };
  return { status: 500, body: { error: "release artifact service unavailable" } };
}

function parseLimit(value: string | null): number {
  if (!value) return 150;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 150) : 150;
}

function uploadFields(value: unknown): ParsedReleaseUpload & { fields: Record<string, string> } {
  return value as ParsedReleaseUpload & { fields: Record<string, string> };
}

export function createReleaseArtifactModule(config: Pick<Config, "access">, repository?: ReleaseArtifactRepository,
  directory = process.env.RELEASE_ARTIFACTS_DIR?.trim() || ".artifacts/releases",
  database?: PostgresDatabase): RelayModule {
  const selectedRepository = repository ?? (database ? new PostgresReleaseArtifactRepository(database) : new InMemoryReleaseArtifactRepository());
  const store = new ReleaseArtifactStore(directory);
  const service = new ReleaseArtifactService(selectedRepository, store);
  const token = (kind: "upload" | "read") => kind === "upload"
    ? config.access?.releaseUploadToken ?? config.access?.adminToken
    : config.access?.releaseReadToken ?? config.access?.adminToken;
  const authorize = (kind: "upload" | "read") => (headers: ApiRequest["headers"]): ApiResponse | undefined => {
    const expected = token(kind);
    if (!expected) return { status: 503, body: { error: "release_artifact_api_not_configured" } };
    return matchesSecret(headers.authorization, `Bearer ${expected}`) ? undefined : { status: 401, body: { error: "unauthorized" } };
  };
  const bodyParser = {
    maxBytes: MAX_RELEASE_BODY_BYTES,
    async parse(body: Buffer, headers: ApiRequest["headers"]): Promise<unknown> {
      try { return await parseReleaseUpload((async function* () { yield body; })(), headers, `${directory}/.tmp`); }
      catch (error) { throw bodyError(error); }
    },
    async parseStream(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"]): Promise<unknown> {
      try { return await parseReleaseUpload(body, headers, `${directory}/.tmp`); }
      catch (error) { throw bodyError(error); }
    },
  };
  const safe = async (run: () => Promise<ApiResponse>): Promise<ApiResponse> => {
    try { return await run(); } catch (error) { return errorResponse(error); }
  };
  return {
    name: "release-artifacts",
    async initialize() { await service.initialize(); },
    register({ http, capabilities }) {
      const cleanups: Array<() => void> = [];
      cleanups.push(capabilities.register({
        name: "release-artifacts.list", access: "read", description: "List published APK and IPA versions.",
        inputSchema: { type: "object", properties: { project: { type: "string" }, channel: { type: "string" }, limit: { type: "integer" } }, additionalProperties: false },
        execute: async input => {
          const value = input as Record<string, unknown>;
          const project = typeof value.project === "string" ? value.project : undefined;
          const channel = typeof value.channel === "string" ? value.channel : undefined;
          const limit = typeof value.limit === "number" && Number.isInteger(value.limit) && value.limit > 0
            ? Math.min(value.limit, 150) : 150;
          return (await service.list(project, channel)).slice(0, limit);
        },
      }));
      cleanups.push(http.register({
        id: "release-artifacts.upload", method: "POST", match: exactPath("/api/v1/releases"), authorize: authorize("upload"), bodyParser,
        handle: request => safe(async () => {
          const parsed = uploadFields(request.body);
          const result = await service.publish(parsed, typeof request.headers["x-release-uploader"] === "string" ? request.headers["x-release-uploader"] : "release-api", parsed.fields);
          return { status: result.duplicate ? 200 : 201, body: { duplicate: result.duplicate, release: result.artifact, download_url: `/api/v1/releases/${encodeURIComponent(result.artifact.id)}/download` } };
        }),
      }));
      cleanups.push(http.register({
        id: "release-artifacts.list", method: "GET", match: exactPath("/api/v1/releases"), authorize: authorize("read"),
        handle: request => safe(async () => {
          const values = await service.list(request.url.searchParams.get("project") ?? undefined, request.url.searchParams.get("channel") ?? undefined);
          return { status: 200, body: values.slice(0, parseLimit(request.url.searchParams.get("limit"))) };
        }),
      }));
      cleanups.push(http.register({
        id: "release-artifacts.latest", method: "GET", match: exactPath("/api/v1/releases/latest"), authorize: authorize("read"),
        handle: request => safe(async () => {
          const artifact = await service.latest(request.url.searchParams.get("project") ?? undefined, request.url.searchParams.get("channel") ?? undefined);
          return { status: 200, body: artifact };
        }),
      }));
      cleanups.push(http.register({
        id: "release-artifacts.get", method: "GET", match: pathname => { const id = decodeId(pathname, ""); return id ? { id } : undefined; }, authorize: authorize("read"),
        handle: (_request, params) => safe(async () => ({ status: 200, body: await service.get(params.id!) })),
      }));
      cleanups.push(http.register({
        id: "release-artifacts.download", method: "GET", match: pathname => { const id = decodeId(pathname, "/download"); return id ? { id } : undefined; }, authorize: authorize("read"),
        handle: (_request, params) => safe(async () => {
          const result = await service.open(params.id!);
          return { status: 200, contentType: "application/octet-stream" as const, body: result.stream as AsyncIterable<Uint8Array>, headers: {
            "content-length": String(result.size), "content-disposition": `attachment; filename="${result.artifact.fileName.replaceAll('"', "")}"`,
            "x-release-id": result.artifact.id, "x-release-sha256": result.artifact.sha256,
          } };
        }),
      }));
      return () => cleanups.reverse().forEach(cleanup => cleanup());
    },
  };
}

function bodyError(error: unknown): ApiRequestBodyError {
  if (error instanceof ApiRequestBodyError) return error;
  if (error instanceof ReleaseUploadInputError) {
    return new ApiRequestBodyError(error.message.includes("exceeds 200 MB") ? 413 : 400, error.message);
  }
  return new ApiRequestBodyError(400, "invalid release upload body");
}
