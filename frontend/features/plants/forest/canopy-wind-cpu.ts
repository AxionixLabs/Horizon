import { WIND_REGIONS,WIND_MAX_SHIFT,WIND_RENDER_SIZE } from "./canopy-wind-field.js";
import { CANOPY_SITES } from "./illustration-layout.js";
import type { WindFrame } from "./canopy-wind-renderer.js";

export const CPU_WIND_FRAME_MS=1000/12;
const {width,height}=WIND_RENDER_SIZE;
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
const smooth=(a:number,b:number,v:number)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
type Region=typeof WIND_REGIONS[number];
/** 同一标定及保护域；使用像素中心，避免中央与根部的静态纹理被采样改写。 */
export function cpuWindWeight(region:Region,x:number,y:number){
  const radial=1-smooth(.18,1,Math.hypot((x-region.x)/region.rx,(y-region.y)/region.ry));
  if(!radial)return 0;
  let protection=1;
  for(const s of CANOPY_SITES){
    protection*=smooth(1,1.7,Math.hypot((x-s.x)/(s.rx+20),(y-s.y)/(s.ry+28)));
    if(!protection)return 0;
  }
  return radial*smooth(0,.9,Math.abs(y-region.rootY)/region.ry)*protection*smooth(0,16,Math.min(x,width-x,y,height-y));
}
export function cpuWindShift(region:Region,frame:WindFrame){
  const {time:t,rain,seed,gust}=frame,phase=region.phase;
  const wave=Math.sin(t*.71+phase+seed)*.62+Math.sin(t*1.13-phase*1.7+seed*.41)*.38;
  const delay=(gust[2]>=0?region.x:width-region.x)*.0008;
  const q=clamp((gust[0]-delay)/Math.max(.1,gust[1]*.78),0,1);
  const pulse=Math.sin(q*Math.PI)*Math.sin(q*1.5*Math.PI)*gust[2]*gust[3];
  const shift=region.amplitude*(wave*(.32+rain*.20)+pulse*.83);
  return [clamp(shift,-WIND_MAX_SHIFT,WIND_MAX_SHIFT)*(frame.blend??1),clamp(shift*.15*Math.sin(phase+t*.4),-WIND_MAX_SHIFT,WIND_MAX_SHIFT)*(frame.blend??1)] as const;
}
/** 正式无 GPU 路径：一次读回源像素，预计算五个互不重叠区域，只更新局部脏矩形。 */
export function createCpuCanopyWindRenderer(canvas:HTMLCanvasElement,artwork:HTMLCanvasElement){
  try{
    const source=artwork.getContext("2d"),ctx=canvas.getContext("2d",{alpha:false});
    if(!source||!ctx||canvas.width!==width||canvas.height!==height)return null;
    const pixels=source.getImageData(0,0,width,height).data;
    ctx.drawImage(artwork,0,0);
    const patches=WIND_REGIONS.map(region=>{
      const x=Math.max(0,Math.floor(region.x-region.rx)),y=Math.max(0,Math.floor(region.y-region.ry));
      const w=Math.min(width,Math.ceil(region.x+region.rx))-x,h=Math.min(height,Math.ceil(region.y+region.ry))-y;
      const image=source.getImageData(x,y,w,h),weights=new Float32Array(w*h),indices:number[]=[];
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const k=j*w+i,weight=cpuWindWeight(region,x+i+.5,y+j+.5);
        if(weight>0){weights[k]=weight;indices.push(k);}
      }
      return {region,x,y,w,h,image,weights,indices:Uint32Array.from(indices)};
    });
    let disposed=false;
    return {dispose(){disposed=true;},draw(frame:WindFrame){
      if(disposed)return false;
      for(const patch of patches){
        const {region,x,y,w,image,weights,indices}=patch,[dx,dy]=cpuWindShift(region,frame);
        const output=image.data;
        for(const k of indices){
          const weight=weights[k]!,sx=clamp(x+k%w-dx*weight,0,width-1),sy=clamp(y+Math.floor(k/w)-dy*weight,0,height-1);
          const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
          const a=(iy*width+ix)*4,b=(iy*width+Math.min(ix+1,width-1))*4,c=(Math.min(iy+1,height-1)*width+ix)*4,d=(Math.min(iy+1,height-1)*width+Math.min(ix+1,width-1))*4;
          for(let channel=0;channel<3;channel++){
            output[k*4+channel]=(pixels[a+channel]!*(1-fx)+pixels[b+channel]!*fx)*(1-fy)+(pixels[c+channel]!*(1-fx)+pixels[d+channel]!*fx)*fy;
          }
        }
        ctx.putImageData(image,x,y);
      }
      return true;
    }};
  }catch{return null;}
}
