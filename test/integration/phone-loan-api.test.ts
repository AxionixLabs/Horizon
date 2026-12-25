import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { rolePermissions } from "../../src/security/types.js";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createPhoneLoanModule } from "../../src/phone-loans/module.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";
import type { TestPersonnel } from "../../src/release-testing/types.js";
import { startGuestFixture } from "../helpers/asset-guest.js";

const now = new Date("2026-11-30T16:02:00.000Z");
const admin: ApiPrincipal = { kind: "user", id: "admin", roles: ["admin"], groups: [], permissions: rolePermissions(["admin"]) };
const member: ApiPrincipal = { kind: "user", id: "member", roles: ["member"], groups: [], permissions: rolePermissions(["member"]) };
const assetManager: ApiPrincipal = { kind: "user", id: "asset-manager", roles: ["member"], groups: ["asset-admin"],
  permissions: [...rolePermissions(["member"]), "assets:return", "assets:manage"] };
const guest: ApiPrincipal = { kind: "user", id: "guest", roles: ["guest"], groups: [], permissions: rolePermissions(["guest"]) };

function setup(personnel: TestPersonnel[] = []) {
  const templates = new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository(), () => now);
  const service = new PhoneLoanService(new InMemoryPhoneLoanRepository(), templates, () => now,
    { notificationsEnabled: false });
  const runtime = new RelayRuntime();
  runtime.register(createPhoneLoanModule(service, templates, { listPersonnel: async () => personnel }, undefined, () => now));
  const call = async (method: string, path: string, body?: unknown, principal: ApiPrincipal = admin) => {
    const url = new URL(`http://relay.test${path}`);
    const route = runtime.http.resolve(method, url.pathname);
    assert.ok(route, `missing route ${method} ${url.pathname}`);
    return route.handle({ method, url, headers: {}, body, principal });
  };
  return { templates, runtime, call, service };
}

test("POST supports all asset categories with the same optional fields", async () => {
  const { call, runtime } = setup();
  try {
    const created = await call("POST", "/api/v1/management/phone-loans", { brand: "Apple", model: "iPhone" });
    assert.equal(created.status, 201);
    const asset = created.body as { id: string; category: string; systemAssetId: string; version: number };
    assert.equal(asset.category, "phone");
    assert.match(asset.systemAssetId, /^AST-\d{6}$/);

    for (const [index, category] of ["phone", "tablet", "laptop", "accessory"].entries()) {
      const details = { brand: "Apple", model: "iPhone", imei: `35693803564380${index}`, osVersion: "18.0" };
      const body = { category, ...details };
      const response = await call("POST", "/api/v1/management/phone-loans", body);
      assert.equal(response.status, 201, JSON.stringify(body));
      const created = response.body as Record<string, unknown>;
      assert.equal(created.category, category);
      for (const [field, value] of Object.entries(details)) assert.equal(created[field], value, `${category}.${field}`);
      assert.equal("name" in created, false);
    }
    assert.equal((await call("POST", "/api/v1/management/phone-loans", { brand: "X" }, member)).status, 403);
  } finally {
    await runtime.dispose();
  }
});

test("管理端拒绝部分重合的双卡 IMEI，保留原设备资料、版本和号码归属", async () => {
  const { call, runtime, service } = setup();
  const path = "/api/v1/management/phone-loans";
  try {
    const first = "12345678901234", second = "1234567890123456", other = "987654321012345";
    const owner = (await call("POST", path, { imei: `${first} ${second}` })).body as { id: string };
    const target = (await call("POST", path, { imei: other, model: "B" })).body as { id: string };
    const before = (await call("GET", path)).body;
    const duplicate = await call("POST", path, { imei: first });
    const edit = await call("PATCH", `${path}/${target.id}`, { version: 1, model: "C", imei: `${other},${second}` });
    for (const response of [duplicate, edit]) {
      assert.equal(response.status, 409);
      assert.equal((response.body as { field: string }).field, "imei");
    }
    assert.deepEqual((await call("GET", path)).body, before);
    for (const imei of [first, second]) assert.equal((await service.findByImei(imei))?.id, owner.id);
    assert.equal((await service.findByImei(other))?.id, target.id);

    assert.equal((await call("POST", path, { imei: "123" })).status, 201);
    assert.equal((await call("PATCH", `${path}/${target.id}`, { version: 1, imei: "123" })).status, 200);
  } finally {
    await runtime.dispose();
  }
});

