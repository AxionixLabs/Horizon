import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Pool } from "pg";
import { PostgresPlantRepository } from "../../src/plants/postgres-repository.js";
import { archivePlant, newPlant, registerCare, PlantError } from "../../src/plants/model.js";
import type { SqlExecutor } from "../../src/storage/database.js";

test("PostgreSQL 迁移重复执行、并发位置保护、原子登记及重连历史", { skip: !process.env.TEST_POSTGRES_URL, timeout: 30000 }, async () => {
  const schema = "plants_" + randomUUID().replaceAll("-","");
  const pool = new Pool({ connectionString: process.env.TEST_POSTGRES_URL, options: "-c search_path=" + schema + " -c statement_timeout=5000", max:4 });
  const database = { query: pool.query.bind(pool) as SqlExecutor["query"], async withConnection<T>(run: (client: SqlExecutor) => Promise<T>) { const client=await pool.connect(); try{return await run(client);}finally{client.release();} } };
  const now = new Date("2026-12-14T02:00:00+08:00");
  const config = { name:"绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"fern-bank"},environment:"",notes:"" };
  const id = randomUUID(), other = randomUUID(), recordId = randomUUID();
  try {
    await pool.query("CREATE SCHEMA " + schema);
    const sql = await readFile("deploy/sql/plants.sql","utf8");
    await pool.query(sql); await pool.query(sql);
    const repo = new PostgresPlantRepository(database);
    const attempts = await Promise.allSettled([repo.create(newPlant(id,config,now)), repo.create(newPlant(other,config,now))]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
    const failed = attempts.find(x=>x.status==="rejected");
    assert.ok(failed?.status==="rejected" && failed.reason instanceof PlantError && failed.reason.status===409);
    const plant = (await repo.list())[0]!;
    const input = { id:recordId,kind:"water",date:"2026-12-12",notes:"" };
    const save = () => repo.change(plant.id,recordId,(p,previous)=>{const r=registerCare(p,1,"actor",input,now,previous);return r.replay?{plant:r.plant}:{plant:r.plant,record:r.record};});
    await Promise.all([save(),save()]);
    const reopened = new PostgresPlantRepository(database);
    assert.equal((await reopened.find(plant.id))?.revision,2);
    assert.equal((await reopened.records(plant.id)).length,1);
    await assert.rejects(reopened.change(plant.id,undefined,p=>{throw new Error("abort");}),/abort/);
    assert.equal((await reopened.find(plant.id))?.revision,2);
    await reopened.change(plant.id,undefined,p=>({plant:archivePlant(p,2,now)}));
    assert.equal((await reopened.list()).length,0);
    assert.equal((await reopened.records(plant.id)).length,1);
    await reopened.create(newPlant(randomUUID(),config,now));
    assert.equal((await reopened.list(true)).length,2);
  } finally { try { await pool.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE"); } finally { await pool.end(); } }
});
