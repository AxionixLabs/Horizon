import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { ILLUSTRATION_LAYOUTS,ILLUSTRATION_DEFAULT,CANOPY_ART,CANOPY_SITES,NEUTRAL_ART,NEUTRAL_SITES,ILLUSTRATION_TOTAL_BUDGET,assertIllustrationAsset,assertIllustrationSites } from "../../frontend/features/plants/forest/illustration-layout.js";
import { PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";
test("三幅真实候选独立身份、投影与总预算",()=>{
  let total=0;
  for(const {art} of Object.values(ILLUSTRATION_LAYOUTS)){
    const bytes=readFileSync("frontend/features/plants/forest/paint/enchanted/"+art.name);
    total+=bytes.length;
    assert.equal(bytes.toString("ascii",0,4),"RIFF");
    assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
    assert.equal(bytes.toString("ascii",8,16),"WEBPVP8 ");
    assert.deepEqual([...bytes.subarray(23,26)],[157,1,42]);
    assertIllustrationAsset(art,bytes.length,createHash("sha256").update(bytes).digest("hex"),bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff);
    assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),art.gitBlob);
  }
  assert.ok(total<=ILLUSTRATION_TOTAL_BUDGET);
  assert.throws(()=>assertIllustrationAsset(NEUTRAL_ART,NEUTRAL_ART.bytes,ILLUSTRATION_LAYOUTS.glowing.art.sha256));
});
test("新地形六个独立候选位置保持业务 ID，不改变生产坐标",()=>{
  assertIllustrationSites(NEUTRAL_SITES);
  assert.deepEqual(NEUTRAL_SITES.map(s=>s.id),PLANTING_SITES.map(s=>s.id));
  assert.notDeepEqual(NEUTRAL_SITES,PLANTING_SITES);
  assert.equal(PLANTING_SITES[0].x,278);
  assert.equal(ILLUSTRATION_LAYOUTS.glowing.terrain,"blocked");
  assert.equal(ILLUSTRATION_LAYOUTS.neutral.terrain,"blocked");
  assert.throws(()=>assertIllustrationSites(NEUTRAL_SITES.slice(1)));
  assert.throws(()=>assertIllustrationSites(NEUTRAL_SITES.map((s,i)=>i===0?{...s,x:0}:s)));
  assert.throws(()=>assertIllustrationSites(NEUTRAL_SITES.map((s,i)=>i===0?{...s,x:NEUTRAL_SITES[1].x,y:NEUTRAL_SITES[1].y}:s)));
});

import { embeddedPlantFrame } from "../../frontend/features/plants/forest/illustration-botanical.js";
import { PLANT_ART_ANCHOR,PLANT_ART_VIEW } from "../../frontend/features/plants/forest/art-composition.js";
test("已选森林默认采用隐形锚点，根部映射不改变生产数据",()=>{
  assert.equal(ILLUSTRATION_DEFAULT,"canopy");
  assert.equal(CANOPY_ART.stage,"composition-approved");
  assert.equal(ILLUSTRATION_LAYOUTS.canopy.terrain,"embedded-review");
  assertIllustrationSites(CANOPY_SITES);
  assert.deepEqual(CANOPY_SITES.map(s=>s.id),PLANTING_SITES.map(s=>s.id));
  for(const s of CANOPY_SITES){
    const f=embeddedPlantFrame(s);
    assert.ok(f.x>=0&&f.y>=0&&f.x+f.width<=1200&&f.y+f.height<=600);
    assert.ok(Math.abs(f.x+f.width/2-s.x)<1e-8);
    assert.ok(Math.abs(f.y+f.height*PLANT_ART_ANCHOR-s.y)<1e-8);
    assert.ok(Math.abs(f.width/f.height-PLANT_ART_VIEW.width/PLANT_ART_VIEW.height)<1e-10);
  }
});