test("PATCH keeps category read-only and updates the shared optional fields", async () => {
  const { call, runtime } = setup();
  try {
    const created = (await call("POST", "/api/v1/management/phone-loans",
      { brand: "Apple", model: "iPhone" })).body as { id: string };
    const path = `/api/v1/management/phone-loans/${created.id}`;
    assert.equal((await call("PATCH", path, { version: 1, category: "tablet" })).status, 400);
    const details = { brand: "Apple Inc.", model: "iPhone 16", imei: "356938035643810",
      osVersion: "iOS 19" };
    const updated = await call("PATCH", path, { version: 1, ...details });
    assert.equal(updated.status, 200);
    const updatedBody = updated.body as Record<string, unknown>;
    for (const [field, value] of Object.entries(details)) assert.equal(updatedBody[field], value, `updated.${field}`);
    assert.equal(updatedBody.version, 2);

    const cleared = await call("PATCH", path, { version: 2 });
    assert.equal(cleared.status, 200);
    const clearedBody = cleared.body as Record<string, unknown>;
    for (const field of ["brand", "model", "imei", "osVersion"]) assert.equal(clearedBody[field], undefined, `cleared.${field}`);
    assert.equal(clearedBody.version, 3);
  } finally {
    await runtime.dispose();
  }
});

test("普通成员可查询、借用和导出，资产管理员另可增删改及归还", async () => {
  const { call, runtime } = setup([{ id: "p1", userId: "u1", name: "测试员", enabled: true,
    createdAt: now.toISOString(), updatedAt: now.toISOString() }]);
  const path = "/api/v1/management/phone-loans";
  try {
    const created = await call("POST", path, { model: "One" }, assetManager);
    assert.equal(created.status, 201);
    const first = created.body as { id: string };
    const second = (await call("POST", path, { model: "Two" }, assetManager)).body as { id: string };
    const item = path + "/" + first.id;
    for (const [method, endpoint] of [["POST", path], ["PATCH", item], ["DELETE", path]] as const) {
      assert.deepEqual(runtime.http.resolve(method, endpoint)?.requiredPermissions, ["assets:manage"]);
    }
    for (const actor of [member, assetManager]) {
      const result = await call("GET", path + "?export=1", undefined, actor);
      assert.equal(result.status, 200);
      const flags = result.body as { canBorrow: boolean; canExport: boolean; canReturn: boolean; canManage: boolean };
      assert.equal(flags.canBorrow, true);
      assert.equal(flags.canExport, true);
      assert.equal(flags.canReturn, actor === assetManager);
      assert.equal(flags.canManage, actor === assetManager);
    }
    const edit = { version: 1, model: "Updated" };
    assert.equal((await call("PATCH", item, edit, member)).status, 403);
    assert.equal((await call("PATCH", item, edit, assetManager)).status, 200);
    assert.equal((await call("POST", item + "/borrow", { version: 2, borrowType: "internal", userId: "unknown" }, member)).status, 400);
    assert.equal((await call("POST", item + "/borrow", { version: 2, borrowType: "internal", userId: "u1" }, member)).status, 200);
    assert.equal((await call("POST", item + "/return", { version: 3 }, member)).status, 403);
    assert.equal((await call("POST", item + "/return", { version: 3 }, assetManager)).status, 200);
    assert.equal((await call("DELETE", path, { ids: [first.id] }, member)).status, 403);
    const deleted = await call("DELETE", path, { ids: [first.id, second.id] }, assetManager);
    assert.equal(deleted.status, 200);
    assert.deepEqual((deleted.body as { deletedIds: string[] }).deletedIds.sort(), [first.id, second.id].sort());
    const listed = await call("GET", path, undefined, member);
    assert.equal((listed.body as { total: number }).total, 0);
  } finally {
    await runtime.dispose();
  }
});

