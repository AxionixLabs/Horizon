import assert from "node:assert/strict";
import { it } from "node:test";
import { overtimeFixture, overtimeInput } from "../helpers/overtime-fixture.js";
import type { OvertimeRecord } from "../../src/overtime/types.js";

it("enforces configured access and keeps edits bound to the record owner", async () => {
  const f = await overtimeFixture(), path = "/api/v1/overtime/records", id = f.newId();
  try {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const url = method === "GET" ? `${path}?year=2026` : `${path}/${id}?revision=1`;
      assert.equal((await f.call(url, undefined, method, method === "PUT" ? overtimeInput() : undefined)).status, 401);
      assert.equal((await f.call(url, "locked", method, method === "PUT" ? overtimeInput() : undefined)).status, 403);
    }
    assert.equal((await f.call("/api/v1/overtime/years", "locked")).status, 403);
    assert.equal((await f.call(`${path}/${id}`, "member", "PUT", overtimeInput({ personId: f.users.admin!.id, person: "admin" }))).status, 400);
    assert.equal((await f.call(`${path}/${id}`, "member", "PUT", overtimeInput(), { origin: "https://evil.example" })).status, 403);
    const response = await f.call(`${path}/${id}`, "member", "PUT", overtimeInput()); assert.equal(response.status, 200);
    const record = await response.json() as OvertimeRecord; assert.equal(record.personId, f.users.member!.id); assert.equal(record.person, "同名人员");
    assert.equal((await f.call(`${path}/${f.newId()}`, "second", "PUT", overtimeInput())).status, 200, "same display name is a distinct account");
    for (const [name, count] of [["member", 1], ["second", 1], ["admin", 2], ["root", 2]] as const) {
      const result = await f.call(`${path}?year=2026&ownerId=${f.users.admin!.id}`, name);
      assert.equal(result.headers.get("cache-control"), "no-store");
      const data = await result.json() as { records: OvertimeRecord[] }; assert.equal(data.records.length, count);
      if (name === "member") assert(data.records.every(item => item.personId === f.users.member!.id));
    }
    for (const name of ["second", "admin", "root"]) {
      assert.equal((await f.call(`${path}/${id}`, name, "PUT", overtimeInput({ revision: 1 }))).status, 404);
      if (name !== "root") assert.equal((await f.call(`${path}/${id}?revision=1`, name, "DELETE")).status, 403);
    }
    assert.equal((await f.call("/api/v1/auth/groups", "admin")).status, 403);
    await f.security.updateGroup(f.group.id, { memberIds: [] });
    assert.equal((await f.call(`${path}?year=2026`, "member")).status, 403, "revoked access applies to the existing session");
    assert.equal((await f.call(`${path}?year=2026`, "admin")).status, 403);
    assert.equal((await f.call(`${path}?year=2026`, "root")).status, 200);
  } finally { await f.close(); }
});

it("reserves deletion to super administrators even for record owners while preserving their edits", async () => {
  const f = await overtimeFixture(), path = "/api/v1/overtime/records";
  try {
    for (const name of ["member", "admin", "root"]) {
      const id = f.newId();
      assert.equal((await f.call(`${path}/${id}`, name, "PUT", overtimeInput())).status, 200);
      assert.equal((await f.call(`${path}/${id}`, name, "PUT", overtimeInput({ revision: 1, content: "本人可以修改记录" }))).status, 200);
      const removed = await f.call(`${path}/${id}?revision=2`, name, "DELETE");
      if (name === "root") assert.equal(removed.status, 204);
      else {
        assert.equal(removed.status, 403);
        assert.deepEqual(await removed.json(), { error: "仅超级管理员可删除加班记录" });
        assert.equal((await f.repository.list(2026, f.users[name]!.id))[0]!.content, "本人可以修改记录");
        assert.equal((await f.call(`${path}/${id}?revision=2`, "root", "DELETE")).status, 204);
      }
      assert.deepEqual(await f.repository.years(f.users[name]!.id), []);
    }
  } finally { await f.close(); }
});

