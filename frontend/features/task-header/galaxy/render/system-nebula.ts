import { makeLayer } from "./canvas.js";
import type { SystemTheme } from "../model/system-themes.js";

/** A bounded emission/dark-dust raster, created once; no animated noise or CSS blur. */
export function createSystemNebula(theme: SystemTheme) {
  const width = 640, height = 384, layer = makeLayer(width,height,1), front = makeLayer(width,height,1), pixels = layer.context.createImageData(width,height), near = front.context.createImageData(width,height);
  const hash = (x:number,y:number) => { let n = Math.imul(x,374761393)^Math.imul(y,668265263); n=Math.imul(n^n>>>13,1274126177);return ((n^n>>>16)>>>0)/4294967295; };
  const noise = (x:number,y:number) => {
    const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);
    return (hash(ix,iy)*(1-sx)+hash(ix+1,iy)*sx)*(1-sy)+(hash(ix,iy+1)*(1-sx)+hash(ix+1,iy+1)*sx)*sy;
  };
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const u=(x/width-.5)*2,v=(y/height-.5)*2;
    const broad=noise(u*3+10,v*3+20), detail=noise(u*12+40,v*12+50), fine=noise(u*38+70,v*38+80);
    const warp=(broad-.5)*.36, density=Math.max(0,broad*.55+detail*.34+fine*.11-.29);
    let cloud=0,dark=0;
    if(theme.family==="ice") {
      const ribbon=v+.15*Math.sin(u*5)+warp;
      cloud=Math.exp(-ribbon*ribbon/.07)*Math.exp(-u*u*2.2);
      dark=Math.exp(-Math.pow(ribbon+.045,2)/.003)*.34;
    } else if(theme.family==="ember") {
      const radius=Math.hypot(u*.9,v*1.3+warp),angle=Math.atan2(v,u);
      cloud=Math.exp(-Math.pow(radius-.42,2)/.065)*(.62+.38*Math.sin(angle+1.2)**2);
      dark=Math.exp(-Math.pow(radius-.31,2)/.006)*.45;
    } else {
      const branch=v-.38*Math.sin(u*3.5)+warp;
      cloud=(Math.exp(-branch*branch/.06)+Math.exp(-Math.pow(branch-.32,2)/.022)*.55)*Math.exp(-u*u*1.8);
      dark=Math.exp(-Math.pow(branch+.06,2)/.004)*.38;
    }
    const edge=Math.max(0,1-Math.hypot(u*.94,v*.9))**1.2;
    const radiance=(cloud*density-dark*(.2+detail*.4))*edge*theme.cloudStrength;
    const i=(y*width+x)*4;
    pixels.data[i]=radiance<0?3:theme.cloud[0];pixels.data[i+1]=radiance<0?8:theme.cloud[1];pixels.data[i+2]=radiance<0?13:theme.cloud[2];
    pixels.data[i+3]=Math.round(Math.min(.6,Math.abs(radiance))*255);
    near.data[i]=pixels.data[i]!;near.data[i+1]=pixels.data[i+1]!;near.data[i+2]=pixels.data[i+2]!;
    near.data[i+3]=Math.round(Math.max(0,detail-.56)*Math.abs(radiance)*220);
  }
  layer.context.putImageData(pixels,0,0);front.context.putImageData(near,0,0);return { back:layer.image,front:front.image };
}