test("GET keeps the four-category filter and honors pageSize 20/50/100", async () => {
  const { call, runtime } = setup();
  try {
    for (let index = 0; index < 22; index += 1) {
      assert.equal((await call("POST", "/api/v1/management/phone-loans", { model: `M${index}` })).status, 201);
    }
    const page = await call("GET", "/api/v1/management/phone-loans?page=1&category=phone");
    assert.equal(page.status, 200);
    const first = page.body as { devices: unknown[]; total: number; pageSize: number };
    assert.equal(first.total, 22);
    assert.equal(first.devices.length, 20);
    assert.equal(first.pageSize, 20);
    const fifty = await call("GET", "/api/v1/management/phone-loans?pageSize=50&category=phone");
    assert.equal((fifty.body as { pageSize: number }).pageSize, 50);
    assert.equal((fifty.body as { devices: unknown[] }).devices.length, 22);
    const hundred = await call("GET", "/api/v1/management/phone-loans?pageSize=100&category=phone");
    assert.equal((hundred.body as { pageSize: number }).pageSize, 100);
    assert.equal((hundred.body as { devices: unknown[] }).devices.length, 22);
    const combo = await call("GET", "/api/v1/management/phone-loans?page=2&pageSize=20&category=phone");
    assert.equal((combo.body as { devices: unknown[] }).devices.length, 2);
    const beyond = await call("GET", "/api/v1/management/phone-loans?page=2&pageSize=50&category=phone");
    assert.equal((beyond.body as { devices: unknown[] }).devices.length, 0);
    assert.equal((beyond.body as { total: number }).total, 22);
    assert.equal((await call("GET", "/api/v1/management/phone-loans?pageSize=30")).status, 400);
    const review = await call("GET", "/api/v1/management/phone-loans?category=tablet");
    assert.equal((review.body as { total: number }).total, 0);
    const byStatus = await call("GET", "/api/v1/management/phone-loans?status=idle");
    assert.equal((byStatus.body as { total: number }).total, 22);
  } finally {
    await runtime.dispose();
  }
});

test("GET accepts repeated and comma filters, ANDs fields and matches fuzzy user names", async () => {
  const people: TestPersonnel[] = [{ id: "p1", name: "张三", userId: "u1", enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }];
  const { call, runtime } = setup(people);
  try {
    const first = (await call("POST", "/api/v1/management/phone-loans",
      { brand: "Apple", model: "iPhone" })).body as { id: string };
    await call("POST", "/api/v1/management/phone-loans", { brand: "Samsung", model: "Galaxy" });
    await call("POST", `/api/v1/management/phone-loans/${first.id}/borrow`,
      { version: 1, borrowType: "internal", userId: "u1" });

    const query = async (search: string) => (await call("GET",
      `/api/v1/management/phone-loans?${search}`)).body as {
      devices: Array<{ userName?: string }>; total: number; pageSize: number;
    };
    const byName = await query("keyword=%E5%BC%A0");
    assert.equal(byName.total, 1);
    assert.equal(byName.devices[0]?.userName, "张三");
    assert.equal((await query("keyword=phon")).total, 1);
    assert.equal((await query("userId=u1&userId=u2")).total, 1);
    assert.equal((await query("status=available&status=borrowed")).total, 2);
    assert.equal((await query("status=available,overdue")).total, 1);
    assert.equal((await query("category=phone&category=tablet")).total, 2);
    assert.equal((await query("category=phone,tablet")).total, 2);
    assert.equal((await query("borrowType=internal&borrowType=external")).total, 1);
    assert.equal((await query("category=phone&status=borrowed&userId=u1")).total, 1);
    assert.equal((await query("category=tablet")).total, 0);
  } finally {
    await runtime.dispose();
  }
});

test("borrow/return and P02 template routes keep the agreed contract", async () => {
  const { call, runtime } = setup();
  try {
    const created = (await call("POST", "/api/v1/management/phone-loans",
      { brand: "Apple", model: "iPhone" })).body as { id: string };
    const base = `/api/v1/management/phone-loans/${created.id}`;
    const borrowed = await call("POST", `${base}/borrow`,
      { version: 1, borrowType: "external", userId: "u1", dueDate: "2026-12-03" });
    assert.equal(borrowed.status, 200);
    assert.equal((borrowed.body as { borrowType: string }).borrowType, "external");
    const other = (await call("POST", "/api/v1/management/phone-loans", { model: "iPhone 2" })).body as { id: string };
    const invalid = await call("POST", `/api/v1/management/phone-loans/${other.id}/borrow`,
      { version: 1, borrowType: "internal", userId: "u1", dueDate: "2026-12-03" });
    assert.equal(invalid.status, 400);
    const returned = await call("POST", `${base}/return`, { version: 2 });
    assert.equal(returned.status, 200);
    assert.equal((returned.body as { userId?: string }).userId, undefined);

    const second = (await call("POST", "/api/v1/management/phone-loans", { model: "iPhone 3" })).body as { id: string };
    const borrowedSecond = await call("POST", `/api/v1/management/phone-loans/${second.id}/borrow`,
      { version: 1, borrowType: "external", userId: "u1", dueDate: "2026-12-03" });
    assert.equal(borrowedSecond.status, 200);
    const secondBase = `/api/v1/management/phone-loans/${second.id}`;
    assert.equal((await call("POST", `${secondBase}/extend`, { version: 2, dueDate: "2026-12-10" }, member)).status, 403);
    const extended = await call("POST", `${secondBase}/extend`, { version: 2, dueDate: "2026-12-10" }, assetManager);
    assert.equal(extended.status, 200);
    assert.equal((extended.body as { dueDate?: string }).dueDate, "2026-12-10");
    assert.equal((await call("POST", `${secondBase}/extend`, { version: 3, dueDate: "2026-12-09" }, assetManager)).status, 400);

    const templatesPath = "/api/v1/management/asset-notification-templates";
    const page = await call("GET", templatesPath);
    assert.equal(page.status, 200);
    const body = page.body as {
      templates: Array<{ key: string; title: string; body: string }>;
      frequency: { mode: string; n: number };
      channel: { groupReady: boolean };
      canManage: boolean;
    };
    assert.deepEqual(body.templates.map(template => template.key), ["loan", "overdue"]);
    assert.deepEqual(body.frequency, { mode: "off", n: 3 });
    assert.deepEqual(body.channel, { groupReady: false });
    assert.equal(body.canManage, true);

    const loan = body.templates[0]!;
    const saved = await call("PUT", `${templatesPath}/loan`, { title: loan.title, body: loan.body });
    assert.equal(saved.status, 200);
    const savedBody = saved.body as { templates: Array<{ key: string; updatedAt?: string }> };
    assert.ok(savedBody.templates.find(template => template.key === "loan")?.updatedAt);
    assert.equal((await call("PUT", `${templatesPath}/loan`, { title: "标题", body: "缺变量" })).status, 400);
    assert.equal(runtime.http.resolve("PUT", `${templatesPath}/borrow`), undefined);
  } finally {
    await runtime.dispose();
  }
});