it("lets super administrators delete other people's records with the current actor and revision", async () => {
  const f = await overtimeFixture(), path = "/api/v1/overtime/records", id = f.newId(), otherId = f.newId();
  try {
    assert.equal((await f.call(`${path}/${id}`, "member", "PUT", overtimeInput())).status, 200);
    assert.equal((await f.call(`${path}/${otherId}`, "second", "PUT", overtimeInput())).status, 200);
    for (const name of ["member", "second", "admin"]) assert.equal((await f.call(`${path}/${id}?revision=1`, name, "DELETE")).status, 403);
    assert.equal((await f.call(`${path}/${id}?revision=1`, "root", "DELETE", undefined, { "x-platform-actor-id": f.users.member!.id })).status, 409, "the actor is the signed-in super administrator, not the record owner");
    assert.equal((await f.call(`${path}/${id}`, "root", "PUT", overtimeInput({ revision: 1 }))).status, 404, "delete permission does not allow editing someone else's content");
    assert.equal((await f.call(`${path}/${id}`, "member", "PUT", overtimeInput({ revision: 1, content: "本人刚更新的记录" }))).status, 200);
    assert.equal((await f.call(`${path}/${id}?revision=0`, "root", "DELETE")).status, 400);
    assert.equal((await f.call(`${path}/${id}?revision=1`, "root", "DELETE")).status, 409);
    assert.equal((await f.repository.list(2026, f.users.member!.id))[0]!.content, "本人刚更新的记录");
    assert.equal((await f.call(`${path}/${id}?revision=2`, "root", "DELETE")).status, 204);
    assert.deepEqual(await f.repository.years(f.users.member!.id), []);
    assert.deepEqual((await f.repository.list(2026)).map(record => record.id), [otherId], "only the selected record is deleted, even for people with the same name");
    assert.equal((await f.call(`${path}/${id}?revision=2`, "root", "DELETE")).status, 404);
  } finally { await f.close(); }
});

it("rejects incomplete, short, overlapping and stale writes; preserves valid records through retries", async () => {
  const f = await overtimeFixture(), path = "/api/v1/overtime/records";
  const save = (body: unknown, id = f.newId()) => f.call(`${path}/${id}`, "member", "PUT", body);
  try {
    for (const year of ["", "1899", "10000", "2026.1", "invalid"]) assert.equal((await f.call(`${path}?year=${year}`, "member")).status, 400);
    for (const patch of [
      { content: "" }, { content: " \n\t " }, { outcome: "" }, { outcome: " \n\t " }, { periods: [] },
      { periods: [{ start: "", end: "", nextDay: false }] },
      { periods: [{ start: "18:45", end: "20:45", nextDay: false }, { start: "", end: "", nextDay: false }] },
      { date: "2026-02-30" }, { periods: "wrong" }, { periods: [{ start: "18:45", end: "", nextDay: false }] },
      { periods: [{ start: "18:15", end: "19:44", nextDay: false }] }, { periods: [{ start: "18:20", end: "18:40", nextDay: false }] },
      { rest: -1 }, { revision: -1 }, { revision: 1.2 }, { content: "x".repeat(10001) }, { periods: [{ start: "18:45", end: "20:45", nextDay: "false" }] },
    ]) assert.equal((await save(overtimeInput(patch))).status, 400, JSON.stringify(patch).slice(0, 100));
    const id = f.newId(), input = overtimeInput({ date: "2026-12-31", periods: [{ start: "23:00", end: "01:00", nextDay: true }] });
    const created = await save(input, id); assert.equal(created.status, 200);
    assert.equal((await save({ ...input, revision: 1, content: "" }, id)).status, 400, "editing cannot erase required content");
    assert.equal((await f.repository.list(2026))[0]!.content, input.content, "rejected edits leave the stored record intact");
    assert.equal((await save(input, id)).status, 200, "identical retried create returns existing record");
    assert.equal((await save(overtimeInput({ date: "2027-01-01", periods: [{ start: "00:30", end: "02:00", nextDay: false }] }))).status, 400, "overlap across years is checked server-side");
    const writes = await Promise.all([save(overtimeInput({ date: "2026-12-31", revision: 1, content: "更新一" }), id), save(overtimeInput({ date: "2026-12-31", revision: 1, content: "更新二" }), id)]);
    assert.deepEqual(writes.map(result => result.status).sort(), [200, 409]);
    assert.equal((await f.call(`${path}/${id}?revision=1`, "root", "DELETE")).status, 409);
    const overlap = await Promise.all([save(overtimeInput({ date: "2026-12-02" })), save(overtimeInput({ date: "2026-12-02" }))]);
    assert.deepEqual(overlap.map(result => result.status).sort(), [200, 400]);
    const draft = await save(overtimeInput({ date: "2028-01-01", periods: [], content: "" })); assert.equal(draft.status, 400);
    assert.equal((await f.repository.list(2028)).length, 0, "incomplete submissions create no record");
    assert.equal((await save(overtimeInput({ date: "2028-01-01" }))).status, 200);
    const years = await (await f.call("/api/v1/overtime/years", "member")).json() as { years: { year: number; count: number }[] };
    assert.deepEqual(years.years, [{ year: 2028, count: 1 }, { year: 2026, count: 2 }]);
    assert.equal((await f.call(`${path}/${id}?revision=2`, "root", "DELETE")).status, 204);
    const now = await (await f.call(`${path}?year=2026`, "member")).json() as { records: OvertimeRecord[] }; assert.equal(now.records.length, 1);
  } finally { await f.close(); }
});
