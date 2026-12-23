import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryDeviceAssetClientSettingsRepository } from "../../src/device-assets/client-repository.js";
import { DeviceAssetClientService, DeviceAssetClientSettingsError } from "../../src/device-assets/client-service.js";

test("白名单保存后立即生效，重新读取或重启仍保留中文名", async () => {
  const repository = new InMemoryDeviceAssetClientSettingsRepository();
  const initial = new DeviceAssetClientService(repository);
  assert.deepEqual(await initial.read(), { accounts: [], realnames: {}, revision: 0 });

  const saved = await initial.update({ accounts: [" ZhangSan ", "zhangsan", "IRIS"], realnames: { zhangsan: "张三" }, revision: 0 }, "asset-admin");
  assert.equal(saved.revision, 1);
  assert.equal(saved.updatedBy, "asset-admin");
  assert.deepEqual(saved.accounts, ["iris", "zhangsan"]);
  assert.deepEqual(saved.realnames, { zhangsan: "张三" });
  assert.equal(await initial.isAllowed("ZHANGSAN"), true);

  const restarted = new DeviceAssetClientService(repository);
  assert.deepEqual((await restarted.read()).accounts, ["iris", "zhangsan"]);
  assert.deepEqual((await restarted.read()).realnames, { zhangsan: "张三" });
  assert.equal(await restarted.isAllowed("not-allowed"), false);
  await restarted.update({ accounts: [], revision: 1 }, "asset-admin");
  assert.deepEqual((await restarted.read()).accounts, []);
  assert.deepEqual((await restarted.read()).realnames, {});
});

test("白名单拒绝非法账号和无效版本", async () => {
  const service = new DeviceAssetClientService(new InMemoryDeviceAssetClientSettingsRepository());
  const rejects = async (input: unknown, message: RegExp, status?: number) => {
    await assert.rejects(service.update(input, "asset-admin"), (error: unknown) => {
      assert(error instanceof DeviceAssetClientSettingsError);
      assert.match(error.message, message);
      if (status !== undefined) assert.equal(error.status, status);
      return true;
    });
  };
  await rejects({ accounts: ["a"], revision: -1 }, /白名单版本无效/);
  await rejects({ accounts: "a", revision: 0 }, /客户端账号列表格式无效/);
  await rejects({ accounts: [123], revision: 0 }, /客户端账号必须是文本/);
  await rejects({ accounts: ["a".repeat(65)], revision: 0 }, /不能超过 64 个字符/);
  await rejects({ accounts: ["a,b"], revision: 0 }, /不能包含逗号/);
  await rejects({ accounts: Array.from({ length: 101 }, (_, index) => `account-${index}`), revision: 0 }, /最多 100 个/);
  assert.deepEqual(await service.read(), { accounts: [], realnames: {}, revision: 0 });
});

test("白名单保存使用版本号防止覆盖他人的修改", async () => {
  const service = new DeviceAssetClientService(new InMemoryDeviceAssetClientSettingsRepository());
  await service.update({ accounts: ["first"], revision: 0 }, "admin-a");
  await assert.rejects(service.update({ accounts: ["second"], revision: 0 }, "admin-b"), (error: unknown) => {
    assert(error instanceof DeviceAssetClientSettingsError);
    assert.equal(error.status, 409);
    return true;
  });
  const current = await service.read();
  assert.deepEqual(current.accounts, ["first"]);
  assert.equal(current.revision, 1);
});
