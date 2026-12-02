import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { overtimeFixture, overtimeInput } from "../helpers/overtime-fixture.js";
import { draftModelResult, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";
import type { OvertimeDraftView } from "../../src/overtime/draft-types.js";

it("connects authorized personal facts through central AI to a preview, with explicit record save", async () => {
  let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); await seedPersonalActivity(f.tasks, f.users.second!.id);
    assert.equal((await f.call("/api/v1/overtime/ai/status")).status, 401);
    assert.equal((await f.call("/api/v1/overtime/ai/status", "locked")).status, 403);
    assert.deepEqual(await (await f.call("/api/v1/overtime/ai/status", "member")).json(), { enabled: true }); assert.equal(calls, 0);
    const input = { date: "2026-12-01", requestId: f.newId() };
    const response = await f.call("/api/v1/overtime/ai/drafts", "member", "POST", input); assert.equal(response.status, 202);
    let result = await response.json() as OvertimeDraftView;
    for (let i = 0; i < 100 && ["queued", "generating"].includes(result.status); i++) {
      await delay(10); result = await (await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "member")).json() as OvertimeDraftView;
    }
    assert.equal(result.status, "succeeded"); assert.equal(result.sources.length, 1); assert.equal(calls, 1);
    assert.equal((await f.repository.list(2026)).length, 0);
    assert.equal((await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "second")).status, 403);
    assert.equal((await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "admin")).status, 403, "admin cannot read another person's AI draft");
    const again = await f.call("/api/v1/overtime/ai/drafts", "member", "POST", input); assert.equal((await again.json() as OvertimeDraftView).id, result.id); assert.equal(calls, 1);
    assert.equal((await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { ...input, personId: f.users.second!.id })).status, 400);
    assert.equal((await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput({ ...result.draft }))).status, 200);
    assert.equal((await f.repository.list(2026))[0]!.personId, f.users.member!.id);
    await f.security.updateGroup(f.group.id, { memberIds: [] });
    assert.equal((await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "member")).status, 403);
  } finally { await f.close(); }
});
it("keeps AI disabled until explicitly enabled and preserves manual writing", async () => {
  const f = await overtimeFixture();
  try {
    assert.deepEqual(await (await f.call("/api/v1/overtime/ai/status", "member")).json(), { enabled: false });
    assert.equal((await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { date: "2026-12-01", requestId: f.newId() })).status, 503);
    assert.equal((await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput())).status, 200);
  } finally { await f.close(); }
});
it("allows only super administrators to configure capabilities and applies changes without restarting", async () => {
  let calls = 0;
  const f = await overtimeFixture({ model: async request => { calls++; return draftModelResult(request); } });
  const base = "/api/v1/ai-capabilities", path = `${base}/overtime.draft`;
  try {
    assert.equal((await f.call(base)).status, 401);
    for (const role of ["admin", "member", "locked"]) {
      assert.equal((await f.call(base, role)).status, 403);
      assert.equal((await f.call(path, role, "PATCH", { enabled: true, revision: 1 })).status, 403);
    }
    const initial = await (await f.call(base, "root")).json() as { capabilities: { enabled: boolean; revision: number }[] };
    assert.equal(initial.capabilities.length, 1); assert.equal(initial.capabilities[0]!.enabled, false);
    assert.equal((await f.call(path, "root", "PATCH", { enabled: "true", revision: 1 })).status, 400);
    assert.equal((await f.call(`${base}/weekly.summary`, "root", "PATCH", { enabled: true, revision: 1 })).status, 404);
    assert.equal((await f.call(path, "root", "PATCH", { enabled: true, revision: 1 })).status, 200);
    assert.equal(calls, 0, "a switch change must not generate anything");
    assert.deepEqual(await (await f.call("/api/v1/overtime/ai/status", "member")).json(), { enabled: true });
    assert.equal((await f.call(path, "root", "PATCH", { enabled: false, revision: 1 })).status, 409);
    assert.equal(await f.aiSettings.isEnabled("overtime.draft"), true);
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const submitted = await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { date: "2026-12-01", requestId: f.newId() });
    assert.equal(submitted.status, 202);
    let result = await submitted.json() as OvertimeDraftView;
    for (let i = 0; i < 100 && ["queued", "generating"].includes(result.status); i++) {
      await delay(10); result = await (await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "member")).json() as OvertimeDraftView;
    }
    assert.equal(result.status, "succeeded");
    assert.equal((await f.call(path, "root", "PATCH", { enabled: false, revision: 2 })).status, 200);
    assert.equal((await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "member")).status, 200, "saved drafts stay readable when disabled");
    assert.deepEqual(await (await f.call("/api/v1/overtime/ai/status", "member")).json(), { enabled: false });
    assert.equal((await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { date: "2026-12-01", requestId: f.newId() })).status, 503);
    assert.equal(calls, 1);
  } finally { await f.close(); }
});
it("discards late generation results when a capability is switched off", async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  const f = await overtimeFixture({ enabled: true, model: async request => { entered(); await gate; return draftModelResult(request); } });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const response = await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { date: "2026-12-01", requestId: f.newId() });
    let result = await response.json() as OvertimeDraftView; await started;
    assert.equal((await f.call("/api/v1/ai-capabilities/overtime.draft", "root", "PATCH", { enabled: false, revision: 1 })).status, 200); release();
    for (let i = 0; i < 100 && ["queued", "generating"].includes(result.status); i++) {
      await delay(10); result = await (await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "member")).json() as OvertimeDraftView;
    }
    assert.equal(result.status, "failed"); assert.equal(result.draft, undefined); assert.match(result.message!, /尚未启用/);
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { release(); await f.close(); }
});
