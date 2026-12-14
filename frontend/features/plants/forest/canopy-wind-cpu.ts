import { WIND_REGIONS,WIND_RENDER_SIZE,windSpatialWeight } from "./canopy-wind-field.js";
import { leafSurfaceCoefficients,leafSurfaceGain,leafTransmission,leafChannelGain,velvetDiffuseGain } from "./leaf-surface.js";
import { windShift } from "./wind-temporal.js";
import type { WindFrame } from "./canopy-wind-renderer.js";

export const CPU_WIND_FRAME_MS=1000/12;
const {width,height}=WIND_RENDER_SIZE;
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
export const cpuWindWeight=windSpatialWeight;
export const cpuWindShift=windShift;
/** 正式无 GPU 路径：一次读回源像素，预计算五个互不重叠区域，只更新局部脏矩形。 */
export function createCpuCanopyWindRenderer(canvas:HTMLCanvasElement,artwork:HTMLCanvasElement){
  try{
    const source=artwork.getContext("2d"),ctx=canvas.getContext("2d",{alpha:false});
    if(!source||!ctx||canvas.width!==width||canvas.height!==height||artwork.width!==width||artwork.height!==height)return null;
    const pixels=source.getImageData(0,0,width,height).data;
    ctx.drawImage(artwork,0,0);
    const patches=WIND_REGIONS.map(region=>{
      const x=Math.max(0,Math.floor(region.x-region.rx)),y=Math.max(0,Math.floor(region.y-region.ry));
      const w=Math.min(width,Math.ceil(region.x+region.rx))-x,h=Math.min(height,Math.ceil(region.y+region.ry))-y;
      const image=ctx.createImageData(w,h),weights=new Float32Array(w*h),indices:number[]=[];
      // 从唯一一次源读回复制局部初始像素，避免五次额外 Canvas 读回。
      for(let j=0;j<h;j++)image.data.set(pixels.subarray(((y+j)*width+x)*4,((y+j)*width+x+w)*4),j*w*4);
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
        const output=image.data,[darken,sheen,transmission,diffuse]=leafSurfaceCoefficients(frame.surface,region,dx,frame.blend);
        for(const k of indices){
          const weight=weights[k]!,sx=clamp(x+k%w-dx*weight,0,width-1),sy=clamp(y+Math.floor(k/w)-dy*weight,0,height-1);
          const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
          const a=(iy*width+ix)*4,b=(iy*width+Math.min(ix+1,width-1))*4,c=(Math.min(iy+1,height-1)*width+ix)*4,d=(Math.min(iy+1,height-1)*width+Math.min(ix+1,width-1))*4;
          for(let channel=0;channel<3;channel++){
            output[k*4+channel]=(pixels[a+channel]!*(1-fx)+pixels[b+channel]!*fx)*(1-fy)+(pixels[c+channel]!*(1-fx)+pixels[d+channel]!*fx)*fy;
          }
          if(darken||sheen||transmission||diffuse){
            const offset=k*4,r=output[offset]!/255,g=output[offset+1]!/255,b=output[offset+2]!/255;
            const gain=leafSurfaceGain(r,g,b,darken*weight,sheen*weight)+(diffuse?velvetDiffuseGain(r,g,b,diffuse*weight):0),tint=leafTransmission(r,g,b,transmission*weight);
            output[offset]=output[offset]!*leafChannelGain(gain,tint,0);output[offset+1]=output[offset+1]!*leafChannelGain(gain,tint,1);output[offset+2]=output[offset+2]!*leafChannelGain(gain,tint,2);
          }
        }
        ctx.putImageData(image,x,y);
      }
      return true;
    }};
  }catch{return null;}
}
