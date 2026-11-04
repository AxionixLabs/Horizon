import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LogSubmissionRecord } from "./types.js";

export class InvalidLogSubmissionRecord extends Error {
  constructor() { super("Stored log submission is invalid"); }
}

export interface LogSubmissionRepository {
  save(record: LogSubmissionRecord): Promise<boolean>;
  replace(record: LogSubmissionRecord): Promise<void>;
  read(submissionId: string): Promise<LogSubmissionRecord | undefined>;
  count(): Promise<number>;
}

export class InMemoryLogSubmissionRepository implements LogSubmissionRepository {
  private readonly records = new Map<string, LogSubmissionRecord>();

  async save(record: LogSubmissionRecord): Promise<boolean> {
    if (this.records.has(record.submissionId)) return false;
    this.records.set(record.submissionId, structuredClone(record));
    return true;
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    this.records.set(record.submissionId, structuredClone(record));
  }

  async read(submissionId: string) {
    const record = this.records.get(submissionId);
    return record ? structuredClone(record) : undefined;
  }

  async count() { return this.records.size; }
}

export class FileLogSubmissionRepository implements LogSubmissionRepository {
  constructor(private readonly directory: string) {}

  private fileName(submissionId: string): string {
    return createHash("sha256").update(submissionId, "utf8").digest("hex");
  }

  private filePath(submissionId: string): string {
    return join(this.directory, `${this.fileName(submissionId)}.json`);
  }

  private backupPath(submissionId: string): string {
    return join(this.directory, `.${this.fileName(submissionId)}.previous`);
  }

  private async writeTemporary(record: LogSubmissionRecord): Promise<string> {
    const temporary = join(this.directory, `.${this.fileName(record.submissionId)}.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(record),
      { encoding: "utf8", flag: "wx", mode: 0o600, flush: true });
    return temporary;
  }

  private async replacePublished(temporary: string, submissionId: string): Promise<void> {
    const published = this.filePath(submissionId);
    try {
      await rename(temporary, published);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || (code !== "EEXIST" && code !== "EPERM")) throw error;
    }
    const backup = this.backupPath(submissionId);
    await rm(backup, { force: true });
    let backedUp = false;
    try {
      await link(published, backup);
      backedUp = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await rm(published, { force: true });
    try {
      await link(temporary, published);
    } catch (error) {
      if (backedUp) await link(backup, published).catch(() => undefined);
      throw error;
    } finally {
      await rm(backup, { force: true }).catch(() => undefined);
    }
  }

  private async readPublished(submissionId: string): Promise<string | undefined> {
    const paths = [this.filePath(submissionId), this.backupPath(submissionId)];
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const path of paths) {
        try { return await readFile(path, "utf8"); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return undefined;
  }

  async save(record: LogSubmissionRecord): Promise<boolean> {
    await mkdir(this.directory, { recursive: true });
    const temporary = await this.writeTemporary(record);
    try {
      await link(temporary, this.filePath(record.submissionId));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporary = await this.writeTemporary(record);
    try {
      await this.replacePublished(temporary, record.submissionId);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async read(submissionId: string): Promise<LogSubmissionRecord | undefined> {
    const content = await this.readPublished(submissionId);
    if (content === undefined) return undefined;
    let parsed: unknown;
    try { parsed = JSON.parse(content); }
    catch { throw new InvalidLogSubmissionRecord(); }
    if (!parsed || typeof parsed !== "object" || (parsed as { submissionId?: unknown }).submissionId !== submissionId) {
      throw new InvalidLogSubmissionRecord();
    }
    return parsed as LogSubmissionRecord;
  }

  async count(): Promise<number> {
    try {
      return (await readdir(this.directory, { withFileTypes: true }))
        .filter(entry => entry.isFile() && entry.name.endsWith(".json")).length;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
  }
}
