import assert from "node:assert/strict";
import { test } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { SecurityService } from "../../src/security/service.js";
import { rolePermissions } from "../../src/security/types.js";
import { DeviceAssetClientService } from "../../src/device-assets/client-service.js";
import { InMemoryDeviceAssetClientSettingsRepository } from "../../src/device-assets/client-repository.js";
import { createDeviceAssetsModule } from "../../src/device-assets/module.js";
import { InMemoryDeviceSerialRepository } from "../../src/device-assets/repository.js";
import { DeviceAssetService } from "../../src/device-assets/service.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";

const now = new Date("2026-12-12T02:00:00.000Z");
const OK = { "x-client-account": "zhangsan" };
const security = new SecurityService(loadAuthConfig({}));
const member: ApiPrincipal = { kind: "user", id: "member", roles: ["member"], groups: [], permissions: rolePermissions(["member"]) };
const assetManager: ApiPrincipal = { ...member, id: "user-admin", username: "asset-admin",
  groups: ["asset-admin"], permissions: [...member.permissions, "assets:manage"] };

async function setup(accounts = ["zhangsan"], zentaoUsers?: () => Promise<readonly { account: string; realname: string }[]>,
  personnel: readonly { userId: string; name: string }[] = []) {
  const serials = new InMemoryDeviceSerialRepository();
  const loans = new PhoneLoanService(
    new InMemoryPhoneLoanRepository(),
    new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository(), () => now),
    () => now,
    { notificationsEnabled: false },
    serials,
  );
  const runtime = new RelayRuntime();
  const clients = new DeviceAssetClientService(new InMemoryDeviceAssetClientSettingsRepository());
  if (accounts.length) await clients.update({ accounts, revision: 0 }, "test-setup");
  runtime.register(createDeviceAssetsModule(
    new DeviceAssetService(loans, serials, async () => personnel),
    clients, zentaoUsers,
  ));
  const call = async (method: string, path: string, body?: unknown,
    headers: Record<string, string> = OK, principal?: ApiPrincipal) => {
    const url = new URL(`http://relay.test${path}`);
    const route = runtime.http.resolve(method, url.pathname);
    assert.ok(route, `missing route ${method} ${url.pathname}`);
    const rejected = security.authorize(principal, route) ?? route.authorize?.(headers);
    if (rejected) return rejected;
    return route.handle({ method, url, headers, body, ...(principal ? { principal } : {}) });
  };
  return { runtime, loans, serials, call };
}

test("report 创建资产，IMEI 与序列号命中时返回 409", async () => {
  const { runtime, call } = await setup();
  try {
    const created = await call("POST", "/device-assets/report", {
      serial: "a50a63e5", brand: "Xiaomi", model: "25019PNF3C",
      imei: "356938035643809", osVersion: "17",
    });
    assert.equal(created.status, 201);
    const asset = created.body as { id: string; systemAssetId: string; imei: string };
    assert.match(asset.systemAssetId, /^AST-\d{6}$/);
    assert.equal(asset.imei, "356938035643809");

    assert.equal((await call("POST", "/device-assets/report", { imei: "356938035643809" })).status, 409);
    assert.equal((await call("POST", "/device-assets/report", { serial: "a50a63e5" })).status, 409);

    const found = await call("GET", "/device-assets/lookup?imei=356938035643809");
    assert.equal(found.status, 200);
    assert.equal((found.body as { id: string }).id, asset.id);
    assert.equal((found.body as { imei: string }).imei, "356938035643809");
    assert.equal("count" in (found.body as object), false);
    assert.equal("matches" in (found.body as object), false);

    const missing = await call("GET", "/device-assets/lookup?imei=999999999999999");
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { error: "未找到该 IMEI 对应的资产" });
  } finally {
    await runtime.dispose();
  }
});

test("并发上报同一 IMEI 只创建一条资产，另一次返回 409", async () => {
  const { runtime, call, loans } = await setup();
  try {
    const imei = "356938035643809";
    const responses = await Promise.all(["A", "B"].map(model => call("POST", "/device-assets/report", { model, imei })));
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    const created = responses.find(response => response.status === 201)!.body as { id: string };
    assert.equal((await loans.list()).total, 1);
    const found = await call("GET", `/device-assets/lookup?imei=${imei}`);
    assert.equal(found.status, 200);
    assert.equal((found.body as { id: string }).id, created.id);
  } finally {
    await runtime.dispose();
  }
});

