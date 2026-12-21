import assert from "node:assert/strict";
import { test } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createDeviceAssetsModule } from "../../src/device-assets/module.js";
import { InMemoryDeviceSerialRepository } from "../../src/device-assets/repository.js";
import { DeviceAssetService } from "../../src/device-assets/service.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";

const now = new Date("2026-12-12T02:00:00.000Z");
const OK = { "x-client-account": "zhangsan" };

function setup(accounts = ["zhangsan"]) {
  const loans = new PhoneLoanService(
    new InMemoryPhoneLoanRepository(),
    new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository(), () => now),
    () => now,
    { notificationsEnabled: false },
  );
  const runtime = new RelayRuntime();
  runtime.register(createDeviceAssetsModule(
    new DeviceAssetService(loans, new InMemoryDeviceSerialRepository()),
    { accounts },
  ));
  const call = async (method: string, path: string, body?: unknown,
    headers: Record<string, string> = OK) => {
    const url = new URL(`http://relay.test${path}`);
    const route = runtime.http.resolve(method, url.pathname);
    assert.ok(route, `missing route ${method} ${url.pathname}`);
    const rejected = route.authorize?.(headers);
    if (rejected) return rejected;
    return route.handle({ method, url, headers, body });
  };
  return { runtime, loans, call };
}

test("report 创建资产，IMEI 与序列号命中时返回 409", async () => {
  const { runtime, call } = setup();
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
    assert.equal((found.body as { count: number }).count, 1);

    const empty = await call("GET", "/device-assets/lookup?model=NotExist");
    assert.equal((empty.body as { count: number }).count, 0);
  } finally {
    await runtime.dispose();
  }
});

test("report 参数与账号校验", async () => {
  const { runtime, call } = setup();
  try {
    assert.equal((await call("POST", "/device-assets/report", {}, {})).status, 400);
    assert.equal((await call("POST", "/device-assets/report", {}, { "x-client-account": "nobody" })).status, 403);
    assert.equal((await call("POST", "/device-assets/report", { serial: "a" })).status, 400);
    assert.equal((await call("POST", "/device-assets/report", { category: "tablet" })).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup")).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup?limit=0&model=x")).status, 400);
    assert.equal((await call("GET", "/device-assets/lookup?limit=51&model=x")).status, 400);
  } finally {
    await runtime.dispose();
  }
});

test("return 按 404 / 409 / 412 / 200 返回", async () => {
  const { runtime, loans, call } = setup();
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
  const { runtime, call } = setup();
  try {
    const preflight = await call("OPTIONS", "/device-assets/report", undefined, { origin: "http://10.0.80.5:5173" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers?.["access-control-allow-origin"], "*");

    const ok = await call("GET", "/device-assets/lookup?model=x");
    assert.equal(ok.headers?.["access-control-allow-origin"], "*");

    const denied = await call("GET", "/device-assets/lookup?imei=1", undefined, { "x-client-account": "nobody" });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers?.["access-control-allow-origin"], "*");
  } finally {
    await runtime.dispose();
  }
});

test("multi-IMEI phones match either number for lookup and duplicate checks", async () => {
  const { runtime, loans, call } = setup();
  try {
    const existing = await loans.create({ category: "phone", brand: "华为", model: "Mate 20 X",
      imei: "865129040420714 865129040438971" }, "admin");

    for (const imei of ["865129040420714", "865129040438971"]) {
      const found = await call("GET", `/device-assets/lookup?imei=${imei}`);
      assert.equal(found.status, 200);
      assert.equal((found.body as { count: number }).count, 1);
      assert.equal((found.body as { matches: { id: string }[] }).matches[0]?.id, existing.id);

      const duplicated = await call("POST", "/device-assets/report", { imei });
      assert.equal(duplicated.status, 409);
    }
  } finally {
    await runtime.dispose();
  }
});
