import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import test from "node:test";
import { PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";
import { forestEnvironment, type ForestSeason, type ForestWeather } from "../../frontend/features/plants/forest/environment.js";
import { BOTANICAL_BYTE_BUDGET,BOTANICAL_FORMS,BOTANICAL_CELL,BOTANICAL_SIZE,botanicalFrame,botanicalMaterial } from "../../frontend/features/plants/forest/botanical-material.js";
import { PLANT_ART_VIEW } from "../../frontend/features/plants/forest/art-composition.js";
import { PAINT_BYTE_BUDGET, PAINT_LAYERS, PAINT_SIZE, paintMaterial } from "../../frontend/features/plants/forest/paint-material.js";

/** 校验固定离线 PNG 格式和像素透明度；不是外部 PNG 解码器。 */
function alphaChannel(png: Buffer, size:{width:number;height:number}=PAINT_SIZE): Uint8Array {
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal(png.readUInt32BE(16),size.width);
  assert.equal(png.readUInt32BE(20),size.height);
  assert.deepEqual([...png.subarray(24,29)],[8,6,0,0,0]);
  const data: Buffer[]=[];
  for(let offset=8;offset<png.length;){
    const length=png.readUInt32BE(offset),kind=png.toString("ascii",offset+4,offset+8);
    assert.ok(offset+12+length<=png.length);
    if(kind==="IDAT") data.push(png.subarray(offset+8,offset+8+length));
    offset+=12+length;
    if(kind==="IEND"){assert.equal(offset,png.length);break;}
  }
  const raw=inflateSync(Buffer.concat(data),{maxOutputLength:size.height*(size.width*4+1)});
  assert.equal(raw.length,size.height*(size.width*4+1));
  const alpha=new Uint8Array(size.width*size.height);
  for(let y=0;y<size.height;y++){
    const start=y*(1+size.width*4);
    assert.equal(raw[start],1);
    let previous=0;
    for(let x=0;x<size.width;x++){
      previous=(previous+raw[start+1+x*4+3]!)&255;
      alpha[y*size.width+x]=previous;
    }
  }
  return alpha;
}
test("绘画素材实际 PNG 解码、预算及六处种植土壤透明度",()=>{
  let total=0;
  for(const layer of PAINT_LAYERS){
    const png=readFileSync("frontend/features/plants/forest/paint/"+layer+".png");
    total+=png.length;
    const alpha=alphaChannel(png);
    assert.ok(alpha.some(value=>value>120)&&alpha.some(value=>value===0));
    if(layer==="distant")continue;
    for(let y=0;y<PAINT_SIZE.height;y++)for(let x=0;x<PAINT_SIZE.width;x++){
      const xx=x/(5/6),yy=y/(5/6);
      if(PLANTING_SITES.some(site=>Math.hypot((xx-site.x)/(site.rx+4),(yy-site.y)/(site.ry+5))<=1))
        assert.equal(alpha[y*PAINT_SIZE.width+x],0,"素材侵占种植土壤 "+layer);
    }
  }
  assert.ok(total<=PAINT_BYTE_BUDGET);
});
test("全部四季、天气和分钟的调色有界且昼夜/雾气连续",()=>{
  const seasons: ForestSeason[]=["spring","summer","autumn","winter"];
  const weathers: ForestWeather[]=["clear","cloudy","overcast","rain","fog","unknown"];
  const start=Date.parse("2026-07-15T00:00:00+08:00");
  for(const previewSeason of seasons)for(const weather of weathers)for(let minute=0;minute<1440;minute++){
    const environment=forestEnvironment({instant:new Date(start+minute*60000),weather,previewSeason});
    for(const layer of PAINT_LAYERS){
      const p=paintMaterial(environment,layer);
      assert.ok(p.brightness>=.83&&p.brightness<=1.4);
      assert.ok(p.saturation>=.6&&p.saturation<=1.14);
      assert.ok(p.opacity>=.7&&p.opacity<=1);
      assert.ok(p.hue>=-12&&p.hue<=0);
    }
  }
  const day=forestEnvironment({instant:new Date(start+12*3600000),weather:"clear"});
  const night=forestEnvironment({instant:new Date(start+22*3600000),weather:"clear"});
  assert.ok(paintMaterial(day,"woodland").brightness>paintMaterial(night,"woodland").brightness);
});

test("五类植株图集解码、透明边缘、根部坐标及色彩预算",()=>{
  const png=readFileSync("frontend/features/plants/forest/paint/botanical.png");
  assert.ok(png.length<=BOTANICAL_BYTE_BUDGET);
  const alpha=alphaChannel(png,BOTANICAL_SIZE);
  for(const [index,form] of BOTANICAL_FORMS.entries()){
    const f=botanicalFrame(form);
    assert.equal(f.x+index*PLANT_ART_VIEW.width,PLANT_ART_VIEW.x);
    assert.equal(f.y,PLANT_ART_VIEW.y);assert.equal(f.width,BOTANICAL_SIZE.width/2);
    let visible=0;
    for(let y=0;y<BOTANICAL_CELL.height;y++)for(let x=0;x<BOTANICAL_CELL.width;x++){
      const a=alpha[y*BOTANICAL_SIZE.width+index*BOTANICAL_CELL.width+x]!;
      if(x<6||x>=BOTANICAL_CELL.width-6||y<6||y>=BOTANICAL_CELL.height-6)assert.equal(a,0);
      if(a>120)visible++;
    }
    assert.ok(visible>1000,"空植株形态");
    const anchorY=-PLANT_ART_VIEW.y*2,anchorX=-PLANT_ART_VIEW.x*2;
    let contact=false;
    for(let y=anchorY-6;y<=anchorY+6;y++)for(let x=anchorX-6;x<=anchorX+6;x++)if(alpha[y*BOTANICAL_SIZE.width+index*BOTANICAL_CELL.width+x]!>80)contact=true;
    assert.ok(contact,"植株未连接根部");
  }
  const day=forestEnvironment({instant:new Date("2026-07-15T12:30:00+08:00"),weather:"clear"});
  const night=forestEnvironment({instant:new Date("2026-07-15T22:00:00+08:00"),weather:"clear"});
  assert.ok(botanicalMaterial(day).brightness>botanicalMaterial(night).brightness);
  assert.ok(botanicalMaterial(night).brightness>=.94);
});
