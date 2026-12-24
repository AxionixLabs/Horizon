import { useId } from "react";
import type { AssetCategory } from "./phone-loan-api.js";

function Finish({ id, colors, x = 1, y = 1 }: { id: string; colors: string[]; x?: number; y?: number }) {
  return <linearGradient id={id} x2={x} y2={y}>
    {colors.map((color, i) => <stop key={i} offset={i / (colors.length - 1)} stopColor={color} />)}
  </linearGradient>;
}

function Stack({ id }: { id: string }) {
  return <>
    <defs>
      <Finish id={id} colors={["#f0faff", "#b6d0ef", "#87ade1"]} />
      <Finish id={id + "edge"} colors={["#7899cb", "#adc8f3", "#5377a9", "#3a5780"]} y={0} />
    </defs>
    {[26, 13, 0].map(offset => <g key={offset} transform={`translate(0 ${offset})`}>
      <path d="M15 21v6q0 2 3 3l28 12q4 2 8 0l28-12q3-1 3-3v-6Z" fill={`url(#${id}edge)`} />
      <path d="M18 18 46 6q4-2 8 0l28 12q6 3 0 6L54 36q-4 2-8 0L18 24q-6-3 0-6Z"
        fill={offset ? "#496b9b" : `url(#${id})`} stroke="#e0f1ff" strokeWidth=".8" />
      <path d="m72 32 6-2.6" stroke="#caf7ff" strokeWidth="1.8" strokeLinecap="round" />
    </g>)}
    <g transform="matrix(1 .43 -1 .43 50 12)">
      {[[0, 0], [0, 12], [12, 0], [12, 12]].map(([x, y]) =>
        <rect key={`${x}-${y}`} x={x} y={y} width="9" height="9" rx="2" fill="#527cb9" />)}
    </g>
  </>;
}

function Phones({ id }: { id: string }) {
  return <>
    <defs>
      <Finish id={id} colors={["#d3edff", "#76acfa", "#3865d8"]} />
      <Finish id={id + "glass"} colors={["#86f6ff", "#4e9bff", "#2542be", "#102876"]} />
      <clipPath id={id + "cut"}><rect x="2" y="2" width="27" height="53" rx="4.5" /></clipPath>
    </defs>
    <g transform="translate(17 13) rotate(-11)">
      <rect y="1.5" width="30" height="56" rx="6" fill="#36589e" />
      <rect x="1.5" width="30" height="56" rx="6" fill={`url(#${id})`} stroke="#94c9ff" />
      <rect x="4" y="3" width="16" height="16" rx="5" fill="#6d9be3" stroke="#b6ddff" />
      {[[9, 8], [9, 14.5], [15.5, 11]].map(([cx, cy]) =>
        <circle key={cy} cx={cx} cy={cy} r="3.2" fill="#172c5b" stroke="#d6ebff" strokeWidth=".9" />)}
      <circle cx="15.5" cy="6.2" r="1.5" fill="#fff7cc" />
    </g>
    <g transform="translate(53 6) rotate(10)">
      <rect x="1.5" y="1" width="31" height="57" rx="6" fill="#5888cb" />
      <rect width="31" height="57" rx="6" fill="#111f3b" stroke="#a7ccf5" strokeWidth=".8" />
      <g clipPath={`url(#${id}cut)`}>
        <path d="M0 0h31v57H0Z" fill={`url(#${id}glass)`} />
        <path d="M-5 47C2 10 27 34 40 0V59H0Z" fill="#79cfff" />
        <path d="M-3 49C5 14 28 43 42 7V59H0Z" fill={`url(#${id}glass)`} />
        <path d="M0 56Q32 56 32 24L32 58Z" fill="#70a9ff" />
      </g>
      <rect x="11" y="3" width="9" height="2.6" rx="1.3" fill="#10193b" />
    </g>
  </>;
}

function Tablet({ id }: { id: string }) {
  return <>
    <defs>
      <Finish id={id} colors={["#e9dcff", "#ac89fd", "#6858e4", "#332488"]} />
      <Finish id={id + "pen"} colors={["#fcfbff", "#f0edff", "#a3a1c6"]} x={0} />
      <clipPath id={id + "cut"}><rect x="3" y="3" width="64" height="41" rx="3" /></clipPath>
    </defs>
    <g transform="translate(10 19) rotate(-11) skewX(3)">
      <rect y="2" width="70" height="47" rx="6" fill="#716da6" />
      <rect width="70" height="47" rx="6" fill="#242540" stroke="#bbb9e1" />
      <g clipPath={`url(#${id}cut)`}>
        <path d="M0 0h70v47H0Z" fill={`url(#${id})`} />
        <path d="M-4 50Q45 47 32 0H0Z" fill="#7453ce" />
        <path d="M-5 36C17 39 54 14 47-4H0Z" fill={`url(#${id})`} />
        <path d="M23 49Q29 14 76 17V50Z" fill="#c6b3ff" />
        <path d="M29 49Q35 11 77 19V50Z" fill={`url(#${id})`} />
      </g>
      <path d="m8 54 5-1.9h51a1.9 1.9 0 0 1 0 3.8H13Z" fill={`url(#${id}pen)`} stroke="#9896c3" strokeWidth=".7" />
    </g>
  </>;
}

