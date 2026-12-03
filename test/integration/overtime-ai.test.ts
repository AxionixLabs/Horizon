import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { overtimeFixture, overtimeInput } from "../helpers/overtime-fixture.js";
import { draftModelResult, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";
import type { OvertimeDraftView } from "../../src/overtime/draft-types.js";
import type { WorkFact } from "../../src/workflows/types.js";

it("rejects a stale tab's expected account before generating or saving for a new session", async () => {
  let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  try {
    await seedPersonalActivity(f.tasks, f.users.second!.id);
    const oldAccount = { "x-platform-actor-id": f.users.member!.id };
    const save = await f.call(`/api/v1/overtime/records/${f.newId()}`, "second", "PUT", overtimeInput(), oldAccount);
    assert.equal(save.status, 409); assert.equal((await f.repository.list(2026)).length, 0);
    const submit = await f.call("/api/v1/overtime/ai/drafts", "second", "POST", { date: "2026-12-01", requestId: f.newId() }, oldAccount);
    assert.equal(submit.status, 409); assert.equal(calls, 0);
    const absent = { "x-platform-actor-id": "" };
    assert.equal((await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput(), absent)).status, 409);
    assert.equal((await f.call("/api/v1/overtime/ai/drafts", "member", "POST", { date: "2026-12-01", requestId: f.newId() }, absent)).status, 409);
    assert.equal((await f.repository.list(2026)).length, 0); assert.equal(calls, 0);
  } finally { await f.close(); }
});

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

it("limits an administrator's draft to personal assignments and blocks an unbound super administrator", async () => {
  const captured: WorkFact[][] = [];
  const f = await overtimeFixture({ enabled: true, model: async request => {
    captured.push((JSON.parse(request.input) as { snapshot: { facts: WorkFact[] } }).snapshot.facts);
    return draftModelResult(request);
  } });
  try {
    const own = await seedPersonalActivity(f.tasks, f.users.admin!.id), foreign = await seedPersonalActivity(f.tasks, f.users.second!.id);
    const support = await seedPersonalActivity(f.tasks, f.users.admin!.id), related = await seedPersonalActivity(f.tasks, f.users.admin!.id);
    await f.tasks.saveCandidate({ ...support.task, assignees: { ownerId: foreign.person.id, supportIds: [own.person.id], relatedIds: [] } });
    await f.tasks.saveCandidate({ ...related.task, assignees: { ownerId: foreign.person.id, supportIds: [], relatedIds: [own.person.id] } });
    await f.tasks.appendEvidence({ ...foreign.evidence, id: f.newId(), activity: { ...foreign.evidence.activity!, actor: { id: f.users.admin!.id, name: "admin" } } });
    const input = { date: "2026-12-01", requestId: f.newId() };
    const response = await f.call("/api/v1/overtime/ai/drafts", "admin", "POST", input); assert.equal(response.status, 202);
    let result = await response.json() as OvertimeDraftView;
    for (let i = 0; i < 100 && ["queued", "generating"].includes(result.status); i++) {
      await delay(10); result = await (await f.call(`/api/v1/overtime/ai/drafts/${result.id}`, "admin")).json() as OvertimeDraftView;
    }
    assert.equal(result.status, "succeeded"); assert.equal(captured.length, 1);
    assert.deepEqual(new Set(captured[0]!.map(fact => fact.data.taskId)), new Set([own.task.id, support.task.id]));
    for (const field of ["actorId", "personnelUserId", "personnelId"]) {
      assert.equal((await f.call("/api/v1/overtime/ai/drafts", "admin", "POST", { ...input, [field]: f.users.second!.id })).status, 400);
    }
    await seedPersonalActivity(f.tasks, f.users.root!.id);
    const unbound = await f.call("/api/v1/overtime/ai/drafts", "root", "POST", { ...input, requestId: f.newId() });
    assert.equal(unbound.status, 422); assert.equal((await unbound.json() as { code: string }).code, "personnel_unbound");
    assert.equal(captured.length, 1);
  } finally { await f.close(); }
});

it("isolates simultaneous same-key drafts for same-name people and refuses cross-account reads and cancellation", async () => {
  const captured: WorkFact[][] = [];
  const f = await overtimeFixture({ enabled: true, model: async request => {
    captured.push((JSON.parse(request.input) as { snapshot: { facts: WorkFact[] } }).snapshot.facts);
    return draftModelResult(request);
  } });
  try {
    const first = await seedPersonalActivity(f.tasks, f.users.member!.id), second = await seedPersonalActivity(f.tasks, f.users.second!.id);
    const input = { date: "2026-12-01", requestId: f.newId() };
    const drafts = await Promise.all(["member", "second"].map(async name => {
      const response = await f.call("/api/v1/overtime/ai/drafts", name, "POST", input); assert.equal(response.status, 202);
      let view = await response.json() as OvertimeDraftView;
      for (let i = 0; i < 100 && ["queued", "generating"].includes(view.status); i++) {
        await delay(10); view = await (await f.call(`/api/v1/overtime/ai/drafts/${view.id}`, name)).json() as OvertimeDraftView;
      }
      assert.equal(view.status, "succeeded"); assert.equal(view.personId, f.users[name]!.id); return view;
    }));
    assert.notEqual(drafts[0]!.id, drafts[1]!.id); assert.equal(captured.length, 2);
    for (const [person, task] of [[f.users.member!, first.task], [f.users.second!, second.task]] as const) {
      const facts = captured.find(facts => facts[0]?.actorId === person.id)!;
      assert.equal(facts.length, 1); assert.equal(facts[0]!.data.taskId, task.id);
    }
    for (const name of ["second", "admin", "root"]) {
      const path = `/api/v1/overtime/ai/drafts/${drafts[0]!.id}`;
      assert.equal((await f.call(path, name)).status, 403);
      assert.equal((await f.call(path + "/cancel", name, "POST", { revision: drafts[0]!.revision })).status, 403);
    }
    for (const [i, name] of ["member", "second"].entries()) {
      const retried = await f.call("/api/v1/overtime/ai/drafts", name, "POST", input);
      assert.equal((await retried.json() as OvertimeDraftView).id, drafts[i]!.id);
    }
    assert.equal(captured.length, 2);
  } finally { await f.close(); }
});
