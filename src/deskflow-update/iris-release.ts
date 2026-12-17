import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { valid } from "semver";
import type { IrisReleaseConfig } from "./config.js";
import { DeskflowReleaseUnavailable } from "./gitlab-client.js";
import { InvalidDeskflowManifest, parseDeskflowReleaseMetadata } from "./manifest.js";

type ActiveReleaseConfig = Exclude<IrisReleaseConfig, { mode: "paused" }>;
type IrisPackage = { downloadUrl: string; size: number; sha256: string };
const RELEASE_DOWNLOAD_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_RELEASE_BYTES = 256 * 1024;
const RELEASE_CACHE_MS = 5 * 60_000;
const FAILURE_CACHE_MS = 60_000;

function parseJson(bytes: Buffer): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)); }
  catch { throw new InvalidDeskflowManifest(); }
}

class RangeUnsupported extends Error {}

async function download(url: URL, signal: AbortSignal, request: typeof fetch, range?: string): Promise<Response> {
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (url.protocol !== "https:" || !RELEASE_DOWNLOAD_HOSTS.has(url.host) || url.username || url.password) {
      throw new DeskflowReleaseUnavailable();
    }
    const response = await request(url, {
      signal, redirect: "manual", credentials: "omit",
      headers: range ? { range: "bytes=" + range, "accept-encoding": "identity" } : undefined,
    });
    if ((response.status === 200 || (range && response.status === 206)) && response.body) return response;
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
  private verified: Awaited<ReturnType<IrisGithubReleaseSource["readManifest"]>>;
  private confirmedEmpty = false;
  private expiresAt = 0;
  private verifiedPackage?: IrisPackage;
  private readonly shutdown = new AbortController();

  constructor(private readonly config: ActiveReleaseConfig, private readonly request: typeof fetch = fetch,
    private readonly cacheDirectory?: string) {}

  dispose(): void {
    this.shutdown.abort();
  }

  private deadline(milliseconds: number): AbortSignal {
    return AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(milliseconds)]);
  }

  current() {
    if (!this.shutdown.signal.aborted && (!this.manifest || Date.now() >= this.expiresAt)) {
      this.confirmedEmpty = false;
      void this.latest().catch(error => {
        if (!this.shutdown.signal.aborted) {
          console.warn("Iris background refresh failed", error instanceof InvalidDeskflowManifest
            ? "invalid release" : "source unavailable");
        }
      });
    }
    return { manifest: this.verified, allowLegacy: this.confirmedEmpty };
  }

  latest() {
    if (!this.manifest || Date.now() >= this.expiresAt) {
      // Share the in-flight lookup. A transient failure must not poison the entire refresh window.
      this.expiresAt = Infinity;
      this.manifest = this.loadVerifiedRelease().then(manifest => {
        this.verified = manifest;
        this.confirmedEmpty = !manifest;
        if (this.config.mode === "latest") this.expiresAt = Date.now() + RELEASE_CACHE_MS;
        return manifest;
      }, error => {
        this.expiresAt = Date.now() + FAILURE_CACHE_MS;
        throw error;
      });
    }
    return this.manifest;
  }

  private async github(url: URL, signal: AbortSignal): Promise<unknown> {
    const response = await this.request(url, {
      headers: { accept: "application/vnd.github+json" },
      signal, redirect: "error", credentials: "omit",
    });
    if (response.status === 200 && response.body) return parseJson(await readMetadata(response, MAX_RELEASE_BYTES));
    await response.body?.cancel();
    if (response.status === 404) return undefined;
    throw new DeskflowReleaseUnavailable();
  }

  private async discoverRelease() {
    const repository = new URL(`https://api.github.com/repos/${this.config.repository}`);
    const signal = this.deadline(10_000);
    const pin = this.config.mode === "published" ? this.config : undefined;
    const target = pin ? "tags/" + pin.tag : "latest";
    const release = await this.github(new URL(repository.href + "/releases/" + target), signal);
    if (release === undefined) {
      if (pin) throw new DeskflowReleaseUnavailable();
      // A missing or inaccessible repository also returns 404. Never switch sources on that signal alone.
      const repo = await this.github(repository, signal);
      if (!repo || typeof repo !== "object" || !("full_name" in repo) || typeof repo.full_name !== "string"
        || repo.full_name.toLowerCase() !== this.config.repository.toLowerCase()
        || !("private" in repo) || repo.private !== false) throw new DeskflowReleaseUnavailable();
      return undefined;
    }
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
    const metadataSize = metadata?.size;
    if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(digest)
      || typeof metadataSize !== "number" || !Number.isSafeInteger(metadataSize)
      || metadataSize < 1 || metadataSize > MAX_METADATA_BYTES) throw new InvalidDeskflowManifest();
    const metadataSha256 = digest.slice(7).toLowerCase();
    if (pin && (tag !== pin.tag || metadataSha256 !== pin.metadataSha256)) throw new InvalidDeskflowManifest();
    return { tag, metadataSha256, metadataSize, assets: uploaded };
  }

  private async readManifest() {
    const release = await this.discoverRelease();
    if (!release) return undefined;
    const releaseUrl = new URL(`https://github.com/${this.config.repository}/releases/download/${release.tag}/`);
    const response = await download(new URL("Version.json", releaseUrl), this.deadline(15_000), this.request);
    const bytes = await readMetadata(response);
    if (bytes.length !== release.metadataSize
      || createHash("sha256").update(bytes).digest("hex") !== release.metadataSha256) {
      throw new InvalidDeskflowManifest();
    }
    const value = parseJson(bytes);
    const { assetName, latestVersion, sha256, size, mandatory, releaseNotes } = parseDeskflowReleaseMetadata(value, false);
    if (latestVersion !== release.tag.slice(1) || size === undefined || mandatory === undefined || !releaseNotes?.length
      || (value as { updateAvailable?: unknown }).updateAvailable !== true) {
      throw new InvalidDeskflowManifest();
    }
    const zip = release.assets.find(asset => asset.name === assetName);
    const downloadUrl = new URL(assetName, releaseUrl).href;
    if (!assetName.endsWith(".zip") || zip?.browser_download_url !== downloadUrl || zip.size !== size
      || typeof zip.digest !== "string" || zip.digest.toLowerCase() !== `sha256:${sha256}`) {
      throw new InvalidDeskflowManifest();
    }
    return { latestVersion, downloadUrl, sha256, size, mandatory, releaseNotes };
  }

  private async loadVerifiedRelease() {
    const manifest = await this.readManifest();
    if (!manifest) return undefined;
    // A new GitHub release can become latest without a Horizon deployment.
    const previous = this.verifiedPackage;
    if (previous?.downloadUrl !== manifest.downloadUrl || previous.sha256 !== manifest.sha256 || previous.size !== manifest.size) {
      await this.verifyCachedPackage(manifest);
      this.verifiedPackage = manifest;
    }
    return manifest;
  }

  private async verifyCachedPackage(manifest: IrisPackage): Promise<void> {
    const directory = this.cacheDirectory;
    if (!directory) return this.verifyZip(manifest);
    // Only reuse a verification receipt after checking the live release and metadata.
    const key = createHash("sha256").update(JSON.stringify([
      manifest.downloadUrl, manifest.sha256, manifest.size,
    ])).digest("hex");
    const file = join(directory, "verified.sha256");
    if (await readFile(file, "utf8").catch(() => undefined) === key) return;
    await this.verifyZip(manifest);
    try {
      await mkdir(directory, { recursive: true });
      const temporary = file + "." + process.pid;
      await writeFile(temporary, key, { mode: 0o600 });
      await rename(temporary, file);
    } catch {
      console.warn("Iris verification receipt could not be persisted");
    }
  }

  async verifyRelease(): Promise<string | undefined> {
    const manifest = await this.readManifest();
    if (!manifest) return undefined;
    await this.verifyZip(manifest);
    return manifest.latestVersion;
  }

  private async readPart(manifest: IrisPackage, start: number, end: number, signal: AbortSignal): Promise<Buffer> {
    const range = start + "-" + end;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
        const response = await download(new URL(manifest.downloadUrl), deadline, this.request, range);
        if (response.status === 200) {
          await response.body!.cancel();
          throw new RangeUnsupported();
        }
        if (response.headers.get("content-range") !== "bytes " + range + "/" + manifest.size) {
          await response.body!.cancel();
          throw new InvalidDeskflowManifest();
        }
        const bytes = Buffer.allocUnsafe(end - start + 1);
        let offset = 0;
        for await (const chunk of response.body!) {
          if (offset + chunk.length > bytes.length) throw new InvalidDeskflowManifest();
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        if (offset !== bytes.length) throw new DeskflowReleaseUnavailable();
        return bytes;
      } catch (error) {
        if (attempt >= 2 || error instanceof InvalidDeskflowManifest || error instanceof RangeUnsupported) throw error;
        await delay(500 * 2 ** attempt, undefined, { signal });
      }
    }
  }

  private async verifyZip(manifest: IrisPackage): Promise<void> {
    const signal = this.deadline(10 * 60_000);
    if (manifest.size >= 1024 * 1024) {
      const controller = new AbortController();
      const batchSignal = AbortSignal.any([signal, controller.signal]);
      const hash = createHash("sha256");
      // Bound each batch to 16 MiB and hash in file order, regardless of completion order.
      const partSize = Math.min(4 * 1024 * 1024, Math.ceil(manifest.size / 4));
      try {
        for (let offset = 0; offset < manifest.size; offset += 4 * partSize) {
          const parts: Promise<Buffer>[] = [];
          for (let i = 0; i < 4; i++) {
            const start = offset + i * partSize;
            if (start >= manifest.size) break;
            parts.push(this.readPart(manifest, start, Math.min(start + partSize, manifest.size) - 1, batchSignal));
          }
          for (const bytes of await Promise.all(parts)) hash.update(bytes);
        }
        if (hash.digest("hex") !== manifest.sha256) throw new InvalidDeskflowManifest();
        return;
      } catch (error) {
        controller.abort();
        if (!(error instanceof RangeUnsupported)) throw error;
      }
    }
    const response = await download(new URL(manifest.downloadUrl), signal, this.request);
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
