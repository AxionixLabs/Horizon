import assert from "node:assert/strict";
import { it } from "node:test";
import type { DomainEvent } from "../../src/events/types.js";
import { ZentaoClient } from "../../src/reporting/zentao.js";
import { parseBugOpenedHook } from "../../src/zentao-webhook/payload.js";
import { InMemoryZentaoWebhookRepository } from "../../src/zentao-webhook/repository.js";
import { ZentaoWebhookService } from "../../src/zentao-webhook/service.js";
import { zentaoWebhookNotificationRules } from "../../src/zentao-webhook/notification-rules.js";
import { webhookConfig, openedHook, rawBug, zentaoWebhookRequest } from "../helpers/zentao-webhook-fixture.js";

it("accepts only BUG creation, validates fields and never requires an associated project", () => {
  assert.equal(parseBugOpenedHook(openedHook)?.bugId, 42);
  assert.equal(parseBugOpenedHook({ objectType: "bug", objectID: 42, action: "opened" })?.bugId, 42);
  for (const action of ["edited", "resolved", "closed", "activated"]) assert.equal(parseBugOpenedHook({ ...openedHook, action }), undefined);
  assert.equal(parseBugOpenedHook({ ...openedHook, objectType: "task" }), undefined);
  for (const body of [null, [], {}, { ...openedHook, objectID: 0 }, { ...openedHook, objectID: true },
    { ...openedHook, objectID: "42x" }, { ...openedHook, actor: [] }, { ...openedHook, date: "invalid" }, { ...openedHook, date: 123 }]) {
    assert.throws(() => parseBugOpenedHook(body));
  }
});

it("freezes BUG steps and exact creator/assignee names, retries without refetching and deduplicates after restart", async () => {
  const settings = webhookConfig.zentaoWebhook!;
  const repository = new InMemoryZentaoWebhookRepository();
  let requests = 0, publishes = 0;
  const events: DomainEvent[] = [];
  const service = new ZentaoWebhookService(settings, repository, async event => {
    publishes++; events.push(structuredClone(event));
    if (publishes === 1) throw new Error("redis private connection");
  }, () => { requests++; return new ZentaoClient(settings.connection, zentaoWebhookRequest()); });
  const accepted = await service.accept(parseBugOpenedHook(openedHook)!);
  assert.equal(accepted.duplicate, false);
  await service.drain(new AbortController().signal);
  const state = (await repository.read(accepted.eventId))!;
  assert.equal(state.frozen?.payload.productName, "NEEWER Home");
  assert.equal(state.frozen?.payload.steps, rawBug.steps);
  assert.equal(state.frozen?.payload.creatorName, "测试员");
  assert.equal(state.frozen?.payload.assigneeName, "王工");
  assert.equal(state.attempts, 1);
  assert.equal(state.frozen?.payload.bug.product, 18);
  assert.doesNotMatch(JSON.stringify(state), /private|untrusted/);
  await service.drain(new AbortController().signal, state.nextAttemptAt! - 1);
  assert.equal(publishes, 1);
  await service.drain(new AbortController().signal, state.nextAttemptAt! + 1);
  assert.equal(requests, 1);
  assert.deepEqual(events[0], events[1]);
  assert((await repository.read(accepted.eventId))?.publishedAt);
  assert.equal(await repository.pendingCount(), 0);
  const restarted = new ZentaoWebhookService(settings, repository, async () => { throw new Error("must not republish"); });
  assert.equal((await restarted.accept({ bugId: 42, actor: "different" })).duplicate, true);
  await restarted.drain(new AbortController().signal, Date.now() + 100000);
  const rule = zentaoWebhookNotificationRules(true)[0]!;
  assert.deepEqual(rule.channels, ["dingtalk-zentao-test"]);
  const card = rule.render(events[0]!);
  assert.equal(card.atAll, false);
  assert.equal(card.actions?.[0]?.openIn, "browser");
  assert.match(card.markdown, /NEEWER Home/);
  assert.match(card.markdown, /连接设备[\s\S]*切换页面[\s\S]*保持连接/);
  assert.match(card.markdown, /优先级：P1 · 严重程度：2\n\n─+\n\n/);
  assert.match(card.markdown, /保持连接\n\n─+\n\n创建人：测试员\n\n指派给：王工$/);
  assert.doesNotMatch(card.markdown, /负责人|创建时间|测试通道|creator|wang/);
  assert.deepEqual(zentaoWebhookNotificationRules(false), []);
});

