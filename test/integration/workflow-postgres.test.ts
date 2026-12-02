import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresWorkflowRepository } from "../../src/workflows/repository.js";
import { repositoryContract } from "../helpers/workflow-repository-contract.js";
import { workAccess, workHarness, workInput, workOutput, workPrincipal, workResult, workflow } from "../helpers/workflow-fixture.js";
import { WorkflowService } from "../../src/workflows/service.js";
import { object } from "../../src/workflows/validation.js";
import { actionKey } from "../../src/workflows/execution.js";

it("runs the same storage contract against isolated PostgreSQL and reapplies schema safely", { skip: !process.env.WORKFLOW_TEST_DATABASE_URL }, async () => {
  const url = new URL(process.env.WORKFLOW_TEST_DATABASE_URL!);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "test database must be local");
  const schema = `workflow_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new PostgresDatabase(url.toString());
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  const database = new PostgresDatabase(url.toString());
  try {
    const sql = await readFile("deploy/sql/ai-workflows.sql", "utf8");
    await database.query(sql);
    await database.query(sql);
    await repositoryContract(new PostgresWorkflowRepository(database));
    await assert.rejects(database.query("UPDATE workflow_runs SET revision=revision+1"), /workflow_identity/);
    // Exercise the full state machine on PostgreSQL using only synthetic facts and actions.
    await database.query("DELETE FROM workflow_runs");
    const repository = new PostgresWorkflowRepository(database);
    const h = workHarness({ repository });
    await h.service.submit(workPrincipal, workInput, "persisted-draft");
    assert.equal((await h.service.runNext())?.status, "succeeded");
    const action = { tool: "fixture.write", version: "1", targetId: "sample", expectedRevision: "r1", arguments: {} };
    const proposal = workHarness({ repository, definition: workflow({ mode: "proposal", allowedActions: ["fixture.write@1"] }),
      model: async () => workResult(JSON.stringify({ ...workOutput, actions: [action] })) });
    let receiptKey = "";
    proposal.registry.registerAction({ id: "fixture.write", version: "1", description: "Synthetic write", inputSchema: {}, permissions: ["sample:write"],
      parseArguments: object, inspect: async () => true, execute: async () => { assert.fail("must recover receipt, not repeat write"); },
      reconcile: async (_action, context) => { receiptKey = context.idempotencyKey; return { recovered: true }; } });
    await proposal.service.submit(workPrincipal, workInput, "persisted-proposal");
    const draft = (await proposal.service.runNext())!;
    const approved = await proposal.service.approve(workPrincipal, draft.id, draft.revision, draft.artifact!.hash);
    await repository.replace({ ...approved, revision: approved.revision + 1, status: "executing", receipts: [{ index: 0, key: actionKey(approved, 0), state: "pending" }] }, approved.revision);
    // Fresh host/repository represents restart after the remote write, before its local acknowledgement.
    const restarted = new WorkflowService(new PostgresWorkflowRepository(database), proposal.registry, workAccess, async () => { assert.fail("must reuse generation"); });
    const recovered = await restarted.runNext();
    assert.equal(recovered?.status, "succeeded");
    assert.equal(receiptKey, actionKey(approved, 0));
    assert.equal((await repository.get(approved.id))?.receipts[0]?.result?.recovered, true);
    await restarted.close(); await h.service.close(); await proposal.service.close();
  } finally {
    await database.close();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.close();
  }
});
