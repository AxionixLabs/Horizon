import { LEAF_SURFACE_LIMITS } from "./leaf-surface.js";
import { CANOPY_ART,CANOPY_SITES } from "./illustration-layout.js";

/** 以已选原画为标定对象：左右叶片、林冠、前景蕨叶。中间细树干不参加形变。 */
export const WIND_REGIONS=[
  {id:"left-leaf",x:135,y:235,rx:178,ry:110,rootY:343,amplitude:7.2,phase:.2},
  {id:"right-leaf",x:1088,y:395,rx:112,ry:100,rootY:495,amplitude:6.4,phase:1.8},
  {id:"left-crown",x:251,y:55,rx:173,ry:54,rootY:2,amplitude:2.8,phase:2.6},
  {id:"right-crown",x:881,y:62,rx:190,ry:62,rootY:3,amplitude:3.1,phase:4.1},
  {id:"front-fern",x:155,y:516,rx:125,ry:72,rootY:588,amplitude:5.4,phase:5.2},
] as const;
export const WIND_MAX_SHIFT=9;
export const WIND_FRAME_MS=1000/24;
export const WIND_RENDER_SIZE={width:1200,height:600} as const;
export function supportsCanopyWind(blob:string|undefined){return blob===CANOPY_ART.gitBlob;}
const gl=(n:number)=>n.toFixed(3);
const smooth=(a:number,b:number,v:number)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t);};
/** 与片元着色器相同的区域权重，供 CPU 及附着材质使用。 */
export function windSpatialWeight(region:typeof WIND_REGIONS[number],x:number,y:number){
  const radial=1-smooth(.18,1,Math.hypot((x-region.x)/region.rx,(y-region.y)/region.ry));
  if(!radial)return 0;
  let protection=1;
  for(const s of CANOPY_SITES){
    protection*=smooth(1,1.7,Math.hypot((x-s.x)/(s.rx+20),(y-s.y)/(s.ry+28)));
    if(!protection)return 0;
  }
  return radial*smooth(0,.9,Math.abs(y-region.rootY)/region.ry)*protection*smooth(0,16,Math.min(x,WIND_RENDER_SIZE.width-x,y,WIND_RENDER_SIZE.height-y));
}
export const WIND_VERTEX=`
attribute vec2 position;
varying highp vec2 uv;
void main(){uv=vec2((position.x+1.0)*0.5,(1.0-position.y)*0.5);gl_Position=vec4(position,0.0,1.0);}
`;
/** 单次反向纹理采样：不以多张透明位图叠加模拟位移。 */
export const WIND_FRAGMENT=`
precision highp float;
varying highp vec2 uv;
uniform sampler2D artwork;
uniform vec2 shifts[5];
uniform vec4 surfaces[5];
const vec2 size=vec2(1200.0,600.0);
float pocket(vec2 p,vec2 center,vec2 radius){
  return 1.0-smoothstep(0.18,1.0,length((p-center)/radius));
}
float fieldWeight(vec2 p,vec2 center,vec2 radius,float root){
  return pocket(p,center,radius)*smoothstep(0.0,0.9,abs(p.y-root)/radius.y);
}
void main(){
  vec2 p=uv*size,displacement=vec2(0.0);
  vec4 surface=vec4(0.0);
  ${WIND_REGIONS.map((r,i)=>"float w"+i+"=fieldWeight(p,vec2("+gl(r.x)+","+gl(r.y)+"),vec2("+gl(r.rx)+","+gl(r.ry)+"),"+gl(r.rootY)+"); displacement+=shifts["+i+"]*w"+i+"; surface+=surfaces["+i+"]*w"+i+";").join("\n")}
  float protection=1.0;
  ${CANOPY_SITES.map(s=>"protection*=smoothstep(1.0,1.7,length((p-vec2("+gl(s.x)+","+gl(s.y)+"))/vec2("+gl(s.rx+20)+","+gl(s.ry+28)+")));").join("\n")}
  float edge=smoothstep(0.0,16.0,min(min(p.x,size.x-p.x),min(p.y,size.y-p.y)));
  displacement=clamp(displacement,vec2(-${gl(WIND_MAX_SHIFT)}),vec2(${gl(WIND_MAX_SHIFT)}))*protection*edge;
  vec3 color=texture2D(artwork,clamp((p-displacement)/size,0.0,1.0)).rgb;
  surface*=protection*edge;
  float pigment=smoothstep(0.015,0.12,max(color.g,color.b)-color.r);
  float value=max(color.r,max(color.g,color.b));
  float highlight=smoothstep(0.28,0.70,value)*(1.0-smoothstep(0.86,1.0,value));
  float velvet=smoothstep(0.025,0.13,max(color.g,color.b)-color.r)*smoothstep(0.08,0.32,value)*(1.0-smoothstep(0.50,0.80,value))*surface.w;
  float gain=1.0+pigment*(highlight*surface.y-(1.0-highlight*0.55)*surface.x)+velvet;
  float green=smoothstep(0.025,0.16,color.g-color.r)*smoothstep(-0.015,0.10,color.g-color.b);
  float mid=smoothstep(0.23,0.55,color.g)*(1.0-smoothstep(0.78,0.96,color.g));
  float transmission=green*mid*surface.z;
  vec3 channelGain=clamp(vec3(gain)+transmission*vec3(1.0,0.65,-0.20),vec3(${gl(1-LEAF_SURFACE_LIMITS.darken)}),vec3(${gl(1+LEAF_SURFACE_LIMITS.sheen)}));
  gl_FragColor=vec4(clamp(color*channelGain,0.0,1.0),1.0);
}
`;
