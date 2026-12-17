import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { valid } from "semver";
import type { DeskflowUpdateConfig } from "./config.js";
import { InvalidDeskflowManifest, parseDeskflowReleaseMetadata } from "./manifest.js";

class DeskflowReleaseUnavailable extends Error {}
type IrisPackage = { downloadUrl: string; size: number; sha256: string };
const MAX_METADATA_BYTES = 64 * 1024;
const RELEASE_CACHE_MS = 60_000;

function parseJson(bytes: Buffer): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)); }
  catch { throw new InvalidDeskflowManifest(); }
}

class RangeUnsupported extends Error {}

async function download(url: URL, signal: AbortSignal, request: typeof fetch, range?: string): Promise<Response> {
  const response = await request(url, {
    signal, redirect: "error", credentials: "omit",
    headers: range ? { range: "bytes=" + range, "accept-encoding": "identity" } : undefined,
  });
  if ((response.status === 200 || (range && response.status === 206)) && response.body) return response;
  await response.body?.cancel();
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

export class IrisReleaseSource {
  private manifest?: ReturnType<IrisReleaseSource["readManifest"]>;
  private verified: Awaited<ReturnType<IrisReleaseSource["readManifest"]>>;
  private expiresAt = 0;
  private verifiedPackage?: IrisPackage;
  private readonly shutdown = new AbortController();

  constructor(private readonly config: DeskflowUpdateConfig, private readonly request: typeof fetch = fetch,
    private readonly cacheDirectory?: string) {}

  dispose(): void {
    this.shutdown.abort();
  }

  private deadline(milliseconds: number): AbortSignal {
    return AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(milliseconds)]);
  }

  current() {
    if (!this.shutdown.signal.aborted && (!this.manifest || Date.now() >= this.expiresAt)) {
      void this.latest().catch(error => {
        if (!this.shutdown.signal.aborted) {
          console.warn("Iris background refresh failed", error instanceof InvalidDeskflowManifest
            ? "invalid release" : "source unavailable");
        }
      });
    }
    return this.verified;
  }

  latest() {
    if (!this.manifest || Date.now() >= this.expiresAt) {
      // Share the in-flight lookup. A transient failure must not poison the entire refresh window.
      this.expiresAt = Infinity;
      this.manifest = this.loadVerifiedRelease().then(manifest => {
        this.verified = manifest;
        this.expiresAt = Date.now() + RELEASE_CACHE_MS;
        return manifest;
      }, error => {
        this.expiresAt = Date.now() + RELEASE_CACHE_MS;
        throw error;
      });
    }
    return this.manifest;
  }

  private async discoverRelease() {
    const { baseUrl, target } = this.config;
    if (target === "paused") return undefined;
    if (target !== "latest") return target;
    const response = await download(new URL("latest.json", baseUrl), this.deadline(10_000), this.request);
    const pointer = parseJson(await readMetadata(response));
    if (!pointer || typeof pointer !== "object" || Array.isArray(pointer)) throw new InvalidDeskflowManifest();
    const { enabled, version, manifest, metadataSha256 } = pointer as Record<string, unknown>;
    if (enabled === false) return undefined;
    if (enabled !== true || typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)
      || valid(version) !== version || manifest !== version + "/Version.json"
      || typeof metadataSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(metadataSha256)) {
      throw new InvalidDeskflowManifest();
    }
    return { version, metadataSha256: metadataSha256.toLowerCase() };
  }

  private async readManifest() {
    const release = await this.discoverRelease();
    if (!release) return undefined;
    const releaseUrl = new URL(release.version + "/", this.config.baseUrl);
    const response = await download(new URL("Version.json", releaseUrl), this.deadline(15_000), this.request);
    const bytes = await readMetadata(response);
    if (createHash("sha256").update(bytes).digest("hex") !== release.metadataSha256) {
      throw new InvalidDeskflowManifest();
    }
    const value = parseJson(bytes);
    const { assetName, latestVersion, sha256, size, mandatory, releaseNotes } = parseDeskflowReleaseMetadata(value, false);
    if (latestVersion !== release.version || size === undefined || mandatory === undefined || !releaseNotes?.length
      || (value as { updateAvailable?: unknown }).updateAvailable !== true) {
      throw new InvalidDeskflowManifest();
    }
    const downloadUrl = new URL(assetName, releaseUrl).href;
    return { latestVersion, downloadUrl, sha256, size, mandatory, releaseNotes };
  }

  private async loadVerifiedRelease() {
    const manifest = await this.readManifest();
    if (!manifest) return undefined;
    const previous = this.verifiedPackage;
    if (previous?.downloadUrl !== manifest.downloadUrl || previous.sha256 !== manifest.sha256 || previous.size !== manifest.size) {
      await this.verifyCachedPackage(manifest);
      this.verifiedPackage = manifest;
    }
    // Keep verification and receipts bound to the origin. Only expose the gateway to clients.
    const path = manifest.downloadUrl.slice(this.config.baseUrl.length);
    const downloadUrl = new URL(path, this.config.publicBaseUrl).href;
    return { ...manifest, downloadUrl };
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
