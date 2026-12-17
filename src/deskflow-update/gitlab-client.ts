import { rcompare, valid } from "semver";
import type { GitlabDeskflowUpdateConfig } from "./config.js";
import { InvalidDeskflowManifest, parseDeskflowReleaseMetadata,
  type DeskflowReleaseMetadata, type DeskflowUpdateManifest } from "./manifest.js";

const MAX_RELEASE_RESPONSE_BYTES = 512 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;

interface GitlabReleaseLink {
  name: string;
  url: string;
}

interface GitlabRelease {
  tag: string;
  version: string;
  upcoming: boolean;
  links: GitlabReleaseLink[];
}

export interface DeskflowDownload {
  stream: AsyncIterable<Uint8Array>;
  size?: number;
  fileName: string;
}

export interface DeskflowReleaseSource {
  latest(signal?: AbortSignal): Promise<DeskflowUpdateManifest>;
  download(tag: string, fileName: string, signal?: AbortSignal): Promise<DeskflowDownload>;
}

export class DeskflowReleaseUnavailable extends Error {
  constructor() { super("DeskFlow release source is unavailable"); }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidDeskflowManifest();
  return value as Record<string, unknown>;
}

function versionFromTag(tag: string): string | undefined {
  const candidate = tag.startsWith("v") ? tag.slice(1) : tag;
  return valid(candidate) === candidate ? candidate : undefined;
}

function parseRelease(value: unknown): GitlabRelease {
  const input = object(value);
  if (typeof input.tag_name !== "string") throw new InvalidDeskflowManifest();
  const version = versionFromTag(input.tag_name);
  if (!version) throw new InvalidDeskflowManifest();
  const assets = object(input.assets);
  if (!Array.isArray(assets.links)) throw new InvalidDeskflowManifest();
  const links = assets.links.map(item => {
    const link = object(item);
    if (typeof link.name !== "string" || typeof link.url !== "string") throw new InvalidDeskflowManifest();
    return { name: link.name, url: link.url };
  });
  return { tag: input.tag_name, version, upcoming: input.upcoming_release === true, links };
}

async function boundedJson(response: Response, maximum: number): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximum) throw new InvalidDeskflowManifest();
  if (!response.body) throw new DeskflowReleaseUnavailable();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maximum) {
      await response.body.cancel().catch(() => {});
      throw new InvalidDeskflowManifest();
    }
    chunks.push(chunk);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new InvalidDeskflowManifest(); }
  return parsed;
}

export class GitlabDeskflowReleaseSource implements DeskflowReleaseSource {
  private readonly projectApi: string;

  constructor(private readonly config: GitlabDeskflowUpdateConfig, private readonly request: typeof fetch = fetch) {
    this.projectApi = `${config.gitlabBaseUrl}/api/v4/projects/${encodeURIComponent(config.projectPath)}`;
  }

  private signal(caller?: AbortSignal): AbortSignal {
    const deadline = AbortSignal.timeout(this.config.timeoutMs);
    return caller ? AbortSignal.any([caller, deadline]) : deadline;
  }

  private async get(url: string, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await this.request(url, { headers: { "PRIVATE-TOKEN": this.config.token, Accept: "application/json" },
        redirect: "error", credentials: "omit", signal });
    } catch { throw new DeskflowReleaseUnavailable(); }
    if (!response.ok) throw new DeskflowReleaseUnavailable();
    return response;
  }

  private assetUrl(value: string): string {
    let url: URL;
    try { url = new URL(value); }
    catch { throw new InvalidDeskflowManifest(); }
    const expectedPrefix = `/api/v4/projects/${this.config.projectPath}/packages/generic/`;
    let decodedPath: string;
    try { decodedPath = decodeURIComponent(url.pathname); }
    catch { throw new InvalidDeskflowManifest(); }
    if (url.origin !== this.config.gitlabBaseUrl || url.username || url.password || url.search || url.hash
      || !decodedPath.startsWith(expectedPrefix)) throw new InvalidDeskflowManifest();
    return url.href;
  }

  private async metadata(release: GitlabRelease, signal: AbortSignal): Promise<{ metadata: DeskflowReleaseMetadata; assetUrl: string }> {
    const manifestLink = release.links.find(link => link.name === "Version.json");
    if (!manifestLink) throw new InvalidDeskflowManifest();
    const response = await this.get(this.assetUrl(manifestLink.url), signal);
    const metadata = parseDeskflowReleaseMetadata(await boundedJson(response, MAX_MANIFEST_BYTES));
    if (metadata.latestVersion !== release.version) throw new InvalidDeskflowManifest();
    const asset = release.links.find(link => link.name === metadata.assetName);
    if (!asset) throw new InvalidDeskflowManifest();
    return { metadata, assetUrl: this.assetUrl(asset.url) };
  }

  private async release(tag: string, signal: AbortSignal): Promise<GitlabRelease> {
    const response = await this.get(`${this.projectApi}/releases/${encodeURIComponent(tag)}`, signal);
    const release = parseRelease(await boundedJson(response, MAX_RELEASE_RESPONSE_BYTES));
    if (release.tag !== tag || release.upcoming) throw new InvalidDeskflowManifest();
    return release;
  }

  async latest(caller?: AbortSignal): Promise<DeskflowUpdateManifest> {
    const signal = this.signal(caller);
    const response = await this.get(`${this.projectApi}/releases?per_page=20`, signal);
    const value = await boundedJson(response, MAX_RELEASE_RESPONSE_BYTES);
    if (!Array.isArray(value)) throw new InvalidDeskflowManifest();
    const releases = value.map(parseRelease).filter(release => !release.upcoming)
      .sort((left, right) => rcompare(left.version, right.version));
    const release = releases[0];
    if (!release) throw new DeskflowReleaseUnavailable();
    const { metadata } = await this.metadata(release, signal);
    const path = `/deskflow/downloads/${encodeURIComponent(release.tag)}/${encodeURIComponent(metadata.assetName)}`;
    return { latestVersion: metadata.latestVersion, downloadUrl: new URL(path, this.config.publicBaseUrl).href,
      sha256: metadata.sha256, ...(metadata.size === undefined ? {} : { size: metadata.size }),
      ...(metadata.mandatory === undefined ? {} : { mandatory: metadata.mandatory }),
      ...(metadata.releaseNotes === undefined ? {} : { releaseNotes: metadata.releaseNotes }) };
  }

  async download(tag: string, fileName: string, caller?: AbortSignal): Promise<DeskflowDownload> {
    if (!versionFromTag(tag) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.zip$/i.test(fileName)) {
      throw new InvalidDeskflowManifest();
    }
    const signal = this.signal(caller);
    const release = await this.release(tag, signal);
    const { metadata, assetUrl } = await this.metadata(release, signal);
    if (metadata.assetName !== fileName) throw new InvalidDeskflowManifest();
    const response = await this.get(assetUrl, signal);
    if (!response.body) throw new DeskflowReleaseUnavailable();
    const declared = response.headers.get("content-length");
    if (metadata.size !== undefined && declared !== null && Number(declared) !== metadata.size) {
      await response.body.cancel().catch(() => {});
      throw new InvalidDeskflowManifest();
    }
    return { stream: response.body, fileName, ...(metadata.size === undefined ? {} : { size: metadata.size }) };
  }
}