test("删除资产后释放序列号映射，同一序列号可以重新上报", async () => {
  const { runtime, call, loans, serials } = await setup();
  const serial = "delete-serial-001";
  try {
    const created = await call("POST", "/device-assets/report", {
      serial, brand: "Xiaomi", model: "25019PNF3C",
    });
    assert.equal(created.status, 201);
    const asset = created.body as { id: string };
    assert.equal(await serials.find(serial), asset.id);

    await loans.remove([asset.id]);
    assert.equal(await serials.find(serial), undefined);

    const recreated = await call("POST", "/device-assets/report", {
      serial, brand: "Xiaomi", model: "25019PNF3C",
    });
    assert.equal(recreated.status, 201);
    assert.notEqual((recreated.body as { id: string }).id, asset.id);
  } finally {
    await runtime.dispose();
  }
});

test("report 参数与账号校验", async () => {
  const { runtime, call } = await setup();
  try {
    assert.equal((await call("POST", "/device-assets/report", {}, {})).status, 400);
    assert.equal((await call("POST", "/device-assets/report", {}, { "x-client-account": "nobody" })).status, 403);
    assert.equal((await call("POST", "/device-assets/report", { serial: "a" })).status, 400);
    assert.equal((await call("POST", "/device-assets/report", { category: "tablet" })).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup")).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup?model=x")).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup?imei=123")).status, 400);
  } finally {
    await runtime.dispose();
  }
});

test("return 按 404 / 409 / 412 / 200 返回", async () => {
  const { runtime, loans, call } = await setup();
  try {
    assert.equal((await call("POST", "/device-assets/not-exist/return", { version: 1 })).status, 404);

    const created = (await call("POST", "/device-assets/report", { model: "25019PNF3C" })).body as { id: string };
    assert.equal((await call("POST", `/device-assets/${created.id}/return`, { version: 1 })).status, 409);

    await loans.borrow(created.id, { version: 1, borrowType: "external", userId: "lisi", dueDate: "2026-12-20" }, "admin");
    assert.equal((await call("POST", `/device-assets/${created.id}/return`, { version: 1 })).status, 412);

    const done = await call("POST", `/device-assets/${created.id}/return`, { version: 2 });
    assert.equal(done.status, 200);
    assert.equal((done.body as { userId?: string }).userId, undefined);
    assert.equal((done.body as { version: number }).version, 3);

    const repeatedAfter = await call("POST", `/device-assets/${created.id}/return`, { version: 3 });
    assert.equal(repeatedAfter.status, 200);
    assert.equal((repeatedAfter.body as { userId?: string }).userId, undefined);
    assert.equal((repeatedAfter.body as { version: number }).version, 3);

    const repeatedBefore = await call("POST", `/device-assets/${created.id}/return`, { version: 2 });
    assert.equal(repeatedBefore.status, 200);
    assert.equal((repeatedBefore.body as { userId?: string }).userId, undefined);
    assert.equal((repeatedBefore.body as { version: number }).version, 3);
  } finally {
    await runtime.dispose();
  }
});

test("CORS 与预检", async () => {
  const { runtime, call } = await setup();
  try {
    const preflight = await call("OPTIONS", "/device-assets/report", undefined, { origin: "http://10.0.80.5:5173" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers?.["access-control-allow-origin"], "*");

    const ok = await call("GET", "/device-assets/lookup?imei=356938035643809");
    assert.equal(ok.headers?.["access-control-allow-origin"], "*");

    const denied = await call("GET", "/device-assets/lookup?imei=1", undefined, { "x-client-account": "nobody" });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers?.["access-control-allow-origin"], "*");
  } finally {
    await runtime.dispose();
  }
});

test("multi-IMEI phones match either number for lookup and duplicate checks", async () => {
  const { runtime, loans, call } = await setup();
  try {
    const existing = await loans.create({ category: "phone", brand: "华为", model: "Mate 20 X",
      imei: "865129040420714 865129040438971" }, "admin");

    for (const imei of ["865129040420714", "865129040438971"]) {
      const found = await call("GET", `/device-assets/lookup?imei=${imei}`);
      assert.equal(found.status, 200);
      assert.equal((found.body as { id: string }).id, existing.id);

      const duplicated = await call("POST", "/device-assets/report", { imei });
      assert.equal(duplicated.status, 409);
    }
  } finally {
    await runtime.dispose();
  }
});

