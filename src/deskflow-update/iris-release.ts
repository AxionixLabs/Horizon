import { createHash } from "node:crypto";
import { valid } from "semver";
import type { IrisReleaseConfig } from "./config.js";
import { DeskflowReleaseUnavailable } from "./gitlab-client.js";
import { InvalidDeskflowManifest, parseDeskflowReleaseMetadata } from "./manifest.js";

type ActiveReleaseConfig = Exclude<IrisReleaseConfig, { mode: "paused" }>;
const RELEASE_DOWNLOAD_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_RELEASE_BYTES = 256 * 1024;
const RELEASE_CACHE_MS = 5 * 60_000;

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

async function readMetadata(response: Response, maxBytes = MAX_METADATA_BYTES): Promise<Buffer> {
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of response.body!) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new InvalidDeskflowManifest();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class IrisGithubReleaseSource {
  private manifest?: ReturnType<IrisGithubReleaseSource["readManifest"]>;
  private expiresAt = 0;

  constructor(private readonly config: ActiveReleaseConfig, private readonly request: typeof fetch = fetch) {}

  latest() {
    const now = Date.now();
    if (!this.manifest || now >= this.expiresAt) {
      this.expiresAt = this.config.mode === "latest" ? now + RELEASE_CACHE_MS : Infinity;
      this.manifest = this.readManifest().catch(error => {
        if (this.config.mode === "published") this.manifest = undefined;
        throw error;
      });
    }
    return this.manifest;
  }

  private async discoverRelease() {
    const url = new URL(`https://api.github.com/repos/${this.config.repository}/releases/latest`);
    const response = await this.request(url, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000), redirect: "error", credentials: "omit",
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new DeskflowReleaseUnavailable();
    }
    const bytes = await readMetadata(response, MAX_RELEASE_BYTES);
    let release: unknown;
    try { release = JSON.parse(bytes.toString("utf8")); }
    catch { throw new InvalidDeskflowManifest(); }
    if (!release || typeof release !== "object") throw new InvalidDeskflowManifest();
    const { tag_name: tag, draft, prerelease, assets } = release as Record<string, unknown>;
    if (draft !== false || prerelease !== false || typeof tag !== "string" || !/^v\d+\.\d+\.\d+$/.test(tag)
      || valid(tag.slice(1)) !== tag.slice(1) || !Array.isArray(assets)) {
      throw new InvalidDeskflowManifest();
    }
    const uploaded = assets.filter((asset: unknown): asset is Record<string, unknown> =>
      !!asset && typeof asset === "object" && (asset as Record<string, unknown>).state === "uploaded");
    const metadata = uploaded.find(asset => asset.name === "Version.json");
    const digest = metadata?.digest;
    if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw new InvalidDeskflowManifest();
    return { tag, metadataSha256: digest.slice(7).toLowerCase(), assets: uploaded };
  }

  private async readManifest() {
    const release = this.config.mode === "published" ? this.config : await this.discoverRelease();
    if (!release) return undefined;
    const releaseUrl = new URL(`https://github.com/${this.config.repository}/releases/download/${release.tag}/`);
    const response = await download(new URL("Version.json", releaseUrl), AbortSignal.timeout(15_000), this.request);
    const bytes = await readMetadata(response);
    if (createHash("sha256").update(bytes).digest("hex") !== release.metadataSha256) {
      throw new InvalidDeskflowManifest();
    }
    let value: unknown;
    try { value = JSON.parse(bytes.toString("utf8")); }
    catch { throw new InvalidDeskflowManifest(); }
    const { assetName, latestVersion, sha256, size, mandatory, releaseNotes } = parseDeskflowReleaseMetadata(value, false);
    if (latestVersion !== release.tag.slice(1) || size === undefined || mandatory === undefined || !releaseNotes?.length
      || (value as { updateAvailable?: unknown }).updateAvailable !== true) {
      throw new InvalidDeskflowManifest();
    }
    if ("assets" in release) {
      const zip = release.assets.find(asset => asset.name === assetName);
      if (zip?.size !== size || zip.digest !== `sha256:${sha256}`) throw new InvalidDeskflowManifest();
    }
    return { latestVersion, downloadUrl: new URL(assetName, releaseUrl).href, sha256, size, mandatory, releaseNotes };
  }

  async verifyRelease(): Promise<void> {
    const manifest = await this.latest();
    if (!manifest) throw new DeskflowReleaseUnavailable();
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
