import { createHash } from "node:crypto";
import type { IrisReleaseConfig } from "./config.js";
import { DeskflowReleaseUnavailable } from "./gitlab-client.js";
import { InvalidDeskflowManifest, parseDeskflowReleaseMetadata } from "./manifest.js";

type PublishedRelease = Extract<IrisReleaseConfig, { mode: "published" }>;
const RELEASE_DOWNLOAD_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const MAX_METADATA_BYTES = 64 * 1024;

async function download(url: URL, signal: AbortSignal, request: typeof fetch): Promise<Response> {
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (url.protocol !== "https:" || !RELEASE_DOWNLOAD_HOSTS.has(url.host) || url.username || url.password) {
      throw new DeskflowReleaseUnavailable();
    }
    const response = await request(url, { signal, redirect: "manual", credentials: "omit" });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) break;
    url = new URL(location, url);
  }
  throw new DeskflowReleaseUnavailable();
}

async function readMetadata(response: Response): Promise<Buffer> {
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of response.body!) {
    size += chunk.byteLength;
    if (size > MAX_METADATA_BYTES) throw new InvalidDeskflowManifest();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class IrisGithubReleaseSource {
  private readonly releaseUrl: URL;
  private manifest?: ReturnType<IrisGithubReleaseSource["readManifest"]>;

  constructor(private readonly config: PublishedRelease, private readonly request: typeof fetch = fetch) {
    this.releaseUrl = new URL(`https://github.com/${config.repository}/releases/download/${config.tag}/`);
  }

  // Successful metadata is pinned by digest. Failed reads can be retried by the next check.
  latest() {
    this.manifest ??= this.readManifest().catch(error => {
      this.manifest = undefined;
      throw error;
    });
    return this.manifest;
  }

  private async readManifest() {
    const response = await download(new URL("Version.json", this.releaseUrl), AbortSignal.timeout(15_000), this.request);
    const bytes = await readMetadata(response);
    if (createHash("sha256").update(bytes).digest("hex") !== this.config.metadataSha256) {
      throw new InvalidDeskflowManifest();
    }
    let value: unknown;
    try { value = JSON.parse(bytes.toString("utf8")); }
    catch { throw new InvalidDeskflowManifest(); }
    const { assetName, latestVersion, sha256, size, mandatory, releaseNotes } = parseDeskflowReleaseMetadata(value, false);
    if (latestVersion !== this.config.tag.slice(1) || size === undefined || mandatory === undefined || !releaseNotes?.length
      || (value as { updateAvailable?: unknown }).updateAvailable !== true) {
      throw new InvalidDeskflowManifest();
    }
    return { latestVersion, downloadUrl: new URL(assetName, this.releaseUrl).href, sha256, size, mandatory, releaseNotes };
  }

  async verifyRelease(): Promise<void> {
    const manifest = await this.latest();
    const response = await download(new URL(manifest.downloadUrl), AbortSignal.timeout(120_000), this.request);
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of response.body!) {
      size += chunk.byteLength;
      if (size > manifest.size) throw new InvalidDeskflowManifest();
      hash.update(chunk);
    }
    if (size !== manifest.size || hash.digest("hex") !== manifest.sha256) throw new InvalidDeskflowManifest();
  }
}
