import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ParsedReleaseUpload } from "./http-payload.js";

export class ReleaseArtifactStore {
  constructor(readonly root: string) {}

  async initialize(): Promise<void> { await mkdir(this.root, { recursive: true }); }

  async publish(upload: ParsedReleaseUpload, id = `rel_${randomUUID().replaceAll("-", "")}`): Promise<string> {
    const target = this.pathFor(id);
    await mkdir(dirname(target), { recursive: true });
    await rename(upload.filePath, target);
    return target;
  }

  pathFor(id: string): string { return join(this.root, `${id}.bin`); }
  open(id: string): NodeJS.ReadableStream { return createReadStream(this.pathFor(id)); }
  async remove(id: string): Promise<void> { await rm(this.pathFor(id), { force: true }); }
  async removeTemp(path: string): Promise<void> { await rm(path, { force: true }); }
}
