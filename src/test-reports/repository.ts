import type { SqlExecutor } from "../storage/database.js";
import { defaultRuleSets } from "./rules.js";
import type { ReportRuleSet, TestReport, TestReportRepository } from "./types.js";
import type { ReleaseTestingRepository } from "../release-testing/types.js";
import { PostgresReleaseTestingRepository } from "../release-testing/repository.js";

interface JsonRow<T> { data: T }

export class InMemoryTestReportRepository implements TestReportRepository {
  withTaskLock<T>(candidateId: string, tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    return tasks.withCandidateLock(candidateId, async scopedTasks => {
      const before = structuredClone([...this.reports.values()].filter(report => report.candidateId === candidateId));
      try { return await run(this, scopedTasks); }
      catch (error) {
        for (const [id, report] of this.reports) if (report.candidateId === candidateId) this.reports.delete(id);
        for (const report of before) this.reports.set(report.id, report);
        throw error;
      }
    });
  }
  private readonly ruleSets = new Map<string, ReportRuleSet>();
  private readonly reports = new Map<string, TestReport>();

  constructor(ruleSets: ReportRuleSet[] = defaultRuleSets()) {
    for (const ruleSet of ruleSets) this.ruleSets.set(ruleSet.id, structuredClone(ruleSet));
  }

  async listRuleSets(): Promise<ReportRuleSet[]> {
    return [...this.ruleSets.values()].sort((left, right) => left.projectName.localeCompare(right.projectName) || left.version - right.version)
      .map(value => structuredClone(value));
  }

  async findRuleSet(id: string): Promise<ReportRuleSet | undefined> {
    const value = this.ruleSets.get(id);
    return value ? structuredClone(value) : undefined;
  }

  async saveRuleSet(ruleSet: ReportRuleSet): Promise<void> {
    this.ruleSets.set(ruleSet.id, structuredClone(ruleSet));
  }

  async findReport(id: string): Promise<TestReport | undefined> {
    const value = this.reports.get(id);
    return value ? structuredClone(value) : undefined;
  }

  async findReportBySource(candidateId: string, ruleSetId: string, sourceFingerprint: string): Promise<TestReport | undefined> {
    const value = [...this.reports.values()].find(report => report.candidateId === candidateId
      && report.ruleSetId === ruleSetId && report.sourceFingerprint === sourceFingerprint);
    return value ? structuredClone(value) : undefined;
  }

  async findLatestReport(candidateId: string): Promise<TestReport | undefined> {
    const value = [...this.reports.values()].filter(report => report.candidateId === candidateId)
      .sort((left, right) => right.generatedAt.localeCompare(left.generatedAt) || right.id.localeCompare(left.id))[0];
    return value ? structuredClone(value) : undefined;
  }

  async saveReport(report: TestReport): Promise<void> {
    this.reports.set(report.id, structuredClone(report));
  }
}

export class PostgresTestReportRepository implements TestReportRepository {
  constructor(private readonly database: SqlExecutor & { withConnection?<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }) {}

  async withTaskLock<T>(candidateId: string, _tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Report changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT id FROM release_testing_candidates WHERE id = $1 FOR UPDATE", [candidateId]);
        const result = await run(new PostgresTestReportRepository(client), new PostgresReleaseTestingRepository(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }

  async listRuleSets(): Promise<ReportRuleSet[]> {
    const result = await this.database.query<JsonRow<ReportRuleSet>>("SELECT data FROM test_report_rule_sets ORDER BY project_name, version");
    return result.rows.map(row => row.data);
  }

  async findRuleSet(id: string): Promise<ReportRuleSet | undefined> {
    const result = await this.database.query<JsonRow<ReportRuleSet>>("SELECT data FROM test_report_rule_sets WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }

  async saveRuleSet(ruleSet: ReportRuleSet): Promise<void> {
    await this.database.query(`INSERT INTO test_report_rule_sets (id, project_name, version, data, updated_at)
      VALUES ($1, $2, $3, $4::jsonb, $5)
      ON CONFLICT (id) DO UPDATE SET project_name = EXCLUDED.project_name, version = EXCLUDED.version,
      data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [ruleSet.id, ruleSet.projectName, ruleSet.version, JSON.stringify(ruleSet), ruleSet.updatedAt]);
  }

  async findReport(id: string): Promise<TestReport | undefined> {
    const result = await this.database.query<JsonRow<TestReport>>("SELECT data FROM test_report_runs WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }

  async findReportBySource(candidateId: string, ruleSetId: string, sourceFingerprint: string): Promise<TestReport | undefined> {
    const result = await this.database.query<JsonRow<TestReport>>(`SELECT data FROM test_report_runs
      WHERE candidate_id = $1 AND data->>'ruleSetId' = $2 AND data->>'sourceFingerprint' = $3
      ORDER BY generated_at DESC LIMIT 1`, [candidateId, ruleSetId, sourceFingerprint]);
    return result.rows[0]?.data;
  }

  async saveReport(report: TestReport): Promise<void> {
    await this.database.query(`INSERT INTO test_report_runs (id, candidate_id, project_id, status, data, generated_at)
      VALUES ($1, $2, $3, $4, $5::jsonb, $6)
      ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, data = EXCLUDED.data,
      generated_at = EXCLUDED.generated_at`,
    [report.id, report.candidateId, report.projectId, report.status, JSON.stringify(report), report.generatedAt]);
  }

  async findLatestReport(candidateId: string): Promise<TestReport | undefined> {
    const result = await this.database.query<JsonRow<TestReport>>(`SELECT data FROM test_report_runs
      WHERE candidate_id = $1 ORDER BY generated_at DESC, id DESC LIMIT 1`, [candidateId]);
    return result.rows[0]?.data;
  }
}
