import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BOTANICAL_CELL,BOTANICAL_FORMS,botanicalFrame } from "../../frontend/features/plants/forest/botanical-material.js";
import { CANOPY_BOTANICAL_ART,CANOPY_BOTANICAL_BUDGET,selectBotanicalArt } from "../../frontend/features/plants/forest/canopy-botanical-contract.js";

test("新版透明植物图集与旧投影同构、身份及字节预算",()=>{
  const a=CANOPY_BOTANICAL_ART,bytes=readFileSync("frontend/features/plants/forest/paint/enchanted/"+a.name);
  assert.equal(bytes.length,a.bytes);assert.ok(bytes.length<=CANOPY_BOTANICAL_BUDGET);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),a.sha256);
  assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),a.gitBlob);
  assert.equal(bytes.toString("ascii",0,4),"RIFF");
  assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
  assert.equal(bytes.toString("ascii",8,16),"WEBPVP8X");
  assert.ok(bytes[20]!&0x10,"透明通道必须存在");
  assert.equal(bytes.readUIntLE(24,3)+1,a.width);assert.equal(bytes.readUIntLE(27,3)+1,a.height);
  assert.equal(a.width,BOTANICAL_CELL.width*BOTANICAL_FORMS.length);
  assert.equal(a.height,BOTANICAL_CELL.height);
  for(const [index,form] of a.forms.entries())assert.equal(botanicalFrame(form).x,-72-index*144);
});
test("高品质图集加载门禁与旧图集降级",()=>{
  assert.deepEqual(selectBotanicalArt("canopy","loading","ready"),{variant:"legacy",status:"loading"});
  assert.deepEqual(selectBotanicalArt("canopy","ready","failed"),{variant:"canopy",status:"ready"});
  assert.deepEqual(selectBotanicalArt("canopy","failed","loading"),{variant:"legacy",status:"loading"});
  assert.deepEqual(selectBotanicalArt("canopy","failed","ready"),{variant:"legacy",status:"ready"});
  assert.deepEqual(selectBotanicalArt("canopy","failed","failed"),{variant:"legacy",status:"failed"});
  assert.deepEqual(selectBotanicalArt("legacy","ready","ready"),{variant:"legacy",status:"ready"});
});