test("visitor accounts can list and borrow assets, export data, and cannot return or manage records", async () => {
  const people: TestPersonnel[] = [{ id: "p1", name: "访客测试人", userId: "u1", enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }];
  const { call, runtime } = setup(people);
  try {
    const created = (await call("POST", "/api/v1/management/phone-loans", { model: "Visitor device" })).body as { id: string };
    const listRoute = runtime.http.resolve("GET", "/api/v1/management/phone-loans");
    const borrowRoute = runtime.http.resolve("POST", `/api/v1/management/phone-loans/${created.id}/borrow`);
    const returnRoute = runtime.http.resolve("POST", `/api/v1/management/phone-loans/${created.id}/return`);
    const createRoute = runtime.http.resolve("POST", "/api/v1/management/phone-loans");
    assert.deepEqual(listRoute?.requiredPermissions, ["assets:read"]);
    assert.equal(listRoute?.guestAllowed, true);
    assert.deepEqual(borrowRoute?.requiredPermissions, ["assets:borrow"]);
    assert.equal(borrowRoute?.guestAllowed, true);
    assert.deepEqual(returnRoute?.requiredPermissions, ["assets:return"]);
    assert.equal(returnRoute?.guestAllowed, false);
    assert.deepEqual(createRoute?.requiredPermissions, ["assets:manage"]);

    const listed = await call("GET", "/api/v1/management/phone-loans", undefined, guest);
    assert.equal(listed.status, 200);
    assert.equal((listed.body as { canManage: boolean; canBorrow: boolean }).canManage, false);
    assert.equal((listed.body as { canBorrow: boolean; canReturn: boolean; canExport: boolean }).canBorrow, true);
    assert.equal((listed.body as { canReturn: boolean }).canReturn, false);
    assert.equal((listed.body as { canExport: boolean }).canExport, true);
    assert.deepEqual((listed.body as { personnel: Array<{ id: string; userId: string }> }).personnel, [{ id: "p1", name: "访客测试人", userId: "u1", enabled: true }]);

    const borrowed = await call("POST", `/api/v1/management/phone-loans/${created.id}/borrow`,
      { version: 1, borrowType: "internal", userId: "u1" }, guest);
    assert.equal(borrowed.status, 200);
    const returned = await call("POST", `/api/v1/management/phone-loans/${created.id}/return`, { version: 2 }, guest);
    assert.equal(returned.status, 403);
    assert.equal((await call("GET", "/api/v1/management/phone-loans?export=1", undefined, guest)).status, 200);
    assert.equal((await call("GET", "/api/v1/management/phone-loans?export=1", undefined,
      { ...guest, permissions: ["assets:read"] })).status, 403);
    assert.equal((await call("POST", `/api/v1/management/phone-loans/${created.id}/return`, { version: 2 }, member)).status, 403);
    assert.equal((await call("POST", "/api/v1/management/phone-loans", { model: "denied" }, guest)).status, 403);
  } finally {
    await runtime.dispose();
  }
});

