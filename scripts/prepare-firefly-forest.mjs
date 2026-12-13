/** 原创离线森林绘画生成器。运行 node scripts/prepare-firefly-forest.mjs；不参与浏览器渲染。
 * 固定种子、2:1 画布、三张森林透明 PNG 与五形态植物图集。修改种植位时须同步更新并执行素材回归。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

function paintForest() {
  const W=1000,H=500,S=5/6;
  const sites=[[278,462,67,17],[462,399,53,13],[765,412,57,14],[949,465,66,17],[423,535,81,20],[810,542,83,20]];
  let state=145843;
  const rnd=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const range=(a,b)=>a+(b-a)*rnd(),pick=a=>a[Math.floor(rnd()*a.length)],clamp=(v,a=0,b=255)=>Math.max(a,Math.min(b,v));
  const canvas=()=>new Uint8Array(W*H*4);
  function pixel(buf,x,y,c,a){
    if(x<0||x>=W||y<0||y>=H||a<=0)return;
    const p=(y*W+x)*4,old=buf[p+3]/255,alpha=clamp(a,0,1),next=alpha+old*(1-alpha);
    for(let k=0;k<3;k++)buf[p+k]=Math.round((c[k]*alpha+buf[p+k]*old*(1-alpha))/next);
    buf[p+3]=Math.round(next*255);
  }
  function polygon(buf,points,color,alpha=1,grain=7,light=0){
    const p=points.map(([x,y])=>[x*S,y*S]);
    const left=Math.max(0,Math.floor(Math.min(...p.map(q=>q[0])))),right=Math.min(W-1,Math.ceil(Math.max(...p.map(q=>q[0]))));
    const top=Math.max(0,Math.floor(Math.min(...p.map(q=>q[1])))),bottom=Math.min(H-1,Math.ceil(Math.max(...p.map(q=>q[1]))));
    for(let y=top;y<=bottom;y++){
      const cuts=[];
      for(let i=0,j=p.length-1;i<p.length;j=i++)if((p[i][1]>y+.5)!==(p[j][1]>y+.5))cuts.push(p[i][0]+(y+.5-p[i][1])*(p[j][0]-p[i][0])/(p[j][1]-p[i][1]));
      cuts.sort((a,b)=>a-b);
      for(let i=0;i+1<cuts.length;i+=2){
        const a=cuts[i],b=cuts[i+1];
        for(let x=Math.max(left,Math.floor(a));x<=Math.min(right,Math.floor(b));x++){
          const cov=Math.max(0,Math.min(x+1,b)-Math.max(x,a));if(!cov)continue;
          let hash=Math.imul(x+119,374761393)^Math.imul(y+733,668265263);hash=Math.imul(hash^(hash>>>13),1274126177);
          const noise=((hash>>>24)/255-.5)*grain+(Math.sin(x*.11+y*.05)*.6+Math.sin(y*.39-x*.08)*.4)*grain*.31;
          const shade=noise+light*(1-(y-top)/Math.max(1,bottom-top));
          pixel(buf,x,y,color.map((c,k)=>clamp(c+shade*(k===2?.86:1))),alpha*cov);
        }
      }
    }
  }
  const darker=(c,k)=>c.map(v=>clamp(v*k)),lighter=(c,n)=>c.map((v,i)=>clamp(v+n*(i===0?1:.9)));
  function line(buf,x,y,tx,ty,width,color,alpha=.8){const dx=tx-x,dy=ty-y,d=Math.hypot(dx,dy)||1,nx=-dy/d*width/2,ny=dx/d*width/2;polygon(buf,[[x+nx,y+ny],[tx+nx*.25,ty+ny*.25],[tx-nx*.25,ty-ny*.25],[x-nx,y-ny]],color,alpha,5);}
  // 手绘式笔触：每片叶的左右两面不同亮度，叶脉和缺口不依赖运行时路径。
  function leaf(buf,x,y,angle,len,width,c,alpha=1,detail=true){
    const dx=Math.cos(angle),dy=Math.sin(angle),nx=-dy,ny=dx,bend=range(-.16,.16)*len;
    const p=(t,w)=>[x+dx*len*t+nx*(w+bend*t*t),y+dy*len*t+ny*(w+bend*t*t)];
    const a=p(0,0),b=p(.16,-width*.44),c1=p(.37,-width*.93),c2=p(.52,-width),d=p(.75,-width*.68),d2=p(.91,-width*.27),t=p(1,0),e2=p(.91,width*.20),e=p(.72,width*.56),f=p(.46,width*.83),f2=p(.31,width*.71),g=p(.13,width*.31),mid=p(.5,0);
    polygon(buf,[a,b,c1,c2,d,d2,t,e2,e,f,f2,g],darker(c,.72),alpha,9,9);
    polygon(buf,[a,b,c1,c2,d,d2,t,mid],c,alpha,10,13);
    polygon(buf,[a,mid,t,e2,e,f,f2,g],darker(c,.89),alpha*.93,8,5);
    if(detail&&len>24){
      line(buf,a[0],a[1],t[0],t[1],Math.max(.6,width*.085),lighter(c,22),alpha*.54);
      for(const q of [.3,.52,.69]){const m=p(q,0),v=p(q+.13,-width*.45);line(buf,m[0],m[1],v[0],v[1],.75,lighter(c,13),alpha*.35);}
      if(len>70){const v=p(.52,-width*.75),w=p(.86,-width*.25);line(buf,v[0],v[1],w[0],w[1],1.7,lighter(c,18),alpha*.3);}
    }
  }
  const fern=(buf,x,y,size,c)=>{
    for(let j=0;j<5;j++){
      const a=-2.64+j*.54+range(-.12,.12),l=size*range(.68,1.08),tx=x+Math.cos(a)*l,ty=y+Math.sin(a)*l;
      line(buf,x,y,tx,ty,1.4,lighter(c,18),.8);
      for(let k=1;k<7;k++){const t=k/7,px=x+(tx-x)*t,py=y+(ty-y)*t,pl=l*.29*(1-t)+3;leaf(buf,px,py,a-.96,pl,pl*.22,c,.85,false);leaf(buf,px,py,a+.96,pl*.87,pl*.21,darker(c,.83),.85,false);}
    }
  };
  const colors=[[37,109,125],[34,77,99],[43,124,114],[65,115,102],[94,117,74],[136,129,78],[87,87,123],[48,73,102],[110,79,111],[22,65,82]];
  function cluster(buf,x,y,size,c,kind){
    if(kind===0){fern(buf,x,y,size,c);return;}
    const count=kind===1?Math.floor(range(4,7)):Math.floor(range(5,10));
    for(let j=0;j<count;j++){
      const a=-2.98+j*2.85/(count-1)+range(-.21,.21),l=size*range(.43,1.03),w=l*(kind===1?range(.17,.29):range(.035,.105));
      const stem=l*range(.09,.28),px=x+Math.cos(a)*stem,py=y+Math.sin(a)*stem;
      line(buf,x,y,px,py,Math.max(.7,w*.075),lighter(c,14),.86);
      leaf(buf,px,py,a,l,w,j%4===0?lighter(c,15):darker(c,range(.79,1.04)),range(.87,1),true);
    }
  }
  function tree(buf,x,base,w,lean,c,alpha=1,detail=true){
    const top=x+lean,mx=x+lean*.40,mid=base*.47;
    const outline=[[x-w*1.45,base+2],[x-w*.81,base-13],[mx-w*.58,mid],[top-w*.43,-12],[top+w*.40,-12],[mx+w*.48,mid],[x+w*.68,base-8],[x+w*1.37,base+2],[x+w*.15,base-2]];
    polygon(buf,outline,c,alpha,detail?15:5,detail?7:3);
    polygon(buf,[[x+w*.30,base-8],[mx+w*.24,mid],[top+w*.35,-12],[top+w*.1,-12],[mx+w*.07,mid],[x+w*.02,base-4]],lighter(c,detail?20:9),alpha*.68,8,4);
    for(let i=0;i<(detail?4:2);i++){
      const y=range(18,base*.46),cx=top+(x-top)*y/base,bend=range(-104,104),ty=y-range(44,125),tx=cx+bend;
      line(buf,cx,y,tx,ty,w*range(.30,.52),darker(c,.91),alpha);
      if(detail){line(buf,cx,y,tx,ty,w*.08,lighter(c,12),alpha*.5);for(let j=0;j<5;j++)leaf(buf,tx+range(-22,22),ty+range(-8,15),range(-3.1,.2),range(15,46),range(4,12),darker(pick(colors),.65),alpha*.92,false);}
    }
    if(detail)for(let j=0;j<9;j++){const y=range(30,base-10),xx=top+(x-top)*y/base+range(-w*.3,w*.3);line(buf,xx,y,xx+range(-3,4),y-range(8,28),range(.8,2),lighter(c,range(6,16)),alpha*.58);}
  }
  const far=canvas(),middle=canvas(),front=canvas();
  // 远景雾中层：半透明冷青/淡紫色笔触，中央不预烘焙强光。
  for(let layer=0;layer<3;layer++)for(let i=0;i<15;i++){
    const x=20+i*84+range(-52,52),base=range(315,425)+layer*13,c=layer===0?pick([[96,143,151],[112,142,151],[114,139,164]]):layer===1?pick([[66,110,133],[71,128,137],[100,113,145]]):pick([[42,88,112],[54,98,118],[64,100,128]]);
    tree(far,x,base,range(2,7+layer*2),range(-75,75),c,range(.19,.41)+layer*.09,false);
    for(let j=0;j<7;j++){const y=range(-15,100+layer*28);leaf(far,x+range(-45,45),y,range(-3.1,3.1),range(14,45),range(6,13),c,range(.09,.23)+layer*.06,false);}
  }
  // 主干仅置于侧翼，留下中央光廊。形态、树皮及树冠各自有纹理。
  for(const [x,base,w,lean] of [[35,558,27,-23],[147,491,13,49],[280,397,9,-40],[384,362,5,32],[877,374,7,-21],[1005,432,14,39],[1110,546,22,-35],[1192,590,33,-26]]){
    tree(middle,x,base,w,lean,pick([[17,40,57],[22,48,64],[26,54,69],[24,45,65]]),.98,true);
    for(let j=0;j<22;j++){
      const px=x+lean+range(-92,94),py=range(-45,130)*(w<10?.82:1),l=range(22,65)*(w<10?.82:1);
      leaf(middle,px,py,range(-3.14,3.14),l,range(7,17),darker(pick([colors[0],colors[1],colors[2],colors[7],colors[9],colors[9]]),range(.40,.74)),range(.76,.99),j%3===0);
    }
  }
  // 地表分层颜料：不画硬边道路，用不规则低矮苔色笔触连接林地。
  for(let i=0;i<400;i++){
    const x=range(-25,1225),y=range(355,610),path=610+Math.sin((y-350)/74)*39;
    if(Math.abs(x-path)<(y-350)*.18+24)continue;
    const w=range(10,45)*(y>500?1.25:.8),h=range(2,8),c=darker(pick(colors),range(.36,.65));
    polygon(y<500?middle:front,[[x-w,y],[x-w*.65,y-h*.8],[x+w*.18,y-h],[x+w,y-1],[x+w*.48,y+h*.44],[x-w*.31,y+h*.55]],c,range(.26,.69),9,4);
  }
  // 地表小笔触与低矮植物沿边缘向中心递减，保留种植位置。
  for(let i=0;i<370;i++){
    const y=range(365,630),x=range(-45,1245),near=y>506,edge=Math.min(x,1200-x),size=(near?range(35,90):range(16,57))*(edge<130?1.28:1);
    if(Math.abs(x-(610+Math.sin((y-350)/74)*39))<(y-350)*.16+25&&y<580)continue;
    if(sites.some(([sx,sy,rx,ry])=>Math.abs(x-sx)<rx+size*.20&&Math.abs(y-sy)<ry+size*.23))continue;
    const buf=near?front:middle,c=darker(pick(colors),near?range(.80,1.09):range(.65,.94));
    cluster(buf,x,y,size,c,Math.floor(range(0,3)));
  }
  // 大叶框景：落点在视口外缘，不挤压中心。
  for(const [x,y,s,c,k] of [[-18,540,151,colors[0],1],[45,620,140,colors[2],1],[156,638,113,colors[1],1],[263,628,86,colors[5],2],[1204,520,160,colors[0],1],[1185,638,148,colors[1],1],[1033,626,114,colors[3],1],[928,632,91,colors[5],2],[170,610,75,colors[8],2]])cluster(front,x,y,s,c,k);
  // 所有绘画层从种植土壤核心淡出；不从参考图裁剪或复制。
  for(const buf of [middle,front])for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const p=(y*W+x)*4;if(!buf[p+3])continue;
    const xx=x/S,yy=y/S;let a=1;
    for(const [sx,sy,rx,ry] of sites){const d=Math.hypot((xx-sx)/(rx+4),(yy-sy)/(ry+5));a=Math.min(a,clamp((d-1)/.47,0,1));}
    buf[p+3]=Math.round(buf[p+3]*a);if(!buf[p+3])buf.fill(0,p,p+4);
  }

  // 与森林共享同一离线颜料笔触，五种形态只代表配置类别。
  const forms=["broadleaf","fern","flower","succulent","other"];
  const cw=288,ch=260,atlas=new Uint8Array(cw*forms.length*ch*4);
  for(let index=0;index<forms.length;index++){
    state=145843+index*731;
    const buf=canvas(),x=172.8,y=278.4,scale=2.4;
    const at=(dx,dy)=>[x+dx*scale,y+dy*scale];
    const sprout=(dx,dy,angle,len,width,c)=>{const [px,py]=at(dx,dy);line(buf,x,y,px,py,2.3,lighter(c,13),.9);leaf(buf,px,py,angle,len*scale,width*scale,c,1,true);};
    const greens=[[42,115,101],[53,127,117],[67,138,120],[35,92,101],[98,146,106]];
    if(index===1){
      fern(buf,x,y,82*scale,[55,131,112]);
      fern(buf,x-9*scale,y+2*scale,56*scale,[42,102,108]);
    }else if(index===3){
      for(let j=0;j<9;j++){const angle=-2.95+j*.34;const c=greens[j%greens.length];sprout(0,0,angle,36+(j%3)*6,9+(j%2)*3,c);}
      for(let j=0;j<5;j++)sprout(0,-4,-2.65+j*.54,34,8,greens[(j+2)%5]);
    }else{
      const narrow=index===4;
      const positions=[[-8,-12,-2.83,45,13], [7,-20,-.37,45,14],[-14,-36,-2.35,54,13],[10,-46,-.83,52,14],[0,-54,-1.55,52,12],[-6,-22,-1.97,42,11],[7,-9,-.11,40,10]];
      for(let j=0;j<positions.length;j++){const [dx,dy,a,l,w]=positions[j];sprout(dx,dy,a,l*(narrow?.85:1),w*(narrow?.45:1),greens[j%5]);}
      if(index===2){
        for(const [dx,dy,r] of [[-27,-81,10],[24,-74,11],[2,-99,9]]){
          const [px,py]=at(dx,dy);line(buf,x,y,px,py,2.2,[76,118,103],.92);
          for(let j=0;j<5;j++)leaf(buf,px,py,-Math.PI/2+j*Math.PI*2/5,r*scale,r*.48*scale,j%2?[201,151,169]:[178,126,151],.98,true);
          polygon(buf,Array.from({length:9},(_,j)=>[px+Math.cos(j*Math.PI*2/9)*r*.26*scale,py+Math.sin(j*Math.PI*2/9)*r*.26*scale]),[230,197,119],1,6,4);
        }
      }
    }
    // 固定 cell 采用 PLANT_ART_VIEW 的 2x 映射；四周 2px 安全边缘，避免图集采样串色。
    for(let row=2;row<ch-2;row++)for(let col=2;col<cw-2;col++){
      const src=(row*W+col)*4,dst=(row*cw*forms.length+index*cw+col)*4;
      atlas.set(buf.subarray(src,src+4),dst);
    }
  }
  return {width:W,height:H,layers:{distant:far,woodland:middle,understory:front},botanical:{pixels:atlas,width:cw*forms.length,height:ch}};
}

function encodePng(rgba,w,h){
  // 离线 PNG 编码：保留 alpha 和低频明暗，量化细微颜料颗粒，确定性固定 Huffman 压缩。
  const raw=new Uint8Array(h*(1+w*4));
  for(let y=0;y<h;y++){
    const start=y*(1+w*4);raw[start]=1;
    const previous=[0,0,0,0];
    for(let x=0;x<w;x++)for(let c=0;c<4;c++){
      const p=(y*w+x)*4,v=rgba[p+3]===0?0:c===3?rgba[p+c]:Math.min(255,Math.round(rgba[p+c]/4)*4);
      raw[start+1+x*4+c]=(v-previous[c])&255;previous[c]=v;
    }
  }
  const out=[0x78,0x01];let bits=0,nb=0;
  const put=(v,n)=>{bits|=v<<nb;nb+=n;while(nb>=8){out.push(bits&255);bits>>>=8;nb-=8;}};
  const reverse=(v,n)=>{let r=0;for(let i=0;i<n;i++)r=(r<<1)|((v>>>i)&1);return r;};
  const sym=v=>{if(v<144)put(reverse(v+48,8),8);else if(v<256)put(reverse(v-144+400,9),9);else if(v<280)put(reverse(v-256,7),7);else put(reverse(v-280+192,8),8);};
  const lb=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258],le=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const db=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577],de=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const table=new Int32Array(65536).fill(-1),prev=new Int32Array(32768).fill(-1);
  const hash=i=>((Math.imul(raw[i],251)+raw[i+1])*251+raw[i+2])&65535;
  const insert=i=>{if(i+2>=raw.length)return -1;const h=hash(i),last=table[h];prev[i&32767]=last;table[h]=i;return last;};
  put(1,1);put(1,2);
  for(let i=0;i<raw.length;){
    let j=insert(i),best=2,dist=0,steps=0,max=Math.min(258,raw.length-i);
    while(j>=0&&i-j<=32768&&j<i&&steps++<20){
      if(raw[j]===raw[i]&&raw[j+best]===raw[i+best]){let n=1;while(n<max&&raw[j+n]===raw[i+n])n++;if(n>best){best=n;dist=i-j;if(n===max)break;}}
      const next=prev[j&32767];if(next>=j)break;j=next;
    }
    if(best>=3){let l=lb.length-1;while(lb[l]>best)l--;sym(257+l);put(best-lb[l],le[l]);let d=db.length-1;while(db[d]>dist)d--;put(reverse(d,5),5);put(dist-db[d],de[d]);for(let n=1;n<best;n++)insert(i+n);i+=best;}
    else{sym(raw[i]);i++;}
  }
  sym(256);if(nb)out.push(bits&255);
  let a=1,b=0;for(const v of raw){a=(a+v)%65521;b=(b+a)%65521;}
  const u32=n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];out.push(...u32((b<<16)|a));
  const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
  const chunk=(name,data)=>{const t=Array.from(name,c=>c.charCodeAt(0));let crc=0xffffffff;for(const v of t)crc=crcTable[(crc^v)&255]^(crc>>>8);for(const v of data)crc=crcTable[(crc^v)&255]^(crc>>>8);return [u32(data.length),t,data,u32(crc^0xffffffff)];};
  const pieces=[[137,80,78,71,13,10,26,10],...chunk('IHDR',[...u32(w),...u32(h),8,6,0,0,0]),...chunk('IDAT',out),...chunk('IEND',[])];
  const file=new Uint8Array(pieces.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of pieces){file.set(p,offset);offset+=p.length;}return file;
}

const output=new URL("../frontend/features/plants/forest/paint/",import.meta.url);
mkdirSync(output,{recursive:true});
const scene=paintForest();
const records=[];
for(const [name,pixels] of Object.entries(scene.layers)){
  const bytes=encodePng(pixels,scene.width,scene.height);
  writeFileSync(new URL(name+".png",output),bytes);
  records.push({name:name+".png",bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
}
const botanical=encodePng(scene.botanical.pixels,scene.botanical.width,scene.botanical.height);
writeFileSync(new URL("botanical.png",output),botanical);
records.push({name:"botanical.png",bytes:botanical.length,sha256:createHash("sha256").update(botanical).digest("hex")});
console.log(JSON.stringify({width:scene.width,height:scene.height,files:records},null,2));
