import type { TestRun, TestRunQuery } from "./types.js";

export interface TestRunRepository {
  save(run: TestRun): Promise<void>;
  findById(id: string): Promise<TestRun | undefined>;
  query(filter: TestRunQuery): Promise<TestRun[]>;
}

export class InMemoryTestRunRepository implements TestRunRepository {
  private readonly runs = new Map<string, TestRun>();
  private readonly idsByExternalKey = new Map<string, string>();

  async save(run: TestRun): Promise<void> {
    const externalKey = `${run.source}\u0000${run.project}\u0000${run.externalId}`;
    const previous = this.runs.get(run.id);
    if (previous) this.idsByExternalKey.delete(`${previous.source}\u0000${previous.project}\u0000${previous.externalId}`);
    const existingId = this.idsByExternalKey.get(externalKey);
    if (existingId && existingId !== run.id) this.runs.delete(existingId);
    this.runs.set(run.id, structuredClone(run));
    this.idsByExternalKey.set(externalKey, run.id);
  }

  async findById(id: string): Promise<TestRun | undefined> {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : undefined;
  }

  async query(filter: TestRunQuery): Promise<TestRun[]> {
    const limit = Math.max(1, Math.min(filter.limit ?? 20, 100));
    return [...this.runs.values()]
      .filter((run) => !filter.project || run.project === filter.project)
      .filter((run) => !filter.repository || run.repository === filter.repository)
      .filter((run) => !filter.branch || run.branch === filter.branch)
      .filter((run) => !filter.status || run.status === filter.status)
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))
      .slice(0, limit)
      .map((run) => structuredClone(run));
  }
}
