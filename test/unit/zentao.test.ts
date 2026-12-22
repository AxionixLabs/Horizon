import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ZentaoClient } from "../../src/reporting/zentao.js";

const settings = { baseUrl: "http://zentao.test/zentao/", token: "PRIVATE_TEST_TOKEN" };
function response(value: unknown): Response { return new Response(JSON.stringify(value)); }
function item(overrides: Record<string, unknown> = {}) {
  return { id: 1, product: 1, title: "标题", pri: "1", status: "active", assignedTo: { realname: "张三", account: "zhang" },
    openedDate: "2026-09-18 12:00:00", ...overrides };
}

describe("ZenTao connector", () => {
  it("renews login tokens on each collection and uses them only in the request header", async () => {
    let logins = 0;
    const client = new ZentaoClient({ ...settings, account: "test-user", password: "test-password" }, async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/users/login")) {
        logins++;
        assert.equal(init?.method, "POST");
        assert.equal(init?.redirect, "error");
        assert.deepEqual(JSON.parse(String(init?.body)), { account: "test-user", password: "test-password" });
        return response({ status: "success", token: `session-${logins}` });
      }
      assert.equal(new Headers(init?.headers).get("token"), `session-${logins}`);
      assert.doesNotMatch(url.href, /test-password|session-/);
      return response({ status: "success", products: [{ id: 1, name: "Studio" }] });
    });
    await client.authenticate();
    await client.products(["Studio"]);
    await client.authenticate();
    await client.products(["Studio"]);
    assert.equal(logins, 2);
    for (const request of [
      async () => response({ status: "fail", message: "test-password" }),
      async () => new Response("test-password", { status: 401 }),
      async () => new Response("test-password"),
      async () => { throw new Error("test-password"); },
    ]) await assert.rejects(new ZentaoClient({ ...settings, account: "test-user", password: "test-password" }, request).authenticate(),
      (error: unknown) => { assert(error instanceof Error); assert.doesNotMatch(error.message, /test-password/); return true; });
  });
  it("resolves exact product names or IDs across pages without matching a similarly named product", async () => {
    let requests = 0;
    const client = new ZentaoClient(settings, async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/zentao/api.php/v2/products");
      assert.equal(new Headers(init?.headers).get("token"), settings.token);
      assert.equal(url.searchParams.get("browseType"), "all");
      assert.equal(url.searchParams.get("orderBy"), "id_asc");
      assert.equal(init?.redirect, "error");
      requests++;
      return response({ status: "success", pager: { pageTotal: 2 }, products: url.searchParams.get("pageID") === "1"
        ? [{ id: "1", name: "Studio" }, { id: "2", name: "NCC" }]
        : [{ id: "2", name: "NCC" }, { id: "3", name: "NEEWER Home" }, { id: "4", name: "Studio Pro" }] });
    });
    assert.deepEqual(await client.products([" studio ", "2", "Neewer Home", "NCC"]), [
      { id: 1, name: "Studio" }, { id: 2, name: "NCC" }, { id: 3, name: "NEEWER Home" },
    ]);
    assert.equal(requests, 2);
    await assert.rejects(client.products(["Stud"]), /uniquely resolve/);
    const duplicate = new ZentaoClient(settings, async () => response({ status: "success",
      products: [{ id: 1, name: "Studio" }, { id: 2, name: "STUDIO" }] }));
    await assert.rejects(duplicate.products(["Studio"]), /uniquely resolve/);
  });

  it("retains dates, status and resolution and removes deleted bugs", async () => {
    const client = new ZentaoClient(settings, async () => response({ status: "success", bugs: [item(),
      item({ id: 2, pri: 0, assignedTo: "", status: "resolved", resolution: "fixed", resolvedDate: "2026-09-18 16:00:00" }),
      item({ id: 3, assignedTo: { account: "lisi" }, closedDate: "2026-09-18T09:00:00Z" }),
      item({ id: 4, assignedTo: { name: "王五", account: "wang" } }), item({ id: 5, assignedTo: "zhao" }), item({ id: 6, deleted: "1" })] }));
    const bugs = await client.bugs(1);
    assert.equal(bugs.length, 5);
    assert.equal(bugs[0]?.priority, 1);
    assert.equal(bugs[0]?.owner, "张三");
    assert.equal(bugs[1]?.resolution, "fixed");
    assert.equal(bugs[1]?.priority, 0);
    assert.equal(bugs[1]?.resolvedAt, Date.parse("2026-09-18T08:00:00Z"));
    assert.equal(bugs[2]?.owner, "lisi");
    assert.equal(bugs[3]?.owner, "王五");
    assert.equal(bugs[3]?.ownerAccount, "wang");
    assert.equal(bugs[4]?.owner, "zhao");
  });

  it("handles APIs without pager metadata and fails on a repeated page", async () => {
    let calls = 0;
    const fullPage = Array.from({ length: 1000 }, (_, index) => item({ id: index + 1 }));
    const client = new ZentaoClient(settings, async () => {
      calls++;
      return response({ status: "success", bugs: calls === 1 ? fullPage : [item({ id: 1001 })] });
    });
    assert.equal((await client.bugs(1)).length, 1001);
    const stuck = new ZentaoClient(settings, async () => response({ status: "success", bugs: fullPage }));
    await assert.rejects(stuck.bugs(1), /no progress/);
  });

  it("rejects API failures and malformed records without leaking remote bodies or credentials", async () => {
    for (const value of [null, { status: "fail", message: settings.token }, { status: "success", bugs: {} },
      { status: "success", bugs: [null] }, { status: "success", bugs: [item({ id: 0 })] },
      { status: "success", bugs: [item({ product: 2 })] }, { status: "success", bugs: [item({ status: "unknown" })] },
      { status: "success", bugs: [item({ openedDate: "" })] },
      { status: "success", bugs: [], pager: { pageTotal: 99999 } }]) {
      const client = new ZentaoClient(settings, async () => response(value));
      await assert.rejects(client.bugs(1), (error: unknown) => {
        assert(error instanceof Error);
        assert.doesNotMatch(error.message, /PRIVATE_TEST_TOKEN/);
        return true;
      });
    }
    for (const request of [
      async () => new Response("bad-json"),
      async () => new Response(settings.token, { status: 401 }),
      async () => { throw new Error(settings.token); },
    ]) await assert.rejects(new ZentaoClient(settings, request).bugs(1), (error: unknown) => {
      assert(error instanceof Error);
      assert.doesNotMatch(error.message, /PRIVATE_TEST_TOKEN/);
      return true;
    });
  });

  it("lists ZenTao users with account and realname for the asset whitelist picker", async () => {
    const client = new ZentaoClient(settings, async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/zentao/api.php/v2/users");
      assert.equal(new Headers(init?.headers).get("token"), settings.token);
      return response({ status: "success", users: [
        { id: 1, account: "Zhang", realname: "张三" },
        { id: 2, account: "zhang", realname: "张三重复项" },
        { id: 3, account: "lisi", realname: "李四" },
        { id: 4, account: "", realname: "无账号" },
        { id: 5, account: "wang", realname: "" },
        { id: 6, account: "gone", realname: "已删除", deleted: "1" },
      ] });
    });
    assert.deepEqual(await client.users(), [
      { account: "lisi", realname: "李四" },
      { account: "zhang", realname: "张三" },
    ]);
  });
});