test("lookup resolves the borrower userId to the personnel name and drops retired internalUse", async () => {
  const { runtime, loans, call } = await setup(["zhangsan"], undefined, [
    { userId: "110517211537620058", name: "陈仕奇" },
    { userId: "u-other", name: "其他用户" },
  ]);
  try {
    const created = await call("POST", "/device-assets/report", {
      imei: "356938035643809", brand: "google", model: "Pixel 9", internalUse: "资产首次登记",
    });
    assert.equal(created.status, 201);
    const asset = created.body as { id: string; version: number };
    assert.equal("internalUse" in (created.body as object), false);

    await loans.borrow(asset.id, { version: asset.version, borrowType: "internal", userId: "110517211537620058" }, "admin");
    const found = await call("GET", "/device-assets/lookup?imei=356938035643809");
    assert.equal(found.status, 200);
    const body = found.body as { userId?: string; userName?: string; borrowType?: string; internalUse?: string };
    assert.equal(body.userId, "110517211537620058");
    assert.equal(body.userName, "陈仕奇");
    assert.equal(body.borrowType, "internal");
    assert.equal(body.internalUse, undefined);
  } finally {
    await runtime.dispose();
  }
});

test("business errors return their message directly in the response body", async () => {
  const { runtime, loans, call } = await setup();
  try {
    const missingAccount = await call("POST", "/device-assets/report", {}, {});
    assert.equal(missingAccount.status, 400);
    assert.deepEqual(missingAccount.body, { error: "缺少客户端账号标识" });

    const unknownAccount = await call("POST", "/device-assets/report", {}, { "x-client-account": "nobody" });
    assert.equal(unknownAccount.status, 403);
    assert.deepEqual(unknownAccount.body, { error: "客户端账号未授权" });

    const badSerial = await call("POST", "/device-assets/report", { serial: "a" });
    assert.equal(badSerial.status, 400);
    assert.deepEqual(badSerial.body, { error: "序列号需为 4–64 位，只能包含字母、数字及 . _ : -" });

    const badCategory = await call("POST", "/device-assets/report", { category: "tablet" });
    assert.equal(badCategory.status, 400);
    assert.deepEqual(badCategory.body, { error: "设备资产接口仅支持手机类别" });

    const badBrand = await call("POST", "/device-assets/report", { brand: 123 });
    assert.equal(badBrand.status, 400);
    assert.deepEqual(badBrand.body, { error: "品牌格式不正确" });

    const longModel = await call("POST", "/device-assets/report", { model: "x".repeat(201) });
    assert.equal(longModel.status, 400);
    assert.deepEqual(longModel.body, { error: "型号不能超过 200 个字符" });

    const missingQuery = await call("GET", "/device-assets/lookup");
    assert.equal(missingQuery.status, 400);
    assert.deepEqual(missingQuery.body, { error: "请提供有效的 IMEI（14–16 位数字）" });

    const created = await call("POST", "/device-assets/report", { model: "25019PNF3C", imei: "356938035643809" });
    const duplicate = await call("POST", "/device-assets/report", { imei: "356938035643809" });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { error: "该 IMEI 对应的设备已存在，请勿重复上报" });

    const notFound = await call("POST", "/device-assets/not-exist/return", { version: 1 });
    assert.equal(notFound.status, 404);
    assert.deepEqual(notFound.body, { error: "资产不存在" });

    const asset = created.body as { id: string };
    const notBorrowed = await call("POST", `/device-assets/${asset.id}/return`, { version: 1 });
    assert.equal(notBorrowed.status, 409);
    assert.deepEqual(notBorrowed.body, { error: "该设备当前未处于借出状态，无法归还" });

    await loans.borrow(asset.id, { version: 1, borrowType: "internal", userId: "lisi" }, "admin");
    const staleVersion = await call("POST", `/device-assets/${asset.id}/return`, { version: 1 });
    assert.equal(staleVersion.status, 412);
    assert.deepEqual(staleVersion.body, { error: "设备信息已变化，请重新查询最新版本后再试" });
  } finally {
    await runtime.dispose();
  }
});

