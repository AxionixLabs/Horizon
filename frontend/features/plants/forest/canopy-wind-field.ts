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
export const WIND_VERTEX=`
attribute vec2 position;
varying vec2 uv;
void main(){uv=vec2((position.x+1.0)*0.5,(1.0-position.y)*0.5);gl_Position=vec4(position,0.0,1.0);}
`;
/** 单次反向纹理采样：不以多张透明位图叠加模拟位移。 */
export const WIND_FRAGMENT=`
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform sampler2D artwork;
uniform vec4 climate;
uniform vec4 gust;
uniform float phaseSeed;
const vec2 size=vec2(1200.0,600.0);
float pocket(vec2 p,vec2 center,vec2 radius){
  return 1.0-smoothstep(0.18,1.0,length((p-center)/radius));
}
vec2 field(vec2 p,vec2 center,vec2 radius,float root,float amplitude,float phase){
  float weight=pocket(p,center,radius)*smoothstep(0.0,0.9,abs(p.y-root)/radius.y);
  float t=climate.x;
  float wave=sin(t*0.71+phase+phaseSeed)*0.62+sin(t*1.13-phase*1.7+phaseSeed*0.41)*0.38;
  float delay=mix(1200.0-center.x,center.x,step(0.0,gust.z))*0.0008;
  float q=clamp((gust.x-delay)/max(0.1,gust.y*0.78),0.0,1.0);
  float pulse=sin(q*3.14159265)*sin(q*4.71238898)*gust.z*gust.w;
  float shift=amplitude*(wave*(0.32+climate.y*0.20)+pulse*0.83)*weight;
  return vec2(shift,shift*0.15*sin(phase+t*0.4));
}
void main(){
  vec2 p=uv*size,displacement=vec2(0.0);
  ${WIND_REGIONS.map(r=>"displacement+=field(p,vec2("+gl(r.x)+","+gl(r.y)+"),vec2("+gl(r.rx)+","+gl(r.ry)+"),"+gl(r.rootY)+","+gl(r.amplitude)+","+gl(r.phase)+");").join("\n")}
  float protection=1.0;
  ${CANOPY_SITES.map(s=>"protection*=smoothstep(1.0,1.7,length((p-vec2("+gl(s.x)+","+gl(s.y)+"))/vec2("+gl(s.rx+20)+","+gl(s.ry+28)+")));").join("\n")}
  float edge=smoothstep(0.0,16.0,min(min(p.x,size.x-p.x),min(p.y,size.y-p.y)));
  displacement=clamp(displacement,vec2(-${gl(WIND_MAX_SHIFT)}),vec2(${gl(WIND_MAX_SHIFT)}))*protection*edge;
  vec3 color=texture2D(artwork,clamp((p-displacement)/size,0.0,1.0)).rgb;
  // 只改变日光照射区的局部亮度，不制造夜间光束或移动中央地形。
  float t=climate.x;
  float dapple=pocket(p,vec2(493.0+sin(t*0.48+phaseSeed)*22.0,345.0),vec2(82.0,68.0))*(0.5+0.5*sin(t*0.84+phaseSeed));
  dapple+=pocket(p,vec2(775.0+sin(t*0.39+1.7)*18.0,395.0),vec2(77.0,58.0))*(0.5+0.5*sin(t*0.62+2.5));
  color*=1.0+min(0.075,dapple*climate.z*0.075);
  gl_FragColor=vec4(color,1.0);
}
`;