function Laptop({ id }: { id: string }) {
  return <>
    <defs>
      <Finish id={id} colors={["#a3fff0", "#41d1c0", "#097783", "#104060"]} />
      <Finish id={id + "base"} colors={["#b3c8d8", "#edf7ff", "#99afc5"]} />
      <pattern id={id + "keys"} width="4.5" height="2.1" patternUnits="userSpaceOnUse">
        <rect width="3.9" height="1.6" rx=".25" fill="#33475c" />
      </pattern>
    </defs>
    <g transform="matrix(1 .15 -.16 1 30 5)">
      <rect x="1.2" y="-.6" width="56" height="39" rx="3" fill="#a4bfd0" />
      <rect width="56" height="39" rx="3" fill="#172d3d" stroke="#87a4b9" strokeWidth=".6" />
      <rect x="2" y="2" width="52" height="34" rx="1.4" fill={`url(#${id})`} />
      <path d="M2 35Q12 7 54 11v24q0 1-1 1H3Z" fill="#83f1dc" />
      <path d="M3 36Q19 9 54 11v24q0 1-1 1Z" fill={`url(#${id})`} />
      <path d="M20 36Q47 27 54 14v21q0 1-1 1Z" fill="#165467" opacity=".6" />
    </g>
    <path d="M6 58v2q0 1 2 2l51 8q3 .5 5-1l16-14v-3L53 48Z" fill="#6e879e" />
    <g transform="matrix(1 .15 -1.1 .9 24 44)">
      <path d="M0 0H56V15Q56 16 54 16H2Q0 16 0 15Z" fill={`url(#${id}base)`} />
      <rect x="4.5" y="2.1" width="47" height="8" rx="1" fill={`url(#${id}keys)`} />
      <rect x="21" y="11" width="14" height="4" rx=".7" fill="#b2c7d7" stroke="#8199af" strokeWidth=".4" />
    </g>
  </>;
}

function Headphones({ id }: { id: string }) {
  return <>
    <defs>
      <Finish id={id} colors={["#fff0ba", "#ffc469", "#f18a31", "#ba5221"]} />
      <Finish id={id + "pad"} colors={["#794939", "#472f2e", "#241f26"]} />
    </defs>
    <g transform="rotate(12 50 38)">
      <g fill="none" strokeLinecap="round">
        <path d="M24 47V34a26 26 0 0 1 52 0v11" stroke="#ae5424" strokeWidth="8" />
        <path d="M23 44V32a26 26 0 0 1 52 0v12" stroke={`url(#${id})`} strokeWidth="7" />
        <path d="M22 29C24 7 48-7 68 13" stroke="#ffe7a4" strokeWidth="1.5" />
        <path d="M23 32v10M75 32v10" stroke="#ffe6b4" strokeWidth="3" />
      </g>
      <g transform="rotate(-16 30 51)">
        <rect x="16" y="37" width="20" height="30" rx="10" fill={`url(#${id})`} />
        <rect x="24" y="35" width="17" height="33" rx="8.5" fill={`url(#${id}pad)`} />
        <ellipse cx="34" cy="51" rx="4.3" ry="10.5" fill="#201e25" stroke="#805341" />
      </g>
      <g transform="rotate(16 69 51)">
        <rect x="53" y="34" width="22" height="34" rx="10" fill={`url(#${id}pad)`} />
        <rect x="62" y="35" width="21" height="32" rx="10" fill="#b4511d" />
        <ellipse cx="74" cy="50" rx="10.5" ry="15.5" fill={`url(#${id})`} />
        <ellipse cx="75" cy="50" rx="7.4" ry="12.4" fill={`url(#${id})`} stroke="#ffe2a2" strokeWidth=".8" />
      </g>
    </g>
  </>;
}

const illustrations = { all: Stack, phone: Phones, tablet: Tablet, laptop: Laptop, accessory: Headphones };

export function CategoryArt({ category }: { category: AssetCategory | "all" }) {
  const id = useId();
  const Illustration = illustrations[category];
  return <svg className="asset-category-art" aria-hidden="true" viewBox="0 0 100 76">
    <defs>
      <radialGradient id={id + "shadow"}>
        <stop stopColor="#203858" stopOpacity=".24" />
        <stop offset="1" stopColor="#203858" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="50" cy="67" rx="41" ry="7" fill={`url(#${id}shadow)`} />
    <Illustration id={id} />
  </svg>;
}
