import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const strict=process.env.HORIZON_REQUIRE_WIND_GPU==="1";
const executablePath=[process.env.HORIZON_CHROMIUM_EXECUTABLE??"",chromium.executablePath(),"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","/usr/bin/chromium"].find(existsSync);
test("风场真实像素：单次采样、方向、根部保护、停止和纹理释放",{skip:!executablePath&&!strict,timeout:30000},async t=>{
  assert.ok(executablePath,"Chromium executable required");
  const server=await createServer({server:{host:"127.0.0.1",port:0,strictPort:true},clearScreen:false});
  try{
    await server.listen();
    const address=server.httpServer?.address();
    assert.ok(address&&typeof address==="object");
    const browser=await chromium.launch({executablePath,headless:true});
    try{
      const page=await browser.newPage();
      await page.goto("http://127.0.0.1:"+address.port+"/management/forest-preview.html");
      const result=await page.evaluate(async()=>{
        const modulePath="/management/features/plants/forest/canopy-wind-renderer.ts";
        const {createCanopyWindRenderer}=await import(modulePath);
        const artwork=document.createElement("canvas"),canvas=document.createElement("canvas");
        artwork.width=canvas.width=1200;artwork.height=canvas.height=600;
        const ctx=artwork.getContext("2d")!;
        const texture=ctx.createImageData(1200,600);
        for(let y=0;y<600;y++)for(let x=0;x<1200;x++){
          const i=(y*1200+x)*4;
          texture.data[i]=x%23<11?230:20;texture.data[i+1]=y<300?35:210;texture.data[i+2]=x%17<8?200:30;texture.data[i+3]=255;
        }
        ctx.putImageData(texture,0,0);
        const renderer=createCanopyWindRenderer(canvas,artwork);
        if(!renderer)return {available:false as const};
        const gl=canvas.getContext("webgl")!;
        const read=()=>{
          const pixels=new Uint8Array(1200*600*4);
          gl.readPixels(0,0,1200,600,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
        };
        const draw=(time:number,blend:number,direction:number,strength:number)=>renderer.draw({time,blend,rain:0,direct:0,seed:.8,gust:[2.1,7,direction,strength]});
        const ok=draw(0,0,1,0),a=read();
        draw(1.3,1,1,1);const b=read();
        draw(1.3,1,-1,1);const c=read();
        const diff=(first:Uint8Array,second:Uint8Array,x:number,y:number,w:number,h:number)=>{
          let count=0;
          for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++){
            const i=((599-py)*1200+px)*4;
            if(Math.abs(first[i]!-second[i]!)>3||Math.abs(first[i+1]!-second[i+1]!)>3||Math.abs(first[i+2]!-second[i+2]!)>3)count++;
          }return count;
        };
        const baselineTop=a[((599-100)*1200+600)*4+1]!,baselineBottom=a[((599-500)*1200+600)*4+1]!;
        const output={available:true as const,ok,baselineTop,baselineBottom,leafDiff:diff(a,b,80,180,110,90),directionDiff:diff(b,c,80,180,110,90),centerDiff:diff(a,b,550,100,100,400),rootDiff:diff(a,b,205,445,20,20),edgeDiff:diff(a,b,0,150,1,100)};
        renderer.dispose();renderer.dispose();
        return {...output,afterDispose:draw(0,1,1,1)};
      });
      if(!result.available){if(strict)assert.fail("WebGL high precision hardware context unavailable");t.skip("WebGL unavailable; strict GPU gate not requested");return;}
      assert.equal(result.ok,true);
      assert.ok(result.baselineTop<80&&result.baselineBottom>150,"texture must not be vertically flipped");
      assert.ok(result.leafDiff>100,"visible leaf pixels must move");
      assert.ok(result.directionDiff>100,"opposite gusts must differ");
      assert.equal(result.centerDiff,0);assert.equal(result.rootDiff,0);assert.equal(result.edgeDiff,0);
      assert.equal(result.afterDispose,false);
    }finally{await browser.close();}
  }finally{await server.close();}
});