test("资产管理员可维护设备资产接口白名单并立即生效", async () => {
  const { runtime, call } = await setup(["zhangsan"]);
  const path = "/api/v1/management/device-asset-clients";
  const principal = assetManager;
  try {
    for (const method of ["GET", "PUT"]) {
      const route = runtime.http.resolve(method, path);
      assert.equal(route?.access, "authenticated");
      assert.deepEqual(route?.requiredPermissions, ["assets:manage"]);
      assert.equal((await call(method, path, { accounts: [], revision: 1 }, {}, member)).status, 403);
    }
    const before = await call("GET", path, undefined, {}, principal);
    assert.equal(before.status, 200);
    const beforeBody = before.body as { accounts: string[]; realnames: Record<string, string>;
      revision: number; updatedBy: string };
    assert.deepEqual(beforeBody.accounts, ["zhangsan"]);
    assert.deepEqual(beforeBody.realnames, {});
    assert.equal(beforeBody.revision, 1);
    assert.equal(beforeBody.updatedBy, "test-setup");
    assert.equal((await call("GET", "/device-assets/lookup?imei=356938035643809", undefined,
      { "x-client-account": "lisi" })).status, 403);

    const saved = await call("PUT", path, { accounts: ["lisi", " LISI ", "ZhangSan"],
      realnames: { lisi: "李四", zhangsan: "张三" }, revision: 1 }, {}, principal);
    assert.equal(saved.status, 200);
    const savedBody = saved.body as { accounts: string[]; realnames: Record<string, string>;
      revision: number; updatedAt: string; updatedBy: string };
    assert.deepEqual(savedBody.accounts, ["lisi", "zhangsan"]);
    assert.deepEqual(savedBody.realnames, { lisi: "李四", zhangsan: "张三" });
    assert.equal(savedBody.revision, 2);
    assert.equal(savedBody.updatedBy, "asset-admin");
    assert.equal(Number.isNaN(Date.parse(savedBody.updatedAt)), false);

    const lisi = await call("GET", "/device-assets/lookup?imei=356938035643809", undefined, { "x-client-account": "lisi" });
    assert.equal(lisi.status, 404);
    assert.deepEqual(lisi.body, { error: "未找到该 IMEI 对应的资产" });
    assert.equal((await call("GET", "/device-assets/lookup?imei=356938035643809", undefined,
      { "x-client-account": "wangwu" })).status, 403);

    const stale = await call("PUT", path, { accounts: ["only"], revision: 1 }, {}, principal);
    assert.equal(stale.status, 409);
    assert.deepEqual(stale.body, { error: "白名单已被其他人修改，请刷新后重新编辑" });
    const invalid = await call("PUT", path, { accounts: "lisi", revision: 2 }, {}, principal);
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { error: "客户端账号列表格式无效" });

    const cleared = await call("PUT", path, { accounts: [], revision: 2 }, {}, principal);
    assert.equal(cleared.status, 200);
    assert.deepEqual((cleared.body as { accounts: string[] }).accounts, []);
    assert.equal((await call("GET", "/device-assets/lookup?imei=356938035643809", undefined,
      { "x-client-account": "lisi" })).status, 403);
  } finally {
    await runtime.dispose();
  }
});

test("接口白名单可以读取禅道用户账号和中文名", async () => {
  const users = [{ account: "lisi", realname: "李四" }, { account: "zhangsan", realname: "张三" }];
  const { runtime, call } = await setup([], async () => users);
  const path = "/api/v1/management/device-asset-clients/zentao-users";
  const principal = assetManager;
  try {
    const route = runtime.http.resolve("GET", path);
    assert.equal(route?.access, "authenticated");
    assert.deepEqual(route?.requiredPermissions, ["assets:manage"]);
    assert.equal((await call("GET", path, undefined, {}, member)).status, 403);
    const result = await call("GET", path, undefined, {}, principal);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { users });

    const unconfigured = await setup();
    assert.equal(unconfigured.runtime.http.resolve("GET", path)?.access, "authenticated");
    const unavailable = await unconfigured.call("GET", path, undefined, {}, principal);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(unavailable.body, { error: "未配置禅道用户目录，暂时无法选择禅道用户" });
    await unconfigured.runtime.dispose();

    const failing = await setup([], async () => { throw new Error("secret upstream detail"); });
    const failed = await failing.call("GET", path, undefined, {}, principal);
    assert.equal(failed.status, 503);
    assert.deepEqual(failed.body, { error: "暂时无法读取禅道用户列表，请稍后重试" });
    assert.equal(JSON.stringify(failed.body).includes("secret"), false);
    await failing.runtime.dispose();
  } finally {
    await runtime.dispose();
  }
});
