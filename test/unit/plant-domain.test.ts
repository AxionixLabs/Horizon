import assert from "node:assert/strict";
import test from "node:test";
import { archivePlant, careDue, changeCarePlan, configurePlant, newPlant, parsePlantConfig, PlantError, registerCare, shenzhenDate } from "../../src/plants/model.js";
import { InMemoryPlantRepository } from "../../src/plants/repository.js";
import { PLANTING_SITE_IDS } from "../../src/plants/location.js";
import { PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";

const now = new Date("2026-12-14T02:00:00+08:00");
const id = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const recordId = "20000000-0000-4000-8000-000000000001";
const config = { name: "  绿萝  ", species: null, form: "broadleaf", location: { groveId: "main", siteId: "fern-bank" }, environment: "室内散射光", notes: "" };
const input = { id: recordId, kind: "water", date: "2026-12-12", notes: "浇水记录" };
const status = (code: number) => (error: unknown) => error instanceof PlantError && error.status === code;

test("领域位置与渲染位置一致；配置不接受伪造字段或无效位置", () => {
  assert.deepEqual(PLANTING_SITES.map(site => site.id), [...PLANTING_SITE_IDS]);
  assert.equal(parsePlantConfig(config).name, "绿萝");
  assert.throws(() => parsePlantConfig({ ...config, revision: 3 }), status(400));
  assert.throws(() => parsePlantConfig({ ...config, location: { groveId: "main", siteId: "fake" } }), status(400));
  assert.throws(() => parsePlantConfig({ ...config, name: " " }), status(400));
  assert.equal(shenzhenDate(now), "2026-12-14");
  assert.equal(shenzhenDate(new Date("2026-12-13T15:59:59Z")), "2026-12-13");
});
test("实际日期推算周期、补录不倒退、观察不改变浇水、停用无提醒", () => {
  let plant = newPlant(id, config, now);
  assert.equal(careDue(plant, "water", "2026-12-14"), null);
  plant = changeCarePlan(plant, 1, "water", { intervalDays: 5, anchorDate: "2026-12-10" }, now);
  assert.equal(careDue(plant, "water", "2026-12-14")?.dueDate, "2026-12-15");
  plant = registerCare(plant, 2, "actor", input, now).plant;
  plant = registerCare(plant, 3, "actor", { ...input, id: other, date: "2026-12-09" }, now).plant;
  plant = registerCare(plant, 4, "actor", { ...input, id, kind: "observe", date: "2026-12-14" }, now).plant;
  assert.equal(plant.latestCare.water, "2026-12-12");
  assert.equal(careDue(plant, "water", "2026-12-14")?.dueDate, "2026-12-17");
  assert.equal(careDue(changeCarePlan(plant, 5, "water", null, now), "water", "2026-12-14"), null);
  assert.throws(() => registerCare(plant, 5, "actor", { ...input, date: "2026-12-15" }, now), status(400));
  assert.throws(() => configurePlant(plant, 1, config, now), status(409));
});
test("并发登记幂等、冲突拒绝、历史保留及归档后释放位置", async () => {
  const repository = new InMemoryPlantRepository();
  await repository.create(newPlant(id, config, now));
  await assert.rejects(repository.create(newPlant(other, config, now)), status(409));
  const save = (actor: string, body: typeof input) => repository.change(id, recordId, (plant, previous) => {
    const result = registerCare(plant, 1, actor, body, now, previous);
    return result.replay ? { plant: result.plant } : { plant: result.plant, record: result.record };
  });
  await Promise.all([save("actor", input), save("actor", input)]);
  assert.equal((await repository.records(id)).length, 1);
  assert.equal((await repository.find(id))?.revision, 2);
  await assert.rejects(save("another", input), status(409));
  await assert.rejects(save("actor", { ...input, notes: "冲突" }), status(409));
  await repository.change(id, undefined, plant => ({ plant: archivePlant(plant, 2, now) }));
  assert.equal((await repository.list()).length, 0);
  assert.equal((await repository.records(id)).length, 1);
  await repository.create(newPlant(other, config, now));
  assert.equal((await repository.list()).length, 1);
  assert.equal((await repository.list(true)).length, 2);
  await assert.rejects(repository.change(id, undefined, plant => ({ plant: configurePlant(plant, 3, config, now) })), status(409));
  const read = await repository.find(other);
  assert.ok(read); read.name = "外部修改";
  assert.equal((await repository.find(other))?.name, "绿萝");
});

test("仓储拒绝同版本篡改、跳版本以及缺失养护记录的变更",async()=>{
  const repository=new InMemoryPlantRepository();await repository.create(newPlant(id,config,now));
  await assert.rejects(repository.change(id,undefined,plant=>({plant:{...plant,name:"被覆盖"}})),/仓储变更契约/);
  await assert.rejects(repository.change(id,undefined,plant=>({plant:{...plant,revision:3}})),/仓储变更契约/);
  await assert.rejects(repository.change(id,recordId,plant=>({plant:{...plant,revision:2}})),/仓储变更契约/);
  assert.equal((await repository.find(id))?.name,"绿萝");assert.equal((await repository.find(id))?.revision,1);
});