it("ignores products outside scope, supports Web, and preserves failed API reads for retry", async () => {
  const settings = webhookConfig.zentaoWebhook!;
  for (const product of [999, 12]) {
    const repository = new InMemoryZentaoWebhookRepository();
    const events: DomainEvent[] = [];
    const service = new ZentaoWebhookService(settings, repository, async event => { events.push(event); },
      () => new ZentaoClient(settings.connection, zentaoWebhookRequest({ product, assignedTo: "", pri: 0, severity: 0, openedBy: "" })));
    const accepted = await service.accept({ bugId: 42 });
    await service.drain(new AbortController().signal);
    assert.equal(events.length, product === 12 ? 1 : 0);
    assert.equal(await repository.pendingCount(), 0);
    if (product === 999) assert.equal((await repository.read(accepted.eventId))?.ignored, true);
    else {
      const markdown = zentaoWebhookNotificationRules(true)[0]!.render(events[0]!).markdown;
      assert.match(markdown, /ERPQ7[\s\S]*连接设备/);
      assert.match(markdown, /创建人：未填写\n\n指派给：未指派$/);
    }
  }
  const repository = new InMemoryZentaoWebhookRepository();
  const service = new ZentaoWebhookService(settings, repository, async () => {},
    () => new ZentaoClient(settings.connection, async () => { throw new Error("SECRET upstream URL"); }));
  const accepted = await service.accept({ bugId: 42 });
  await service.drain(new AbortController().signal);
  assert.equal(await repository.pendingCount(), 1);
  assert.equal((await repository.read(accepted.eventId))?.frozen, undefined);
  assert.doesNotMatch(JSON.stringify(await repository.read(accepted.eventId)), /SECRET/);
  await service.drain(AbortSignal.abort());
});

it("rejects invalid detail responses without exposing upstream bodies and validates the BUG identity", async () => {
  const settings = webhookConfig.zentaoWebhook!.connection;
  for (const response of [new Response("PRIVATE", { status: 404 }), new Response("PRIVATE"),
    Response.json({ status: "fail", message: "PRIVATE" }), Response.json({ status: "success", bug: { ...rawBug, id: 43 } }),
    Response.json({ status: "success", bug: { ...rawBug, deleted: 1 } })]) {
    await assert.rejects(new ZentaoClient(settings, async () => response).bugDetail(42), error => {
      assert(error instanceof Error); assert.doesNotMatch(error.message, /PRIVATE/); return true;
    });
  }
  const detail = await new ZentaoClient(settings, zentaoWebhookRequest({ openedBy: { realname: "创建人", account: "creator" } })).bugDetail(42);
  assert.equal(detail.openedBy, "创建人");
  assert.equal(detail.openedByAccount, "creator");
  assert.equal(detail.steps, rawBug.steps);
  const missing = await new ZentaoClient(settings, zentaoWebhookRequest({ steps: null })).bugDetail(42);
  assert.equal(missing.steps, "");
});

it("does not guess people from similar accounts or expose login names when real names are unavailable", async () => {
  const settings = webhookConfig.zentaoWebhook!;
  for (const [creator, assignee, expectedCreator, expectedAssignee] of [
    ["cre", "unlisted", "姓名未获取", "姓名未获取"],
    ["creator", "creator", "测试员", "测试员"],
  ]) {
    const repository = new InMemoryZentaoWebhookRepository();
    const service = new ZentaoWebhookService(settings, repository, async () => {},
      () => new ZentaoClient(settings.connection, zentaoWebhookRequest({ openedBy: creator, assignedTo: assignee })));
    const accepted = await service.accept({ bugId: 42 });
    await service.drain(new AbortController().signal);
    const event = (await repository.read(accepted.eventId))!.frozen!;
    assert.equal(event.payload.creatorName, expectedCreator);
    assert.equal(event.payload.assigneeName, expectedAssignee);
    const message = zentaoWebhookNotificationRules(true)[0]!.render(event);
    assert.doesNotMatch(message.markdown, /创建人：cre|指派给：unlisted|其他测试/);
    const legacy = { ...event, payload: { ...event.payload, creatorName: undefined, assigneeName: undefined } };
    assert.match(zentaoWebhookNotificationRules(true)[0]!.render(legacy).markdown, /创建人：姓名未获取\n\n指派给：姓名未获取$/);
  }
  const noName = new ZentaoClient(settings.connection, async () => Response.json({ status: "success", users: [
    { id: 1, account: "creator", realname: "creator" }, { id: 2, account: "wang", realname: "" },
  ] }));
  assert.equal((await noName.userNames(["creator", "wang"])).size, 0);
});

it("keeps a failed personnel lookup pending and freezes names only after a complete retry", async () => {
  const settings = webhookConfig.zentaoWebhook!;
  const repository = new InMemoryZentaoWebhookRepository();
  let failed = true;
  const upstream = zentaoWebhookRequest();
  const service = new ZentaoWebhookService(settings, repository, async () => {}, () => new ZentaoClient(settings.connection, async (input, init) => {
    if (String(input).includes("/users") && failed) throw new Error("private user directory error");
    return upstream(input, init);
  }));
  const accepted = await service.accept({ bugId: 42 });
  await service.drain(new AbortController().signal);
  const pending = (await repository.read(accepted.eventId))!;
  assert.equal(pending.frozen, undefined);
  assert.equal(await repository.pendingCount(), 1);
  assert.doesNotMatch(JSON.stringify(pending), /private user directory/);
  failed = false;
  await service.drain(new AbortController().signal, pending.nextAttemptAt! + 1);
  const completed = (await repository.read(accepted.eventId))!;
  assert(completed.publishedAt);
  assert.equal(completed.frozen?.payload.creatorName, "测试员");
  assert.equal(completed.frozen?.payload.assigneeName, "王工");
});
