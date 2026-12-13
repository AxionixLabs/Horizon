import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { ENCHANTED_ART,ENCHANTED_BYTE_BUDGET,assertEnchantedIdentity,assertEnchantedDimensions } from "../../frontend/features/plants/forest/illustration-contract.js";
import { FOREST_VIEW,PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";

test("幻光候选版本严格绑定字节及内容摘要",()=>{
  assert.doesNotThrow(()=>assertEnchantedIdentity(ENCHANTED_ART.bytes,ENCHANTED_ART.sha256));
  for(const bytes of [0,-1,ENCHANTED_ART.bytes+1,ENCHANTED_BYTE_BUDGET+1,NaN])assert.throws(()=>assertEnchantedIdentity(bytes,ENCHANTED_ART.sha256));
  assert.throws(()=>assertEnchantedIdentity(ENCHANTED_ART.bytes,"0".repeat(64)));
  assert.equal(ENCHANTED_ART.stage,"art-review");
});
test("候选投影与真实植物共享固定场景，拒绝拉伸及裁切",()=>{
  assert.deepEqual({width:ENCHANTED_ART.width,height:ENCHANTED_ART.height},FOREST_VIEW);
  assert.doesNotThrow(()=>assertEnchantedDimensions(1200,600));
  assert.throws(()=>assertEnchantedDimensions(941,1672));
  assert.throws(()=>assertEnchantedDimensions(1672,941));
  assert.equal(PLANTING_SITES.length,6);
  for(const site of PLANTING_SITES)assert.ok(site.x-site.rx>=0&&site.x+site.rx<=ENCHANTED_ART.width&&site.y-site.ry>=0&&site.y+site.ry<=ENCHANTED_ART.height);
});

test("仓库内实际候选 WebP 字节、SHA-256 和固定投影一致",()=>{
  const bytes=readFileSync("frontend/features/plants/forest/paint/enchanted/"+ENCHANTED_ART.name);
  assertEnchantedIdentity(bytes.length,createHash("sha256").update(bytes).digest("hex"));
  assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),ENCHANTED_ART.gitBlob);
  assert.equal(bytes.toString("ascii",0,4),"RIFF");
  assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
  assert.equal(bytes.toString("ascii",8,16),"WEBPVP8 ");
  assert.deepEqual([...bytes.subarray(23,26)],[157,1,42]);
  assertEnchantedDimensions(bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff);
});
