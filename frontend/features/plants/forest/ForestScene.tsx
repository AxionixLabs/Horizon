import { useEffect, useId, useRef, useState } from "react";
import { FOREST_VIEW, PLANTING_SITES } from "./composition.js";
import type { ForestEnvironment } from "./environment.js";
import { ForestFireflies } from "./ForestFireflies.js";
import { ForestPaintLayer, useForestPaint } from "./ForestPaint.js";
import { GROUND_STROKES,soilPath,UNDERSTORY } from "./art-composition.js";
import { seeded as seed } from "./optical-depth.js";
import "./forest-scene.css";

const trunks = Array.from({ length: 21 }, (_, i) => ({
  x: 35 + i * 57 + (seed(i + 1) - .5) * 72, width: 3 + seed(i + 40) * 12,
  lean: (seed(i + 80) - .5) * 92, base: 310 + seed(i + 110) * 110,
}));
const edgeTrees = [
  { x: 48, base: 555, w: 28, bend: -24 }, { x: 145, base: 466, w: 17, bend: 43 },
  { x: 258, base: 390, w: 11, bend: -13 }, { x: 350, base: 345, w: 9, bend: 22 },
  { x: 1087, base: 528, w: 24, bend: -50 }, { x: 1174, base: 574, w: 34, bend: 12 },
  { x: 991, base: 400, w: 13, bend: 29 }, { x: 899, base: 352, w: 8, bend: -31 },
];
const rain = Array.from({ length: 40 }, (_, i) => ({ x: seed(i + 700) * 1200, y: seed(i + 800) * 600, delay: -seed(i + 900) * 2 }));
// 林缘和前景叶片，不占种植位。通过复用剪影避免高密度纹理与逐叶动画。
const undergrowth = [
  { x: 12, y: 573, s: 1.35, a: -18 }, { x: 94, y: 584, s: 1.1, a: 17 },
  { x: 179, y: 584, s: .8, a: -12 }, { x: 45, y: 447, s: .95, a: 10 },
  { x: 225, y: 400, s: .43, a: -15 }, { x: 318, y: 355, s: .34, a: 6 },
  { x: 1158, y: 568, s: 1.45, a: 15 }, { x: 1070, y: 598, s: .98, a: -15 },
  { x: 1172, y: 455, s: 1.04, a: -10 }, { x: 1034, y: 381, s: .47, a: 8 },
  { x: 904, y: 346, s: .33, a: -8 }, { x: 260, y: 601, s: .55, a: 10 },
  { x: 966, y: 601, s: .55, a: -8 },
];

