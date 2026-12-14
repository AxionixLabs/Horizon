import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { toneEndpoints,toneFilter,sampleTone } from "../../frontend/features/plants/forest/light-adaptation.js";
import { chromaticDepth } from "../../frontend/features/plants/forest/chromatic-depth.js";
import { perspectiveGradientTransform } from "../../frontend/features/plants/forest/atmospheric-perspective.js";

const strict=process.env.HORIZON_REQUIRE_WIND_GPU==="1";
const executablePath=[process.env.HORIZON_CHROMIUM_EXECUTABLE??"",chromium.executablePath(),"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","/usr/bin/chromium"].find(existsSync);
for(const backend of ["gpu","cpu"] as const)test("风场真实像素："+backend+" · 单次采样、方向、根部保护与释放",{skip:!executablePath&&!strict,timeout:30000},async t=>{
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
      const result=await page.evaluate(async backend=>{
        const modulePath=backend==="gpu"?"/management/features/plants/forest/canopy-wind-renderer.ts":"/management/features/plants/forest/canopy-wind-cpu.ts";
        const module=await import(modulePath);
        const artwork=document.createElement("canvas"),canvas=document.createElement("canvas");
        artwork.width=canvas.width=1200;artwork.height=canvas.height=600;
        const ctx=artwork.getContext("2d")!;
        const texture=ctx.createImageData(1200,600);
        for(let y=0;y<600;y++)for(let x=0;x<1200;x++){
          const i=(y*1200+x)*4;
          texture.data[i]=x%23<11?230:20;texture.data[i+1]=y<300?35:210;texture.data[i+2]=x%17<8?200:30;texture.data[i+3]=255;
          // 绒面用中亮绿颜料校准，避免高对比纹理掩盖克制的响应。
          if(x<195&&y>=470&&y<560){texture.data[i]=35;texture.data[i+1]=112;texture.data[i+2]=69;}
        }
        ctx.putImageData(texture,0,0);
        let sourceReads=0;
        const readSource=ctx.getImageData.bind(ctx);
        ctx.getImageData=(...args:Parameters<CanvasRenderingContext2D["getImageData"]>)=>{sourceReads++;return readSource(...args);};
        const renderer=(backend==="gpu"?module.createCanopyWindRenderer:module.createCpuCanopyWindRenderer)(canvas,artwork);
        if(!renderer)return {available:false as const};
        const read=()=>{
          if(backend==="cpu")return canvas.getContext("2d")!.getImageData(0,0,1200,600).data;
          const gl=canvas.getContext("webgl")!,pixels=new Uint8Array(1200*600*4);
          gl.readPixels(0,0,1200,600,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
        };
        const row=(y:number)=>backend==="cpu"?y:599-y;
        const draw=(time:number,blend:number,direction:number,strength:number)=>renderer.draw({time,blend,rain:0,seed:.8,gust:[2.1,7,direction,strength]});
        const ok=draw(0,0,1,0),a=read();
        draw(1.3,1,1,1);const b=read();
        draw(1.3,1,-1,1);const c=read();
        renderer.draw({time:1.3,blend:1,rain:0,seed:.8,gust:[2.1,7,1,1],surface:{wetness:1,daylight:.8,direct:.15,lightX:.4}});const wet=read();
        renderer.draw({time:1.3,blend:1,rain:0,seed:.8,gust:[2.1,7,1,1],surface:{wetness:0,daylight:1,direct:1,lightX:.2}});const sun=read();
        const diff=(first:Uint8Array|Uint8ClampedArray,second:Uint8Array|Uint8ClampedArray,x:number,y:number,w:number,h:number,threshold=3)=>{
          let count=0;
          for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++){
            const i=(row(py)*1200+px)*4;
            if(Math.abs(first[i]!-second[i]!)>threshold||Math.abs(first[i+1]!-second[i+1]!)>threshold||Math.abs(first[i+2]!-second[i+2]!)>threshold)count++;
          }return count;
        };
        const baselineTop=a[(row(100)*1200+600)*4+1]!,baselineBottom=a[(row(500)*1200+600)*4+1]!;
        const output={available:true as const,ok,sourceReads,baselineTop,baselineBottom,leafDiff:diff(a,b,80,180,110,90),directionDiff:diff(b,c,80,180,110,90),centerDiff:diff(a,b,550,100,100,400),rootDiff:diff(a,b,205,445,20,20),edgeDiff:diff(a,b,0,150,1,100),materialDiff:diff(b,wet,80,180,110,90),materialCenter:diff(b,wet,550,100,100,400),materialRoot:diff(b,wet,205,445,20,20),sunCenter:diff(b,sun,550,100,100,400),sunRoot:diff(b,sun,205,445,20,20),velvetDiff:diff(b,wet,85,480,105,70,1)};
        renderer.dispose();renderer.dispose();
        return {...output,afterDispose:draw(0,1,1,1)};
      },backend);
      if(!result.available){if(strict||backend==="cpu")assert.fail(backend+" wind renderer unavailable");t.skip("WebGL unavailable; strict GPU gate not requested");return;}
      assert.equal(result.ok,true);
      if(backend==="cpu")assert.equal(result.sourceReads,1,"CPU must reuse a single source readback");
      assert.ok(result.baselineTop<80&&result.baselineBottom>150,"texture must not be vertically flipped");
      assert.ok(result.leafDiff>100,"visible leaf pixels must move");
      assert.ok(result.directionDiff>100,"opposite gusts must differ");
      assert.equal(result.centerDiff,0);assert.equal(result.rootDiff,0);assert.equal(result.edgeDiff,0);
      assert.ok(result.materialDiff>100,"wet material must affect leaf-colored pixels");
      assert.equal(result.materialCenter,0);assert.equal(result.materialRoot,0);
      assert.equal(result.sunCenter,0);assert.equal(result.sunRoot,0);
      assert.ok(result.velvetDiff>100,"understory material must respond to rain");
      assert.equal(result.afterDispose,false);
    }finally{await browser.close();}
  }finally{await server.close();}
});

