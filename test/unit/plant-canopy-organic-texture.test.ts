import assert from "node:assert/strict";
import { it } from "node:test";
import { organicDetailDelta,refineOrganicTexture,TEXTURE_DETAIL_LIMIT } from "../../frontend/features/plants/forest/organic-texture.js";
it("enhances existing weak texture but suppresses strong contours and highlights",()=>{
  assert.equal(organicDetailDelta(100,100,100,100,100,1),0);
  assert.equal(organicDetailDelta(150,30,30,30,30,1),0);
  assert.equal(organicDetailDelta(240,230,230,230,230,1),0);
  assert.ok(organicDetailDelta(105,95,95,95,95,1)>0);
  assert.ok(organicDetailDelta(95,105,105,105,105,1)<0);
  assert.equal(organicDetailDelta(105,95,95,95,95,0),0);
});
it("preserves the scene boundary, planting roots, center and RGB channel differences",()=>{
  const w=1200,h=600,source=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,v=(x+y)%2?10:0;
    source[i]=55+v;source[i+1]=110+v;source[i+2]=80+v;source[i+3]=255;
  }
  const original=source.slice(),stats=refineOrganicTexture(source);
  assert.ok(stats.changed>1000&&stats.maxDelta<=TEXTURE_DETAIL_LIMIT);
  let changed=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,d=source[i]!-original[i]!;
    assert.equal(source[i+1]!-original[i+1]!,d);assert.equal(source[i+2]!-original[i+2]!,d);assert.equal(source[i+3],255);
    if(x>=500&&x<=680||x===0||x===1199||y===0||y===599||x>=205&&x<225&&y>=445&&y<465)assert.equal(d,0);
    if(d)changed++;
  }
  assert.equal(stats.changed,changed);
  assert.throws(()=>refineOrganicTexture(new Uint8ClampedArray(4)),RangeError);
});
