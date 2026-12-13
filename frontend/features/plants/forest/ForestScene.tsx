import { useEffect, useId, useMemo, useState } from "react";
import type { ForestEnvironment } from "./environment.js";
import { forestEnvironment } from "./environment.js";
import "./forest-scene.css";

const seed = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const trees = Array.from({ length: 26 }, (_, i) => ({
  x: i < 13 ? 15 + i * 34 : 1190 - (i - 13) * 34,
  height: 240 + seed(i + 1) * 230, width: 14 + seed(i + 40) * 22, bend: (seed(i + 80) - .5) * 100,
}));
const lights = Array.from({ length: 32 }, (_, i) => ({
  x: 20 + seed(i + 200) * 1160, y: 255 + seed(i + 300) * 275, radius: .8 + seed(i + 400) * 1.5,
  delay: -seed(i + 500) * 7, duration: 5 + seed(i + 600) * 4,
}));
const rain = Array.from({ length: 40 }, (_, i) => ({ x: seed(i + 700) * 1200, y: seed(i + 800) * 600, delay: -seed(i + 900) * 2 }));

/** 低复杂度分层光学原型；不读取业务数据，不截获输入。 */
export function ForestScene({ environment }: { environment?: ForestEnvironment }) {
  const id = useId();
  const fallback = useMemo(() => forestEnvironment({ instant: new Date() }), []);
  const e = environment ?? fallback;
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const url = (key: string) => "url(#" + id + "-" + key + ")";
  return <svg className="plant-forest-scene" data-paused={!visible} aria-hidden="true" focusable="false" viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id={id + "-sky"} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.sky}/><stop offset="1" stopColor={e.far}/></linearGradient>
      <radialGradient id={id + "-mist"}><stop stopColor={e.light} stopOpacity={.12 + e.fog * .35}/><stop offset="1" stopColor={e.light} stopOpacity="0"/></radialGradient>
      <radialGradient id={id + "-light"}><stop stopColor="#eef8aa" stopOpacity=".6"/><stop offset="1" stopColor="#bcd76f" stopOpacity="0"/></radialGradient>
      <linearGradient id={id + "-path"} x1="0" y1="0" x2="0" y2="1"><stop stopColor={e.far}/><stop offset="1" stopColor={e.middle}/></linearGradient>
    </defs>
    <rect width="1200" height="600" fill={url("sky")}/>
    <path d="M0 340 Q160 180 350 280 T680 265 T970 280 T1200 220 V600 H0Z" fill={e.far}/>
    <path d="M0 390 Q200 280 390 360 T740 320 T1200 350 V600 H0Z" fill={e.middle}/>
    <ellipse cx={1200 * e.lightX} cy="245" rx="500" ry="235" fill={url("mist")}/>
    {trees.map((t, i) => <g key={i} transform={"translate(" + t.x + " " + (485 - t.height) + ")"} fill={i % 2 ? e.middle : e.near}>
      <path d={"M" + (-t.width * .8) + " " + t.height + " Q" + t.bend + " " + t.height * .58 + " " + t.bend + " 10 Q" + (t.bend + t.width * .3) + " " + t.height * .55 + " " + t.width + " " + t.height + "Z"}/>
      <path d={"M" + t.bend + " 65 Q" + (t.bend - 55) + " 15 " + (t.bend - 80) + " 0 Q" + (t.bend - 25) + " 10 " + (t.bend + 10) + " 70Z"}/>
      <ellipse cx={t.bend - 22} cy="13" rx={75 + t.width} ry="43"/>
      <ellipse cx={t.bend + 30} cy="37" rx="65" ry="38"/>
    </g>)}
    <path d="M0 467 Q230 405 410 468 T810 453 T1200 420 V600 H0Z" fill={e.near}/>
    <path d="M620 380 Q560 416 685 450 T830 600 H380 Q530 510 540 468 T620 380Z" fill={url("path")} opacity={.58 + e.rain * .15}/>
    <ellipse cx={1200 * e.lightX} cy="440" rx="320" ry="105" fill={url("mist")} opacity={e.direct}/>
    <g opacity={e.firefly}>
      {lights.map((l, i) => <g key={i} className="plant-forest-light" style={{ animationDelay: l.delay + "s", animationDuration: l.duration + "s" }}>
        <circle cx={l.x} cy={l.y} r={l.radius * 9} fill={url("light")}/>
        <circle cx={l.x} cy={l.y} r={l.radius} fill="#eef8aa"/>
      </g>)}
    </g>
    {e.rain > 0 && <g opacity={e.rain * .48} stroke="#d4e4df" strokeWidth=".8">
      {rain.map((r, i) => <path key={i} className="plant-forest-rain" style={{ animationDelay: r.delay + "s" }} d={"M" + r.x + " " + r.y + " l-7 32"}/>)}
    </g>}
    <path d="M0 530 Q40 465 72 525 Q100 468 125 550 Q160 490 195 600 H0Z M1200 515 Q1150 457 1115 536 Q1080 475 1050 558 L1000 600 H1200Z" fill={e.near}/>
  </svg>;
}
