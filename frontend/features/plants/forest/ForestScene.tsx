import { useEffect, useId, useMemo, useState } from "react";
import { FOREST_VIEW, PLANTING_SITES } from "./composition.js";
import type { ForestEnvironment } from "./environment.js";
import { forestEnvironment } from "./environment.js";
import "./forest-scene.css";

const seed = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const trunks = Array.from({ length: 21 }, (_, i) => ({
  x: 35 + i * 57 + (seed(i + 1) - .5) * 25, width: 5 + seed(i + 40) * 9,
  lean: (seed(i + 80) - .5) * 92, base: 290 + seed(i + 110) * 48,
}));
const edgeTrees = [
  { x: 48, base: 555, w: 28, bend: -24 }, { x: 145, base: 466, w: 17, bend: 43 },
  { x: 258, base: 390, w: 11, bend: -13 }, { x: 350, base: 345, w: 9, bend: 22 },
  { x: 1087, base: 528, w: 24, bend: -50 }, { x: 1174, base: 574, w: 34, bend: 12 },
  { x: 991, base: 400, w: 13, bend: 29 }, { x: 899, base: 352, w: 8, bend: -31 },
];
const lights = Array.from({ length: 44 }, (_, i) => ({
  x: 20 + seed(i + 200) * 1160, y: 70 + seed(i + 300) * 480, radius: .65 + seed(i + 400) * 1.35,
  delay: -seed(i + 500) * 7, duration: 5 + seed(i + 600) * 4,
}));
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

