import { useMemo, useState } from "react";
import { ForestScene } from "./ForestScene.js";
import { PLANTING_SITES } from "./composition.js";
import { ForestSiteOverlay } from "./ForestSiteOverlay.js";
import { ForestIllustrationReview } from "./ForestIllustrationReview.js";
import type { ForestSeason, ForestWeather } from "./environment.js";
import { PREVIEW_PRESETS, previewEnvironment } from "./preview-model.js";
import "./forest-preview.css";

const seasons: readonly [ForestSeason, string][] = [["spring", "春"], ["summer", "夏"], ["autumn", "秋"], ["winter", "冬"]];
const weathers: readonly [ForestWeather, string][] = [["clear", "晴"], ["cloudy", "多云"], ["overcast", "阴"], ["rain", "雨"], ["fog", "雾"], ["unknown", "未知"]];
const times = Array.from({ length: 1440 }, (_, i) => String(Math.floor(i / 60)).padStart(2, "0") + ":" + String(i % 60).padStart(2, "0"));
function toMinute(hour: string) { const [h, m] = hour.split(":").map(Number); return h! * 60 + m!; }

/** 仅开发预览入口；没有业务 API、权限绕过、假植物或生产路由。 */
export function ForestPreview() {
  const [season, setSeason] = useState<ForestSeason>("summer");
  const [minute, setMinute] = useState(22 * 60);
  const [weather, setWeather] = useState<ForestWeather>("clear");
  const [sites, setSites] = useState(false);
  const [artReview,setArtReview]=useState(false);
  const [living,setLiving]=useState(false);
  const hour = times[minute]!;
  const environment = useMemo(() => previewEnvironment(season, hour, weather), [season, hour, weather]);
  return <main className="forest-preview">
    <header><div><small>HORIZON / FIREFLY FOREST</small><h1>萤火之森</h1></div><span>开发预览 · 非实时天气</span></header>
    <div className="forest-preview-controls">
      <button type="button" aria-pressed={artReview} onClick={()=>setArtReview(value=>!value)}>幻光插画校对</button>
      {artReview&&<button type="button" aria-pressed={living} onClick={()=>setLiving(value=>!value)}>动态光学试验</button>}
      {(!artReview||living)&&<>
      <div role="group" aria-label="环境预设">{PREVIEW_PRESETS.map(p => <button type="button" key={p.id} aria-pressed={hour === p.hour && weather === p.weather} onClick={() => { setMinute(toMinute(p.hour)); setWeather(p.weather); }}>{p.label}</button>)}</div>
      <label>季节 <select value={season} onChange={event => { const option = seasons.find(([id]) => id === event.target.value); if (option) setSeason(option[0]); }}>{seasons.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>天气 <select value={weather} onChange={event => { const option = weathers.find(([id]) => id === event.target.value); if (option) setWeather(option[0]); }}>{weathers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="forest-preview-time">深圳时间 <output>{hour}</output><input type="range" min="0" max="1439" step="1" value={minute} aria-valuetext={hour} onChange={event => setMinute(Number(event.target.value))}/></label>
      </>}
      <label><input type="checkbox" checked={sites} onChange={event => setSites(event.target.checked)}/> 种植位置</label>
    </div>
    {artReview?<ForestIllustrationReview sites={sites} environment={environment} living={living}/>:<div className="forest-preview-stage">
      <ForestScene environment={environment}/>
      {sites&&<ForestSiteOverlay/>}
    </div>}
    <footer><span>致敬 Iris · 萤火之森</span><span>{sites ? "编号仅用于布局校对，不代表真实植物。" : "同一构图 · 独立种植空间"}</span></footer>
    {sites && <p className="forest-preview-description">当前构图预留 {PLANTING_SITES.length} 处种植位置；不显示模拟植物，也不保存养护数据。</p>}
  </main>;
}
