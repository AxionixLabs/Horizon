import type { SqlExecutor } from "../storage/database.js";
import { defaultRuleSets } from "./rules.js";
import type { DeletedTestReport, ReportRuleSet, TestReport, TestReportList, TestReportListQuery, TestReportRepository } from "./types.js";
import { reportContains, reportScopes } from "./scopes.js";
import { summarizeReport } from "./report-list.js";
import type { ReleaseTestingRepository } from "../release-testing/types.js";
import { PostgresReleaseTestingRepository } from "../release-testing/repository.js";

interface JsonRow<T> { data: T }
type ReportRecord = TestReport | DeletedTestReport;
function scopesSql(alias = "test_report_runs"): string {
  return `coalesce(${alias}.data->'scopes', jsonb_build_array(jsonb_build_object('candidateId', ${alias}.candidate_id, 'targetIds', ${alias}.data->'targetIds')))`;
}
function taskSql(parameter = "$1", alias = "test_report_runs"): string {
  return `EXISTS (SELECT 1 FROM jsonb_array_elements(${scopesSql(alias)}) member WHERE member->>'candidateId' = ${parameter})`;
}
function snapshot(record: ReportRecord | undefined): TestReport | undefined {
  return record && !("deletedAt" in record) ? record : undefined;
}

export class InMemoryTestReportRepository implements TestReportRepository {
  withTaskLock<T>(candidateId: string, tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    return this.withTaskLocks([candidateId], tasks, run);
  }
  withTaskLocks<T>(candidateIds: string[], tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    const ids = [...new Set(candidateIds)].sort();
    const affected = (report: ReportRecord) => reportScopes(report).some(scope => ids.includes(scope.candidateId));
    const lock = (index: number, repository: ReleaseTestingRepository): Promise<T> => index < ids.length
      ? repository.withCandidateLock(ids[index]!, scoped => lock(index + 1, scoped))
      : (async () => {
        const before = structuredClone([...this.reports.values()].filter(affected));
        try { return await run(this, repository); }
        catch (error) {
          for (const [id, report] of this.reports) if (affected(report)) this.reports.delete(id);
          for (const report of before) this.reports.set(report.id, report);
          throw error;
        }
      })();
    return lock(0, tasks);
  }
  private readonly ruleSets = new Map<string, ReportRuleSet>();
  private readonly reports = new Map<string, ReportRecord>();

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
    const value = snapshot(this.reports.get(id));
    return value ? structuredClone(value) : undefined;
  }

  async findReportBySource(candidateId: string, ruleSetId: string, sourceFingerprint: string): Promise<TestReport | undefined> {
    const value = [...this.reports.values()].map(snapshot).find(report => report && reportContains(report, candidateId)
      && report.ruleSetId === ruleSetId && report.sourceFingerprint === sourceFingerprint);
    return value ? structuredClone(value) : undefined;
  }

  async listReports(query: TestReportListQuery): Promise<TestReportList> {
    const sorted = [...this.reports.values()].sort((left, right) => right.generatedAt.localeCompare(left.generatedAt) || right.id.localeCompare(left.id));
    const projects = new Map<string, string>();
    const entries = sorted.flatMap(report => {
      if ("deletedAt" in report) return [];
      if (!projects.has(report.projectId)) projects.set(report.projectId, report.projectName);
      const isLatest = reportScopes(report).some(scope => scope.targetIds.some(targetId => this.latestRecord(scope.candidateId, targetId,
        query.approval === "signed" ? record => "deletedAt" in record ? false : record.approvalState === "signed" : undefined)?.id === report.id));
      return [summarizeReport(report, isLatest)];
    });
    const needle = query.query.toLowerCase();
    const filtered = entries.filter(item => (query.versions === "all" || item.isLatest)
      && (!query.projectId || item.projectId === query.projectId)
      && (query.approval === "all" || item.approvalState === query.approval || (query.approval === "draft" && item.approvalState === "returned"))
      && [item.id, item.projectName, item.reportTitle, item.taskTitle, item.owner].join(" ").toLowerCase().includes(needle));
    const page = Math.min(query.page, Math.max(1, Math.ceil(filtered.length / query.pageSize)));
    return { items: filtered.slice((page - 1) * query.pageSize, page * query.pageSize), total: filtered.length, page, pageSize: query.pageSize,
      projects: [...projects].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async findLatestReport(candidateId: string, targetId?: string): Promise<TestReport | undefined> {
    const value = snapshot(this.latestRecord(candidateId, targetId));
    return value ? structuredClone(value) : undefined;
  }

  private latestRecord(candidateId: string, targetId?: string, predicate?: (record: ReportRecord) => boolean): ReportRecord | undefined {
    return [...this.reports.values()].filter(report => reportContains(report, candidateId, targetId))
      .filter(report => !predicate || predicate(report))
      .sort((left, right) => right.generatedAt.localeCompare(left.generatedAt) || right.id.localeCompare(left.id))[0];
  }

  async latestReportTime(candidateId: string): Promise<string | undefined> { return this.latestRecord(candidateId)?.generatedAt; }

  async listTaskReportRecords(candidateId: string): Promise<ReportRecord[]> {
    return structuredClone([...this.reports.values()].filter(report => reportContains(report, candidateId))
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || b.id.localeCompare(a.id)));
  }

  async deleteReport(record: DeletedTestReport): Promise<void> {
    this.reports.set(record.id, structuredClone(record));
  }

  async saveReport(report: TestReport): Promise<void> {
    this.reports.set(report.id, structuredClone(report));
  }
}

export class PostgresTestReportRepository implements TestReportRepository {
  constructor(private readonly database: SqlExecutor & { withConnection?<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }) {}