/** 原图启发的独立光学构图原型；植株交互层以后共享同一场景坐标，不读写业务。 */
export function ForestScene({ environment }: { environment?: ForestEnvironment }) {
  const id = useId();
  const fallback = useMemo(() => forestEnvironment({ instant: new Date() }), []);
  const e = environment ?? fallback;
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const key = (name: string) => id + "-" + name;
  const url = (name: string) => "url(#" + key(name) + ")";
  return <svg className="plant-forest-scene" data-paused={!visible} data-firefly-active={e.firefly > .005} data-rain-active={e.rain > .005} aria-hidden="true" focusable="false" viewBox={"0 0 " + FOREST_VIEW.width + " " + FOREST_VIEW.height} preserveAspectRatio="xMidYMid meet">
    <defs>
      <linearGradient id={key("sky")} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.sky}/><stop offset="1" stopColor={e.far}/></linearGradient>
      <radialGradient id={key("opening")} cx=".5" cy=".42" r=".58"><stop stopColor={e.opening} stopOpacity={.74 + e.direct * .18}/><stop offset=".54" stopColor={e.opening} stopOpacity=".25"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <radialGradient id={key("mist")}><stop stopColor={e.opening} stopOpacity={.12 + e.fog * .32}/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <radialGradient id={key("light")}><stop stopColor="#fff2a8" stopOpacity=".58"/><stop offset="1" stopColor="#f4ce62" stopOpacity="0"/></radialGradient>
      <linearGradient id={key("ground")} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.middle}/><stop offset="1" stopColor={e.near}/></linearGradient>
      <radialGradient id={key("soil")}><stop stopColor={e.opening} stopOpacity=".15"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
      <path id={key("leaf")} d="M0 0 Q-38 -30 -44 -82 Q-9 -69 0 0 Q16 -57 48 -75 Q45 -28 0 0Z"/>
      <g id={key("foliage")}>
        <path d="M0 0 Q-7 -77 2 -137 M0 0 Q-30 -39 -65 -58 M0 0 Q27 -42 66 -62" fill="none" stroke="currentColor" strokeWidth="2.2"/>
        <use href={"#" + key("leaf")} transform="translate(2 -30) rotate(-16)"/>
        <use href={"#" + key("leaf")} transform="translate(0 -1) rotate(-41) scale(.85)"/>
        <use href={"#" + key("leaf")} transform="translate(0 -3) rotate(48) scale(.9)"/>
        <path d="M2 -75 Q-20 -113 2 -146 Q24 -113 2 -75Z"/>
      </g>
      <g id={key("crown")}>
        <path d="M-112 3 Q-91 -19 -59 -16 Q-48 -46 -15 -34 Q8 -58 35 -32 Q68 -45 78 -15 Q105 -13 115 10 Q85 32 56 19 Q35 45 5 26 Q-20 51 -43 22 Q-90 38 -112 3Z"/>
        <path d="M-68 18 Q-53 42 -30 40 Q-39 21 -68 18Z M38 23 Q61 46 78 34 Q66 18 38 23Z"/>
      </g>
    </defs>
    <rect width={FOREST_VIEW.width} height={FOREST_VIEW.height} fill={url("sky")}/>
    <ellipse cx={660 + (e.lightX - .5) * 160} cy="218" rx="510" ry="320" fill={url("opening")}/>
    <g fill={e.far} opacity=".53">
      {trunks.map((t, i) => <path key={i} d={"M" + (t.x - t.width) + " " + t.base + " Q" + (t.x + t.lean * .32) + " 140 " + (t.x + t.lean) + " -25 L" + (t.x + t.lean + t.width * .45) + " -25 Q" + (t.x + t.lean * .45) + " 140 " + (t.x + t.width) + " " + t.base + "Z"}/>)}
    </g>
    <path d="M0 333 Q150 284 323 332 T640 308 T930 330 T1200 294 V600 H0Z" fill={e.far}/>
    <ellipse cx="630" cy="306" rx="475" ry="155" fill={url("mist")}/>
    <path d="M0 402 Q150 355 310 387 Q457 341 547 375 Q644 346 733 381 Q890 341 1200 378 V600 H0Z" fill={url("ground")}/>
    <path d="M603 350 Q555 415 610 451 Q656 479 552 600 H702 Q780 504 706 460 Q626 416 652 350Z" fill={e.opening} opacity={.10 + e.rain * .04}/>
    <g fill={e.near}>
      {edgeTrees.map((t, i) => <g key={i} transform={"translate(" + t.x + " 0)"}>
        <path d={"M" + (-t.w) + " " + t.base + " Q" + t.bend * .5 + " 225 " + t.bend + " -42 L" + (t.bend + t.w * .66) + " -42 Q" + (t.bend * .6 + t.w * .7) + " 236 " + t.w + " " + t.base + " Q0 " + (t.base - 12) + " " + (-t.w) + " " + t.base + "Z"}/>
        <path d={"M" + t.bend * .65 + " 142 Q" + (t.bend - 55) + " 49 " + (t.bend - 105) + " 10 Q" + (t.bend - 34) + " 43 " + (t.bend + 8) + " 132Z"}/>
        <use href={"#" + key("crown")} transform={"translate(" + (t.bend - 35) + " " + (28 + i % 3 * 25) + ") scale(" + (.75 + t.w / 45) + ")"}/>
        <use href={"#" + key("crown")} transform={"translate(" + (t.bend + 55) + " -6) scale(.9)"}/>
      </g>)}
    </g>
    <g fill={e.middle} opacity=".78">
      {undergrowth.map((p, i) => <use key={i} href={"#" + key("foliage")} color={e.far} transform={"translate(" + p.x + " " + p.y + ") rotate(" + p.a + ") scale(" + p.s + ")"}/>)}
    </g>
    {/* 空地只是自然光下的土壤，不显示虚构植物、边框或交互控件。 */}
    {PLANTING_SITES.map(site => <ellipse key={site.id} cx={site.x} cy={site.y} rx={site.rx} ry={site.ry} fill={url("soil")}/>)}
    <g className="plant-forest-fireflies" opacity={e.firefly}>
      {lights.map((l, i) => <g key={i} className="plant-forest-light" style={{ animationDelay: l.delay + "s", animationDuration: l.duration + "s" }}>
        <circle cx={l.x} cy={l.y} r={l.radius * 8} fill={url("light")}/>
        <circle cx={l.x} cy={l.y} r={l.radius} fill="#fff2a8"/>
      </g>)}
    </g>
    <g className="plant-forest-rainfield" opacity={e.rain * .48} stroke="#d4e4df" strokeWidth=".8">
      {rain.map((r, i) => <path key={i} className="plant-forest-rain" style={{ animationDelay: r.delay + "s" }} d={"M" + r.x + " " + r.y + " l-7 32"}/>)}
    </g>
    <g fill={e.near} color={e.middle}>
      <use href={"#" + key("foliage")} transform="translate(22 620) rotate(-13) scale(1.8)"/>
      <use href={"#" + key("foliage")} transform="translate(1175 626) rotate(18) scale(1.8)"/>
    </g>
  </svg>;
}
