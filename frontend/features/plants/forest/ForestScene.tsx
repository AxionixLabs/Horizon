import { useEffect, useId, useState } from "react";
import "./forest-scene.css";

const trees = Array.from({ length: 32 }, (_, i) => ({
  x: i < 16 ? i * 24 - 22 : 1222 - (i - 16) * 24,
  height: 180 + (i * 71) % 190, width: 22 + (i * 13) % 22,
}));
const lights = Array.from({ length: 36 }, (_, i) => ({
  x: 20 + (i * 139) % 1160, y: 245 + (i * 83) % 270, radius: 1 + (i % 3) * .4,
  delay: -(i % 11) * .73, duration: 5 + (i % 7) * .6,
}));

/** 独立装饰场景；不读取业务数据，不截获输入。宿主负责定位与内容对比。 */
export function ForestScene() {
  const id = useId();
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return <svg className="plant-forest-scene" data-paused={!visible} aria-hidden="true" focusable="false" viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id={id + "-sky"} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#071512"/><stop offset=".57" stopColor="#294939"/><stop offset="1" stopColor="#08170f"/></linearGradient>
      <radialGradient id={id + "-mist"}><stop stopColor="#9cb68a" stopOpacity=".34"/><stop offset="1" stopColor="#9cb68a" stopOpacity="0"/></radialGradient>
      <radialGradient id={id + "-light"}><stop stopColor="#eef8aa" stopOpacity=".55"/><stop offset="1" stopColor="#bcd76f" stopOpacity="0"/></radialGradient>
    </defs>
    <rect width="1200" height="600" fill={"url(#" + id + "-sky)"}/>
    <ellipse cx="600" cy="290" rx="540" ry="205" fill={"url(#" + id + "-mist)"}/>
    <path d="M0 315 Q180 230 340 315 T650 288 T950 300 T1200 265 V600 H0Z" fill="#203f30"/>
    <path d="M0 370 Q190 290 385 359 T730 330 T1200 340 V600 H0Z" fill="#102b20"/>
    {trees.map((tree, i) => <g key={i} transform={"translate(" + tree.x + " " + (475 - tree.height) + ")"} fill={i % 2 ? "#10281d" : "#0a2118"}>
      <path d={"M-4 " + tree.height + " L0 0 L5 " + tree.height + "Z"}/>
      {[0, .22, .44].map(level => <path key={level} d={"M0 " + (tree.height * level) + " L" + (tree.width * (1 + level)) + " " + (tree.height * (level + .43)) + " Q0 " + (tree.height * (level + .35)) + " " + (-tree.width * (1 + level)) + " " + (tree.height * (level + .43)) + "Z"}/>)}
    </g>)}
    <path d="M0 492 Q220 425 420 490 T810 475 T1200 453 V600 H0Z" fill="#071a12"/>
    {lights.map((light, i) => <g key={i} className="plant-forest-light" style={{ animationDelay: light.delay + "s", animationDuration: light.duration + "s" }}>
      <circle cx={light.x} cy={light.y} r={light.radius * 9} fill={"url(#" + id + "-light)"}/>
      <circle cx={light.x} cy={light.y} r={light.radius} fill="#eef8aa"/>
    </g>)}
  </svg>;
}