  withTaskLock<T>(candidateId: string, tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    return this.withTaskLocks([candidateId], tasks, run);
  }

  async withTaskLocks<T>(candidateIds: string[], _tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Report changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT id FROM release_testing_candidates WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE", [[...new Set(candidateIds)].sort()]);
        // Also serialize changes to reports whose original task has been removed.
        await client.query(`SELECT id FROM test_report_runs WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements(${scopesSql()}) member WHERE member->>'candidateId' = ANY($1::text[])
        ) ORDER BY id FOR UPDATE`, [candidateIds]);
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
    const result = await this.database.query<JsonRow<ReportRecord>>("SELECT data FROM test_report_runs WHERE id = $1", [id]);
    return snapshot(result.rows[0]?.data);
  }

  async findReportBySource(candidateId: string, ruleSetId: string, sourceFingerprint: string): Promise<TestReport | undefined> {
    const result = await this.database.query<JsonRow<TestReport>>(`SELECT data FROM test_report_runs
      WHERE ${taskSql()} AND data->>'ruleSetId' = $2 AND data->>'sourceFingerprint' = $3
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

  async findLatestReport(candidateId: string, targetId?: string): Promise<TestReport | undefined> {
    const result = await this.database.query<JsonRow<ReportRecord>>(`SELECT data FROM test_report_runs
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(${scopesSql()}) member
        WHERE member->>'candidateId' = $1 AND ($2::text IS NULL OR member->'targetIds' ? $2)) ORDER BY generated_at DESC, id DESC LIMIT 1`, [candidateId, targetId ?? null]);
    return snapshot(result.rows[0]?.data);
  }

  async latestReportTime(candidateId: string): Promise<string | undefined> {
    const result = await this.database.query<{ generatedAt: string }>(`SELECT data->>'generatedAt' AS "generatedAt" FROM test_report_runs
      WHERE ${taskSql()} ORDER BY generated_at DESC, id DESC LIMIT 1`, [candidateId]);
    return result.rows[0]?.generatedAt;
  }

  async listTaskReportRecords(candidateId: string): Promise<ReportRecord[]> {
    const result = await this.database.query<JsonRow<ReportRecord>>(`SELECT data FROM test_report_runs WHERE ${taskSql()} ORDER BY generated_at DESC, id DESC`, [candidateId]);
    return result.rows.map(row => row.data);
  }

  async deleteReport(record: DeletedTestReport): Promise<void> {
    await this.database.query("UPDATE test_report_runs SET data = $2::jsonb WHERE id = $1", [record.id, JSON.stringify(record)]);
  }

  async listReports(query: TestReportListQuery): Promise<TestReportList> {
    // One statement gives counts, version identity and rows from the same snapshot.
    // Rank before filtering: an old signed report must never masquerade as latest.
    const result = await this.database.query<{
      total: number; page: number; records: Array<{ report: TestReport; isLatest: boolean }>; projects: TestReportList["projects"];
    }>(`WITH ranked AS (
      SELECT current.id, current.candidate_id, current.project_id, current.generated_at, current.data,
        EXISTS (
          SELECT 1 FROM jsonb_array_elements(${scopesSql("current")}) member,
            jsonb_array_elements_text(member->'targetIds') AS scope(target_id)
          WHERE NOT EXISTS (
            SELECT 1 FROM test_report_runs newer,
              jsonb_array_elements(${scopesSql("newer")}) newer_member
            WHERE newer_member->>'candidateId' = member->>'candidateId'
              AND (newer.generated_at, newer.id) > (current.generated_at, current.id)
              AND ($3 <> 'signed' OR newer.data->>'approvalState' = 'signed')
              AND newer_member->'targetIds' ? scope.target_id
          )
        ) AS is_latest
      FROM test_report_runs current
    ), filtered AS (
      SELECT * FROM ranked WHERE ($1 = '' OR strpos(lower(concat_ws(' ', id, data->>'projectName',
        data#>>'{model,document,reportTitle}', data#>>'{model,document,taskTitle}', data#>>'{model,document,owner}')), lower($1)) > 0)
        AND ($2 = '' OR project_id = $2)
        AND ($3 = 'all' OR data->>'approvalState' = $3 OR ($3 = 'draft' AND data->>'approvalState' = 'returned'))
        AND ($4 = 'all' OR is_latest)
        AND NOT (data ? 'deletedAt')
    ), totals AS (SELECT count(*)::integer AS total FROM filtered),
    pagination AS (SELECT total, least($5::integer, greatest(1, ceil(total::numeric / $6::integer)::integer)) AS page FROM totals),
    paged AS (SELECT * FROM filtered ORDER BY generated_at DESC, id DESC
      LIMIT $6::integer OFFSET (SELECT (page - 1) * $6::integer FROM pagination)),
    projects AS (SELECT DISTINCT ON (project_id) project_id AS id, data->>'projectName' AS name
      FROM ranked WHERE NOT (data ? 'deletedAt') AND ($3 <> 'signed' OR data->>'approvalState' = 'signed') ORDER BY project_id, generated_at DESC, ranked.id DESC)
    SELECT total, page,
      coalesce((SELECT jsonb_agg(jsonb_build_object('report', data, 'isLatest', is_latest)
        ORDER BY generated_at DESC, id DESC) FROM paged), '[]'::jsonb) AS records,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name, id) FROM projects), '[]'::jsonb) AS projects
    FROM pagination`, [query.query, query.projectId, query.approval, query.versions, query.page, query.pageSize]);
    const row = result.rows[0]!;
    return { items: row.records.map(item => summarizeReport(item.report, item.isLatest)), total: row.total, page: row.page,
      pageSize: query.pageSize, projects: row.projects };
  }
}
