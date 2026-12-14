import { WIND_REGIONS,WIND_RENDER_SIZE,windSpatialWeight } from "./canopy-wind-field.js";
import { EVENT_TRUNKS } from "./canopy-event-depth.js";

export const TEXTURE_DETAIL_LIMIT=3;
const {width,height}=WIND_RENDER_SIZE;
const smooth=(a:number,b:number,v:number)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t);};
type Point=readonly [number,number];
/** 仅在已标定树干内核中生效，距离轮廓不足一像素时归零。 */
function trunkWeight(points:readonly Point[],x:number,y:number){
  let inside=false,edge=Infinity;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [ax,ay]=points[j]!,[bx,by]=points[i]!,dx=bx-ax,dy=by-ay;
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
    edge=Math.min(edge,Math.hypot(x-ax-dx*t,y-ay-dy*t));
  }
  return inside?smooth(1,2.5,edge)*smooth(155,175,y)*(1-smooth(325,345,y)):0;
}
/** 原画既有微观对比；抑制纯暗、强边缘及高光，不合成噪声或伪造叶脉。 */
export function organicDetailDelta(center:number,left:number,right:number,up:number,down:number,strength:number){
  const low=Math.min(center,left,right,up,down),high=Math.max(center,left,right,up,down);
  const gate=smooth(16,50,center)*(1-smooth(175,225,center))*(1-smooth(24,64,high-low));
  const detail=center-(left+right+up+down)*.25;
  return Math.max(-TEXTURE_DETAIL_LIMIT,Math.min(TEXTURE_DETAIL_LIMIT,detail*.32*gate*Math.max(0,Math.min(1,strength))));
}
/** 一次性预处理已合成的原画；不改 alpha，不修改中央光廊与种植根部。 */
export function refineOrganicTexture(pixels:Uint8ClampedArray){
  if(pixels.length!==width*height*4)throw new RangeError("有机纹理尺寸不匹配");
  const luma=new Float32Array(width*height),weights=new Float32Array(width*height);
  for(let k=0;k<luma.length;k++){const i=k*4;luma[k]=pixels[i]!*.2126+pixels[i+1]!*.7152+pixels[i+2]!*.0722;}
  for(const region of WIND_REGIONS){
    for(let y=Math.max(1,Math.floor(region.y-region.ry));y<Math.min(height-1,Math.ceil(region.y+region.ry));y++){
      for(let x=Math.max(1,Math.floor(region.x-region.rx));x<Math.min(width-1,Math.ceil(region.x+region.rx));x++){
        const k=y*width+x,i=k*4,pigment=smooth(.02,.12,(Math.max(pixels[i+1]!,pixels[i+2]!)-pixels[i]!)/255);
        const w=windSpatialWeight(region,x+.5,y+.5)*pigment*(region.id.includes("crown")?.42:region.id==="front-fern"?.8:1);
        weights[k]=Math.max(weights[k]!,w);
      }
    }
  }
  for(const points of EVENT_TRUNKS){
    // 中央光廊保持原样；仅复用外围树干内核，不将遮挡多边形当作真实树皮分割。
    const minX=Math.min(...points.map(p=>p[0])),maxX=Math.max(...points.map(p=>p[0]));
    if(minX<680&&maxX>500)continue;
    for(let y=155;y<345;y++)for(let x=minX;x<=maxX;x++){
      const k=y*width+x;weights[k]=Math.max(weights[k]!,trunkWeight(points,x+.5,y+.5)*.55);
    }
  }
  let changed=0,maxDelta=0;
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const k=y*width+x,i=k*4,w=weights[k]!;
    if(!w||pixels[i+3]!==255||pixels[i-1]!==255||pixels[i+7]!==255||pixels[i-width*4+3]!==255||pixels[i+width*4+3]!==255)continue;
    const delta=Math.round(organicDetailDelta(luma[k]!,luma[k-1]!,luma[k+1]!,luma[k-width]!,luma[k+width]!,w));
    if(!delta)continue;
    // 同一整数增量保留通道差，避免某个通道先截断造成色偏。
    const low=Math.min(pixels[i]!,pixels[i+1]!,pixels[i+2]!),high=Math.max(pixels[i]!,pixels[i+1]!,pixels[i+2]!);
    const safe=Math.max(-low,Math.min(255-high,delta));
    if(!safe)continue;
    for(let c=0;c<3;c++)pixels[i+c]=pixels[i+c]!+safe;
    changed++;maxDelta=Math.max(maxDelta,Math.abs(safe));
  }
  return {changed,maxDelta};
}
