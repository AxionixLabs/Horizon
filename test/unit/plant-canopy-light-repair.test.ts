import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CANOPY_ART,NEUTRAL_ART } from "../../frontend/features/plants/forest/illustration-layout.js";
import { CANOPY_LIGHT_REPAIR as repair,CANOPY_LIGHT_REPAIR_BUDGET,supportsCanopyLightRepair } from "../../frontend/features/plants/forest/canopy-light-repair.js";
test("原画光斑修复层身份、无损透明 WebP 尺寸及预算",()=>{
  const bytes=readFileSync("frontend/features/plants/forest/paint/enchanted/"+repair.name);
  assert.equal(bytes.length,repair.bytes);assert.ok(bytes.length<=CANOPY_LIGHT_REPAIR_BUDGET);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),repair.sha256);
  assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),repair.gitBlob);
  assert.equal(bytes.toString("ascii",0,4),"RIFF");assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
  assert.equal(bytes.toString("ascii",8,16),"WEBPVP8L");
  assert.equal(bytes[20],0x2f);
  const header=bytes.readUInt32LE(21);
  assert.equal((header&0x3fff)+1,repair.width);
  assert.equal(((header>>>14)&0x3fff)+1,repair.height);
  assert.ok((header>>>28)&1,"必须保留 alpha");
  assert.ok(repair.coveredPixels/(repair.width*repair.height)<.02);
  assert.equal(repair.repairedPoints,41);
});
test("修复层只匹配用户锁定原画",()=>{
  assert.equal(supportsCanopyLightRepair(CANOPY_ART.gitBlob),true);
  assert.equal(supportsCanopyLightRepair(NEUTRAL_ART.gitBlob),false);
  assert.equal(supportsCanopyLightRepair(undefined),false);
  assert.equal(supportsCanopyLightRepair("wrong"),false);
});