/** 静态插画几何与环境材质分离，业务植物共享投影，不在背景中烘焙。 */
export function ForestScene({ environment: e }: { environment: ForestEnvironment }) {
  const id = useId();
  const host = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState(false);
  const paint=useForestPaint(), painted=paint.status==="ready";
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let intersecting = typeof IntersectionObserver === "undefined";
    let disposed = false;
    const update = () => {
      if (!disposed) setActive(intersecting && !document.hidden);
    };
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(entries => {
      intersecting = entries.some(entry => entry.target === element && entry.isIntersecting && entry.intersectionRatio > 0);
      update();
    });
    document.addEventListener("visibilitychange", update);
    observer?.observe(element);
    update();
    return () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const key = (name: string) => id + "-" + name;
  const url = (name: string) => "url(#" + key(name) + ")";
  const tones=[e.leafShadow,e.leafLight,e.moss,e.copper,e.violet];
  return <svg ref={host} className="plant-forest-scene" data-paint-status={paint.status} data-artwork={painted?"painted":"vector"} data-paused={!active} data-wetting={e.rain > 0} data-firefly-active={e.firefly > .005} data-rain-active={e.rain > .005} aria-hidden="true" focusable="false" viewBox={"0 0 " + FOREST_VIEW.width + " " + FOREST_VIEW.height} preserveAspectRatio="xMidYMid meet">
    <defs>
      <linearGradient id={key("sky")} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.sky}/><stop offset="1" stopColor={e.far}/></linearGradient>
      <radialGradient id={key("opening")} cx=".5" cy=".42" r=".58"><stop stopColor={e.opening} stopOpacity={.74 + e.direct * .18}/><stop offset=".54" stopColor={e.opening} stopOpacity=".25"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <radialGradient id={key("mist")}><stop stopColor={e.opening} stopOpacity={.12 + e.fog * .32}/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <linearGradient id={key("air-depth")} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.air} stopOpacity="0"/><stop offset=".48" stopColor={e.air} stopOpacity=".12"/><stop offset=".8" stopColor={e.air} stopOpacity={.22+e.fog*.28}/><stop offset="1" stopColor={e.air} stopOpacity="0"/></linearGradient>
      <radialGradient id={key("warm")} cx=".5" cy=".45" r=".55"><stop stopColor="#f2c8c2" stopOpacity=".72"/><stop offset=".48" stopColor="#c99ebc" stopOpacity=".28"/><stop offset="1" stopColor="#c99ebc" stopOpacity="0"/></radialGradient>
      <linearGradient id={key("leaf-front")} x1="0" y1="1" x2=".86" y2=".15"><stop stopColor={e.leafShadow}/><stop offset=".62" stopColor={e.leafLight}/><stop offset="1" stopColor={e.leafTip}/></linearGradient>
      <linearGradient id={key("bark")} x1="0" y1="0" x2="1" y2="0"><stop stopColor={e.near}/><stop offset=".65" stopColor={e.near}/><stop offset="1" stopColor={e.barkLight}/></linearGradient>
      <radialGradient id={key("light")}><stop stopColor="#fff2a8" stopOpacity=".58"/><stop offset="1" stopColor="#f4ce62" stopOpacity="0"/></radialGradient>
      <linearGradient id={key("ground")} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.middle}/><stop offset="1" stopColor={e.near}/></linearGradient>
      <radialGradient id={key("wet-ground")} cx=".5" cy=".45" r=".54"><stop stopColor={e.opening} stopOpacity=".33"/><stop offset=".48" stopColor={e.opening} stopOpacity=".12"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <radialGradient id={key("shade")} cx=".5" cy=".45" r=".7"><stop offset=".45" stopColor={e.near} stopOpacity="0"/><stop offset="1" stopColor={e.near} stopOpacity=".7"/></radialGradient>
      <linearGradient id={key("ray")} x1="0" y1="0" x2=".65" y2="1"><stop stopColor={e.light} stopOpacity=".24"/><stop offset="1" stopColor={e.light} stopOpacity="0"/></linearGradient>
      <radialGradient id={key("trail")} cx=".5" cy=".5" r=".63"><stop stopColor={e.opening} stopOpacity=".20"/><stop offset=".66" stopColor={e.soilLight} stopOpacity=".28"/><stop offset="1" stopColor={e.soilLight} stopOpacity="0"/></radialGradient>
      <radialGradient id={key("soil")}><stop stopColor={e.soilLight} stopOpacity={painted ? .22 : .48}/><stop offset=".66" stopColor={e.soilLight} stopOpacity={painted ? .07 : .22}/><stop offset="1" stopColor={e.soilLight} stopOpacity="0"/></radialGradient>
      <g id={key("leaf")}>
        <path d="M0 0 Q-20 -18 -37 -44 Q-43 -61 -32 -92 Q-3 -74 10 -46 Q16 -20 0 0Z" fill={url("leaf-front")}/>
        <path d="M0 0 Q-16 -37 -32 -92 M-12 -31 l-19 -8 M-19 -50 l-15 -8 M-12 -31 l15 -13 M-19 -50 l10 -12" fill="none" stroke={e.leafLight} strokeOpacity=".36" strokeWidth=".85"/>
        <path d="M0 0 Q-20 -18 -37 -44 Q-43 -61 -32 -92 Q-29 -65 -15 -33Z" fill={e.leafShadow} opacity=".4"/>
        <path className="plant-forest-wet" d="M-32 -92 Q-3 -74 10 -46 Q16 -20 0 0" fill="none" stroke={e.opening} strokeWidth="1.15" opacity={e.wetness * .38}/>
      </g>
      <g id={key("foliage")}>
        <path d="M0 0 Q-7 -77 2 -137 M0 0 Q-30 -39 -65 -58 M0 0 Q27 -42 66 -62" fill="none" stroke="currentColor" strokeWidth="2.2"/>
        <use href={"#" + key("leaf")} transform="translate(2 -35) rotate(26) scale(1.05)"/>
        <use href={"#" + key("leaf")} transform="translate(-9 -22) rotate(-36) scale(.93)"/>
        <use href={"#" + key("leaf")} transform="translate(8 -19) rotate(66) scale(.95)"/>
        <use href={"#" + key("leaf")} transform="translate(1 -70) rotate(40) scale(.74)"/>
        <use href={"#" + key("leaf")} transform="translate(-10 -6) rotate(-70) scale(.74)"/>
        <use href={"#" + key("leaf")} transform="translate(4 -3) rotate(91) scale(.65)"/>
      </g>
      <g id={key("fern")}>
        <path d="M0 0 Q-3 -51 0 -97 M0 0 Q-22 -48 -56 -62 M0 0 Q24 -49 53 -66" fill="none" stroke={e.leafLight} strokeWidth="1.4"/>
        {Array.from({ length: 7 }, (_, i) => <g key={i} transform={"translate(0 " + (-14 - i * 10) + ") scale(" + (1 - i * .09) + ")"} fill={url("leaf-front")}>
          <path d="M0 0 Q-20 -3 -25 -17 Q-9 -18 0 0Z M0 0 Q18 -1 24 -15 Q9 -17 0 0Z"/>
        </g>)}
      </g>
      <g id={key("canopy-leaf")}>
        <path d="M0 0 Q-23 -16 -43 -9 Q-32 16 0 0Z M0 0 Q5 -31 31 -40 Q30 -7 0 0Z M0 0 Q24 -10 44 4 Q20 24 0 0Z"/>
        <path d="M-40 -9 L0 0 L31 -40 M0 0 L44 4" stroke={e.barkLight} strokeWidth=".65" fill="none" opacity=".38"/>
      </g>
    </defs>
    <rect width={FOREST_VIEW.width} height={FOREST_VIEW.height} fill={url("sky")}/>
    <ellipse cx={660 + (e.lightX - .5) * 160} cy="218" rx="510" ry="320" fill={url("opening")}/>
    <ellipse className="plant-forest-warm-light" cx={710 + (e.lightX - .5) * 140} cy="227" rx="290" ry="242" fill={url("warm")} opacity={e.warmGlow}/>
    {painted ? <ForestPaintLayer layer="distant" environment={e} onError={paint.fail}/> : <g opacity=".68">
      {trunks.map((t, i) => <path key={i} fill={i%3===0?e.distant:e.far} opacity={i%3===0?.56:.88} d={"M" + (t.x - t.width) + " " + t.base + " Q" + (t.x + t.lean * .32) + " 140 " + (t.x + t.lean) + " -25 L" + (t.x + t.lean + t.width * .45) + " -25 Q" + (t.x + t.lean * .45) + " 140 " + (t.x + t.width) + " " + t.base + "Z"}/>)}
    </g>}
    <rect y="60" width={FOREST_VIEW.width} height="380" fill={url("air-depth")}/>
    <g className="plant-forest-rays" opacity={e.direct*.72}>
      <path d="M510 -10 L565 -10 L837 356 L718 356Z" fill={url("ray")}/>
      <path d="M648 -10 L668 -10 L968 350 L895 350Z" fill={url("ray")} opacity=".45"/>
    </g>
    <path d="M0 365 Q95 311 168 345 T320 339 Q399 302 486 347 T647 338 Q718 310 814 350 T1007 331 T1200 330 V600 H0Z" fill={e.far}/>
    <path d="M0 385 Q105 342 209 382 T420 367 Q485 349 556 379 T738 373 Q831 344 928 386 T1200 366 V600 H0Z" fill={e.middle} opacity=".47"/>
    <ellipse cx="630" cy="306" rx="475" ry="155" fill={url("mist")}/>
    <path d="M0 402 Q150 355 310 387 Q457 341 547 375 Q644 346 733 381 Q890 341 1200 378 V600 H0Z" fill={url("ground")}/>
    {!painted && <g fill="none" stroke={e.barkLight} strokeLinecap="round">
      {GROUND_STROKES.map(mark=><path key={mark.id} opacity={mark.opacity} strokeWidth=".8" d={"M"+mark.x+" "+mark.y+" q"+mark.length*.4+" -3 "+mark.length+" -1"}/>)}
    </g>}
    <path d="M619 358 Q589 390 600 423 Q612 445 594 467 L604 481 Q631 505 596 545 L551 600 H702 L687 575 Q716 540 687 505 Q667 477 672 455 Q625 416 650 358Z" fill={url("trail")} opacity={painted ? .58 : 1}/>
    {!painted && <g opacity=".53">{UNDERSTORY.batches[0]!.map((d,i)=><path key={i} d={d} fill={tones[i]}/>)}<path d={UNDERSTORY.veins[0]} fill="none" stroke={e.leafTip} strokeWidth=".55" opacity=".24"/></g>}
    <ellipse className="plant-forest-wet" cx="626" cy="481" rx="155" ry="56" fill={url("wet-ground")} opacity={e.wetness * .7}/>
    <ForestFireflies depth="far" intensity={e.firefly} glow={url("light")}/>
    {painted ? <><ForestPaintLayer layer="woodland" environment={e} onError={paint.fail}/><ForestPaintLayer layer="understory" environment={e} onError={paint.fail}/></> : <><g fill={url("bark")}>
      {edgeTrees.map((t, i) => <g key={i} transform={"translate(" + t.x + " 0)"}>
        <path d={"M" + (-t.w) + " " + t.base + " Q" + t.bend * .5 + " 225 " + t.bend + " -42 L" + (t.bend + t.w * .66) + " -42 Q" + (t.bend * .6 + t.w * .7) + " 236 " + t.w + " " + t.base + " Q0 " + (t.base - 12) + " " + (-t.w) + " " + t.base + "Z"}/>
        <path d={"M" + t.bend * .65 + " 142 Q" + (t.bend - 55) + " 49 " + (t.bend - 105) + " 10 Q" + (t.bend - 34) + " 43 " + (t.bend + 8) + " 132Z"}/>
        <path d={"M"+(-t.w*.55)+" "+(t.base-8)+" Q"+(t.bend*.2)+" "+(t.base*.58)+" "+(t.bend+t.w*.22)+" 18"} stroke={e.barkLight} strokeOpacity=".25" strokeWidth={Math.max(.7,t.w*.085)} fill="none"/>
        <path d={"M"+(-t.w*.65)+" "+(t.base-6)+" Q"+(-t.w*1.5)+" "+(t.base-2)+" "+(-t.w*2.1)+" "+(t.base+8)+" Q"+(-t.w*.9)+" "+(t.base+4)+" 0 "+t.base+"Z"} fill={e.near}/>
        {[0,1,2,3,4].map(j=><use key={"c"+j} href={"#"+key("canopy-leaf")} fill={j%3===1?e.middle:e.near} transform={"translate("+(t.bend+(j-2)*39)+" "+(10+seed(i*5+j+1900)*110)+") rotate("+(-45+seed(i*5+j+2000)*90)+") scale("+(.8+t.w/42)+")"}/>)}
        {[0,1,2].map(j=><use key={j} href={"#"+key("canopy-leaf")} fill={j===1?e.middle:e.near} transform={"translate("+(t.bend+(j-1)*49)+" "+(35+j*19+i%2*16)+") rotate("+(-24+j*22)+") scale("+(.72+t.w/55)+")"}/>) }
      </g>)}
    </g>
    <g fill={e.middle} opacity=".85">
      {undergrowth.map((p, i) => <use key={i} href={"#" + key(i % 3 === 1 ? "fern" : "foliage")} color={e.far} transform={"translate(" + p.x + " " + p.y + ") rotate(" + p.a + ") scale(" + p.s + ")"}/>)}
    </g>
    <g opacity=".84">{UNDERSTORY.batches[1]!.map((d,i)=><path key={i} d={d} fill={tones[i]}/>)}<path d={UNDERSTORY.veins[1]} fill="none" stroke={e.leafTip} strokeWidth=".75" opacity=".3"/></g></>}
    {/* 空地只是自然光下的土壤，不显示虚构植物、边框或交互控件。 */}
    {PLANTING_SITES.map(site => <path key={site.id} d={soilPath(site)} fill={url("soil")}/>)}
    {painted && <g fill="none" stroke={e.soilLight} strokeLinecap="round" opacity=".34">
      {PLANTING_SITES.map(site=><path key={site.id} strokeWidth=".8" d={Array.from({length:9},(_,i)=>{const x=site.x+(seed(i+site.x)-.5)*site.rx*1.32,y=site.y+(seed(i+site.y+200)-.5)*site.ry;return "M"+x+" "+y+" q3 -2 "+(3+seed(i+site.x+500)*6)+" -1";}).join(" ")}/>)}
    </g>}
    <g className="plant-forest-wet" opacity={e.wetness * (painted ? .16 : .42)} fill={url("wet-ground")}>
      {PLANTING_SITES.map(site => <ellipse key={site.id} cx={site.x} cy={site.y} rx={site.rx * .85} ry={site.ry * .7}/>)}
    </g>
    <rect width={FOREST_VIEW.width} height={FOREST_VIEW.height} fill={url("shade")} opacity={painted ? .62 : 1}/>
    <ForestFireflies depth="near" intensity={e.firefly} glow={url("light")}/>
    <g className="plant-forest-rainfield" opacity={e.rain * .48} stroke="#d4e4df" strokeWidth=".8">
      {rain.map((r, i) => <path key={i} className="plant-forest-rain" style={{ animationDelay: r.delay + "s" }} d={"M" + r.x + " " + r.y + " l-7 32"}/>)}
    </g>
    {!painted && <g fill={e.near} color={e.middle}>
      <use href={"#" + key("foliage")} transform="translate(8 642) rotate(-22) scale(1.58)"/>
      <use href={"#" + key("foliage")} transform="translate(1192 638) rotate(28) scale(1.64)"/>
    </g>}
  </svg>;
}
