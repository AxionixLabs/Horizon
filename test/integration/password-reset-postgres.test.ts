import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresSecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { SecurityService } from "../../src/security/service.js";
import { hashPassword } from "../../src/security/password.js";

const databaseUrl = process.env.RELAYHUB_TEST_POSTGRES_URL;
it("persists password resets across service restart and rolls back every write on PostgreSQL failure", { skip: !databaseUrl }, async () => {
  const control = new PostgresDatabase(databaseUrl!);
  const schema = `reset_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(databaseUrl!); url.searchParams.set("options", `-c search_path=${schema}`);
  const database = new PostgresDatabase(url.toString());
  try {
    await control.query(`CREATE SCHEMA ${schema}`);
    for (const file of ["auth", "auth-personnel", "auth-password-reset", "auth-password-reset"]) await database.query(await readFile(`deploy/sql/${file}.sql`, "utf8"));
    const repository = new PostgresSecurityRepository(database);
    const config = { sessionTtlMs: 3_600_000, cookieName: "reset_test", secureCookie: false };
    const service = new SecurityService(config, repository);
    const actor = newAuthUser({ username: "root", displayName: "超管", passwordHash: hashPassword("root-password-123"), roles: ["super_admin"], active: true });
    const target = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("old-password-123"), roles: ["member"], active: true });
    await repository.saveUser(actor); await repository.saveUser(target);
    const session = await service.login(target.username, "old-password-123");
    const request = { method: "GET", url: new URL("http://localhost"), headers: { cookie: session.cookie.split(";")[0] } };
    const input = { operationId: randomUUID(), expectedVersion: 0 };
    await database.query("ALTER TABLE auth_password_resets ADD CONSTRAINT simulate_storage_failure CHECK (false) NOT VALID");
    await assert.rejects(service.resetPassword(actor.id, target.id, input));
    assert.equal((await repository.findUser(target.id))?.passwordVersion, 0);
    assert.equal((await service.authenticate(request))?.id, target.id);
    assert.equal(await repository.findPasswordReset(input.operationId), undefined);
    await database.query("ALTER TABLE auth_password_resets DROP CONSTRAINT simulate_storage_failure");
    const results = await Promise.allSettled([
      service.resetPassword(actor.id, target.id, input),
      service.resetPassword(actor.id, target.id, { ...input, operationId: randomUUID() }),
    ]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const success = results.find(result => result.status === "fulfilled"); assert(success?.status === "fulfilled");
    const reset = success.value;
    const fresh = new SecurityService(config, new PostgresSecurityRepository(database));
    assert.equal(await fresh.authenticate(request), undefined);
    const login = await fresh.login(target.username, reset.temporaryPassword);
    assert.equal(login.user.passwordChangeRequired, true);
    assert.equal((await fresh.listUsers()).find(user => user.id === target.id)?.passwordVersion, 1);
    const rows = await database.query<{ record: Record<string, unknown> }>("SELECT record FROM auth_password_resets");
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0]!.record.actorId, actor.id);
    assert.equal(JSON.stringify(rows.rows).includes(reset.temporaryPassword), false);
    await fresh.changePassword(target.id, reset.temporaryPassword, "personal-password-123");
    const saved = await repository.findUser(target.id);
    assert.equal(saved?.passwordChangeRequired, false); assert.equal(saved?.passwordVersion, 2);
  } finally {
    await database.close();
    await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await control.close();
  }
});
