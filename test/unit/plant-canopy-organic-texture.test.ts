import assert from "node:assert/strict";
import { it } from "node:test";
import { CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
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
    if(x>=500&&x<=680||x===0||x===1199||y===0||y===599||CANOPY_SITES.some(s=>Math.hypot((x+.5-s.x)/(s.rx+20),(y+.5-s.y)/(s.ry+28))<=1))assert.equal(d,0);
    if(d)changed++;
  }
  assert.equal(stats.changed,changed);
  assert.throws(()=>refineOrganicTexture(new Uint8ClampedArray(4)),RangeError);
});

it("never invents detail in flat, hard-edge, highlight, dark or transparent textures",()=>{
  const patterns=[
    {a:[55,110,80,255],b:[55,110,80,255]},
    {a:[20,60,30,255],b:[140,180,150,255]},
    {a:[235,245,235,255],b:[245,255,245,255]},
    {a:[0,0,0,255],b:[3,3,3,255]},
    {a:[55,110,80,128],b:[65,120,90,128]},
  ];
  for(const {a,b} of patterns){
    const pixels=new Uint8ClampedArray(1200*600*4);
    for(let y=0;y<600;y++)for(let x=0;x<1200;x++)pixels.set((x+y)%2?a:b,(y*1200+x)*4);
    const original=pixels.slice();
    assert.deepEqual(refineOrganicTexture(pixels),{changed:0,maxDelta:0});
    assert.deepEqual(pixels,original);
  }
});