test("anonymous asset sessions enforce the permission boundary over HTTP and expire on logout", async t => {
  const { base, available, close } = await startGuestFixture();
  t.after(close);
  const path = "/api/v1/management/phone-loans";
  const entry = base + "/api/v1/auth/guest";
  assert.equal((await fetch(base + path)).status, 401);
  assert.equal((await fetch(entry, { method: "POST", headers: { origin: "https://other.example" } })).status, 403);
  const visit = await fetch(entry, { method: "POST" });
  assert.equal(visit.status, 200);
  const issued = visit.headers.get("set-cookie")!;
  assert.match(issued, /HttpOnly; SameSite=Strict/);
  const headers = { cookie: issued.split(";")[0]!, "content-type": "application/json" };
  const request = (route: string, method = "GET", body?: unknown) =>
    fetch(base + route, { method, headers, body: JSON.stringify(body) });
  const me = await (await request("/api/v1/auth/me")).json();
  assert.deepEqual(me.user.roles, ["guest"]);
  assert.deepEqual(me.permissions.sort(), ["assets:borrow", "assets:export", "assets:read"]);
  const item = path + "/" + available.id;
  const input = { version: available.version, borrowType: "internal", userId: "test-user" };
  assert.equal((await request(item + "/borrow", "POST", { ...input, userId: "unknown" })).status, 400);
  const borrowed = await request(item + "/borrow", "POST", input);
  assert.equal(borrowed.status, 200);
  const saved = await borrowed.json();
  assert.equal(saved.userId, input.userId);
  assert.equal((await request(item + "/return", "POST", { version: saved.version })).status, 403);
  for (const [method, route] of [
    ["POST", path], ["DELETE", path], ["PATCH", item], ["GET", path + "/status"],
    ["GET", "/api/v1/management/board"], ["GET", "/api/v1/management/device-asset-clients"],
    ["PUT", "/api/v1/management/device-asset-clients"], ["GET", "/api/v1/management/asset-notification-templates"],
    ["PUT", "/api/v1/management/asset-notification-templates/loan"], ["GET", "/api/v1/auth/users"],
    ["GET", "/api/v1/auth/groups"], ["POST", "/api/v1/auth/password"],
  ] as const) assert.equal((await request(route, method)).status, 403, method + " " + route);
  const exportPage = await request(path + "?export=1&keyword=Guest%20Phone%20A");
  assert.equal(exportPage.status, 200);
  const result = await exportPage.json();
  assert.deepEqual(result.devices, [saved]);
  assert.deepEqual(result.personnel, [{ id: "tester", name: "资产测试员", userId: "test-user", enabled: true }]);
  assert.equal((await request("/api/v1/auth/logout", "POST")).status, 204);
  assert.equal((await request(path)).status, 401);
});

test("资产管理员可以读取和保存资产通知模板，普通成员没有权限", async () => {
  const { call, runtime } = setup();
  const path = "/api/v1/management/asset-notification-templates";
  try {
    for (const [method, endpoint] of [["GET", path], ["PUT", path + "/loan"]] as const) {
      const route = runtime.http.resolve(method, endpoint);
      assert.equal(route?.access, "authenticated");
      assert.deepEqual(route.requiredPermissions, ["assets:manage"]);
      const service: ApiPrincipal = { ...assetManager, kind: "service" };
      assert.equal((await call(method, endpoint, {}, service)).status, 403);
    }
    assert.equal((await call("GET", path, undefined, member)).status, 403);
    const page = await call("GET", path, undefined, assetManager);
    assert.equal(page.status, 200);
    const settings = page.body as { canManage: boolean; templates: Array<{ key: string; body: string }> };
    assert.equal(settings.canManage, true);
    assert.deepEqual(settings.templates.map(t => t.key), ["loan", "overdue"]);
    for (const template of settings.templates) {
      const changes = { title: "资产管理员录入", body: template.body };
      assert.equal((await call("PUT", path + "/" + template.key, changes, member)).status, 403);
      const saved = await call("PUT", path + "/" + template.key, changes, assetManager);
      assert.equal(saved.status, 200);
    }
    const refreshed = await call("GET", path, undefined, assetManager);
    assert.equal(refreshed.status, 200);
    const updated = refreshed.body as { templates: Array<{ title: string }> };
    assert.deepEqual(updated.templates.map(t => t.title), ["资产管理员录入", "资产管理员录入"]);
  } finally {
    await runtime.dispose();
  }
});
