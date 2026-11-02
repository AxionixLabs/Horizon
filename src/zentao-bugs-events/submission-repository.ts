import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LogSubmissionRecord } from "./types.js";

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

  private filePath(submissionId: string): string {
    const name = createHash("sha256").update(submissionId, "utf8").digest("hex");
    return join(this.directory, `${name}.json`);
  }

  async save(record: LogSubmissionRecord): Promise<boolean> {
    await mkdir(this.directory, { recursive: true });
    try {
      await writeFile(this.filePath(record.submissionId), JSON.stringify(record), { encoding: "utf8", flag: "wx", mode: 0o600 });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.filePath(record.submissionId), JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
  }

  async read(submissionId: string): Promise<LogSubmissionRecord | undefined> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.filePath(submissionId), "utf8"));
      if (!parsed || typeof parsed !== "object" || (parsed as { submissionId?: unknown }).submissionId !== submissionId) {
        throw new Error("Stored log submission is invalid");
      }
      return parsed as LogSubmissionRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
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
