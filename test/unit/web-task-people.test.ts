import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DingTalkTableMcp } from "../../src/task-sync/mcp.js";
import { peopleFrom, PeopleResolver } from "../../src/task-sync/people.js";
import { changes, snapshot } from "../../src/task-sync/snapshot.js";
import { DingTalkWebTaskSource, formatWebTasks } from "../../src/task-sync/tasks.js";
import { syncConfig, task } from "../helpers/web-task-fixture.js";

function directory(data: (args: any) => unknown) {
  const calls: any[] = [];
  const request: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } });
    assert.equal(body.params.name, "search_entities");
    calls.push(body.params.arguments);
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { status: "success", data: data(body.params.arguments) } } });
  };
  return { calls, request, client: new DingTalkTableMcp(syncConfig.mcpUrl, new AbortController().signal, request) };
}

describe("Web task people and change detection", () => {
  it("reads names or person IDs, rejects unsupported formats and never invents a name", () => {
    assert.deepEqual(peopleFrom(null), []);
    assert.deepEqual(peopleFrom([{ userId: "u", corpId: "c", userName: "李工" }]), [{ userId: "u", corpId: "c", name: "李工" }]);
    assert.equal(peopleFrom([{ name: "王工" }])[0]?.name, "王工");
    assert.throws(() => peopleFrom({}), /format/);
    assert.throws(() => peopleFrom([{}]), /neither/);
  });

  it("resolves by exact corporate identity, follows pages and caches matching names", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000 });
    const server = directory(args => args.cursor ? { candidates: [{ name: "李工", person: { userId: "u", corpId: "c" } }] }
      : { candidates: [{ name: "同名其他人", person: { userId: "u", corpId: "other" } }], hasMore: true, nextCursor: "page2" });
    const resolver = new PeopleResolver();
    const person = { userId: "u", corpId: "c" };
    assert.equal((await resolver.resolve(person, server.client)).name, "李工");
    assert.equal((await resolver.resolve(person, server.client)).name, "李工");
    assert.equal(server.calls.length, 2);
    assert.equal((await resolver.resolve({ name: "已知" }, server.client)).name, "已知");
    assert.deepEqual(await resolver.resolve({}, server.client), {});
    t.mock.timers.setTime(24 * 60 * 60_000 + 2000);
    await resolver.resolve(person, server.client);
    assert.equal(server.calls.length, 4);
  });

  it("does not choose ambiguous matches and fails on incomplete directory responses", async () => {
    const ambiguous = directory(() => ({ candidates: ["张一", "张二"].map(name => ({ name, person: { userId: "u" } })) }));
    const resolver = new PeopleResolver();
    assert.equal((await resolver.resolve({ userId: "u" }, ambiguous.client)).name, undefined);
    for (const data of [{ candidates: null }, { candidates: [], hasMore: true },
      { candidates: [], nextCursor: "error-v1:x" }, { candidates: [], nextCursor: "same" }]) {
      await assert.rejects(new PeopleResolver().resolve({ userId: "u" }, directory(() => data).client));
    }
    const hidden = formatWebTasks({ tasks: [{ ...task("a"), developers: [{ userId: "private-id" }] }], tableUrl: "https://table.test/", detectedAt: "now" });
    assert.match(hidden.markdown, /姓名不可见/);
    assert.doesNotMatch(hidden.markdown, /private-id/);
  });

  it("enriches all three roles through MCP and includes people and system in messages", async () => {
    const server = directory(args => ({ candidates: [{ name: { r: "需求同事", p: "产品同事", d: "开发同事" }[args.keyword as "r" | "p" | "d"],
      person: { userId: args.keyword, corpId: "c" } }] }));
    const source = new DingTalkWebTaskSource(syncConfig, server.request);
    assert.deepEqual(await source.enrich([], new AbortController().signal), []);
    const tasks = await source.enrich([{ ...task("a"), requesters: [{ userId: "r", corpId: "c" }],
      products: [{ userId: "p", corpId: "c" }], developers: [{ userId: "d", corpId: "c" }, { userId: "d", corpId: "c" }] }], new AbortController().signal);
    assert.equal(server.calls.length, 3);
    const message = formatWebTasks({ tasks, tableUrl: "https://table.test/", detectedAt: "now" });
    assert.match(message.markdown, /需求方：需求同事/);
    assert.match(message.markdown, /产品：产品同事/);
    assert.match(message.markdown, /开发：开发同事/);
    assert.match(message.markdown, /所属系统：ERPQ7/);
  });

  it("detects contents, system, status and role edits, ignoring order and resolved-name changes", () => {
    const original = { ...task("a"), developers: [{ userId: "1", corpId: "c" }, { userId: "2", corpId: "c" }] };
    const known = { a: snapshot(original) };
    assert.deepEqual(changes([{ ...original, developers: [{ userId: "2", corpId: "c", name: "名字" }, { userId: "1", corpId: "c" }] }], known), []);
    const updated = { ...original, details: "修改后的需求", system: "工厂Q9", status: "进行中", requesters: [{ name: "需求同事" }],
      products: [{ userId: "p" }], developers: [{ userId: "3", corpId: "c" }] };
    const delta = changes([updated], known);
    assert.deepEqual(delta[0]?.change?.fields, ["需求内容", "所属系统", "状态", "需求方", "产品", "开发"]);
    const message = formatWebTasks({ tasks: delta, tableUrl: "https://table.test/", detectedAt: "now" });
    assert.match(message.title, /Web任务更新/);
    assert.match(message.markdown, /已更新：需求内容、所属系统、状态、需求方、产品、开发/);
    assert.equal(message.atAll, false);
    const mixed = formatWebTasks({ tasks: [...delta, ...changes([task("new")], known)], tableUrl: "https://table.test/", detectedAt: "now" });
    assert.match(mixed.title, /Web任务动态/);
    assert.match(mixed.markdown, /新增任务/);
  });
});