test("空气透视 SVG 像素：中景降低对比，底部原纹理保持不变",{skip:!executablePath&&!strict,timeout:30000},async()=>{
  assert.ok(executablePath);
  const {air}=chromaticDepth({daylight:1,direct:.1,fog:1,warmGlow:0,lightX:.5,near:"#173333",middle:"#315654",air:"#75a4a9",opening:"#d1e6ca",light:"#ffe6a0"});
  const gradient='<radialGradient id="air" cx="'+air.cx+'" cy="'+air.cy+'" r="'+air.r+'" gradientTransform="'+perspectiveGradientTransform(air)+'">'+air.stops.map(s=>'<stop offset="'+s.offset+'" stop-color="'+s.color+'" stop-opacity="'+s.opacity+'"/>').join("")+'</radialGradient>';
  const base='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><defs><pattern id="stripes" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#284c46"/><rect width="8" height="16" fill="#789d87"/></pattern>'+gradient+'</defs><rect width="1200" height="600" fill="url(#stripes)"/>';
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    const page=await browser.newPage();
    const result=await page.evaluate(async base=>{
      const canvas=document.createElement("canvas");canvas.width=1200;canvas.height=600;
      const ctx=canvas.getContext("2d")!;
      const render=async(veil:boolean)=>{
        const url=URL.createObjectURL(new Blob([base+(veil?'<rect width="1200" height="600" fill="url(#air)"/>':"")+"</svg>"],{type:"image/svg+xml"}));
        try{const image=new Image();image.src=url;await image.decode();ctx.clearRect(0,0,1200,600);ctx.drawImage(image,0,0);return ctx.getImageData(0,0,1200,600).data;}finally{URL.revokeObjectURL(url);}
      };
      const a=await render(false),b=await render(true);
      let bottom=0,center=0;
      for(let y=0;y<600;y++)for(let x=0;x<1200;x++){const i=(y*1200+x)*4;if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]){if(y>=480)bottom++;if(x>=600&&x<720&&y>=180&&y<300)center++;}}
      const contrast=(p:Uint8ClampedArray,y:number)=>Math.abs(p[(y*1200+657)*4+1]!-p[(y*1200+665)*4+1]!);
      return {bottom,center,baseContrast:contrast(a,246),fogContrast:contrast(b,246),bottomBase:contrast(a,540),bottomFog:contrast(b,540)};
    },base);
    assert.equal(result.bottom,0);assert.ok(result.center>10000);
    assert.ok(result.fogContrast<result.baseContrast);
    assert.equal(result.bottomBase,result.bottomFog);
  }finally{await browser.close();}
});

test("光照适应 CSS 像素：日光保留白位余量，夜间保留暗部",{skip:!executablePath&&!strict,timeout:30000},async()=>{
  assert.ok(executablePath);
  const tones=[{daylight:1,direct:1,fog:0,warmGlow:0},{daylight:0,direct:0,fog:0,warmGlow:0}].map(e=>{const p=toneEndpoints(e);return toneFilter(p.black,p.white,1,0);});
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    const page=await browser.newPage({viewport:{width:256,height:40},deviceScaleFactor:1});
    for(const tone of tones){
      await page.setContent('<body style="margin:0;background:black"><svg xmlns="http://www.w3.org/2000/svg" width="256" height="40" style="display:block;filter:'+tone.filter+'">'+Array.from({length:256},(_,i)=>'<rect x="'+i+'" width="1" height="40" fill="rgb('+i+','+i+','+i+')"/>').join("")+'</svg></body>');
      const png=await page.screenshot();
      const values=await page.evaluate(async bytes=>{
        const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"image/png"}));
        try{const image=new Image();image.src=url;await image.decode();const canvas=document.createElement("canvas");canvas.width=256;canvas.height=40;const ctx=canvas.getContext("2d")!;ctx.drawImage(image,0,0);const data=ctx.getImageData(0,20,256,1).data;return Array.from({length:256},(_,i)=>data[i*4]!);}finally{URL.revokeObjectURL(url);}
      },Array.from(png));
      assert.ok(values[0]!>0&&values[255]!<255);
      for(let i=0;i<256;i++){assert.ok(Math.abs(values[i]!-sampleTone(tone,i/255)*255)<=3);if(i)assert.ok(values[i]!>=values[i-1]!);}
    }
  }finally{await browser.close();}
});
