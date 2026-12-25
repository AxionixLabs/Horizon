import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { Pool } from "pg";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { SubmissionTasks } from "../../src/zentao-bugs-events/submission-tasks.js";
import type { LogSubmissionRecord } from "../../src/zentao-bugs-events/types.js";

const databaseUrl = process.env.TEST_SUBMISSION_DATABASE_URL;

it("persists queued attempts and arbitrates claims and fencing with PostgreSQL across independent workers",
  { skip: !databaseUrl, timeout: 30_000 }, async () => {
    const schema = `submission_verify_${randomUUID().replaceAll("-", "")}`;
    const root = new Pool({ connectionString: databaseUrl!, max: 1 });
    const url = new URL(databaseUrl!); url.searchParams.set("options", `-c search_path=${schema}`);
    const database = new PostgresDatabase(url.href), otherDatabase = new PostgresDatabase(url.href);
    const repository = new PostgresLogSubmissionRepository(database), otherRepository = new PostgresLogSubmissionRepository(otherDatabase);
    let complete!: (value: Partial<LogSubmissionRecord>) => void, executions = 0;
    const pending = new Promise<Partial<LogSubmissionRecord>>(resolve => { complete = resolve; });
    const key = randomBytes(32), options = { key, autoStart: false };
    const first = new SubmissionTasks(repository, async () => { executions++; return pending; }, options);
    const second = new SubmissionTasks(otherRepository, async () => { executions++; return pending; }, options);
    const original: LogSubmissionRecord = { submissionId: "postgres-submission", status: "queued", receivedAt: new Date().toISOString(),
      sha256: "sha256", source: { productID: 1, severity: 3, pri: 3 }, attachments: [] };
    try {
      await root.query(`CREATE SCHEMA "${schema}"`);
      const sql = await readFile("deploy/sql/zentao-submissions.sql", "utf8");
      await database.query(sql); await database.query(sql);
      const prepared = first.prepare(original, "analyze", { token: "secret-test-token" });
      const saved = await Promise.all(Array.from({ length: 5 }, () => repository.save(prepared)));
      assert.equal(saved.filter(Boolean).length, 1);
      assert.equal(await otherRepository.count(), 1);
      assert.doesNotMatch(JSON.stringify(await otherRepository.read(original.submissionId)), /secret-test-token/);
      const stats = await readFile("deploy/sql/zentao-submission-stats.sql", "utf8");
      const groups = await readFile("deploy/sql/zentao-submission-groups.sql", "utf8");
      await database.query(stats);
      await database.query(groups);
      await database.query(stats);
      await database.query(groups);
      const initial = await otherRepository.historyPage("", undefined, new URLSearchParams());
      assert.equal(initial.total, 1);
      assert.equal(initial.items[0]?.status, "处理中");
      await Promise.all([first.pump(), second.pump()]);
      for (let i = 0; i < 100 && !executions; i++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal(executions, 1);
      await second.cancel(original.submissionId); complete({ status: "analyzed" });
      await first.close(); await second.close();
      const ended = await otherRepository.read(original.submissionId);
      assert.equal(ended?.status, "failed"); assert.equal(ended?.failure?.code, "CANCELLED");
      assert.equal(await repository.compareAndSwap({ ...prepared, status: "analyzed" }, 0), false);
      assert.equal((await repository.pending()).length, 0);
      const attempt = prepared.attempts![0]!;
      await repository.replace({ ...original, status: "analyzed", submitter: { account: "test-user" },
        attempts: [{ ...attempt, operation: "reanalyze" }, { ...attempt, operation: "reanalyze", requestHash: "retry" }] });
      const [item] = await otherRepository.history("");
      assert.equal(item?.submitterAccount, "test-user");
      assert.equal(item?.reanalysisCount, 1);
      assert.doesNotMatch(JSON.stringify(item), /payload|secret-test-token/);
      const page = await repository.historyPage("", undefined, new URLSearchParams("submitter=account:test-user"));
      assert.equal(page.users[0]?.reanalysisCount, 1);
      assert.equal(page.items[0]?.status, "已分析");
      const failed = { ...original, submissionId: "failed", sha256: "a".repeat(64), submitter: { account: "tester" },
        status: "failed" as const, receivedAt: "2026-12-24T00:00:00Z", completedAt: "2026-12-24T00:01:00Z" };
      await repository.save(failed);
      await repository.save({ ...failed, submissionId: "again", status: "analyzed", receivedAt: "2026-12-24T01:00:00Z",
        completedAt: "2026-12-24T01:01:00Z", outcome: { action: "create_bug", bugId: 42, title: "Test", bugUrl: "", attachments: [] } });
      const linked = await otherRepository.historyPage("", undefined, new URLSearchParams("groupId=failed"));
      assert.deepEqual([linked.total, linked.independent, linked.restartedAfterFailure, linked.converted], [2, 1, 1, 1]);
      await database.query("DELETE FROM zentao_log_submissions WHERE id IN ($1, $2, $3)", [original.submissionId, "failed", "again"]);
      assert.equal((await repository.historyPage("", undefined, new URLSearchParams())).total, 0);
    } finally {
      complete({ status: "analyzed" }); await first.close(); await second.close();
      await database.close(); await otherDatabase.close();
      await root.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await root.end();
    }
  });
