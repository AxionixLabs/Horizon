import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { Pool } from "pg";
import { AgentService } from "../../src/agent/service.js";
import { PostgresAgentRepository } from "../../src/agent/repository.js";
import { CapabilityRegistry } from "../../src/core/capability-registry.js";
import { PostgresDatabase } from "../../src/storage/database.js";
import { agentClient, agentConfig, otherAgentClient } from "../helpers/agent-fixture.js";

const databaseUrl = process.env.RELAYHUB_TEST_AGENT_DATABASE_URL;

it("uses PostgreSQL to arbitrate duplicate submissions, competing workers, recovery and late completion",
  { skip: !databaseUrl, timeout: 30_000 }, async () => {
    const schema = `agent_verify_${randomUUID().replaceAll("-", "")}`;
    const root = new Pool({ connectionString: databaseUrl!, max: 1 });
    const url = new URL(databaseUrl!); url.searchParams.set("options", `-c search_path=${schema}`);
    const database = new PostgresDatabase(url.href);
    const repository = new PostgresAgentRepository(database);
    const service = new AgentService(agentConfig, repository, new CapabilityRegistry(), 32_000);
    try {
      await root.query(`CREATE SCHEMA "${schema}"`);
      await database.initialize();
      assert.equal((await database.query("SELECT max(version) AS version FROM schema_migrations")).rows[0]?.version, 12);
      const submitted = await Promise.all(Array.from({ length: 6 }, () => service.create(agentClient, { goal: "check" }, "duplicate")));
      assert.equal(submitted.filter(result => result.created).length, 1);
      const id = submitted[0]!.run.id;
      await assert.rejects(service.create(agentClient, { goal: "changed" }, "duplicate"), { status: 409 });
      const claims = await Promise.all([repository.claim("worker-a", 5000), repository.claim("worker-b", 5000)]);
      assert.equal(claims.filter(Boolean).length, 1);
      const owner = claims[0] ? "worker-a" : "worker-b", claimed = claims.find(Boolean)!;
      assert.equal(await repository.renew(id, "wrong-owner", 5000), false);
      assert.equal(await repository.renew(id, owner, 5000), true);
      claimed.rounds = 1; claimed.phase = "model_pending";
      assert.equal(await repository.save(claimed, owner), true);
      await database.query("UPDATE agent_runs SET leased_until = now() - interval '1 second' WHERE id = $1", [id]);
      const recovered = (await repository.claim("recovery", 5000))!;
      assert.equal(recovered.phase, "model_pending"); assert.equal(recovered.rounds, 1);
      assert.equal(await repository.save({ ...claimed, status: "succeeded" }, owner), false);
      assert.equal(await repository.cancel(id, otherAgentClient.id), undefined);
      assert.equal((await repository.cancel(id, agentClient.id))?.status, "cancelled");
      assert.equal(await repository.save({ ...recovered, status: "succeeded" }, "recovery"), false);
      assert.equal((await repository.get(id))?.status, "cancelled");
      const small = new AgentService({ ...agentConfig, maxPendingRuns: 1 }, repository, new CapabilityRegistry(), 32_000);
      await small.create(agentClient, { goal: "queued" }, "capacity");
      await assert.rejects(small.create(otherAgentClient, { goal: "queued" }, "capacity"), { status: 429 });
      await small.close();
    } finally {
      await service.close(); await database.close();
      await root.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await root.end();
    }
  });
